import React from 'react'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Cpu,
  HardDrive,
  MemoryStick,
  Pause,
  Play,
  RefreshCw,
  Server,
} from 'lucide-react'
import type { MonitorHistoryPoint, MonitorSnapshot, SessionInfo } from '../types'
import { formatBytes, formatSpeed, formatUptime } from '../utils/format'

interface LeftMonitorPanelProps {
  session?: SessionInfo
  snapshot?: MonitorSnapshot
  history: MonitorHistoryPoint[]
  width: number
  showMonitor: boolean
  onResizeWidth: (w: number) => void
  onSwitchToHosts: () => void
  onToggleMonitor: () => void
  onReconnect: () => void
}

function metricColor(pct: number): string {
  if (pct >= 85) return 'var(--danger)'
  if (pct >= 65) return 'var(--warn)'
  return 'var(--accent)'
}

interface SparklineProps {
  values: number[]
  maxValue?: number
  stroke: string
  fillId: string
  secondaryValues?: number[]
  secondaryStroke?: string
}

const Sparkline: React.FC<SparklineProps> = ({
  values,
  maxValue = 100,
  stroke,
  fillId,
  secondaryValues,
  secondaryStroke,
}) => {
  const w = 220
  const h = 28
  const padded = values.length >= 2 ? values : [0, ...(values.length ? values : [0])]
  const secPadded =
    secondaryValues && secondaryValues.length >= 2
      ? secondaryValues
      : secondaryValues
        ? [0, ...(secondaryValues.length ? secondaryValues : [0])]
        : null

  const peak = Math.max(
    maxValue,
    ...padded,
    ...(secPadded || [0]),
    1
  )

  const buildPath = (pts: number[]) => {
    const step = w / Math.max(pts.length - 1, 1)
    return pts
      .map((v, i) => {
        const x = +(i * step).toFixed(1)
        const ratio = Math.max(0, Math.min(1, v / peak))
        const y = +(h - 3 - ratio * (h - 7)).toFixed(1)
        return `${i === 0 ? 'M' : 'L'}${x},${y}`
      })
      .join(' ')
  }

  const linePath = buildPath(padded)
  const areaPath = `${linePath} L${w},${h} L0,${h} Z`

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-[28px] w-full overflow-visible" preserveAspectRatio="none">
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${fillId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {secPadded && secondaryStroke && (
        <path
          d={buildPath(secPadded)}
          fill="none"
          stroke={secondaryStroke}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}

export const LeftMonitorPanel: React.FC<LeftMonitorPanelProps> = ({
  session,
  snapshot,
  history,
  width,
  showMonitor,
  onResizeWidth,
  onSwitchToHosts,
  onToggleMonitor,
  onReconnect,
}) => {
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = width
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(210, Math.min(420, startW + (ev.clientX - startX)))
      onResizeWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const connected = session?.status === 'connected'
  const cpuSeries = history.map((p) => p.cpu)
  const memSeries = history.map((p) => p.mem)
  const rxSeries = history.map((p) => p.rx)
  const txSeries = history.map((p) => p.tx)
  const netPeak = Math.max(1024, ...rxSeries, ...txSeries)

  const disks =
    snapshot?.disks && snapshot.disks.length > 0
      ? snapshot.disks
      : snapshot?.diskTotalBytes
        ? [
            {
              mount: '/',
              usedBytes: snapshot.diskUsedBytes,
              totalBytes: snapshot.diskTotalBytes,
              percent: snapshot.diskPercent,
            },
          ]
        : []

  return (
    <aside
      className="panel-card relative flex h-full shrink-0 flex-col overflow-hidden"
      style={{ width, background: 'var(--bg-sidebar)' }}
    >
      {/* Top Mode Switcher: [ 监控 | 主机 ] */}
      <div className="px-2 pt-2 pb-1">
        <div
          className="flex rounded-xl p-1"
          style={{ background: 'var(--bg-surface)' }}
        >
          <button
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-medium"
            style={{
              background: 'var(--bg-elevated)',
              color: 'var(--accent)',
              boxShadow: '0 1px 3px rgba(0,0,0,0.14)',
            }}
          >
            <Activity className="h-3.5 w-3.5" />
            监控
          </button>
          <button
            onClick={onSwitchToHosts}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <Server className="h-3.5 w-3.5" />
            主机
          </button>
        </div>
      </div>

      {/* Scrollable Monitor Cards */}
      <div className="flex-1 space-y-1.5 overflow-y-auto px-2 py-1">
        {!session ? (
          <div className="rounded-xl p-3 text-center text-[12px] text-[var(--text-muted)]" style={{ background: 'var(--bg-elevated)' }}>
            请先连接一台服务器以查看实时监控
          </div>
        ) : (
          <>
            {/* Host Identity Card */}
            <div
              className="rounded-xl px-2.5 py-2"
              style={{ background: 'var(--bg-elevated)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: connected ? 'var(--success)' : 'var(--danger)' }}
                  />
                  <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                    {session.title || session.host}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {connected ? (
                    <button
                      onClick={onToggleMonitor}
                      title={showMonitor ? '暂停监控采集' : '恢复监控采集'}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
                    >
                      {showMonitor ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    </button>
                  ) : (
                    <button
                      onClick={onReconnect}
                      title="重新连接"
                      className="flex items-center gap-1 rounded-lg bg-[var(--danger)]/15 px-2.5 py-1 text-[11.5px] font-medium text-[var(--danger)] hover:bg-[var(--danger)]/25"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      重连
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                {session.username}@{session.host}:{session.port}
              </div>

              {snapshot?.available && (
                <div className="mt-1.5 flex items-center justify-between gap-2 border-t pt-1.5 text-[11px] text-[var(--text-secondary)]" style={{ borderColor: 'var(--border-subtle)' }}>
                  <span className="truncate">{snapshot.osInfo || 'Linux'}</span>
                  <span className="tabular-nums shrink-0 font-mono text-[var(--text-muted)]">
                    up {formatUptime(snapshot.uptimeSec)}
                  </span>
                </div>
              )}
            </div>

            {!connected ? (
              <div
                className="rounded-xl p-3 text-[12px] text-[var(--text-secondary)]"
                style={{ background: 'var(--bg-elevated)' }}
              >
                当前会话已断开，重连后恢复实时监控。
              </div>
            ) : !showMonitor ? (
              <div
                className="rounded-xl p-3 text-center text-[12px] text-[var(--text-muted)]"
                style={{ background: 'var(--bg-elevated)' }}
              >
                <p>监控采样已暂停</p>
                <button
                  onClick={onToggleMonitor}
                  className="mt-2 rounded-lg px-3 py-1 text-[11.5px] font-medium"
                  style={{ background: 'var(--accent-muted)', color: 'var(--accent)' }}
                >
                  恢复采样
                </button>
              </div>
            ) : !snapshot?.available ? (
              <div
                className="rounded-xl p-3 text-[12px] text-[var(--text-muted)]"
                style={{ background: 'var(--bg-elevated)' }}
              >
                {snapshot?.error ? `暂不支持监控：${snapshot.error}` : '正在采集远端系统指标...'}
              </div>
            ) : (
              <>
                {/* CPU Card */}
                <div className="rounded-xl px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                      <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
                      CPU 使用率
                    </span>
                    <span
                      className="tabular-nums font-mono text-[13px] font-semibold"
                      style={{ color: metricColor(snapshot.cpuPercent) }}
                    >
                      {snapshot.cpuPercent.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, snapshot.cpuPercent)}%`,
                        background: metricColor(snapshot.cpuPercent),
                      }}
                    />
                  </div>
                  <div className="mt-1.5">
                    <Sparkline values={cpuSeries} stroke="#6ca0f6" fillId="cpu-grad" />
                  </div>
                  {snapshot.loadAvg && (
                    <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
                      <span>负载</span>
                      <span className="tabular-nums font-mono text-[var(--text-secondary)]">
                        {snapshot.loadAvg}
                      </span>
                    </div>
                  )}
                </div>

                {/* Memory & Swap Card */}
                <div className="rounded-xl px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                      <MemoryStick className="h-3.5 w-3.5 text-[#73daca]" />
                      内存占用
                    </span>
                    <span className="tabular-nums font-mono text-[13px] font-semibold text-[var(--text-primary)]">
                      {snapshot.memPercent.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-0.5 flex justify-between font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
                    <span>{formatBytes(snapshot.memUsedBytes)}</span>
                    <span>/ {formatBytes(snapshot.memTotalBytes)}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, snapshot.memPercent)}%`,
                        background:
                          snapshot.memPercent >= 85 ? 'var(--danger)' : '#73daca',
                      }}
                    />
                  </div>
                  <div className="mt-1.5">
                    <Sparkline values={memSeries} stroke="#73daca" fillId="mem-grad" />
                  </div>

                  {snapshot.swapTotalBytes > 0 && (
                    <div className="mt-1.5 border-t pt-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
                        <span>Swap</span>
                        <span className="tabular-nums font-mono text-[var(--text-secondary)]">
                          {formatBytes(snapshot.swapUsedBytes)} / {formatBytes(snapshot.swapTotalBytes)}
                        </span>
                      </div>
                      <div className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, snapshot.swapPercent)}%`,
                            background: '#bb9af7',
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Network Card */}
                <div className="rounded-xl px-2.5 py-2" style={{ background: 'var(--bg-elevated)' }}>
                  <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                    网络实时流量
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                    <div className="flex items-center gap-1 text-[var(--success)]">
                      <ArrowDown className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{formatSpeed(snapshot.netRxBytesPerSec)}</span>
                    </div>
                    <div className="flex items-center justify-end gap-1 text-[var(--accent)]">
                      <ArrowUp className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{formatSpeed(snapshot.netTxBytesPerSec)}</span>
                    </div>
                  </div>
                  <div className="mt-1.5">
                    <Sparkline
                      values={rxSeries}
                      maxValue={netPeak}
                      stroke="#4ade80"
                      fillId="net-rx-grad"
                      secondaryValues={txSeries}
                      secondaryStroke="#6ca0f6"
                    />
                  </div>
                </div>

                {/* Disks Card */}
                {disks.length > 0 && (
                  <div className="rounded-xl px-2.5 py-2 space-y-1.5" style={{ background: 'var(--bg-elevated)' }}>
                    <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                      <HardDrive className="h-3.5 w-3.5 text-[#e0af68]" />
                      磁盘空间
                    </div>
                    {disks.map((d) => (
                      <div key={d.mount} className="space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate font-mono text-[var(--text-primary)]" title={d.mount}>
                            {d.mount}
                          </span>
                          <span className="tabular-nums shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]">
                            {formatBytes(d.usedBytes)} / {formatBytes(d.totalBytes)} ({d.percent.toFixed(0)}%)
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.min(100, d.percent)}%`,
                              background: metricColor(d.percent),
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Top Processes Card */}
                {snapshot.topProcesses && snapshot.topProcesses.length > 0 && (
                  <div className="rounded-xl px-2.5 py-2 space-y-1" style={{ background: 'var(--bg-elevated)' }}>
                    <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                      高占用进程 Top {snapshot.topProcesses.length}
                    </div>
                    <div className="space-y-1 font-mono text-[10.5px] tabular-nums">
                      {snapshot.topProcesses.map((proc) => (
                        <div
                          key={`${proc.pid}-${proc.name}`}
                          className="flex items-center justify-between gap-2 rounded-md px-1.5 py-0.5 hover:bg-[var(--bg-hover)]"
                        >
                          <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]" title={`PID ${proc.pid}: ${proc.name}`}>
                            {proc.name}
                          </span>
                          <span className="shrink-0 text-[var(--accent)]">
                            {proc.cpuPercent.toFixed(1)}%
                          </span>
                          <span className="w-10 shrink-0 text-right text-[var(--text-muted)]">
                            {proc.memPercent.toFixed(1)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      {/* Subtle Drag handle */}
      <div
        onMouseDown={startResize}
        className="group absolute top-0 right-0 flex h-full w-1.5 cursor-col-resize items-center justify-center"
      >
        <div className="h-12 w-0.5 rounded-full bg-transparent transition-colors group-hover:bg-[var(--accent)]/60" />
      </div>
    </aside>
  )
}
