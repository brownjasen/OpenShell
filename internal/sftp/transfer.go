package sftp

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

type TransferStatus string

const (
	StatusQueued   TransferStatus = "queued"
	StatusRunning  TransferStatus = "running"
	StatusDone     TransferStatus = "done"
	StatusFailed   TransferStatus = "failed"
	StatusCanceled TransferStatus = "canceled"
)

// TransferTask represents a single file upload or download job.
type TransferTask struct {
	ID               string         `json:"id"`
	SessionID        string         `json:"sessionId"`
	Direction        string         `json:"direction"` // "upload" | "download"
	LocalPath        string         `json:"localPath"`
	RemotePath       string         `json:"remotePath"`
	FileName         string         `json:"fileName"`
	TotalBytes       int64          `json:"totalBytes"`
	TransferredBytes int64          `json:"transferredBytes"`
	SpeedBytesPerSec int64          `json:"speedBytesPerSec"`
	Status           TransferStatus `json:"status"`
	Error            string         `json:"error,omitempty"`
	CreatedAtMs      int64          `json:"createdAtMs"`
}

type taskHandle struct {
	task   TransferTask
	cancel context.CancelFunc
}

// TransferManager runs SFTP upload/download tasks on dedicated SFTP channels
// and pushes throttled progress snapshots via onUpdate.
type TransferManager struct {
	provider ClientProvider
	onUpdate func(tasks []TransferTask)

	mu       sync.Mutex
	tasks    []*taskHandle
	notifyMu sync.Mutex
	lastPush time.Time
	pushWait bool
}

func NewTransferManager(provider ClientProvider, onUpdate func(tasks []TransferTask)) *TransferManager {
	return &TransferManager{
		provider: provider,
		onUpdate: onUpdate,
	}
}

func (m *TransferManager) List(sessionID string) []TransferTask {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.snapshotLocked(sessionID)
}

func (m *TransferManager) snapshotLocked(sessionID string) []TransferTask {
	out := make([]TransferTask, 0, len(m.tasks))
	for _, h := range m.tasks {
		if sessionID == "" || h.task.SessionID == sessionID {
			out = append(out, h.task)
		}
	}
	return out
}

func (m *TransferManager) Cancel(taskID string) {
	m.mu.Lock()
	for _, h := range m.tasks {
		if h.task.ID == taskID {
			if h.task.Status == StatusQueued || h.task.Status == StatusRunning {
				h.task.Status = StatusCanceled
				h.task.SpeedBytesPerSec = 0
				if h.cancel != nil {
					h.cancel()
				}
			}
			break
		}
	}
	m.mu.Unlock()
	m.emit(true)
}

func (m *TransferManager) ClearFinished(sessionID string) []TransferTask {
	m.mu.Lock()
	next := make([]*taskHandle, 0, len(m.tasks))
	for _, h := range m.tasks {
		if (sessionID == "" || h.task.SessionID == sessionID) &&
			(h.task.Status == StatusDone || h.task.Status == StatusFailed || h.task.Status == StatusCanceled) {
			continue
		}
		next = append(next, h)
	}
	m.tasks = next
	snap := m.snapshotLocked(sessionID)
	m.mu.Unlock()
	m.emit(true)
	return snap
}

// EnqueueUploads expands local files or folders recursively and starts uploads.
func (m *TransferManager) EnqueueUploads(sessionID string, localPaths []string, remoteDir string) ([]TransferTask, error) {
	remoteDir = cleanRemotePath(remoteDir)
	type uploadPair struct {
		local  string
		remote string
		size   int64
	}
	var pairs []uploadPair
	var dirsToCreate []string

	for _, lp := range localPaths {
		info, err := os.Stat(lp)
		if err != nil {
			return nil, fmt.Errorf("访问本地路径失败 (%s): %w", lp, err)
		}
		baseName := filepath.Base(lp)
		if !info.IsDir() {
			pairs = append(pairs, uploadPair{
				local:  lp,
				remote: path.Join(remoteDir, baseName),
				size:   info.Size(),
			})
			continue
		}

		rootRemote := path.Join(remoteDir, baseName)
		dirsToCreate = append(dirsToCreate, rootRemote)
		err = filepath.WalkDir(lp, func(cur string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			rel, relErr := filepath.Rel(lp, cur)
			if relErr != nil {
				return relErr
			}
			relSlash := filepath.ToSlash(rel)
			if relSlash == "." {
				return nil
			}
			targetRemote := path.Join(rootRemote, relSlash)
			if d.IsDir() {
				dirsToCreate = append(dirsToCreate, targetRemote)
				return nil
			}
			fi, sErr := d.Info()
			if sErr != nil {
				return sErr
			}
			pairs = append(pairs, uploadPair{
				local:  cur,
				remote: targetRemote,
				size:   fi.Size(),
			})
			return nil
		})
		if err != nil {
			return nil, fmt.Errorf("扫描本地目录失败 (%s): %w", lp, err)
		}
	}

	// Ensure remote directories exist when folders (including empty ones) were dropped.
	if len(dirsToCreate) > 0 {
		client, err := m.provider.GetBrowseSFTP(sessionID)
		if err != nil {
			return nil, err
		}
		for _, d := range dirsToCreate {
			if mkErr := client.MkdirAll(d); mkErr != nil {
				return nil, fmt.Errorf("创建远端目录失败 (%s): %w", d, mkErr)
			}
		}
	}

	created := make([]TransferTask, 0, len(pairs))
	for _, p := range pairs {
		ctx, cancel := context.WithCancel(context.Background())
		handle := &taskHandle{
			task: TransferTask{
				ID:          uuid.NewString(),
				SessionID:   sessionID,
				Direction:   "upload",
				LocalPath:   p.local,
				RemotePath:  p.remote,
				FileName:    path.Base(p.remote),
				TotalBytes:  p.size,
				Status:      StatusQueued,
				CreatedAtMs: time.Now().UnixMilli(),
			},
			cancel: cancel,
		}
		m.mu.Lock()
		m.tasks = append([]*taskHandle{handle}, m.tasks...)
		m.mu.Unlock()
		created = append(created, handle.task)
		go m.runUpload(ctx, handle)
	}

	m.emit(true)
	return created, nil
}

