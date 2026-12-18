package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/binary"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/brownjasen/openshell/internal/config"
	"github.com/brownjasen/openshell/internal/sftp"
	openssh "github.com/brownjasen/openshell/internal/ssh"
	"github.com/brownjasen/openshell/internal/storage"
	pkgsftp "github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

type acceptanceSink struct {
	mu       sync.Mutex
	termData map[string]*bytes.Buffer
	cwds     map[string][]string
	closed   map[string]string
	monitors []openssh.MonitorSnapshot
	prompts  []openssh.HostKeyPrompt

	mgr         *openssh.SessionManager
	autoAccept  bool
	promptReady chan openssh.HostKeyPrompt
	monReady    chan openssh.MonitorSnapshot
	closedReady chan string
}

func newAcceptanceSink() *acceptanceSink {
	return &acceptanceSink{
		termData:    make(map[string]*bytes.Buffer),
		cwds:        make(map[string][]string),
		closed:      make(map[string]string),
		autoAccept:  true,
		promptReady: make(chan openssh.HostKeyPrompt, 8),
		monReady:    make(chan openssh.MonitorSnapshot, 16),
		closedReady: make(chan string, 8),
	}
}

func (s *acceptanceSink) OnTerminalData(sessionID, base64Data string) {
	b, _ := base64.StdEncoding.DecodeString(base64Data)
	s.mu.Lock()
	buf, ok := s.termData[sessionID]
	if !ok {
		buf = &bytes.Buffer{}
		s.termData[sessionID] = buf
	}
	buf.Write(b)
	s.mu.Unlock()
}

func (s *acceptanceSink) OnTerminalCWD(sessionID, cwd string) {
	s.mu.Lock()
	s.cwds[sessionID] = append(s.cwds[sessionID], cwd)
	s.mu.Unlock()
}

func (s *acceptanceSink) OnSessionClosed(sessionID, reason string) {
	s.mu.Lock()
	s.closed[sessionID] = reason
	s.mu.Unlock()
	select {
	case s.closedReady <- sessionID:
	default:
	}
}

func (s *acceptanceSink) OnHostKeyPrompt(prompt openssh.HostKeyPrompt) {
	s.mu.Lock()
	s.prompts = append(s.prompts, prompt)
	auto := s.autoAccept
	mgr := s.mgr
	s.mu.Unlock()

	select {
	case s.promptReady <- prompt:
	default:
	}
	if auto && mgr != nil {
		go mgr.RespondHostKey(prompt.RequestID, true)
	}
}

func (s *acceptanceSink) OnMonitorSnapshot(snap openssh.MonitorSnapshot) {
	s.mu.Lock()
	s.monitors = append(s.monitors, snap)
	s.mu.Unlock()
	select {
	case s.monReady <- snap:
	default:
	}
}

func (s *acceptanceSink) TermString(sessionID string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if buf, ok := s.termData[sessionID]; ok {
		return buf.String()
	}
	return ""
}

type acceptanceServer struct {
	port          int
	edSigner      ssh.Signer
	rsaSigner     ssh.Signer
	clientPubKey  ssh.PublicKey
	execCount     atomic.Int64
	activeShellMu sync.Mutex
	activeShells  []ssh.Channel
	ln            net.Listener
	wg            sync.WaitGroup
}

