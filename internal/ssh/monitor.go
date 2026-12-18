package ssh

import (
	"strconv"
	"strings"
	"time"
)

// DiskMount describes a single mounted filesystem's capacity.
type DiskMount struct {
	Mount      string  `json:"mount"`
	UsedBytes  uint64  `json:"usedBytes"`
	TotalBytes uint64  `json:"totalBytes"`
	Percent    float64 `json:"percent"`
}

// ProcessItem describes a top resource-consuming process.
type ProcessItem struct {
	PID        string  `json:"pid"`
	Name       string  `json:"name"`
	CPUPercent float64 `json:"cpuPercent"`
	MemPercent float64 `json:"memPercent"`
}

// MonitorSnapshot is emitted periodically for the active SSH session.
type MonitorSnapshot struct {
	SessionID        string        `json:"sessionId"`
	Available        bool          `json:"available"`
	Error            string        `json:"error,omitempty"`
	CPUPercent       float64       `json:"cpuPercent"`
	MemUsedBytes     uint64        `json:"memUsedBytes"`
	MemTotalBytes    uint64        `json:"memTotalBytes"`
	MemPercent       float64       `json:"memPercent"`
	SwapUsedBytes    uint64        `json:"swapUsedBytes"`
	SwapTotalBytes   uint64        `json:"swapTotalBytes"`
	SwapPercent      float64       `json:"swapPercent"`
	DiskUsedBytes    uint64        `json:"diskUsedBytes"`
	DiskTotalBytes   uint64        `json:"diskTotalBytes"`
	DiskPercent      float64       `json:"diskPercent"`
	Disks            []DiskMount   `json:"disks,omitempty"`
	TopProcesses     []ProcessItem `json:"topProcesses,omitempty"`
	NetRxBytesPerSec uint64        `json:"netRxBytesPerSec"`
	NetTxBytesPerSec uint64        `json:"netTxBytesPerSec"`
	LoadAvg          string        `json:"loadAvg"`
	UptimeSec        uint64        `json:"uptimeSec"`
	OSInfo           string        `json:"osInfo,omitempty"`
	TimestampMs      int64         `json:"timestampMs"`
}

// RawCounters holds raw cumulative Linux /proc counters for delta computation.
type RawCounters struct {
	CPUTotal uint64
	CPUIdle  uint64
	NetRx    uint64
	NetTx    uint64
	SampleAt time.Time
}

// LinuxMetricsCommand runs in a single lightweight POSIX sh invocation to sample Linux host metrics.
// Uses df -k -P for compatibility with both GNU coreutils and BusyBox/Alpine.
const LinuxMetricsCommand = `sh -c 'export LC_ALL=C
echo "===STAT==="; head -n 1 /proc/stat 2>/dev/null
echo "===MEM==="; grep -E "^(MemTotal|MemAvailable|MemFree|Buffers|Cached|SReclaimable|SwapTotal|SwapFree):" /proc/meminfo 2>/dev/null
echo "===NET==="; tail -n +3 /proc/net/dev 2>/dev/null
echo "===DISK==="; df -k -P 2>/dev/null | tail -n +2
echo "===LOAD==="; cat /proc/loadavg 2>/dev/null
echo "===UPTIME==="; cat /proc/uptime 2>/dev/null
echo "===PROC==="; ps -eo pid=,comm=,%cpu=,%mem= --sort=-%cpu 2>/dev/null | head -n 5
echo "===SYS==="; uname -sr 2>/dev/null
'`