// EnqueueDownload queues a remote file download to localPath.
func (m *TransferManager) EnqueueDownload(sessionID, remotePath, localPath string) (TransferTask, error) {
	cleanRemote := cleanRemotePath(remotePath)
	c, err := m.provider.GetBrowseSFTP(sessionID)
	if err != nil {
		return TransferTask{}, err
	}
	info, err := c.Stat(cleanRemote)
	if err != nil {
		return TransferTask{}, fmt.Errorf("读取远端文件失败 (%s): %w", cleanRemote, err)
	}
	if info.IsDir() {
		return TransferTask{}, errors.New("暂不支持单个文件对话框直接下载目录，请进入目录选择文件")
	}

	ctx, cancel := context.WithCancel(context.Background())
	handle := &taskHandle{
		task: TransferTask{
			ID:          uuid.NewString(),
			SessionID:   sessionID,
			Direction:   "download",
			LocalPath:   localPath,
			RemotePath:  cleanRemote,
			FileName:    path.Base(cleanRemote),
			TotalBytes:  info.Size(),
			Status:      StatusQueued,
			CreatedAtMs: time.Now().UnixMilli(),
		},
		cancel: cancel,
	}

	m.mu.Lock()
	m.tasks = append([]*taskHandle{handle}, m.tasks...)
	m.mu.Unlock()
	m.emit(true)

	go m.runDownload(ctx, handle)
	return handle.task, nil
}

func (m *TransferManager) runUpload(ctx context.Context, h *taskHandle) {
	m.setStatus(h, StatusRunning, "")

	client, err := m.provider.NewTransferSFTP(h.task.SessionID)
	if err != nil {
		m.finishWithError(h, ctx, err)
		return
	}
	defer client.Close()

	if err := client.MkdirAll(path.Dir(h.task.RemotePath)); err != nil {
		m.finishWithError(h, ctx, fmt.Errorf("创建目标目录失败: %w", err))
		return
	}

	src, err := os.Open(h.task.LocalPath)
	if err != nil {
		m.finishWithError(h, ctx, fmt.Errorf("打开本地文件失败: %w", err))
		return
	}
	defer src.Close()

	tmpRemote := h.task.RemotePath + ".openshell-" + uuid.NewString()[:8] + ".part"
	dst, err := client.Create(tmpRemote)
	if err != nil {
		m.finishWithError(h, ctx, fmt.Errorf("创建远端临时文件失败: %w", err))
		return
	}
	cleanupRemote := true
	defer func() {
		if cleanupRemote {
			_ = client.Remove(tmpRemote)
		}
	}()

	if err := m.copyWithProgress(ctx, h, dst, src); err != nil {
		_ = dst.Close()
		m.finishWithError(h, ctx, err)
		return
	}
	if err := dst.Close(); err != nil {
		m.finishWithError(h, ctx, err)
		return
	}

	if err := client.PosixRename(tmpRemote, h.task.RemotePath); err != nil {
		_ = client.Remove(h.task.RemotePath)
		if rErr := client.Rename(tmpRemote, h.task.RemotePath); rErr != nil {
			m.finishWithError(h, ctx, fmt.Errorf("提交远端文件失败: %w", rErr))
			return
		}
	}
	cleanupRemote = false
	m.setDone(h)
}