func startAcceptanceServer(t *testing.T, rootDir string, clientPub ssh.PublicKey) *acceptanceServer {
	t.Helper()

	_, edPriv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("ed25519: %v", err)
	}
	edSigner, err := ssh.NewSignerFromKey(edPriv)
	if err != nil {
		t.Fatalf("edSigner: %v", err)
	}

	rsaPriv, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("rsa: %v", err)
	}
	rsaSigner, err := ssh.NewSignerFromKey(rsaPriv)
	if err != nil {
		t.Fatalf("rsaSigner: %v", err)
	}

	srv := &acceptanceServer{
		edSigner:     edSigner,
		rsaSigner:    rsaSigner,
		clientPubKey: clientPub,
	}

	cfg := &ssh.ServerConfig{
		PasswordCallback: func(c ssh.ConnMetadata, pass []byte) (*ssh.Permissions, error) {
			if c.User() == "ops" && string(pass) == "openshell-secret" {
				return nil, nil
			}
			return nil, errors.New("invalid password")
		},
		PublicKeyCallback: func(c ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			if c.User() == "ops" && bytes.Equal(key.Marshal(), clientPub.Marshal()) {
				return nil, nil
			}
			return nil, errors.New("invalid public key")
		},
	}
	cfg.AddHostKey(edSigner)
	cfg.AddHostKey(rsaSigner)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	srv.ln = ln
	srv.port = ln.Addr().(*net.TCPAddr).Port

	srv.wg.Add(1)
	go func() {
		defer srv.wg.Done()
		for {
			conn, aErr := ln.Accept()
			if aErr != nil {
				return
			}
			go srv.handleConn(conn, cfg, rootDir)
		}
	}()
	return srv
}

func (s *acceptanceServer) stop() {
	_ = s.ln.Close()
	s.wg.Wait()
}

func (s *acceptanceServer) dropActiveShells() {
	s.activeShellMu.Lock()
	shells := append([]ssh.Channel(nil), s.activeShells...)
	s.activeShells = nil
	s.activeShellMu.Unlock()
	for _, ch := range shells {
		var status [4]byte
		binary.BigEndian.PutUint32(status[:], 1)
		_, _ = ch.SendRequest("exit-status", false, status[:])
		_ = ch.Close()
	}
}

func (s *acceptanceServer) handleConn(netConn net.Conn, cfg *ssh.ServerConfig, rootDir string) {
	defer netConn.Close()
	sConn, chans, reqs, err := ssh.NewServerConn(netConn, cfg)
	if err != nil {
		return
	}
	defer sConn.Close()
	go ssh.DiscardRequests(reqs)

	for newChan := range chans {
		if newChan.ChannelType() != "session" {
			_ = newChan.Reject(ssh.UnknownChannelType, "unsupported")
			continue
		}
		ch, requests, cErr := newChan.Accept()
		if cErr != nil {
			continue
		}
		go s.handleSession(ch, requests, rootDir)
	}
}

func (s *acceptanceServer) handleSession(ch ssh.Channel, requests <-chan *ssh.Request, rootDir string) {
	defer ch.Close()
	for req := range requests {
		switch req.Type {
		case "pty-req", "window-change":
			_ = req.Reply(true, nil)
		case "shell":
			_ = req.Reply(true, nil)
			s.activeShellMu.Lock()
			s.activeShells = append(s.activeShells, ch)
			s.activeShellMu.Unlock()

			go func() {
				// Emit immediate MOTD + Chinese UTF-8 + OSC 7 before frontend attaches
				_, _ = io.WriteString(ch, "Welcome to OpenShell Test Linux (中文欢迎横幅)\r\n\x1b]7;file://testnode/srv/app\x07ops@testnode:~$ ")
				buf := make([]byte, 4096)
				for {
					n, rErr := ch.Read(buf)
					if n > 0 {
						_, _ = ch.Write(buf[:n])
					}
					if rErr != nil {
						return
					}
				}
			}()
		case "exec":
			_ = req.Reply(true, nil)
			var payload struct{ Cmd string }
			_ = ssh.Unmarshal(req.Payload, &payload)
			n := s.execCount.Add(1)
			var out string
			if strings.Contains(payload.Cmd, "/proc/stat") {
				cpuUser := 1000 + n*300
				cpuIdle := 8500 + n*500
				netRx := 1000000 + n*250000
				netTx := 2000000 + n*125000
				out = fmt.Sprintf(`===STAT===
cpu  %d 0 500 %d 0 0 0 0 0 0
===MEM===
MemTotal:        8000000 kB
MemAvailable:    4000000 kB
===NET===
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 100 1 0 0 0 0 0 0 100 1 0 0 0 0 0 0
  eth0: %d 100 0 0 0 0 0 0 %d 100 0 0 0 0 0 0
===DISK===
/dev/vda1      104857600 52428800 52428800 50%% /
===LOAD===
0.25 0.20 0.18 1/120 555
===UPTIME===
3600.00 7200.00
`, cpuUser, cpuIdle, netRx, netTx)
			}
			_, _ = io.WriteString(ch, out)
			var status [4]byte
			_, _ = ch.SendRequest("exit-status", false, status[:])
			_ = ch.Close()
			return
		case "subsystem":
			if len(req.Payload) >= 4 {
				nameLen := binary.BigEndian.Uint32(req.Payload[:4])
				if int(4+nameLen) <= len(req.Payload) && string(req.Payload[4:4+nameLen]) == "sftp" {
					_ = req.Reply(true, nil)
					srv, err := pkgsftp.NewServer(ch, pkgsftp.WithServerWorkingDirectory(rootDir))
					if err == nil {
						_ = srv.Serve()
					}
					return
				}
			}
			_ = req.Reply(false, nil)
		default:
			if req.WantReply {
				_ = req.Reply(false, nil)
			}
		}
	}
}

