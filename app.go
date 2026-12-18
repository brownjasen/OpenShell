package main

import (
	"context"
	"fmt"
	"path/filepath"

	"github.com/brownjasen/openshell/internal/config"
	"github.com/brownjasen/openshell/internal/sftp"
	"github.com/brownjasen/openshell/internal/ssh"
	"github.com/brownjasen/openshell/internal/storage"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// App exposes Go backend capabilities to the Wails React frontend.
type App struct {
	ctx       context.Context
	hosts     *storage.HostStore
	prefs     *storage.PreferencesStore
	snippets  *storage.SnippetStore
	sessions  *ssh.SessionManager
	sftpSvc   *sftp.Service
	transfers *sftp.TransferManager
}

func NewApp() *App {
	return &App{
		hosts:    storage.NewHostStore(config.HostsFilePath()),
		prefs:    storage.NewPreferencesStore(config.PreferencesFilePath()),
		snippets: storage.NewSnippetStore(config.SnippetsFilePath()),
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx

	mgr, err := ssh.NewSessionManager(config.KnownHostsFilePath(), a)
	if err != nil {
		wailsruntime.LogErrorf(ctx, "init session manager failed: %v", err)
		return
	}
	a.sessions = mgr
	a.sftpSvc = sftp.NewService(mgr)
	a.transfers = sftp.NewTransferManager(mgr, func(tasks []sftp.TransferTask) {
		if a.ctx != nil {
			wailsruntime.EventsEmit(a.ctx, "transfer:update", tasks)
		}
	})
}

func (a *App) domReady(ctx context.Context) {
	wailsruntime.OnFileDrop(ctx, func(x, y int, paths []string) {
		if len(paths) == 0 {
			return
		}
		wailsruntime.EventsEmit(ctx, "app:file-drop", map[string]any{
			"x":     x,
			"y":     y,
			"paths": paths,
		})
	})
}

func (a *App) shutdown(ctx context.Context) {
	if a.sessions != nil {
		a.sessions.CloseAll()
	}
}

// --- ssh.EventSink implementation ---

func (a *App) OnTerminalData(sessionID, base64Data string) {
	if a.ctx != nil {
		wailsruntime.EventsEmit(a.ctx, "terminal:data:"+sessionID, base64Data)
	}
}

func (a *App) OnTerminalCWD(sessionID, cwd string) {
	if a.ctx != nil {
		wailsruntime.EventsEmit(a.ctx, "terminal:cwd:"+sessionID, cwd)
	}
}

func (a *App) OnSessionClosed(sessionID, reason string) {
	if a.ctx != nil {
		wailsruntime.EventsEmit(a.ctx, "session:closed:"+sessionID, reason)
	}
}

func (a *App) OnHostKeyPrompt(prompt ssh.HostKeyPrompt) {
	if a.ctx != nil {
		wailsruntime.EventsEmit(a.ctx, "ssh:hostkey:prompt", prompt)
	}
}

func (a *App) OnMonitorSnapshot(snap ssh.MonitorSnapshot) {
	if a.ctx != nil {
		wailsruntime.EventsEmit(a.ctx, "monitor:update", snap)
	}
}

// --- Hosts ---

func (a *App) ListHosts() ([]storage.HostConfig, error) {
	return a.hosts.Load()
}

func (a *App) SaveHost(cfg storage.HostConfig) (storage.HostConfig, error) {
	return a.hosts.Upsert(cfg)
}

func (a *App) DeleteHost(id string) error {
	return a.hosts.Delete(id)
}

func (a *App) ExportHosts() (string, error) {
	target, err := wailsruntime.SaveFileDialog(a.ctx, wailsruntime.SaveDialogOptions{
		Title:           "导出主机配置",
		DefaultFilename: "openshell-hosts.json",
		Filters: []wailsruntime.FileFilter{
			{DisplayName: "JSON 文件 (*.json)", Pattern: "*.json"},
		},
	})
	if err != nil || target == "" {
		return "", err
	}
	if err := a.hosts.ExportFile(target); err != nil {
		return "", err
	}
	return target, nil
}

func (a *App) ImportHosts() ([]storage.HostConfig, error) {
	source, err := wailsruntime.OpenFileDialog(a.ctx, wailsruntime.OpenDialogOptions{
		Title: "导入主机配置",
		Filters: []wailsruntime.FileFilter{
			{DisplayName: "JSON 文件 (*.json)", Pattern: "*.json"},
		},
	})
	if err != nil || source == "" {
		return a.hosts.Load()
	}
	return a.hosts.ImportFile(source)
}

// --- Preferences & Snippets ---

func (a *App) GetPreferences() (storage.Preferences, error) {
	return a.prefs.Load()
}

func (a *App) SavePreferences(prefs storage.Preferences) (storage.Preferences, error) {
	return a.prefs.Save(prefs)
}

func (a *App) ListSnippets() ([]storage.Snippet, error) {
	return a.snippets.Load()
}

func (a *App) SaveSnippet(item storage.Snippet) ([]storage.Snippet, error) {
	return a.snippets.Upsert(item)
}

func (a *App) DeleteSnippet(id string) ([]storage.Snippet, error) {
	return a.snippets.Delete(id)
}

// --- Sessions & Terminal ---

func (a *App) ConnectHost(hostID string, cols, rows int) (ssh.SessionInfo, error) {
	if a.sessions == nil {
		return ssh.SessionInfo{}, fmt.Errorf("会话管理器尚未就绪")
	}
	hosts, err := a.hosts.Load()
	if err != nil {
		return ssh.SessionInfo{}, err
	}
	for _, h := range hosts {
		if h.ID == hostID {
			info, cErr := a.sessions.Connect(h, cols, rows)
			if cErr != nil {
				return ssh.SessionInfo{}, cErr
			}
			_ = a.hosts.TouchLastConnected(hostID)
			return info, nil
		}
	}
	return ssh.SessionInfo{}, fmt.Errorf("未找到主机配置: %s", hostID)
}

func (a *App) QuickConnect(cfg storage.HostConfig, saveToHosts bool, cols, rows int) (ssh.SessionInfo, error) {
	if a.sessions == nil {
		return ssh.SessionInfo{}, fmt.Errorf("会话管理器尚未就绪")
	}
	if saveToHosts {
		saved, err := a.hosts.Upsert(cfg)
		if err != nil {
			return ssh.SessionInfo{}, err
		}
		cfg = saved
	}
	info, err := a.sessions.Connect(cfg, cols, rows)
	if err != nil {
		return ssh.SessionInfo{}, err
	}
	if saveToHosts && cfg.ID != "" {
		_ = a.hosts.TouchLastConnected(cfg.ID)
	}
	return info, nil
}

func (a *App) ReconnectSession(sessionID string, cols, rows int) (ssh.SessionInfo, error) {
	if a.sessions == nil {
		return ssh.SessionInfo{}, fmt.Errorf("会话管理器尚未就绪")
	}
	return a.sessions.Reconnect(sessionID, cols, rows)
}

func (a *App) CloseSession(sessionID string) {
	if a.sessions != nil {
		a.sessions.Disconnect(sessionID)
	}
}

func (a *App) SendTerminalInput(sessionID, data string) error {
	if a.sessions == nil {
		return nil
	}
	return a.sessions.WriteInput(sessionID, data)
}

func (a *App) AttachTerminal(sessionID string) (string, error) {
	if a.sessions == nil {
		return "", nil
	}
	return a.sessions.AttachTerminal(sessionID)
}

func (a *App) ResizeTerminal(sessionID string, rows, cols int) error {
	if a.sessions == nil {
		return nil
	}
	return a.sessions.Resize(sessionID, rows, cols)
}

func (a *App) RespondHostKey(requestID string, accept bool) {
	if a.sessions != nil {
		a.sessions.RespondHostKey(requestID, accept)
	}
}

func (a *App) SetMonitorActive(sessionID string, active bool) {
	if a.sessions != nil {
		a.sessions.SetActiveMonitorSession(sessionID, active)
	}
}

// --- SFTP & Remote Editor & Transfers ---

func (a *App) SftpHomeDir(sessionID string) (string, error) {
	return a.sftpSvc.HomeDir(sessionID)
}

func (a *App) SftpListDir(sessionID, dirPath string) ([]sftp.FileEntry, error) {
	return a.sftpSvc.ListDir(sessionID, dirPath)
}

func (a *App) SftpMkdir(sessionID, remotePath string) error {
	return a.sftpSvc.Mkdir(sessionID, remotePath)
}

func (a *App) SftpRename(sessionID, oldPath, newPath string) error {
	return a.sftpSvc.Rename(sessionID, oldPath, newPath)
}

func (a *App) SftpDelete(sessionID string, paths []string) error {
	return a.sftpSvc.Delete(sessionID, paths)
}

func (a *App) SftpReadText(sessionID, remotePath string) (string, error) {
	return a.sftpSvc.ReadTextFile(sessionID, remotePath, 2*1024*1024)
}

func (a *App) SftpWriteText(sessionID, remotePath, content string) error {
	return a.sftpSvc.WriteTextFile(sessionID, remotePath, content)
}

func (a *App) SftpUploadFilesDialog(sessionID, remoteDir string) ([]sftp.TransferTask, error) {
	paths, err := wailsruntime.OpenMultipleFilesDialog(a.ctx, wailsruntime.OpenDialogOptions{
		Title: "选择要上传的文件",
	})
	if err != nil || len(paths) == 0 {
		return nil, err
	}
	return a.transfers.EnqueueUploads(sessionID, paths, remoteDir)
}

func (a *App) SftpUploadPaths(sessionID string, localPaths []string, remoteDir string) ([]sftp.TransferTask, error) {
	return a.transfers.EnqueueUploads(sessionID, localPaths, remoteDir)
}

func (a *App) SftpDownloadDialog(sessionID, remotePath string) (sftp.TransferTask, error) {
	defaultName := filepath.Base(remotePath)
	localTarget, err := wailsruntime.SaveFileDialog(a.ctx, wailsruntime.SaveDialogOptions{
		Title:           "保存下载文件",
		DefaultFilename: defaultName,
	})
	if err != nil || localTarget == "" {
		return sftp.TransferTask{}, err
	}
	return a.transfers.EnqueueDownload(sessionID, remotePath, localTarget)
}

func (a *App) ListTransfers(sessionID string) []sftp.TransferTask {
	if a.transfers == nil {
		return []sftp.TransferTask{}
	}
	return a.transfers.List(sessionID)
}

func (a *App) CancelTransfer(taskID string) {
	if a.transfers != nil {
		a.transfers.Cancel(taskID)
	}
}

func (a *App) ClearTransfers(sessionID string) []sftp.TransferTask {
	if a.transfers == nil {
		return []sftp.TransferTask{}
	}
	return a.transfers.ClearFinished(sessionID)
}

func (a *App) PickKeyFileDialog() (string, error) {
	return wailsruntime.OpenFileDialog(a.ctx, wailsruntime.OpenDialogOptions{
		Title: "选择 SSH 私钥文件",
	})
}

// --- Window controls ---

func (a *App) WindowMinimize() {
	wailsruntime.WindowMinimise(a.ctx)
}

func (a *App) WindowToggleMaximise() {
	wailsruntime.WindowToggleMaximise(a.ctx)
}

func (a *App) WindowClose() {
	wailsruntime.Quit(a.ctx)
}

func (a *App) IsWindowMaximised() bool {
	return wailsruntime.WindowIsMaximised(a.ctx)
}
