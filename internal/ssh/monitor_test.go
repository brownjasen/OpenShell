package ssh

import (
	"math"
	"testing"
	"time"
)

func TestParseLinuxMetricsDeltaCalculation(t *testing.T) {
	sample1 := `===STAT===
cpu  1000 0 500 8500 0 0 0 0 0 0
===MEM===
MemTotal:        8000000 kB
MemAvailable:    6000000 kB
SwapTotal:       2000000 kB
SwapFree:        1500000 kB
===NET===
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 10000 100 0 0 0 0 0 0 10000 100 0 0 0 0 0 0
  eth0: 1000000 500 0 0 0 0 0 0 2000000 500 0 0 0 0 0 0
===DISK===
tmpfs          1000000     1000    999000   1% /run
/dev/sda1      104857600 26214400 78643200 25% /
/dev/sdb1      209715200 104857600 104857600 50% /data
===LOAD===
0.42 0.35 0.28 1/240 1234
===UPTIME===
86400.50 172000.00
===PROC===
  101 mysqld           12.5  8.4
  202 nginx             3.2  1.1
===SYS===
Linux 6.8.0-45-generic
`
	sample2 := `===STAT===
cpu  1400 0 600 9000 0 0 0 0 0 0
===MEM===
MemTotal:        8000000 kB
MemAvailable:    6000000 kB
SwapTotal:       2000000 kB
SwapFree:        1500000 kB
===NET===
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 12000 120 0 0 0 0 0 0 12000 120 0 0 0 0 0 0
  eth0: 1200000 600 0 0 0 0 0 0 2100000 550 0 0 0 0 0 0
===DISK===
tmpfs          1000000     1000    999000   1% /run
/dev/sda1      104857600 26214400 78643200 25% /
/dev/sdb1      209715200 104857600 104857600 50% /data
===LOAD===
0.50 0.36 0.29 2/240 1235
===UPTIME===
86402.50 172002.00
===PROC===
  101 mysqld           12.5  8.4
  202 nginx             3.2  1.1
===SYS===
Linux 6.8.0-45-generic
`

	t1 := time.Unix(1000, 0)
	snap1, c1 := ParseLinuxMetrics("s1", sample1, nil, t1)
	if !snap1.Available {
		t.Fatalf("snap1 unavailable: %s", snap1.Error)
	}
	if math.Abs(snap1.MemPercent-25.0) > 0.01 {
		t.Fatalf("MemPercent = %v, want 25", snap1.MemPercent)
	}
	if math.Abs(snap1.SwapPercent-25.0) > 0.01 {
		t.Fatalf("SwapPercent = %v, want 25", snap1.SwapPercent)
	}
	if math.Abs(snap1.DiskPercent-25.0) > 0.01 {
		t.Fatalf("DiskPercent = %v, want 25", snap1.DiskPercent)
	}
	if len(snap1.Disks) != 2 || snap1.Disks[0].Mount != "/" || snap1.Disks[1].Mount != "/data" {
		t.Fatalf("unexpected Disks (tmpfs should be filtered): %+v", snap1.Disks)
	}
	if len(snap1.TopProcesses) != 2 || snap1.TopProcesses[0].Name != "mysqld" {
		t.Fatalf("unexpected TopProcesses: %+v", snap1.TopProcesses)
	}
	if snap1.OSInfo != "Linux 6.8.0-45-generic" {
		t.Fatalf("unexpected OSInfo: %q", snap1.OSInfo)
	}

	t2 := t1.Add(2 * time.Second)
	snap2, _ := ParseLinuxMetrics("s1", sample2, c1, t2)
	if math.Abs(snap2.CPUPercent-50.0) > 0.01 {
		t.Fatalf("CPUPercent = %v, want 50.0", snap2.CPUPercent)
	}
	if snap2.NetRxBytesPerSec != 100000 || snap2.NetTxBytesPerSec != 50000 {
		t.Fatalf("net speeds = (%d, %d), want (100000, 50000)", snap2.NetRxBytesPerSec, snap2.NetTxBytesPerSec)
	}
	if snap2.LoadAvg != "0.50 0.36 0.29" || snap2.UptimeSec != 86402 {
		t.Fatalf("unexpected load/uptime: %+v", snap2)
	}
}
