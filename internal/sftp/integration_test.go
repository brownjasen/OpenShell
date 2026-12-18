package sftp_test

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/brownjasen/openshell/internal/sftp"
	openssh "github.com/brownjasen/openshell/internal/ssh"
	"github.com/brownjasen/openshell/internal/storage"
	pkgsftp "github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

type testSink struct {
	mu       sync.Mutex
	termOut  bytes.Buffer
	cwds     []string
	closedCh chan string
	mgr      *openssh.SessionManager
}

func (s *testSink) OnTerminalData(sessionID, base64Data string) {
	b, _ := base64.StdEncoding.DecodeString(base64Data)
	s.mu.Lock()
	s.termOut.Write(b)
	s.mu.Unlock()
}

func (s *testSink) OnTerminalCWD(sessionID, cwd string) {
	s.mu.Lock()
	s.cwds = append(s.cwds, cwd)
	s.mu.Unlock()
}

func (s *testSink) OnSessionClosed(sessionID, reason string) {
	select {
	case s.closedCh <- reason:
	default:
	}
}

func (s *testSink) OnHostKeyPrompt(prompt openssh.HostKeyPrompt) {
	go s.mgr.RespondHostKey(prompt.RequestID, true)
}

func (s *testSink) OnMonitorSnapshot(snap openssh.MonitorSnapshot) {}

func startLocalSSHServer(t *testing.T, rootDir string) (int, func()) {
	t.Helper()

	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("generate host key: %v", err)
	}
	signer, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatalf("NewSignerFromKey: %v", err)
	}

	cfg := &ssh.ServerConfig{
		PasswordCallback: func(c ssh.ConnMetadata, pass []byte) (*ssh.Permissions, error) {
			if c.User() == "tester" && string(pass) == "pass123" {
				return nil, nil
			}
			return nil, errors.New("bad credentials")
		},
	}
	cfg.AddHostKey(signer)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			conn, aErr := ln.Accept()
			if aErr != nil {
				return
			}
			go handleSSHConn(conn, cfg, rootDir)
		}
	}()

	return port, func() {
		_ = ln.Close()
		wg.Wait()
	}
}

func handleSSHConn(netConn net.Conn, cfg *ssh.ServerConfig, rootDir string) {
	defer netConn.Close()
	sConn, chans, reqs, err := ssh.NewServerConn(netConn, cfg)
	if err != nil {
		return
	}
	defer sConn.Close()
	go ssh.DiscardRequests(reqs)

	for newChan := range chans {
		if newChan.ChannelType() != "session" {
			_ = newChan.Reject(ssh.UnknownChannelType, "unknown channel type")
			continue
		}
		ch, requests, cErr := newChan.Accept()
		if cErr != nil {
			continue
		}
		go handleSessionChannel(ch, requests, rootDir)
	}
}