func (m *TransferManager) runDownload(ctx context.Context, h *taskHandle) {
	m.setStatus(h, StatusRunning, "")

	client, err := m.provider.NewTransferSFTP(h.task.SessionID)
	if err != nil {
		m.finishWithError(h, ctx, err)
		return
	}
	defer client.Close()

	src, err := client.Open(h.task.RemotePath)
	if err != nil {
		m.finishWithError(h, ctx, fmt.Errorf("打开远端文件失败: %w", err))
		return
	}
	defer src.Close()

	localDir := filepath.Dir(h.task.LocalPath)
	if err := os.MkdirAll(localDir, 0o755); err != nil {
		m.finishWithError(h, ctx, fmt.Errorf("创建本地目录失败: %w", err))
		return
	}

	tmpLocal := h.task.LocalPath + ".openshell-" + uuid.NewString()[:8] + ".part"
	dst, err := os.OpenFile(tmpLocal, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		m.finishWithError(h, ctx, fmt.Errorf("创建本地临时文件失败: %w", err))
		return
	}
	cleanupLocal := true
	defer func() {
		if cleanupLocal {
			_ = os.Remove(tmpLocal)
		}
	}()

	if err := m.copyWithProgress(ctx, h, dst, src); err != nil {
		_ = dst.Close()
		m.finishWithError(h, ctx, err)
		return
	}
	if err := dst.Sync(); err != nil {
		_ = dst.Close()
		m.finishWithError(h, ctx, err)
		return
	}
	if err := dst.Close(); err != nil {
		m.finishWithError(h, ctx, err)
		return
	}

	if err := os.Rename(tmpLocal, h.task.LocalPath); err != nil {
		m.finishWithError(h, ctx, fmt.Errorf("保存本地文件失败: %w", err))
		return
	}
	cleanupLocal = false
	m.setDone(h)
}

func (m *TransferManager) copyWithProgress(ctx context.Context, h *taskHandle, dst io.Writer, src io.Reader) error {
	buf := make([]byte, 64*1024)
	var copied int64
	lastTick := time.Now()
	var windowBytes int64

	for {
		select {
		case <-ctx.Done():
			return context.Canceled
		default:
		}

		n, rErr := src.Read(buf)
		if n > 0 {
			written := 0
			for written < n {
				w, wErr := dst.Write(buf[written:n])
				written += w
				if wErr != nil {
					return wErr
				}
			}
			copied += int64(n)
			windowBytes += int64(n)

			now := time.Now()
			elapsed := now.Sub(lastTick).Seconds()
			var speed int64
			if elapsed >= 0.25 {
				speed = int64(float64(windowBytes) / elapsed)
				lastTick = now
				windowBytes = 0
			}

			m.mu.Lock()
			h.task.TransferredBytes = copied
			if speed > 0 {
				h.task.SpeedBytesPerSec = speed
			}
			m.mu.Unlock()
			m.emit(false)
		}
		if rErr != nil {
			if errors.Is(rErr, io.EOF) {
				break
			}
			return rErr
		}
	}
	return nil
}

func (m *TransferManager) setStatus(h *taskHandle, status TransferStatus, errMsg string) {
	m.mu.Lock()
	if h.task.Status != StatusCanceled {
		h.task.Status = status
		h.task.Error = errMsg
	}
	m.mu.Unlock()
	m.emit(true)
}

func (m *TransferManager) setDone(h *taskHandle) {
	m.mu.Lock()
	if h.task.Status != StatusCanceled {
		h.task.Status = StatusDone
		h.task.TransferredBytes = h.task.TotalBytes
		h.task.SpeedBytesPerSec = 0
	}
	m.mu.Unlock()
	m.emit(true)
}

func (m *TransferManager) finishWithError(h *taskHandle, ctx context.Context, err error) {
	m.mu.Lock()
	if errors.Is(err, context.Canceled) || ctx.Err() != nil || h.task.Status == StatusCanceled {
		h.task.Status = StatusCanceled
		h.task.Error = ""
	} else {
		h.task.Status = StatusFailed
		h.task.Error = strings.TrimSpace(err.Error())
	}
	h.task.SpeedBytesPerSec = 0
	m.mu.Unlock()
	m.emit(true)
}

func (m *TransferManager) emit(force bool) {
	if m.onUpdate == nil {
		return
	}

	m.notifyMu.Lock()
	now := time.Now()
	if !force && now.Sub(m.lastPush) < 150*time.Millisecond {
		if !m.pushWait {
			m.pushWait = true
			time.AfterFunc(160*time.Millisecond, func() {
				m.notifyMu.Lock()
				m.pushWait = false
				m.lastPush = time.Now()
				m.notifyMu.Unlock()
				m.mu.Lock()
				snap := m.snapshotLocked("")
				m.mu.Unlock()
				m.onUpdate(snap)
			})
		}
		m.notifyMu.Unlock()
		return
	}
	m.lastPush = now
	m.notifyMu.Unlock()

	m.mu.Lock()
	snap := m.snapshotLocked("")
	m.mu.Unlock()
	m.onUpdate(snap)
}
