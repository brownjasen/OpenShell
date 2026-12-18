package ssh

import (
	"bufio"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// ErrHostKeyMismatch is returned when a known host presents a different public key.
var ErrHostKeyMismatch = errors.New("host key mismatch")

// HostKeyPrompt contains details presented to the user when an unknown host connects.
type HostKeyPrompt struct {
	RequestID   string `json:"requestId"`
	Host        string `json:"host"`
	Algorithm   string `json:"algorithm"`
	Fingerprint string `json:"fingerprint"`
}

// HostKeyPromptFn asks the caller/UI whether to trust and persist an unknown host key.
type HostKeyPromptFn func(host, algorithm, fingerprint string) (bool, error)

// KnownHostsVerifier verifies SSH host keys against an OpenSSH known_hosts file.
type KnownHostsVerifier struct {
	mu     sync.Mutex
	path   string
	prompt HostKeyPromptFn
}

func NewKnownHostsVerifier(path string, prompt HostKeyPromptFn) (*KnownHostsVerifier, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("known_hosts path is required")
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("create known_hosts directory: %w", err)
	}
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		f, cErr := os.OpenFile(path, os.O_CREATE|os.O_WRONLY, 0o600)
		if cErr != nil {
			return nil, fmt.Errorf("create known_hosts file: %w", cErr)
		}
		_ = f.Close()
	}
	return &KnownHostsVerifier{
		path:   path,
		prompt: prompt,
	}, nil
}

// FingerprintSHA256 returns the OpenSSH-style SHA256:<base64> fingerprint.
func FingerprintSHA256(key ssh.PublicKey) string {
	sum := sha256.Sum256(key.Marshal())
	return "SHA256:" + base64.RawStdEncoding.EncodeToString(sum[:])
}

// PreferredHostKeyAlgorithms inspects known_hosts for recorded host key types
// matching hostname so SSH negotiation prefers algorithms already recorded
// (e.g., ssh-rsa / ecdsa recorded by OpenShell v1 or OpenSSH) before unknown types.
func (v *KnownHostsVerifier) PreferredHostKeyAlgorithms(hostname string) []string {
	v.mu.Lock()
	data, err := os.ReadFile(v.path)
	v.mu.Unlock()
	if err != nil || len(data) == 0 {
		return nil
	}

	target := knownhosts.Normalize(hostname)
	seen := make(map[string]struct{})
	var algos []string
	addAlgo := func(a string) {
		if _, ok := seen[a]; !ok {
			seen[a] = struct{}{}
			algos = append(algos, a)
		}
	}

	rest := data
	for len(rest) > 0 {
		_, hosts, pubKey, _, next, parseErr := ssh.ParseKnownHosts(rest)
		if parseErr != nil {
			// Skip malformed/unrecognized line and advance to next newline.
			idx := strings.IndexByte(string(rest), '\n')
			if idx < 0 {
				break
			}
			rest = rest[idx+1:]
			continue
		}
		rest = next

		matched := false
		for _, h := range hosts {
			if h == target {
				matched = true
				break
			}
		}
		if !matched || pubKey == nil {
			continue
		}

		kt := pubKey.Type()
		if kt == ssh.KeyAlgoRSA {
			addAlgo(ssh.KeyAlgoRSASHA512)
			addAlgo(ssh.KeyAlgoRSASHA256)
			addAlgo(ssh.KeyAlgoRSA)
		} else {
			addAlgo(kt)
		}
	}
	return algos
}

// HostKeyCallback returns an ssh.HostKeyCallback suitable for ssh.ClientConfig.
func (v *KnownHostsVerifier) HostKeyCallback() ssh.HostKeyCallback {
	return func(hostname string, remote net.Addr, key ssh.PublicKey) error {
		v.mu.Lock()
		cb, err := knownhosts.New(v.path)
		v.mu.Unlock()
		if err != nil {
			return fmt.Errorf("load known_hosts (%s): %w", v.path, err)
		}

		err = cb(hostname, remote, key)
		if err == nil {
			return nil
		}

		var keyErr *knownhosts.KeyError
		if !errors.As(err, &keyErr) {
			return err
		}

		// Known host exists in known_hosts, but presented key differs -> reject strictly!
		if len(keyErr.Want) > 0 {
			wantFP := FingerprintSHA256(keyErr.Want[0].Key)
			gotFP := FingerprintSHA256(key)
			return fmt.Errorf("%w: 主机 %s 指纹已变更！已记录 %s (%s)，当前收到 %s (%s)",
				ErrHostKeyMismatch, knownhosts.Normalize(hostname),
				keyErr.Want[0].Key.Type(), wantFP, key.Type(), gotFP)
		}

		// Unknown host -> ask user via prompt callback.
		if v.prompt == nil {
			return fmt.Errorf("未知主机指纹且未配置确认回调: %s (%s)", hostname, FingerprintSHA256(key))
		}
		fp := FingerprintSHA256(key)
		accepted, promptErr := v.prompt(knownhosts.Normalize(hostname), key.Type(), fp)
		if promptErr != nil {
			return promptErr
		}
		if !accepted {
			return fmt.Errorf("用户拒绝信任主机指纹: %s (%s)", knownhosts.Normalize(hostname), fp)
		}

		// Re-check under lock to avoid race, then append line.
		v.mu.Lock()
		defer v.mu.Unlock()

		cb2, err2 := knownhosts.New(v.path)
		if err2 != nil {
			return fmt.Errorf("reload known_hosts: %w", err2)
		}
		if checkErr := cb2(hostname, remote, key); checkErr == nil {
			return nil
		} else {
			var ke2 *knownhosts.KeyError
			if errors.As(checkErr, &ke2) && len(ke2.Want) > 0 {
				return fmt.Errorf("%w: 主机 %s 指纹在确认期间已变更", ErrHostKeyMismatch, knownhosts.Normalize(hostname))
			}
		}

		line := knownhosts.Line([]string{knownhosts.Normalize(hostname)}, key)
		if err := appendKnownHostLine(v.path, line); err != nil {
			return err
		}
		return nil
	}
}

func appendKnownHostLine(path, line string) error {
	existing, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("read known_hosts before append: %w", err)
	}

	var prefix string
	if len(existing) > 0 {
		scanner := bufio.NewScanner(strings.NewReader(string(existing)))
		for scanner.Scan() {
			if strings.TrimSpace(scanner.Text()) == strings.TrimSpace(line) {
				return nil
			}
		}
		if existing[len(existing)-1] != '\n' {
			prefix = "\n"
		}
	}

	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("open known_hosts for append: %w", err)
	}
	defer f.Close()

	if _, err := f.WriteString(prefix + line + "\n"); err != nil {
		return fmt.Errorf("append known_hosts: %w", err)
	}
	return f.Sync()
}
