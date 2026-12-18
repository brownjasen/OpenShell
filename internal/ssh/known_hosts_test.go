package ssh

import (
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"net"
	"path/filepath"
	"testing"

	"golang.org/x/crypto/ssh"
)

func testPublicKey(t *testing.T) ssh.PublicKey {
	t.Helper()
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("generate ed25519: %v", err)
	}
	sshPub, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatalf("ssh.NewPublicKey: %v", err)
	}
	return sshPub
}

func TestKnownHostsVerifierTrustAndMismatch(t *testing.T) {
	khPath := filepath.Join(t.TempDir(), "known_hosts")
	key1 := testPublicKey(t)
	key2 := testPublicKey(t)
	remote := &net.TCPAddr{IP: net.ParseIP("127.0.0.1"), Port: 22}

	promptCount := 0
	acceptNext := false

	verifier, err := NewKnownHostsVerifier(khPath, func(host, algorithm, fingerprint string) (bool, error) {
		promptCount++
		return acceptNext, nil
	})
	if err != nil {
		t.Fatalf("NewKnownHostsVerifier: %v", err)
	}
	cb := verifier.HostKeyCallback()

	// 1. Unknown host rejected by user
	if err := cb("127.0.0.1:22", remote, key1); err == nil {
		t.Fatal("expected rejection when user declines host key")
	}
	if promptCount != 1 {
		t.Fatalf("promptCount = %d, want 1", promptCount)
	}

	// 2. Unknown host accepted by user -> persisted
	acceptNext = true
	if err := cb("127.0.0.1:22", remote, key1); err != nil {
		t.Fatalf("expected acceptance, got error: %v", err)
	}
	if promptCount != 2 {
		t.Fatalf("promptCount = %d, want 2", promptCount)
	}

	// 3. Subsequent connection with same key -> no prompt
	if err := cb("127.0.0.1:22", remote, key1); err != nil {
		t.Fatalf("expected cached host key match, got: %v", err)
	}
	if promptCount != 2 {
		t.Fatalf("promptCount = %d, want 2 (no re-prompt)", promptCount)
	}

	// 4. Key changed -> strict ErrHostKeyMismatch, no prompt
	err = cb("127.0.0.1:22", remote, key2)
	if !errors.Is(err, ErrHostKeyMismatch) {
		t.Fatalf("expected ErrHostKeyMismatch, got: %v", err)
	}
	if promptCount != 2 {
		t.Fatalf("promptCount = %d, want 2 on mismatch", promptCount)
	}
}
