package ssh

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/brownjasen/openshell/internal/storage"
	"github.com/google/uuid"
	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// EventSink receives asynchronous events emitted by SessionManager.
type EventSink interface {
	OnTerminalData(sessionID, base64Data string)
	OnTerminalCWD(sessionID, cwd string)
	OnSessionClosed(sessionID, reason string)
	OnHostKeyPrompt(prompt HostKeyPrompt)
	OnMonitorSnapshot(snap MonitorSnapshot)
}

// SessionInfo describes an active or disconnected SSH session tab.
type SessionInfo struct {
	SessionID string             `json:"sessionId"`
	HostID    string             `json:"hostId"`
	Title     string             `json:"title"`
	Host      string             `json:"host"`
	Port      int                `json:"port"`
	Username  string             `json:"username"`
	Status    string             `json:"status"` // "connected" | "disconnected" | "error"
	Error     string             `json:"error,omitempty"`
	CWD       string             `json:"cwd,omitempty"`
	Config    storage.HostConfig `json:"config"`
}

type managedSession struct {
	info       SessionInfo
	client     *ssh.Client
	sshSession *ssh.Session
	stdin      io.WriteCloser
	sftpClient *sftp.Client
	sftpMu     sync.Mutex

	cols int
	rows int

	cancelCtx  context.Context
	cancelFunc context.CancelFunc

	mu     sync.Mutex
	closed bool

	attachMu   sync.Mutex
	attached   bool
	pendingBuf bytes.Buffer
}

// SessionManager manages all active SSH sessions, known_hosts prompts, and monitor polling.
type SessionManager struct {
	mu       sync.RWMutex
	sessions map[string]*managedSession

	pendingMu      sync.Mutex
	pendingPrompts map[string]chan bool

	verifier *KnownHostsVerifier
	sink     EventSink

	monitorMu     sync.Mutex
	activeMonID   string
	monitorActive bool
	monitorWake   chan struct{}
	stopCh        chan struct{}
	stopOnce      sync.Once
}

func NewSessionManager(knownHostsPath string, sink EventSink) (*SessionManager, error) {
	mgr := &SessionManager{
		sessions:       make(map[string]*managedSession),
		pendingPrompts: make(map[string]chan bool),
		sink:           sink,
		monitorActive:  true,
		monitorWake:    make(chan struct{}, 1),
		stopCh:         make(chan struct{}),
	}

	verifier, err := NewKnownHostsVerifier(knownHostsPath, mgr.promptHostKey)
	if err != nil {
		return nil, err
	}
	mgr.verifier = verifier

	go mgr.monitorLoop()
	return mgr, nil
}

func (m *SessionManager) promptHostKey(host, algorithm, fingerprint string) (bool, error) {
	reqID := uuid.NewString()
	ch := make(chan bool, 1)

	m.pendingMu.Lock()
	m.pendingPrompts[reqID] = ch
	m.pendingMu.Unlock()

	defer func() {
		m.pendingMu.Lock()
		delete(m.pendingPrompts, reqID)
		m.pendingMu.Unlock()
	}()

	if m.sink != nil {
		m.sink.OnHostKeyPrompt(HostKeyPrompt{
			RequestID:   reqID,
			Host:        host,
			Algorithm:   algorithm,
			Fingerprint: fingerprint,
		})
	}

	timer := time.NewTimer(90 * time.Second)
	defer timer.Stop()

	select {
	case accepted := <-ch:
		return accepted, nil
	case <-timer.C:
		return false, errors.New("确认服务器指纹超时")
	case <-m.stopCh:
		return false, errors.New("应用已关闭")
	}
}

// RespondHostKey delivers the user's decision for a pending host key prompt.
func (m *SessionManager) RespondHostKey(requestID string, accept bool) {
	m.pendingMu.Lock()
	ch, ok := m.pendingPrompts[requestID]
	m.pendingMu.Unlock()
	if ok {
		select {
		case ch <- accept:
		default:
		}
	}
}

