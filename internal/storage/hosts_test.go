package storage

import (
	"os"
	"path/filepath"
	"testing"
)

func TestHostStoreReadsV1SchemaAndProtectsCorruptFile(t *testing.T) {
	dir := t.TempDir()
	hostsFile := filepath.Join(dir, "hosts.json")

	// Exact schema exported by OpenShell v1 Java HostStorage
	v1JSON := `[
  {
    "id": "abc-123",
    "name": "Prod Web",
    "group": "生产环境",
    "host": "192.168.10.50",
    "port": 2222,
    "username": "deploy",
    "authType": "KEY",
    "password": "",
    "keyPath": "~/.ssh/id_ed25519",
    "keyPassphrase": "",
    "charset": "UTF-8",
    "remarks": "主站节点",
    "lastConnected": 1700000000000
  }
]`
	if err := os.WriteFile(hostsFile, []byte(v1JSON), 0o600); err != nil {
		t.Fatalf("write v1 hosts.json: %v", err)
	}

	store := NewHostStore(hostsFile)
	hosts, err := store.Load()
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	if len(hosts) != 1 {
		t.Fatalf("len(hosts) = %d, want 1", len(hosts))
	}
	if hosts[0].ID != "abc-123" || hosts[0].Port != 2222 || hosts[0].AuthType != "KEY" || hosts[0].Group != "生产环境" {
		t.Fatalf("unexpected parsed host: %+v", hosts[0])
	}

	// Upsert another host
	saved, err := store.Upsert(HostConfig{
		Host:     "10.0.0.8",
		Username: "root",
		Password: "secret",
	})
	if err != nil {
		t.Fatalf("Upsert() error = %v", err)
	}
	if saved.ID == "" || saved.Port != 22 || saved.Group != "默认分组" || saved.Name != "10.0.0.8" {
		t.Fatalf("unexpected normalized host: %+v", saved)
	}

	// TouchLastConnected
	if err := store.TouchLastConnected(saved.ID); err != nil {
		t.Fatalf("TouchLastConnected() error = %v", err)
	}
	reloaded, err := store.Load()
	if err != nil {
		t.Fatalf("reload error = %v", err)
	}
	if len(reloaded) != 2 || reloaded[1].LastConnected == 0 {
		t.Fatalf("expected 2 hosts with updated LastConnected, got %+v", reloaded)
	}

	// Corrupt file protection: SaveAll / Upsert must refuse to overwrite
	corruptData := []byte("{broken json")
	if err := os.WriteFile(hostsFile, corruptData, 0o600); err != nil {
		t.Fatalf("write corrupt file: %v", err)
	}
	if err := store.SaveAll([]HostConfig{{Host: "1.1.1.1"}}); err == nil {
		t.Fatal("expected SaveAll() to fail when existing hosts.json is corrupted")
	}
	after, _ := os.ReadFile(hostsFile)
	if string(after) != string(corruptData) {
		t.Fatalf("corrupted hosts.json was overwritten: %q", string(after))
	}
}