func TestFullHeadlessAcceptance(t *testing.T) {
	cfgDir := t.TempDir()
	t.Setenv(config.EnvConfigDir, cfgDir)

	// 1. Storage: hosts, preferences, snippets
	hostStore := storage.NewHostStore(config.HostsFilePath())
	savedHost, err := hostStore.Upsert(storage.HostConfig{
		Name:     "验收主节点",
		Group:    "核心集群",
		Host:     "127.0.0.1",
		Port:     22,
		Username: "ops",
		AuthType: "PASSWORD",
		Password: "openshell-secret",
	})
	if err != nil {
		t.Fatalf("Upsert host: %v", err)
	}
	exportPath := filepath.Join(t.TempDir(), "export.json")
	if err := hostStore.ExportFile(exportPath); err != nil {
		t.Fatalf("ExportFile: %v", err)
	}
	if err := hostStore.Delete(savedHost.ID); err != nil {
		t.Fatalf("Delete host: %v", err)
	}
	imported, err := hostStore.ImportFile(exportPath)
	if err != nil || len(imported) != 1 {
		t.Fatalf("ImportFile got (%d, %v)", len(imported), err)
	}

	prefStore := storage.NewPreferencesStore(config.PreferencesFilePath())
	prefs, err := prefStore.Load()
	if err != nil {
		t.Fatalf("Load prefs: %v", err)
	}
	prefs.Theme = "light"
	prefs.TerminalFontSize = 15
	if savedPrefs, err := prefStore.Save(prefs); err != nil || savedPrefs.Theme != "light" {
		t.Fatalf("Save prefs: %+v, %v", savedPrefs, err)
	}

	snipStore := storage.NewSnippetStore(config.SnippetsFilePath())
	snips, err := snipStore.Load()
	if err != nil || len(snips) < 6 {
		t.Fatalf("Load default snippets: %d, %v", len(snips), err)
	}
	snips, err = snipStore.Upsert(storage.Snippet{Name: "自定义查看", Group: "自定义", Command: "whoami", AutoSend: true})
	if err != nil {
		t.Fatalf("Upsert snippet: %v", err)
	}
	if _, err := snipStore.Delete(snips[len(snips)-1].ID); err != nil {
		t.Fatalf("Delete snippet: %v", err)
	}

	// Prepare client Ed25519 key pair encrypted with passphrase
	clientPubRaw, clientPrivRaw, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("generate client key: %v", err)
	}
	clientPub, err := ssh.NewPublicKey(clientPubRaw)
	if err != nil {
		t.Fatalf("NewPublicKey: %v", err)
	}
	pemBlock, err := ssh.MarshalPrivateKeyWithPassphrase(clientPrivRaw, "acceptance", []byte("key-pass"))
	if err != nil {
		t.Fatalf("MarshalPrivateKeyWithPassphrase: %v", err)
	}
	keyFile := filepath.Join(t.TempDir(), "id_ed25519")
	if err := os.WriteFile(keyFile, pem.EncodeToMemory(pemBlock), 0o600); err != nil {
		t.Fatalf("write key file: %v", err)
	}

	// Start local real SSH/SFTP/Monitor server
	remoteRoot := t.TempDir()
	srv := startAcceptanceServer(t, remoteRoot, clientPub)
	defer srv.stop()

	sink := newAcceptanceSink()
	mgr, err := openssh.NewSessionManager(config.KnownHostsFilePath(), sink)
	if err != nil {
		t.Fatalf("NewSessionManager: %v", err)
	}
	sink.mgr = mgr
	defer mgr.CloseAll()

	// 2. Password login + initial MOTD buffering before AttachTerminal
	passHost := storage.HostConfig{
		ID:       "h-pass",
		Name:     "密码节点",
		Host:     "127.0.0.1",
		Port:     srv.port,
		Username: "ops",
		AuthType: "PASSWORD",
		Password: "openshell-secret",
	}
	s1, err := mgr.Connect(passHost, 120, 32)
	if err != nil {
		t.Fatalf("Connect password host: %v", err)
	}
	// Simulate frontend mounting delay (120ms) before calling AttachTerminal
	time.Sleep(120 * time.Millisecond)
	initialB64, err := mgr.AttachTerminal(s1.SessionID)
	if err != nil {
		t.Fatalf("AttachTerminal: %v", err)
	}
	initialBytes, _ := base64.StdEncoding.DecodeString(initialB64)
	if !strings.Contains(string(initialBytes), "中文欢迎横幅") {
		t.Fatalf("expected initial buffered MOTD with Chinese UTF-8, got %q", string(initialBytes))
	}

	// Live terminal echo & Resize after attach
	if err := mgr.Resize(s1.SessionID, 42, 136); err != nil {
		t.Fatalf("Resize: %v", err)
	}
	if err := mgr.WriteInput(s1.SessionID, "echo_live_ok\n"); err != nil {
		t.Fatalf("WriteInput: %v", err)
	}
	waitCondition(t, 3*time.Second, func() bool {
		return strings.Contains(sink.TermString(s1.SessionID), "echo_live_ok")
	}, "live terminal echo")

	sink.mu.Lock()
	cwds := append([]string(nil), sink.cwds[s1.SessionID]...)
	sink.mu.Unlock()
	if len(cwds) == 0 || cwds[0] != "/srv/app" {
		t.Fatalf("expected OSC 7 CWD /srv/app, got %v", cwds)
	}

	// 3. Key auth with passphrase + concurrent second session (no host-key prompt since already trusted)
	keyHost := storage.HostConfig{
		ID:            "h-key",
		Name:          "密钥节点",
		Host:          "127.0.0.1",
		Port:          srv.port,
		Username:      "ops",
		AuthType:      "KEY",
		KeyPath:       keyFile,
		KeyPassphrase: "key-pass",
	}
	s2, err := mgr.Connect(keyHost, 100, 30)
	if err != nil {
		t.Fatalf("Connect key host: %v", err)
	}
	if _, err := mgr.AttachTerminal(s2.SessionID); err != nil {
		t.Fatalf("AttachTerminal s2: %v", err)
	}
	sink.mu.Lock()
	promptCnt := len(sink.prompts)
	sink.mu.Unlock()
	if promptCnt != 1 {
		t.Fatalf("expected exactly 1 host key prompt across 2 sessions to same host, got %d", promptCnt)
	}

	// 4. Test known_hosts compatibility when existing file only recorded RSA key for a dual-key server
	rsaOnlyKH := filepath.Join(t.TempDir(), "known_hosts_rsa")
	rsaLine := knownhosts.Line([]string{knownhosts.Normalize(fmt.Sprintf("127.0.0.1:%d", srv.port))}, srv.rsaSigner.PublicKey())
	if err := os.WriteFile(rsaOnlyKH, []byte(rsaLine+"\n"), 0o600); err != nil {
		t.Fatalf("write rsa known_hosts: %v", err)
	}
	rsaSink := newAcceptanceSink()
	rsaSink.autoAccept = false
	rsaMgr, err := openssh.NewSessionManager(rsaOnlyKH, rsaSink)
	if err != nil {
		t.Fatalf("NewSessionManager rsa: %v", err)
	}
	rsaSess, err := rsaMgr.Connect(passHost, 80, 24)
	if err != nil {
		t.Fatalf("expected RSA known_hosts entry to negotiate RSA without false mismatch, got: %v", err)
	}
	rsaMgr.Disconnect(rsaSess.SessionID)
	rsaMgr.CloseAll()

	// 5. Real Linux monitor sampling (drain earlier switch events, then collect 2 consecutive ticks for s1)
