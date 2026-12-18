package config

import (
	"os"
	"path/filepath"
	"strings"
)

const EnvConfigDir = "OPENSHELL_CONFIG_DIR"

// ConfigDir returns the directory storing OpenShell hosts, known_hosts, and preferences.
// It honors OPENSHELL_CONFIG_DIR and falls back to %USERPROFILE%\.openshell (~/.openshell),
// staying compatible with OpenShell v1 configurations.
func ConfigDir() string {
	if override := strings.TrimSpace(os.Getenv(EnvConfigDir)); override != "" {
		return override
	}
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return ".openshell"
	}
	return filepath.Join(home, ".openshell")
}

// HostsFilePath returns the path to hosts.json.
func HostsFilePath() string {
	return filepath.Join(ConfigDir(), "hosts.json")
}

// KnownHostsFilePath returns the path to known_hosts.
func KnownHostsFilePath() string {
	return filepath.Join(ConfigDir(), "known_hosts")
}

// PreferencesFilePath returns the path to v2-preferences.json.
func PreferencesFilePath() string {
	return filepath.Join(ConfigDir(), "v2-preferences.json")
}

// SnippetsFilePath returns the path to snippets.json.
func SnippetsFilePath() string {
	return filepath.Join(ConfigDir(), "snippets.json")
}