// ParseLinuxMetrics parses the output of LinuxMetricsCommand and returns the
// snapshot plus updated raw counters for the next delta calculation.
func ParseLinuxMetrics(sessionID, raw string, prev *RawCounters, now time.Time) (MonitorSnapshot, *RawCounters) {
	snap := MonitorSnapshot{
		SessionID:   sessionID,
		TimestampMs: now.UnixMilli(),
	}

	sections := splitMonitorSections(raw)
	if len(sections) == 0 {
		snap.Error = "无法读取远端系统指标"
		return snap, prev
	}

	next := &RawCounters{SampleAt: now}
	hasAny := false

	// 1. CPU from /proc/stat
	if statLine := strings.TrimSpace(sections["STAT"]); statLine != "" {
		if total, idle, ok := parseProcStatCPU(statLine); ok {
			hasAny = true
			next.CPUTotal = total
			next.CPUIdle = idle
			if prev != nil && total > prev.CPUTotal {
				deltaTotal := total - prev.CPUTotal
				deltaIdle := uint64(0)
				if idle >= prev.CPUIdle {
					deltaIdle = idle - prev.CPUIdle
				}
				if deltaTotal > 0 {
					busy := float64(deltaTotal-deltaIdle) / float64(deltaTotal) * 100.0
					if busy < 0 {
						busy = 0
					} else if busy > 100 {
						busy = 100
					}
					snap.CPUPercent = busy
				}
			}
		}
	}

	// 2. Memory & Swap from /proc/meminfo (in kB)
	if memBlock := sections["MEM"]; memBlock != "" {
		if total, used, swapTotal, swapUsed, ok := parseProcMemInfo(memBlock); ok {
			hasAny = true
			snap.MemTotalBytes = total
			snap.MemUsedBytes = used
			if total > 0 {
				snap.MemPercent = float64(used) / float64(total) * 100.0
			}
			snap.SwapTotalBytes = swapTotal
			snap.SwapUsedBytes = swapUsed
			if swapTotal > 0 {
				snap.SwapPercent = float64(swapUsed) / float64(swapTotal) * 100.0
			}
		}
	}

	// 3. Network from /proc/net/dev
	if netBlock := sections["NET"]; netBlock != "" {
		if rx, tx, ok := parseProcNetDev(netBlock); ok {
			hasAny = true
			next.NetRx = rx
			next.NetTx = tx
			if prev != nil && !prev.SampleAt.IsZero() {
				elapsed := now.Sub(prev.SampleAt).Seconds()
				if elapsed > 0.1 {
					if rx >= prev.NetRx {
						snap.NetRxBytesPerSec = uint64(float64(rx-prev.NetRx) / elapsed)
					}
					if tx >= prev.NetTx {
						snap.NetTxBytesPerSec = uint64(float64(tx-prev.NetTx) / elapsed)
					}
				}
			}
		}
	}

	// 4. Disk mounts from df -k -P (1024-byte blocks)
	if diskBlock := strings.TrimSpace(sections["DISK"]); diskBlock != "" {
		if mounts := parseDfMounts(diskBlock); len(mounts) > 0 {
			hasAny = true
			snap.Disks = mounts
			// Prefer "/" for legacy top-level fields, fallback to first mount.
			primary := mounts[0]
			for _, m := range mounts {
				if m.Mount == "/" {
					primary = m
					break
				}
			}
			snap.DiskTotalBytes = primary.TotalBytes
			snap.DiskUsedBytes = primary.UsedBytes
			snap.DiskPercent = primary.Percent
		}
	}

	// 5. LoadAvg
	if loadLine := strings.TrimSpace(sections["LOAD"]); loadLine != "" {
		fields := strings.Fields(loadLine)
		if len(fields) >= 3 {
			snap.LoadAvg = fields[0] + " " + fields[1] + " " + fields[2]
		}
	}

	// 6. Uptime
	if upLine := strings.TrimSpace(sections["UPTIME"]); upLine != "" {
		fields := strings.Fields(upLine)
		if len(fields) >= 1 {
			if f, err := strconv.ParseFloat(fields[0], 64); err == nil && f >= 0 {
				snap.UptimeSec = uint64(f)
			}
		}
	}

	// 7. Top Processes
	if procBlock := strings.TrimSpace(sections["PROC"]); procBlock != "" {
		snap.TopProcesses = parseTopProcesses(procBlock)
	}

	// 8. OS Info
	if sysLine := strings.TrimSpace(sections["SYS"]); sysLine != "" {
		snap.OSInfo = sysLine
	}

	if !hasAny {
		snap.Error = "远端非 Linux 或无 /proc 指标权限"
		return snap, prev
	}

	snap.Available = true
	return snap, next
}

func splitMonitorSections(raw string) map[string]string {
	out := make(map[string]string)
	var current string
	var buf strings.Builder
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "===") && strings.HasSuffix(trimmed, "===") && len(trimmed) > 6 {
			if current != "" {
				out[current] = buf.String()
			}
			current = strings.TrimSuffix(strings.TrimPrefix(trimmed, "==="), "===")
			buf.Reset()
			continue
		}
		if current != "" {
			buf.WriteString(line)
			buf.WriteByte('\n')
		}
	}
	if current != "" {
		out[current] = buf.String()
	}
	return out
}

func parseProcStatCPU(line string) (total uint64, idle uint64, ok bool) {
	fields := strings.Fields(line)
	if len(fields) < 5 || fields[0] != "cpu" {
		return 0, 0, false
	}
	var vals []uint64
	for _, f := range fields[1:] {
		v, err := strconv.ParseUint(f, 10, 64)
		if err != nil {
			return 0, 0, false
		}
		vals = append(vals, v)
		total += v
	}
	// idle (index 3) + iowait (index 4 if present)
	idle = vals[3]
	if len(vals) > 4 {
		idle += vals[4]
	}
	return total, idle, true
}