func handleSessionChannel(ch ssh.Channel, requests <-chan *ssh.Request, rootDir string) {
	defer ch.Close()
	for req := range requests {
		switch req.Type {
		case "pty-req":
			_ = req.Reply(true, nil)
		case "window-change":
			_ = req.Reply(true, nil)
		case "shell":
			_ = req.Reply(true, nil)
			go func() {
				_, _ = io.WriteString(ch, "\x1b]7;file://localhost/workspace\x07ready\r\n")
				buf := make([]byte, 1024)
				for {
					n, rErr := ch.Read(buf)
					if n > 0 {
						_, _ = ch.Write(buf[:n])
						if strings.Contains(string(buf[:n]), "exit") {
							var status [4]byte
							binary.BigEndian.PutUint32(status[:], 0)
							_, _ = ch.SendRequest("exit-status", false, status[:])
							_ = ch.Close()
							return
						}
					}
					if rErr != nil {
						return
					}
				}
			}()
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

func TestEndToEndSSHAndSFTPWorkflow(t *testing.T) {
	remoteRoot := t.TempDir()
	port, stopServer := startLocalSSHServer(t, remoteRoot)
	defer stopServer()

	khPath := filepath.Join(t.TempDir(), "known_hosts")
	sink := &testSink{closedCh: make(chan string, 1)}
	mgr, err := openssh.NewSessionManager(khPath, sink)
	if err != nil {
		t.Fatalf("NewSessionManager: %v", err)
	}
	sink.mgr = mgr
	defer mgr.CloseAll()

	info, err := mgr.Connect(storage.HostConfig{
		ID:       "local-test",
		Name:     "Local Test",
		Host:     "127.0.0.1",
		Port:     port,
		Username: "tester",
		AuthType: "PASSWORD",
		Password: "pass123",
	}, 100, 30)
	if err != nil {
		t.Fatalf("Connect error = %v", err)
	}
	if _, err := mgr.AttachTerminal(info.SessionID); err != nil {
		t.Fatalf("AttachTerminal error = %v", err)
	}

	// Verify terminal I/O, OSC 7 CWD, and resize
	if err := mgr.Resize(info.SessionID, 40, 140); err != nil {
		t.Fatalf("Resize error = %v", err)
	}
	if err := mgr.WriteInput(info.SessionID, "hello-openshell\n"); err != nil {
		t.Fatalf("WriteInput error = %v", err)
	}

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		sink.mu.Lock()
		out := sink.termOut.String()
		cwds := append([]string(nil), sink.cwds...)
		sink.mu.Unlock()
		if strings.Contains(out, "hello-openshell") && len(cwds) > 0 && cwds[0] == "/workspace" {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	sink.mu.Lock()
	if !strings.Contains(sink.termOut.String(), "hello-openshell") {
		t.Fatalf("terminal echo missing, got: %q", sink.termOut.String())
	}
	if len(sink.cwds) == 0 || sink.cwds[0] != "/workspace" {
		t.Fatalf("expected OSC7 cwd /workspace, got: %v", sink.cwds)
	}
	sink.mu.Unlock()

	// Verify SFTP Service operations
	svc := sftp.NewService(mgr)
	remoteTargetDir := filepath.ToSlash(remoteRoot)
	if !strings.HasPrefix(remoteTargetDir, "/") {
		// Windows volume path inside pkg/sftp server working dir: use "/" + remoteRoot or Getwd
		wd, wdErr := svc.HomeDir(info.SessionID)
		if wdErr != nil {
			t.Fatalf("HomeDir error = %v", wdErr)
		}
		remoteTargetDir = wd
	}

	subDir := strings.TrimRight(remoteTargetDir, "/") + "/app_logs"
	if err := svc.Mkdir(info.SessionID, subDir); err != nil {
		t.Fatalf("Mkdir error = %v", err)
	}
	fileA := subDir + "/config.yaml"
	if err := svc.WriteTextFile(info.SessionID, fileA, "port: 8080\n"); err != nil {
		t.Fatalf("WriteTextFile error = %v", err)
	}
	content, err := svc.ReadTextFile(info.SessionID, fileA, 0)
	if err != nil || content != "port: 8080\n" {
		t.Fatalf("ReadTextFile got (%q, %v)", content, err)
	}

	// Verify TransferManager upload & download
	doneCh := make(chan []sftp.TransferTask, 16)
	tm := sftp.NewTransferManager(mgr, func(tasks []sftp.TransferTask) {
		doneCh <- tasks
	})

	localSrcDir := t.TempDir()
	localUploadFile := filepath.Join(localSrcDir, "hello.txt")
	if err := os.WriteFile(localUploadFile, []byte("openshell-transfer-ok"), 0o644); err != nil {
		t.Fatalf("write local file: %v", err)
	}

	upTasks, err := tm.EnqueueUploads(info.SessionID, []string{localUploadFile}, subDir)
	if err != nil || len(upTasks) != 1 {
		t.Fatalf("EnqueueUploads error = %v, len = %d", err, len(upTasks))
	}
	waitTransferDone(t, tm, upTasks[0].ID)

	localDownloadFile := filepath.Join(t.TempDir(), "downloaded.txt")
	dlTask, err := tm.EnqueueDownload(info.SessionID, subDir+"/hello.txt", localDownloadFile)
	if err != nil {
		t.Fatalf("EnqueueDownload error = %v", err)
	}
	waitTransferDone(t, tm, dlTask.ID)

	dlBytes, err := os.ReadFile(localDownloadFile)
	if err != nil || string(dlBytes) != "openshell-transfer-ok" {
		t.Fatalf("downloaded content = (%q, %v)", string(dlBytes), err)
	}

	entries, err := svc.ListDir(info.SessionID, subDir)
	if err != nil || len(entries) != 2 {
		t.Fatalf("ListDir got (%d, %v)", len(entries), err)
	}
	if err := svc.Delete(info.SessionID, []string{subDir}); err != nil {
		t.Fatalf("Delete recursive error = %v", err)
	}
	_ = fmt.Sprintf("verified %d entries", len(entries))
}

func waitTransferDone(t *testing.T, tm *sftp.TransferManager, id string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		for _, task := range tm.List("") {
			if task.ID == id {
				if task.Status == sftp.StatusDone {
					return
				}
				if task.Status == sftp.StatusFailed || task.Status == sftp.StatusCanceled {
					t.Fatalf("transfer %s ended with %s: %s", id, task.Status, task.Error)
				}
			}
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("transfer %s timed out", id)
}
