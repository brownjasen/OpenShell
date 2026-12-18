package sftp

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"path"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	pkgsftp "github.com/pkg/sftp"
)

// ClientProvider abstracts obtaining browse or dedicated transfer SFTP clients.
type ClientProvider interface {
	GetBrowseSFTP(sessionID string) (*pkgsftp.Client, error)
	NewTransferSFTP(sessionID string) (*pkgsftp.Client, error)
}

// FileEntry represents a remote file or directory in SFTP listings.
type FileEntry struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	IsDir   bool   `json:"isDir"`
	Size    int64  `json:"size"`
	Mode    string `json:"mode"`
	ModTime int64  `json:"modTime"` // Unix milliseconds
}

// Service handles SFTP directory browsing, file operations, and safe text editing.
type Service struct {
	provider ClientProvider
}

func NewService(provider ClientProvider) *Service {
	return &Service{provider: provider}
}

func (s *Service) HomeDir(sessionID string) (string, error) {
	c, err := s.provider.GetBrowseSFTP(sessionID)
	if err != nil {
		return "", err
	}
	wd, err := c.Getwd()
	if err != nil {
		return "/", nil
	}
	if wd == "" {
		return "/", nil
	}
	return wd, nil
}

func (s *Service) ListDir(sessionID, dirPath string) ([]FileEntry, error) {
	c, err := s.provider.GetBrowseSFTP(sessionID)
	if err != nil {
		return nil, err
	}
	cleanDir := cleanRemotePath(dirPath)
	infos, err := c.ReadDir(cleanDir)
	if err != nil {
		return nil, fmt.Errorf("读取目录失败 (%s): %w", cleanDir, err)
	}

	entries := make([]FileEntry, 0, len(infos))
	for _, info := range infos {
		name := info.Name()
		if name == "." || name == ".." {
			continue
		}
		isDir := info.IsDir()
		fullPath := path.Join(cleanDir, name)
		if !isDir && info.Mode()&0o170000 == 0o120000 { // symlink: check target type best-effort
			if st, statErr := c.Stat(fullPath); statErr == nil && st.IsDir() {
				isDir = true
			}
		}
		entries = append(entries, FileEntry{
			Name:    name,
			Path:    fullPath,
			IsDir:   isDir,
			Size:    info.Size(),
			Mode:    info.Mode().String(),
			ModTime: info.ModTime().UnixMilli(),
		})
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].IsDir != entries[j].IsDir {
			return entries[i].IsDir
		}
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})
	return entries, nil
}

func (s *Service) Mkdir(sessionID, remotePath string) error {
	c, err := s.provider.GetBrowseSFTP(sessionID)
	if err != nil {
		return err
	}
	clean := cleanRemotePath(remotePath)
	if err := c.MkdirAll(clean); err != nil {
		return fmt.Errorf("创建目录失败 (%s): %w", clean, err)
	}
	return nil
}

func (s *Service) Rename(sessionID, oldPath, newPath string) error {
	c, err := s.provider.GetBrowseSFTP(sessionID)
	if err != nil {
		return err
	}
	oldClean := cleanRemotePath(oldPath)
	newClean := cleanRemotePath(newPath)
	if oldClean == newClean {
		return nil
	}
	if err := c.PosixRename(oldClean, newClean); err != nil {
		if rErr := c.Rename(oldClean, newClean); rErr != nil {
			return fmt.Errorf("重命名失败: %w", rErr)
		}
	}
	return nil
}

func (s *Service) Delete(sessionID string, paths []string) error {
	c, err := s.provider.GetBrowseSFTP(sessionID)
	if err != nil {
		return err
	}
	for _, raw := range paths {
		clean := cleanRemotePath(raw)
		if clean == "/" || clean == "" {
			return errors.New("禁止删除根目录")
		}
		if err := deleteRecursive(c, clean); err != nil {
			return err
		}
	}
	return nil
}