// Connect establishes a new SSH session with PTY + shell.
func (m *SessionManager) Connect(cfg storage.HostConfig, cols, rows int) (SessionInfo, error) {
	if cols <= 0 {
		cols = 120
	}
	if rows <= 0 {
		rows = 32
	}

	sessionID := uuid.NewString()
	return m.connectWithID(sessionID, cfg, cols, rows, false)
}

// Reconnect replaces a disconnected session keeping the same sessionID.
func (m *SessionManager) Reconnect(sessionID string, cols, rows int) (SessionInfo, error) {
	m.mu.RLock()
	old, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return SessionInfo{}, fmt.Errorf("会话不存在: %s", sessionID)
	}
	cfg := old.info.Config
	m.closeSessionResources(old)
	return m.connectWithID(sessionID, cfg, cols, rows, true)
}

func (m *SessionManager) connectWithID(sessionID string, cfg storage.HostConfig, cols, rows int, alreadyAttached bool) (SessionInfo, error) {
	if strings.TrimSpace(cfg.Host) == "" {
		return SessionInfo{}, errors.New("主机地址不能为空")
	}
	if cfg.Port <= 0 || cfg.Port > 65535 {
		cfg.Port = 22
	}
	if strings.TrimSpace(cfg.Username) == "" {
		cfg.Username = "root"
	}
	if strings.TrimSpace(cfg.Name) == "" {
		cfg.Name = cfg.Host
	}
	if cols <= 0 {
		cols = 120
	}
	if rows <= 0 {
		rows = 32
	}

	authMethods, err := buildAuthMethods(cfg)
	if err != nil {
		return SessionInfo{}, err
	}

	addr := net.JoinHostPort(strings.TrimSpace(cfg.Host), fmt.Sprintf("%d", cfg.Port))
	clientCfg := &ssh.ClientConfig{
		User:            cfg.Username,
		Auth:            authMethods,
		HostKeyCallback: m.verifier.HostKeyCallback(),
		Timeout:         15 * time.Second,
	}
	if preferredAlgos := m.verifier.PreferredHostKeyAlgorithms(addr); len(preferredAlgos) > 0 {
		clientCfg.HostKeyAlgorithms = preferredAlgos
	}

	client, err := ssh.Dial("tcp", addr, clientCfg)
	if err != nil {
		return SessionInfo{}, fmt.Errorf("SSH 连接失败 (%s): %w", addr, err)
	}

	sshSess, err := client.NewSession()
	if err != nil {
		_ = client.Close()
		return SessionInfo{}, fmt.Errorf("创建 SSH 会话失败: %w", err)
	}

	modes := ssh.TerminalModes{
		ssh.ECHO:          1,
		ssh.TTY_OP_ISPEED: 14400,
		ssh.TTY_OP_OSPEED: 14400,
	}
	if err := sshSess.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		return SessionInfo{}, fmt.Errorf("请求 PTY 失败: %w", err)
	}

	stdin, err := sshSess.StdinPipe()
	if err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		return SessionInfo{}, fmt.Errorf("获取 stdin 失败: %w", err)
	}
	stdout, err := sshSess.StdoutPipe()
	if err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		return SessionInfo{}, fmt.Errorf("获取 stdout 失败: %w", err)
	}
	stderr, err := sshSess.StderrPipe()
	if err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		return SessionInfo{}, fmt.Errorf("获取 stderr 失败: %w", err)
	}

	if err := sshSess.Shell(); err != nil {
		_ = sshSess.Close()
		_ = client.Close()
		return SessionInfo{}, fmt.Errorf("启动远端 Shell 失败: %w", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	info := SessionInfo{
		SessionID: sessionID,
		HostID:    cfg.ID,
		Title:     cfg.Name,
		Host:      cfg.Host,
		Port:      cfg.Port,
		Username:  cfg.Username,
		Status:    "connected",
		Config:    cfg,
	}

	ms := &managedSession{
		info:       info,
		client:     client,
		sshSession: sshSess,
		stdin:      stdin,
		cols:       cols,
		rows:       rows,
		cancelCtx:  ctx,
		cancelFunc: cancel,
		attached:   alreadyAttached,
	}

	m.mu.Lock()
	m.sessions[sessionID] = ms
	m.mu.Unlock()

	osc7 := NewOSC7Parser(func(path string) {
		ms.mu.Lock()
		ms.info.CWD = path
		ms.mu.Unlock()
		if m.sink != nil {
			m.sink.OnTerminalCWD(sessionID, path)
		}
	})

	const maxPendingBytes = 256 * 1024
	var outMu sync.Mutex
	pump := func(r io.Reader) {
		buf := make([]byte, 8192)
		for {
			n, rErr := r.Read(buf)
			if n > 0 {
				chunk := make([]byte, n)
				copy(chunk, buf[:n])
				outMu.Lock()
				osc7.Feed(chunk)
				ms.attachMu.Lock()
				if !ms.attached {
					if ms.pendingBuf.Len()+len(chunk) <= maxPendingBytes {
						ms.pendingBuf.Write(chunk)
					} else {
						rem := maxPendingBytes - ms.pendingBuf.Len()
						if rem > 0 {
							ms.pendingBuf.Write(chunk[:rem])
						}
					}
					ms.attachMu.Unlock()
				} else {
					ms.attachMu.Unlock()
					if m.sink != nil {
						m.sink.OnTerminalData(sessionID, base64.StdEncoding.EncodeToString(chunk))
					}
				}
				outMu.Unlock()
			}
			if rErr != nil {
				return
			}
		}
	}

	go pump(stdout)
	go pump(stderr)
	go m.keepAliveLoop(ms)
	go m.waitSessionExit(ms)

	m.SetActiveMonitorSession(sessionID, m.isMonitorActive())
	return info, nil
}

func (m *SessionManager) keepAliveLoop(ms *managedSession) {
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ms.cancelCtx.Done():
			return
		case <-m.stopCh:
			return
		case <-ticker.C:
			ms.mu.Lock()
			c := ms.client
			closed := ms.closed
			ms.mu.Unlock()
			if closed || c == nil {
				return
			}
			_, _, err := c.SendRequest("keepalive@openshell.org", true, nil)
			if err != nil {
				// Let waitSessionExit/monitor report if connection drops.
				return
			}
		}
	}
}

