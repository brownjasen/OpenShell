package storage

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/brownjasen/openshell/internal/config"
	"github.com/google/uuid"
)

// HostConfig mirrors the OpenShell v1 HostConfig.java JSON schema so existing
// %USERPROFILE%\.openshell\hosts.json files load seamlessly without migration.
type HostConfig struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Group         string `json:"group"`
	Host          string `json:"host"`
	Port          int    `json:"port"`
	Username      string `json:"username"`
	AuthType      string `json:"authType"` // "PASSWORD" or "KEY"
	Password      string `json:"password,omitempty"`
	KeyPath       string `json:"keyPath,omitempty"`
	KeyPassphrase string `json:"keyPassphrase,omitempty"`
	Charset       string `json:"charset"`
	Remarks       string `json:"remarks,omitempty"`
	LastConnected int64  `json:"lastConnected"`
}

func (h *HostConfig) normalize() {
	if strings.TrimSpace(h.ID) == "" {
		h.ID = uuid.NewString()
	}
	h.Host = strings.TrimSpace(h.Host)
	if strings.TrimSpace(h.Name) == "" {
		h.Name = h.Host
	}
	if strings.TrimSpace(h.Group) == "" {
		h.Group = "默认分组"
	}
	if h.Port <= 0 || h.Port > 65535 {
		h.Port = 22
	}
	if strings.TrimSpace(h.Username) == "" {
		h.Username = "root"
	}
	authUpper := strings.ToUpper(strings.TrimSpace(h.AuthType))
	if authUpper != "KEY" {
		authUpper = "PASSWORD"
	}
	h.AuthType = authUpper
	if strings.TrimSpace(h.Charset) == "" {
		h.Charset = "UTF-8"
	}
}

// HostStore manages host configurations with atomic persistence and corruption protection.
type HostStore struct {
	mu   sync.Mutex
	path string
}

func NewHostStore(path string) *HostStore {
	if strings.TrimSpace(path) == "" {
		path = config.HostsFilePath()
	}
	return &HostStore{path: path}
}

func (s *HostStore) Load() ([]HostConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadLocked()
}

func (s *HostStore) loadLocked() ([]HostConfig, error) {
	data, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []HostConfig{}, nil
		}
		return nil, fmt.Errorf("read hosts file %s: %w", s.path, err)
	}
	return parseHostsJSON(data, s.path)
}

func parseHostsJSON(data []byte, source string) ([]HostConfig, error) {
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "" {
		return nil, fmt.Errorf("hosts file %s is empty or corrupted", source)
	}
	var raw []json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, fmt.Errorf("parse hosts JSON (%s): %w", source, err)
	}
	result := make([]HostConfig, 0, len(raw))
	for i, item := range raw {
		if strings.TrimSpace(string(item)) == "null" {
			return nil, fmt.Errorf("hosts JSON (%s) contains null entry at index %d", source, i)
		}
		var cfg HostConfig
		if err := json.Unmarshal(item, &cfg); err != nil {
			return nil, fmt.Errorf("parse host item %d (%s): %w", i, source, err)
		}
		cfg.normalize()
		result = append(result, cfg)
	}
	return result, nil
}

func (s *HostStore) SaveAll(hosts []HostConfig) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.saveAllLocked(hosts)
}

func (s *HostStore) saveAllLocked(hosts []HostConfig) error {
	// Guard against overwriting an existing corrupted hosts.json file.
	if _, err := os.Stat(s.path); err == nil {
		if _, parseErr := s.loadLocked(); parseErr != nil {
			return fmt.Errorf("refusing to overwrite unreadable hosts file: %w", parseErr)
		}
	}

	normalized := make([]HostConfig, len(hosts))
	for i := range hosts {
		normalized[i] = hosts[i]
		normalized[i].normalize()
	}

	encoded, err := json.MarshalIndent(normalized, "", "  ")
	if err != nil {
		return fmt.Errorf("encode hosts JSON: %w", err)
	}
	encoded = append(encoded, '\n')
	return writeFileAtomically(s.path, encoded)
}

func (s *HostStore) Upsert(cfg HostConfig) (HostConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	cfg.normalize()
	if cfg.Host == "" {
		return HostConfig{}, errors.New("主机地址不能为空")
	}

	hosts, err := s.loadLocked()
	if err != nil {
		return HostConfig{}, err
	}

	updated := false
	for i := range hosts {
		if hosts[i].ID == cfg.ID {
			hosts[i] = cfg
			updated = true
			break
		}
	}
	if !updated {
		hosts = append(hosts, cfg)
	}
	if err := s.saveAllLocked(hosts); err != nil {
		return HostConfig{}, err
	}
	return cfg, nil
}

func (s *HostStore) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	hosts, err := s.loadLocked()
	if err != nil {
		return err
	}
	filtered := make([]HostConfig, 0, len(hosts))
	for _, h := range hosts {
		if h.ID != id {
			filtered = append(filtered, h)
		}
	}
	return s.saveAllLocked(filtered)
}

func (s *HostStore) TouchLastConnected(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	hosts, err := s.loadLocked()
	if err != nil {
		return err
	}
	now := time.Now().UnixMilli()
	changed := false
	for i := range hosts {
		if hosts[i].ID == id {
			hosts[i].LastConnected = now
			changed = true
			break
		}
	}
	if !changed {
		return nil
	}
	return s.saveAllLocked(hosts)
}

func (s *HostStore) ImportFile(importPath string) ([]HostConfig, error) {
	data, err := os.ReadFile(importPath)
	if err != nil {
		return nil, fmt.Errorf("read import file: %w", err)
	}
	imported, err := parseHostsJSON(data, importPath)
	if err != nil {
		return nil, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	existing, err := s.loadLocked()
	if err != nil {
		return nil, err
	}
	byID := make(map[string]int, len(existing))
	for i, h := range existing {
		byID[h.ID] = i
	}
	for _, h := range imported {
		if idx, ok := byID[h.ID]; ok {
			existing[idx] = h
		} else {
			byID[h.ID] = len(existing)
			existing = append(existing, h)
		}
	}
	if err := s.saveAllLocked(existing); err != nil {
		return nil, err
	}
	return existing, nil
}

func (s *HostStore) ExportFile(exportPath string) error {
	hosts, err := s.Load()
	if err != nil {
		return err
	}
	encoded, err := json.MarshalIndent(hosts, "", "  ")
	if err != nil {
		return fmt.Errorf("encode export JSON: %w", err)
	}
	encoded = append(encoded, '\n')
	return writeFileAtomically(exportPath, encoded)
}
