package ssh

import (
	"bytes"
	"net/url"
	"strings"
)

// OSC7Parser incrementally scans a terminal byte stream for OSC 7 current
// working directory sequences (\x1b]7;file://host/path\x07 or \x1b\\).
type OSC7Parser struct {
	state   int
	buf     bytes.Buffer
	onPath  func(path string)
	lastDir string
}

const (
	oscStateIdle = iota
	oscStateEsc
	oscStateOsc
	oscStateCode7
	oscStateBody
	oscStateBodyEsc
)

func NewOSC7Parser(onPath func(path string)) *OSC7Parser {
	return &OSC7Parser{onPath: onPath}
}

// Feed consumes raw terminal output chunks and invokes onPath when a valid
// directory URI is completed.
func (p *OSC7Parser) Feed(chunk []byte) {
	for _, b := range chunk {
		switch p.state {
		case oscStateIdle:
			if b == 0x1b {
				p.state = oscStateEsc
			}
		case oscStateEsc:
			if b == ']' {
				p.state = oscStateOsc
			} else if b == 0x1b {
				p.state = oscStateEsc
			} else {
				p.state = oscStateIdle
			}
		case oscStateOsc:
			if b == '7' {
				p.state = oscStateCode7
			} else {
				p.state = oscStateIdle
			}
		case oscStateCode7:
			if b == ';' {
				p.buf.Reset()
				p.state = oscStateBody
			} else {
				p.state = oscStateIdle
			}
		case oscStateBody:
			if b == 0x07 {
				p.emit()
				p.state = oscStateIdle
			} else if b == 0x1b {
				p.state = oscStateBodyEsc
			} else if p.buf.Len() < 4096 {
				p.buf.WriteByte(b)
			} else {
				p.buf.Reset()
				p.state = oscStateIdle
			}
		case oscStateBodyEsc:
			if b == '\\' {
				p.emit()
				p.state = oscStateIdle
			} else {
				p.buf.Reset()
				p.state = oscStateIdle
			}
		}
	}
}

func (p *OSC7Parser) emit() {
	raw := strings.TrimSpace(p.buf.String())
	p.buf.Reset()
	if raw == "" {
		return
	}
	parsedPath := ParseOSC7URI(raw)
	if parsedPath == "" {
		return
	}
	if parsedPath != p.lastDir {
		p.lastDir = parsedPath
		if p.onPath != nil {
			p.onPath(parsedPath)
		}
	}
}

// ParseOSC7URI extracts a decoded POSIX path from an OSC 7 payload like
// "file://myhost/home/user/my%20dir".
func ParseOSC7URI(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	if !strings.EqualFold(u.Scheme, "file") {
		return ""
	}
	path := u.Path
	if path == "" {
		return ""
	}
	return path
}