func (m *SessionManager) waitSessionExit(ms *managedSession) {
	err := ms.sshSession.Wait()

	ms.mu.Lock()
	alreadyClosed := ms.closed
	ms.closed = true
	if !alreadyClosed {
		ms.info.Status = "disconnected"
		if err != nil {
			ms.info.Error = err.Error()
		}
	}
	ms.mu.Unlock()

	ms.cancelFunc()
	m.closeSessionResources(ms)

	if !alreadyClosed && m.sink != nil {
		reason := "远端会话已关闭"
		if err != nil {
			reason = err.Error()
		}
		m.sink.OnSessionClosed(ms.info.SessionID, reason)
	}
}

func (m *SessionManager) closeSessionResources(ms *managedSession) {
	ms.cancelFunc()
	ms.sftpMu.Lock()
	if ms.sftpClient != nil {
		_ = ms.sftpClient.Close()
		ms.sftpClient = nil
	}
	ms.sftpMu.Unlock()

	ms.mu.Lock()
	ms.closed = true
	if ms.stdin != nil {
		_ = ms.stdin.Close()
	}
	if ms.sshSession != nil {
		_ = ms.sshSession.Close()
	}
	if ms.client != nil {
		_ = ms.client.Close()
	}
	ms.mu.Unlock()
}

// AttachTerminal marks the frontend terminal as ready to receive live events
// and returns any buffered early output encoded as Base64.
func (m *SessionManager) AttachTerminal(sessionID string) (string, error) {
	m.mu.RLock()
	ms, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return "", fmt.Errorf("会话不存在: %s", sessionID)
	}
	ms.attachMu.Lock()
	ms.attached = true
	var b64 string
	if ms.pendingBuf.Len() > 0 {
		b64 = base64.StdEncoding.EncodeToString(ms.pendingBuf.Bytes())
		ms.pendingBuf.Reset()
	}
	ms.attachMu.Unlock()
	return b64, nil
}