func parseProcMemInfo(block string) (totalBytes, usedBytes, swapTotalBytes, swapUsedBytes uint64, ok bool) {
	kv := make(map[string]uint64)
	for _, line := range strings.Split(block, "\n") {
		parts := strings.SplitN(line, ":", 2)
		if len(parts) != 2 {
			continue
		}
		key := strings.TrimSpace(parts[0])
		fields := strings.Fields(parts[1])
		if len(fields) == 0 {
			continue
		}
		if v, err := strconv.ParseUint(fields[0], 10, 64); err == nil {
			kv[key] = v * 1024
		}
	}
	total, hasTotal := kv["MemTotal"]
	if !hasTotal || total == 0 {
		return 0, 0, 0, 0, false
	}
	var avail uint64
	if a, hasAvail := kv["MemAvailable"]; hasAvail {
		avail = a
	} else {
		avail = kv["MemFree"] + kv["Buffers"] + kv["Cached"] + kv["SReclaimable"]
	}
	if avail > total {
		avail = total
	}

	swapTotal := kv["SwapTotal"]
	swapFree := kv["SwapFree"]
	if swapFree > swapTotal {
		swapFree = swapTotal
	}
	return total, total - avail, swapTotal, swapTotal - swapFree, true
}

func parseProcNetDev(block string) (rx uint64, tx uint64, ok bool) {
	for _, line := range strings.Split(block, "\n") {
		colon := strings.IndexByte(line, ':')
		if colon < 0 {
			continue
		}
		iface := strings.TrimSpace(line[:colon])
		if iface == "" || iface == "lo" {
			continue
		}
		fields := strings.Fields(line[colon+1:])
		if len(fields) < 9 {
			continue
		}
		r, err1 := strconv.ParseUint(fields[0], 10, 64)
		t, err2 := strconv.ParseUint(fields[8], 10, 64)
		if err1 != nil || err2 != nil {
			continue
		}
		rx += r
		tx += t
		ok = true
	}
	return rx, tx, ok
}

func parseDfMounts(block string) []DiskMount {
	var mounts []DiskMount
	seen := make(map[string]struct{})
	for _, line := range strings.Split(block, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 6 {
			continue
		}
		fs := strings.ToLower(fields[0])
		if fs == "tmpfs" || fs == "devtmpfs" || fs == "udev" || fs == "overlay" ||
			fs == "squashfs" || fs == "proc" || fs == "sysfs" || fs == "cgroup" ||
			fs == "cgroup2" || fs == "nsfs" || fs == "shm" || fs == "none" {
			continue
		}
		mount := strings.Join(fields[5:], " ")
		if mount == "/dev" || strings.HasPrefix(mount, "/dev/") ||
			strings.HasPrefix(mount, "/sys") || strings.HasPrefix(mount, "/proc") ||
			strings.HasPrefix(mount, "/run") {
			continue
		}
		if _, exists := seen[mount]; exists {
			continue
		}
		t, err1 := strconv.ParseUint(fields[1], 10, 64)
		u, err2 := strconv.ParseUint(fields[2], 10, 64)
		if err1 != nil || err2 != nil || t == 0 {
			continue
		}
		seen[mount] = struct{}{}
		totalBytes := t * 1024
		usedBytes := u * 1024
		pct := float64(usedBytes) / float64(totalBytes) * 100.0
		mounts = append(mounts, DiskMount{
			Mount:      mount,
			UsedBytes:  usedBytes,
			TotalBytes: totalBytes,
			Percent:    pct,
		})
	}
	return mounts
}

func parseTopProcesses(block string) []ProcessItem {
	var items []ProcessItem
	for _, line := range strings.Split(block, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		mem, err2 := strconv.ParseFloat(fields[len(fields)-1], 64)
		cpu, err1 := strconv.ParseFloat(fields[len(fields)-2], 64)
		if err1 != nil || err2 != nil {
			continue
		}
		pid := fields[0]
		name := strings.Join(fields[1:len(fields)-2], " ")
		if name == "" {
			continue
		}
		items = append(items, ProcessItem{
			PID:        pid,
			Name:       name,
			CPUPercent: cpu,
			MemPercent: mem,
		})
		if len(items) >= 5 {
			break
		}
	}
	return items
}