func deleteRecursive(c *pkgsftp.Client, target string) error {
	info, err := c.Lstat(target)
	if err != nil {
		return fmt.Errorf("读取属性失败 (%s): %w", target, err)
	}
	if info.IsDir() {
		children, err := c.ReadDir(target)
		if err != nil {
			return fmt.Errorf("读取子目录失败 (%s): %w", target, err)
		}
		for _, child := range children {
			name := child.Name()
			if name == "." || name == ".." {
				continue
			}
			if err := deleteRecursive(c, path.Join(target, name)); err != nil {
				return err
			}
		}
		if err := c.RemoveDirectory(target); err != nil {
			return fmt.Errorf("删除目录失败 (%s): %w", target, err)
		}
		return nil
	}
	if err := c.Remove(target); err != nil {
		return fmt.Errorf("删除文件失败 (%s): %w", target, err)
	}
	return nil
}

// ReadTextFile reads a remote UTF-8 text file up to maxBytes (default 2MB).
func (s *Service) ReadTextFile(sessionID, remotePath string, maxBytes int64) (string, error) {
	if maxBytes <= 0 {
		maxBytes = 2 * 1024 * 1024
	}
	c, err := s.provider.GetBrowseSFTP(sessionID)
	if err != nil {
		return "", err
	}
	clean := cleanRemotePath(remotePath)
	info, err := c.Stat(clean)
	if err != nil {
		return "", fmt.Errorf("读取文件信息失败: %w", err)
	}
	if info.IsDir() {
		return "", errors.New("不能把目录作为文本文件打开")
	}
	if info.Size() > maxBytes {
		return "", fmt.Errorf("文件过大 (%d 字节)，在线编辑上限为 %d 字节", info.Size(), maxBytes)
	}

	f, err := c.Open(clean)
	if err != nil {
		return "", fmt.Errorf("打开远端文件失败: %w", err)
	}
	defer f.Close()

	data, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
	if err != nil {
		return "", fmt.Errorf("读取远端文件失败: %w", err)
	}
	if int64(len(data)) > maxBytes {
		return "", fmt.Errorf("文件超过在线编辑大小限制 (%d 字节)", maxBytes)
	}
	sample := data
	if len(sample) > 8192 {
		sample = sample[:8192]
	}
	if bytes.IndexByte(sample, 0) >= 0 || !utf8.Valid(data) {
		return "", errors.New("检测到二进制或非 UTF-8 内容，暂不支持在线文本编辑")
	}
	return string(data), nil
}

// WriteTextFile writes content via a temporary file in the same directory then replaces target.
func (s *Service) WriteTextFile(sessionID, remotePath, content string) error {
	c, err := s.provider.GetBrowseSFTP(sessionID)
	if err != nil {
		return err
	}
	clean := cleanRemotePath(remotePath)
	dir := path.Dir(clean)
	tmpPath := path.Join(dir, ".openshell-edit-"+uuid.NewString()+".tmp")

	f, err := c.Create(tmpPath)
	if err != nil {
		return fmt.Errorf("创建远端临时文件失败: %w", err)
	}
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = c.Remove(tmpPath)
		}
	}()

	if _, err := io.WriteString(f, content); err != nil {
		_ = f.Close()
		return fmt.Errorf("写入远端临时文件失败: %w", err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("关闭远端临时文件失败: %w", err)
	}

	if err := c.PosixRename(tmpPath, clean); err != nil {
		// Fallback for servers without posix-rename@openssh.com
		_ = c.Remove(clean)
		if rErr := c.Rename(tmpPath, clean); rErr != nil {
			return fmt.Errorf("替换目标文件失败: %w", rErr)
		}
	}
	cleanupTmp = false
	return nil
}

func cleanRemotePath(p string) string {
	trimmed := strings.TrimSpace(strings.ReplaceAll(p, "\\", "/"))
	if trimmed == "" {
		return "/"
	}
	cleaned := path.Clean(trimmed)
	if !strings.HasPrefix(cleaned, "/") {
		cleaned = "/" + cleaned
	}
	return cleaned
}
