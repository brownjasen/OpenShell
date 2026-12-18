import React, { useMemo, useState } from 'react'
import { ArrowRight, Clock, KeyRound, Plus, Server, Terminal, Zap } from 'lucide-react'
import type { HostConfig } from '../types'
import { formatDateTime, parseQuickConnectInput } from '../utils/format'

interface WelcomeViewProps {
  hosts: HostConfig[]
  onConnectHost: (host: HostConfig) => void
  onQuickConnectTrigger: (parsed: { username: string; host: string; port: number }) => void
  onAddHost: () => void
}

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  hosts,
  onConnectHost,
  onQuickConnectTrigger,
  onAddHost,
}) => {
  const [quickInput, setQuickInput] = useState('')
  const [inputErr, setInputErr] = useState('')

  const recentHosts = useMemo(() => {
    return [...hosts]
      .sort((a, b) => (b.lastConnected || 0) - (a.lastConnected || 0))
      .slice(0, 8)
  }, [hosts])

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const parsed = parseQuickConnectInput(quickInput)
    if (!parsed) {
      setInputErr('请输入有效地址，例如 root@192.168.1.10 或 10.0.0.5:2222')
      return
    }
    setInputErr('')
    onQuickConnectTrigger(parsed)
  }

  return (
    <div
      className="panel-card relative flex h-full flex-1 flex-col items-center overflow-y-auto px-7 py-7"
      style={{
        background:
          'radial-gradient(ellipse 70% 40% at 50% 0%, rgba(108, 160, 246, 0.08), transparent 70%), var(--bg-sidebar)',
      }}
    >
      <div className="w-full max-w-[740px] space-y-6">
        {/* Hero */}
        <div className="space-y-1.5">
          <div
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
            style={{
              background: 'var(--accent-muted)',
              color: 'var(--accent)',
            }}
          >
            <Zap className="h-3 w-3" />
            轻量原生 · 双击即连 · SSH / SFTP 一体工作台
          </div>
          <h1 className="text-[19px] font-semibold tracking-tight text-[var(--text-primary)]">
            快速连接或选择常用服务器
          </h1>
          <p className="text-[12.5px] text-[var(--text-secondary)]">
            输入 <code className="rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[12px]">user@host:port</code> 回车直连，或点击下方常用主机卡片。
          </p>
        </div>

        {/* Quick Connect Bar */}
        <form onSubmit={handleQuickSubmit} className="space-y-2">
          <div
            className="flex items-center gap-2 rounded-xl border p-1.5 transition-all focus-within:border-[var(--accent)]/60 focus-within:ring-2 focus-within:ring-[var(--accent)]/15"
            style={{
              background: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              boxShadow: 'var(--shadow-panel)',
            }}
          >
            <Terminal className="ml-2 h-4 w-4 shrink-0 text-[var(--accent)]" />
            <input
              value={quickInput}
              onChange={(e) => {
                setQuickInput(e.target.value)
                if (inputErr) setInputErr('')
              }}
              placeholder="root@192.168.1.100:22"
              className="selectable flex-1 bg-transparent px-1 py-1.5 font-mono text-[13px] text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
            />
            <button
              type="button"
              onClick={onAddHost}
              className="flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              style={{ background: 'var(--bg-surface)' }}
            >
              <Plus className="h-4 w-4" />
              新建主机
            </button>
            <button
              type="submit"
              className="flex h-8 items-center gap-1.5 rounded-lg px-4 text-[12.5px] font-semibold shadow-sm hover:opacity-90"
              style={{
                background: 'var(--accent)',
                color: 'var(--accent-text)',
              }}
            >
              连接
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          {inputErr && <p className="px-2 text-[12px] text-[var(--danger)]">{inputErr}</p>}
        </form>

        {/* Recent / Saved Hosts Grid */}
        <div className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-[var(--text-secondary)]">
              <Clock className="h-3.5 w-3.5 text-[var(--accent)]" />
              最近与常用主机
            </h2>
            <span className="text-[11.5px] text-[var(--text-muted)]">单击卡片即刻建立会话</span>
          </div>

          {recentHosts.length === 0 ? (
            <div
              className="rounded-2xl border border-dashed p-8 text-center"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <p className="text-[13px] text-[var(--text-secondary)]">
                暂未保存任何服务器配置，点击上方「新建主机」或使用快速连接开始。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {recentHosts.map((h) => (
                <button
                  key={h.id}
                  onClick={() => onConnectHost(h)}
                  className="group flex items-center gap-3 rounded-xl border p-3 text-left transition-all hover:-translate-y-0.5 hover:border-[var(--accent)]/40"
                  style={{
                    background: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    boxShadow: 'var(--shadow-panel)',
                  }}
                >
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-transform group-hover:scale-105"
                    style={{
                      background: 'var(--accent-muted)',
                      color: 'var(--accent)',
                    }}
                  >
                    {h.authType === 'KEY' ? (
                      <KeyRound className="h-4 w-4" />
                    ) : (
                      <Server className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                        {h.name || h.host}
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                        {h.group}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--text-secondary)]">
                      <span className="truncate font-mono">
                        {h.username}@{h.host}:{h.port}
                      </span>
                      {h.lastConnected > 0 && (
                        <span className="shrink-0 text-[10.5px] text-[var(--text-muted)]">
                          {formatDateTime(h.lastConnected)}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Shortcut legend */}
        <div
          className="grid grid-cols-2 gap-3 rounded-2xl p-4 text-[12px] text-[var(--text-secondary)] sm:grid-cols-4"
          style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <kbd className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">Ctrl+Shift+C/V</kbd>
            <span>复制 / 粘贴</span>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">Ctrl+Shift+F</kbd>
            <span>终端搜索</span>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">Ctrl+B</kbd>
            <span>切换侧栏</span>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">拖入文件</kbd>
            <span>直传远端</span>
          </div>
        </div>
      </div>
    </div>
  )
}