func (m *SessionManager) WriteInput(sessionID, data string) error {
	ms, err := m.getConnectedSession(sessionID)
	if err != nil {
		return err
	}
	_, err = io.WriteString(ms.stdin, data)
	return err
}

func (m *SessionManager) Resize(sessionID string, rows, cols int) error {
	if rows <= 0 || cols <= 0 {
		return nil
	}
	ms, err := m.getConnectedSession(sessionID)
	if err != nil {
		return err
	}
	ms.mu.Lock()
	ms.rows = rows
	ms.cols = cols
	sess := ms.sshSession
	ms.mu.Unlock()
	if sess == nil {
		return errors.New("SSH session is nil")
	}
	return sess.WindowChange(rows, cols)
}

func (m *SessionManager) Disconnect(sessionID string) {
	m.mu.Lock()
	ms, ok := m.sessions[sessionID]
	if ok {
		delete(m.sessions, sessionID)
	}
	m.mu.Unlock()
	if ok {
		m.closeSessionResources(ms)
	}
}

func (m *SessionManager) CloseAll() {
	m.stopOnce.Do(func() {
		close(m.stopCh)
	})

	m.mu.Lock()
	all := make([]*managedSession, 0, len(m.sessions))
	for id, ms := range m.sessions {
		all = append(all, ms)
		delete(m.sessions, id)
	}
	m.mu.Unlock()

	for _, ms := range all {
		m.closeSessionResources(ms)
	}
}

func (m *SessionManager) getConnectedSession(sessionID string) (*managedSession, error) {
	m.mu.RLock()
	ms, ok := m.sessions[sessionID]
	m.mu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("会话不存在: %s", sessionID)
	}
	ms.mu.Lock()
	closed := ms.closed
	client := ms.client
	ms.mu.Unlock()
	if closed || client == nil {
		return nil, fmt.Errorf("会话已断开: %s", sessionID)
	}
	return ms, nil
}

// GetBrowseSFTP returns a lazily-initialized shared SFTP client for directory browsing.
func (m *SessionManager) GetBrowseSFTP(sessionID string) (*sftp.Client, error) {
	ms, err := m.getConnectedSession(sessionID)
	if err != nil {
		return nil, err
	}

	ms.sftpMu.Lock()
	defer ms.sftpMu.Unlock()

	if ms.sftpClient != nil {
		// Quick health probe via Getwd
		if _, wErr := ms.sftpClient.Getwd(); wErr == nil {
			return ms.sftpClient, nil
		}
		_ = ms.sftpClient.Close()
		ms.sftpClient = nil
	}

	client, err := sftp.NewClient(ms.client)
	if err != nil {
		return nil, fmt.Errorf("初始化 SFTP 通道失败: %w", err)
	}
	ms.sftpClient = client
	return client, nil
}

// NewTransferSFTP opens an independent SFTP channel for file transfer tasks.
func (m *SessionManager) NewTransferSFTP(sessionID string) (*sftp.Client, error) {
	ms, err := m.getConnectedSession(sessionID)
	if err != nil {
		return nil, err
	}
	client, err := sftp.NewClient(ms.client)
	if err != nil {
		return nil, fmt.Errorf("创建独立 SFTP 传输通道失败: %w", err)
	}
	return client, nil
}

func (m *SessionManager) SetActiveMonitorSession(sessionID string, enabled bool) {
	m.monitorMu.Lock()
	m.activeMonID = sessionID
	m.monitorActive = enabled
	m.monitorMu.Unlock()
	select {
	case m.monitorWake <- struct{}{}:
	default:
	}
}

func (m *SessionManager) isMonitorActive() bool {
	m.monitorMu.Lock()
	defer m.monitorMu.Unlock()
	return m.monitorActive
}

