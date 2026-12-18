package storage

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"

	"github.com/brownjasen/openshell/internal/config"
	"github.com/google/uuid"
)

type Preferences struct {
	Theme              string `json:"theme"` // "dark" | "light"
	TerminalFontSize   int    `json:"terminalFontSize"`
	TerminalFontFamily string `json:"terminalFontFamily"`
	CopyOnSelect       bool   `json:"copyOnSelect"`
	RightClickPaste    bool   `json:"rightClickPaste"`
	SidebarWidth       int    `json:"sidebarWidth"`
	BottomPanelHeight  int    `json:"bottomPanelHeight"`
	ShowMonitor        bool   `json:"showMonitor"`
	ShowHiddenFiles    bool   `json:"showHiddenFiles"`
}

func DefaultPreferences() Preferences {
	return Preferences{
		Theme:              "dark",
		TerminalFontSize:   14,
		TerminalFontFamily: "'JetBrains Mono', 'Cascadia Mono', 'Consolas', 'Microsoft YaHei UI', monospace",
		CopyOnSelect:       false,
		RightClickPaste:    true,
		SidebarWidth:       256,
		BottomPanelHeight:  270,
		ShowMonitor:        true,
		ShowHiddenFiles:    false,
	}
}

func (p *Preferences) normalize() {
	if p.Theme != "light" {
		p.Theme = "dark"
	}
	if p.TerminalFontSize < 10 || p.TerminalFontSize > 28 {
		p.TerminalFontSize = 14
	}
	if strings.TrimSpace(p.TerminalFontFamily) == "" {
		p.TerminalFontFamily = DefaultPreferences().TerminalFontFamily
	}
	if p.SidebarWidth < 180 || p.SidebarWidth > 520 {
		p.SidebarWidth = 256
	}
	if p.BottomPanelHeight < 160 || p.BottomPanelHeight > 600 {
		p.BottomPanelHeight = 270
	}
}

type PreferencesStore struct {
	mu   sync.Mutex
	path string
}

func NewPreferencesStore(path string) *PreferencesStore {
	if strings.TrimSpace(path) == "" {
		path = config.PreferencesFilePath()
	}
	return &PreferencesStore{path: path}
}

func (s *PreferencesStore) Load() (Preferences, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	data, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return DefaultPreferences(), nil
		}
		return DefaultPreferences(), fmt.Errorf("read preferences: %w", err)
	}
	prefs := DefaultPreferences()
	if err := json.Unmarshal(data, &prefs); err != nil {
		return DefaultPreferences(), fmt.Errorf("parse preferences JSON: %w", err)
	}
	prefs.normalize()
	return prefs, nil
}

func (s *PreferencesStore) Save(prefs Preferences) (Preferences, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	prefs.normalize()
	encoded, err := json.MarshalIndent(prefs, "", "  ")
	if err != nil {
		return prefs, fmt.Errorf("encode preferences: %w", err)
	}
	encoded = append(encoded, '\n')
	if err := writeFileAtomically(s.path, encoded); err != nil {
		return prefs, err
	}
	return prefs, nil
}

type Snippet struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Group    string `json:"group"`
	Command  string `json:"command"`
	AutoSend bool   `json:"autoSend"`
}

func defaultSnippets() []Snippet {
	return []Snippet{
		{ID: "builtin-sysinfo", Name: "系统负载与内存", Group: "系统排查", Command: "uname -a && uptime && free -h", AutoSend: true},
		{ID: "builtin-disk", Name: "磁盘与目录占用", Group: "系统排查", Command: "df -hT", AutoSend: true},
		{ID: "builtin-ports", Name: "监听端口一览", Group: "网络", Command: "ss -tulnp", AutoSend: true},
		{ID: "builtin-top-proc", Name: "CPU 占用前 15 进程", Group: "进程", Command: "ps -eo pid,ppid,user,%cpu,%mem,comm --sort=-%cpu | head -n 16", AutoSend: true},
		{ID: "builtin-docker", Name: "Docker 容器状态", Group: "容器", Command: "docker ps --format 'table {{.Names}}\\t{{.Status}}\\t{{.Ports}}'", AutoSend: true},
		{ID: "builtin-journal", Name: "最近 100 行系统日志", Group: "日志", Command: "journalctl -n 100 --no-pager", AutoSend: false},
	}
}

type SnippetStore struct {
	mu   sync.Mutex
	path string
}

func NewSnippetStore(path string) *SnippetStore {
	if strings.TrimSpace(path) == "" {
		path = config.SnippetsFilePath()
	}
	return &SnippetStore{path: path}
}

func (s *SnippetStore) Load() ([]Snippet, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadLocked()
}

func (s *SnippetStore) loadLocked() ([]Snippet, error) {
	data, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			defaults := defaultSnippets()
			if encoded, mErr := json.MarshalIndent(defaults, "", "  "); mErr == nil {
				_ = writeFileAtomically(s.path, append(encoded, '\n'))
			}
			return defaults, nil
		}
		return nil, fmt.Errorf("read snippets: %w", err)
	}
	var list []Snippet
	if err := json.Unmarshal(data, &list); err != nil {
		return nil, fmt.Errorf("parse snippets JSON: %w", err)
	}
	for i := range list {
		if strings.TrimSpace(list[i].ID) == "" {
			list[i].ID = uuid.NewString()
		}
		if strings.TrimSpace(list[i].Group) == "" {
			list[i].Group = "常用"
		}
	}
	return list, nil
}

func (s *SnippetStore) Upsert(item Snippet) ([]Snippet, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if strings.TrimSpace(item.ID) == "" {
		item.ID = uuid.NewString()
	}
	if strings.TrimSpace(item.Group) == "" {
		item.Group = "常用"
	}
	if strings.TrimSpace(item.Name) == "" {
		return nil, errors.New("命令名称不能为空")
	}
	if strings.TrimSpace(item.Command) == "" {
		return nil, errors.New("命令内容不能为空")
	}

	list, err := s.loadLocked()
	if err != nil {
		return nil, err
	}
	replaced := false
	for i := range list {
		if list[i].ID == item.ID {
			list[i] = item
			replaced = true
			break
		}
	}
	if !replaced {
		list = append(list, item)
	}
	encoded, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return nil, err
	}
	if err := writeFileAtomically(s.path, append(encoded, '\n')); err != nil {
		return nil, err
	}
	return list, nil
}

func (s *SnippetStore) Delete(id string) ([]Snippet, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	list, err := s.loadLocked()
	if err != nil {
		return nil, err
	}
	next := make([]Snippet, 0, len(list))
	for _, sItem := range list {
		if sItem.ID != id {
			next = append(next, sItem)
		}
	}
	encoded, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return nil, err
	}
	if err := writeFileAtomically(s.path, append(encoded, '\n')); err != nil {
		return nil, err
	}
	return next, nil
}