drainMon:
	for {
		select {
		case <-sink.monReady:
		default:
			break drainMon
		}
	}
	mgr.SetActiveMonitorSession(s1.SessionID, true)
	var gotSamples []openssh.MonitorSnapshot
	deadline := time.Now().Add(7 * time.Second)
	for time.Now().Before(deadline) && len(gotSamples) < 2 {
		select {
		case snap := <-sink.monReady:
			if snap.SessionID == s1.SessionID && snap.Available {
				gotSamples = append(gotSamples, snap)
			}
		case <-time.After(100 * time.Millisecond):
		}
	}
	if len(gotSamples) < 2 {
		t.Fatalf("expected >= 2 monitor snapshots, got %d", len(gotSamples))
	}
	lastSnap := gotSamples[len(gotSamples)-1]
	if lastSnap.CPUPercent <= 0 || lastSnap.MemPercent != 50 || lastSnap.DiskPercent != 50 || lastSnap.NetRxBytesPerSec == 0 {
		t.Fatalf("unexpected monitor metrics: %+v", lastSnap)
	}
	mgr.SetActiveMonitorSession("", false)

	// 6. SFTP full workflow + binary rejection + recursive directory upload + transfer cancel
	sftpSvc := sftp.NewService(mgr)
	tm := sftp.NewTransferManager(mgr, nil)

	homeDir, err := sftpSvc.HomeDir(s1.SessionID)
	if err != nil {
		t.Fatalf("HomeDir: %v", err)
	}
	workDir := strings.TrimRight(homeDir, "/") + "/accept_work"
	if err := sftpSvc.Mkdir(s1.SessionID, workDir); err != nil {
		t.Fatalf("Mkdir: %v", err)
	}
	txtPath := workDir + "/nginx.conf"
	if err := sftpSvc.WriteTextFile(s1.SessionID, txtPath, "worker_processes auto;\n"); err != nil {
		t.Fatalf("WriteTextFile: %v", err)
	}
	renamedPath := workDir + "/nginx.prod.conf"
	if err := sftpSvc.Rename(s1.SessionID, txtPath, renamedPath); err != nil {
		t.Fatalf("Rename: %v", err)
	}
	readBack, err := sftpSvc.ReadTextFile(s1.SessionID, renamedPath, 0)
	if err != nil || readBack != "worker_processes auto;\n" {
		t.Fatalf("ReadTextFile: (%q, %v)", readBack, err)
	}

	// Binary file protection
	binLocal := filepath.Join(t.TempDir(), "app.bin")
	if err := os.WriteFile(binLocal, []byte{0x00, 0x01, 0xfe, 0xff}, 0o644); err != nil {
		t.Fatalf("write bin: %v", err)
	}
	upBin, err := tm.EnqueueUploads(s1.SessionID, []string{binLocal}, workDir)
	if err != nil || len(upBin) != 1 {
		t.Fatalf("upload bin: %v", err)
	}
	waitTransferStatus(t, tm, upBin[0].ID, sftp.StatusDone)
	if _, err := sftpSvc.ReadTextFile(s1.SessionID, workDir+"/app.bin", 0); err == nil {
		t.Fatal("expected ReadTextFile to reject binary file")
	}

	// Recursive folder upload (including empty nested directory)
	localTree := filepath.Join(t.TempDir(), "bundle")
	if err := os.MkdirAll(filepath.Join(localTree, "empty_sub"), 0o755); err != nil {
		t.Fatalf("mkdir empty_sub: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(localTree, "conf"), 0o755); err != nil {
		t.Fatalf("mkdir conf: %v", err)
	}
	if err := os.WriteFile(filepath.Join(localTree, "conf", "app.env"), []byte("APP_ENV=prod\n"), 0o644); err != nil {
		t.Fatalf("write app.env: %v", err)
	}
	treeTasks, err := tm.EnqueueUploads(s1.SessionID, []string{localTree}, workDir)
	if err != nil || len(treeTasks) != 1 {
		t.Fatalf("recursive upload: %v, len=%d", err, len(treeTasks))
	}
	waitTransferStatus(t, tm, treeTasks[0].ID, sftp.StatusDone)

	subEntries, err := sftpSvc.ListDir(s1.SessionID, workDir+"/bundle")
	if err != nil || len(subEntries) != 2 {
		t.Fatalf("expected 2 subdirs (conf & empty_sub), got %+v, err=%v", subEntries, err)
	}

	// Download & verify
	dlTarget := filepath.Join(t.TempDir(), "nginx.prod.conf")
	dlTask, err := tm.EnqueueDownload(s1.SessionID, renamedPath, dlTarget)
	if err != nil {
		t.Fatalf("EnqueueDownload: %v", err)
	}
	waitTransferStatus(t, tm, dlTask.ID, sftp.StatusDone)
	dlBytes, err := os.ReadFile(dlTarget)
	if err != nil || string(dlBytes) != "worker_processes auto;\n" {
		t.Fatalf("downloaded file mismatch: %q, %v", string(dlBytes), err)
	}

	// Transfer cancellation on larger payload
	bigLocal := filepath.Join(t.TempDir(), "big.dat")
	if err := os.WriteFile(bigLocal, make([]byte, 24*1024*1024), 0o644); err != nil {
		t.Fatalf("write big.dat: %v", err)
	}
	cancelTasks, err := tm.EnqueueUploads(s1.SessionID, []string{bigLocal}, workDir)
	if err != nil || len(cancelTasks) != 1 {
		t.Fatalf("upload big.dat: %v", err)
	}
	tm.Cancel(cancelTasks[0].ID)
	waitTransferStatus(t, tm, cancelTasks[0].ID, sftp.StatusCanceled)

	remaining := tm.ClearFinished(s1.SessionID)
	if len(remaining) != 0 {
		t.Fatalf("expected 0 tasks after ClearFinished, got %d", len(remaining))
	}

	// Recursive delete cleanup
	if err := sftpSvc.Delete(s1.SessionID, []string{workDir}); err != nil {
		t.Fatalf("recursive Delete: %v", err)
	}

	// 7. Disconnect simulation -> ReconnectSession restores terminal & SFTP
	srv.dropActiveShells()
	select {
	case closedID := <-sink.closedReady:
		if closedID != s1.SessionID && closedID != s2.SessionID {
			t.Fatalf("unexpected closed session id: %s", closedID)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for session close notification")
	}

	reconnected, err := mgr.Reconnect(s1.SessionID, 120, 32)
	if err != nil || reconnected.Status != "connected" {
		t.Fatalf("Reconnect failed: %+v, %v", reconnected, err)
	}
	if err := mgr.WriteInput(s1.SessionID, "after_reconnect_ok\n"); err != nil {
		t.Fatalf("WriteInput after reconnect: %v", err)
	}
	waitCondition(t, 3*time.Second, func() bool {
		return strings.Contains(sink.TermString(s1.SessionID), "after_reconnect_ok")
	}, "terminal output after reconnect")
	if _, err := sftpSvc.HomeDir(s1.SessionID); err != nil {
		t.Fatalf("SFTP after reconnect failed: %v", err)
	}
}

func waitCondition(t *testing.T, timeout time.Duration, cond func() bool, desc string) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", desc)
}

func waitTransferStatus(t *testing.T, tm *sftp.TransferManager, id string, want sftp.TransferStatus) {
	t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		for _, task := range tm.List("") {
			if task.ID == id {
				if task.Status == want {
					return
				}
				if task.Status == sftp.StatusFailed || (task.Status == sftp.StatusCanceled && want != sftp.StatusCanceled) {
					t.Fatalf("transfer %s got %s (want %s): %s", id, task.Status, want, task.Error)
				}
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("transfer %s timed out waiting for %s", id, want)
}
