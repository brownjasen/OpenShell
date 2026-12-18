package ssh

import "testing"

func TestOSC7ParserChunkedAndPercentDecoded(t *testing.T) {
	var paths []string
	p := NewOSC7Parser(func(dir string) {
		paths = append(paths, dir)
	})

	// Split across chunks and include BEL and ST terminators + URL encoded Chinese/spaces
	p.Feed([]byte("normal output\x1b]7;file://dev-box/var/log"))
	p.Feed([]byte("/my%20app/%E6%97%A5%E5%BF%97\x07more text"))
	// Duplicate same path should not re-emit
	p.Feed([]byte("\x1b]7;file://dev-box/var/log/my%20app/%E6%97%A5%E5%BF%97\x1b\\"))
	// New path with ST terminator
	p.Feed([]byte("\x1b]7;file://dev-box/etc/nginx\x1b\\"))

	if len(paths) != 2 {
		t.Fatalf("got %d paths (%v), want 2", len(paths), paths)
	}
	if paths[0] != "/var/log/my app/日志" {
		t.Fatalf("paths[0] = %q, want %q", paths[0], "/var/log/my app/日志")
	}
	if paths[1] != "/etc/nginx" {
		t.Fatalf("paths[1] = %q, want %q", paths[1], "/etc/nginx")
	}
}