func (m *SessionManager) monitorLoop() {
	var prevSessionID string
	var prevCounters *RawCounters

	ticker := time.NewTicker(2500 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-m.stopCh:
			return
		case <-m.monitorWake:
		case <-ticker.C:
		}

		m.monitorMu.Lock()
		sessionID := m.activeMonID
		enabled := m.monitorActive
		m.monitorMu.Unlock()

		if !enabled || sessionID == "" {
			prevCounters = nil
			continue
		}

		if sessionID != prevSessionID {
			prevSessionID = sessionID
			prevCounters = nil
		}

		ms, err := m.getConnectedSession(sessionID)
		if err != nil {
			prevCounters = nil
			continue
		}

		raw, runErr := m.runExecCommand(ms.client, LinuxMetricsCommand, 4*time.Second)
		if runErr != nil {
			prevCounters = nil
			if m.sink != nil {
				m.sink.OnMonitorSnapshot(MonitorSnapshot{
					SessionID:   sessionID,
					Available:   false,
					Error:       runErr.Error(),
					TimestampMs: time.Now().UnixMilli(),
				})
			}
			continue
		}

		snap, nextCounters := ParseLinuxMetrics(sessionID, raw, prevCounters, time.Now())
		prevCounters = nextCounters
		if m.sink != nil {
			m.sink.OnMonitorSnapshot(snap)
		}
	}
}

func (m *SessionManager) runExecCommand(client *ssh.Client, cmd string, timeout time.Duration) (string, error) {
	sess, err := client.NewSession()
	if err != nil {
		return "", err
	}
	defer sess.Close()

	type result struct {
		out string
		err error
	}
	ch := make(chan result, 1)
	go func() {
		b, e := sess.CombinedOutput(cmd)
		ch <- result{out: string(b), err: e}
	}()

	timer := time.NewTimer(timeout)
	defer timer.Stop()

	select {
	case res := <-ch:
		return res.out, res.err
	case <-timer.C:
		_ = sess.Close()
		return "", errors.New("监控采样超时")
	case <-m.stopCh:
		_ = sess.Close()
		return "", errors.New("应用已关闭")
	}
}

func buildAuthMethods(cfg storage.HostConfig) ([]ssh.AuthMethod, error) {
	var methods []ssh.AuthMethod

	if strings.EqualFold(cfg.AuthType, "KEY") {
		keyPath := expandHomePath(strings.TrimSpace(cfg.KeyPath))
		if keyPath == "" {
			return nil, errors.New("私钥认证模式下必须指定私钥路径")
		}
		keyBytes, err := os.ReadFile(keyPath)
		if err != nil {
			return nil, fmt.Errorf("读取私钥文件失败 (%s): %w", keyPath, err)
		}
		var signer ssh.Signer
		if cfg.KeyPassphrase != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase(keyBytes, []byte(cfg.KeyPassphrase))
		} else {
			signer, err = ssh.ParsePrivateKey(keyBytes)
		}
		if err != nil {
			return nil, fmt.Errorf("解析私钥失败: %w", err)
		}
		methods = append(methods, ssh.PublicKeys(signer))
	} else {
		if cfg.Password != "" {
			methods = append(methods, ssh.Password(cfg.Password))
			methods = append(methods, ssh.KeyboardInteractive(func(user, instruction string, questions []string, echos []bool) ([]string, error) {
				answers := make([]string, len(questions))
				for i := range questions {
					answers[i] = cfg.Password
				}
				return answers, nil
			}))
		}
	}

	if len(methods) == 0 {
		return nil, errors.New("未提供可用的认证凭据（密码或私钥）")
	}
	return methods, nil
}

func expandHomePath(p string) string {
	if p == "" {
		return ""
	}
	if p == "~" || strings.HasPrefix(p, "~/") || strings.HasPrefix(p, "~\\") {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if p == "~" {
				return home
			}
			return filepath.Join(home, p[2:])
		}
	}
	return p
}
