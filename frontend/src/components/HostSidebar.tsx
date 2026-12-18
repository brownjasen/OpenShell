import React, { useMemo, useState } from 'react'
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Folder,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Server,
  Trash2,
  Upload,
} from 'lucide-react'
import type { HostConfig } from '../types'

interface HostSidebarProps {
  hosts: HostConfig[]
  width: number
  hasActiveSession?: boolean
  onSwitchToMonitor?: () => void
  onResizeWidth: (width: number) => void
  onConnect: (host: HostConfig) => void
  onAddHost: () => void
  onEditHost: (host: HostConfig) => void
  onDuplicateHost: (host: HostConfig) => void
  onDeleteHost: (host: HostConfig) => void
  onImportHosts: () => void
  onExportHosts: () => void
}

export const HostSidebar: React.FC<HostSidebarProps> = ({
  hosts,
  width,
  hasActiveSession,
  onSwitchToMonitor,
  onResizeWidth,
  onConnect,
  onAddHost,
  onEditHost,
  onDuplicateHost,
  onDeleteHost,
  onImportHosts,
  onExportHosts,
}) => {
  const [query, setQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    host: HostConfig
  } | null>(null)

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = q
      ? hosts.filter(
          (h) =>
            h.name.toLowerCase().includes(q) ||
            h.host.toLowerCase().includes(q) ||
            h.username.toLowerCase().includes(q) ||
            h.group.toLowerCase().includes(q)
        )
      : hosts

    const map = new Map<string, HostConfig[]>()
    for (const h of filtered) {
      const grp = h.group || '默认分组'
      const list = map.get(grp) ?? []
      list.push(h)
      map.set(grp, list)
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b, 'zh-CN'))
  }, [hosts, query])

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = width
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(196, Math.min(460, startW + (ev.clientX - startX)))
      onResizeWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <aside
      className="panel-card relative flex h-full shrink-0 flex-col overflow-hidden"
      style={{
        width,
        background: 'var(--bg-sidebar)',
      }}
      onClick={() => setContextMenu(null)}
    >
      {/* Mode Switcher when an active SSH session exists */}
      {hasActiveSession && onSwitchToMonitor && (
        <div className="px-2 pt-2 pb-0.5">
          <div className="flex rounded-xl p-1" style={{ background: 'var(--bg-surface)' }}>
            <button
              onClick={onSwitchToMonitor}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Activity className="h-3.5 w-3.5" />
              监控
            </button>
            <button
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-medium"
              style={{
                background: 'var(--bg-elevated)',
                color: 'var(--accent)',
                boxShadow: '0 1px 3px rgba(0,0,0,0.14)',
              }}
            >
              <Server className="h-3.5 w-3.5" />
              主机
            </button>
          </div>
        </div>
      )}

      {/* Top search & add */}
      <div className="flex items-center gap-1.5 px-2 pt-2 pb-1.5">
        <div
          className="flex h-8 flex-1 items-center gap-2 rounded-lg px-2.5 focus-within:ring-1 focus-within:ring-[var(--accent)]/40"
          style={{ background: 'var(--bg-surface)' }}
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索主机 / IP / 分组..."
            className="w-full bg-transparent text-[12px] text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
          />
        </div>
        <button
          onClick={onAddHost}
          title="新建 SSH 连接"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg shadow-sm hover:opacity-90"
          style={{
            background: 'var(--accent)',
            color: 'var(--accent-text)',
          }}
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* Host tree */}
      <div className="flex-1 overflow-y-auto px-2 py-1">
        {grouped.length === 0 ? (
          <div className="px-3 py-10 text-center text-[12px] text-[var(--text-muted)]">
            {hosts.length === 0 ? (
              <div className="space-y-2.5">
                <p>还没有保存的主机</p>
                <button
                  onClick={onAddHost}
                  className="rounded-lg px-3 py-1.5 text-[12px] font-medium"
                  style={{ background: 'var(--accent-muted)', color: 'var(--accent)' }}
                >
                  + 添加第一台服务器
                </button>
              </div>
            ) : (
              '没有匹配的主机'
            )}
          </div>
        ) : (
          grouped.map(([groupName, items]) => {
            const isCollapsed = !!collapsedGroups[groupName] && !query.trim()
            return (
              <div key={groupName} className="mb-2">
                <button
                  onClick={() =>
                    setCollapsedGroups((prev) => ({
                      ...prev,
                      [groupName]: !prev[groupName],
                    }))
                  }
                  className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--accent)] opacity-80" />
                  <span className="min-w-0 flex-1 truncate">{groupName}</span>
                  <span className="tabular-nums rounded-full bg-[var(--bg-surface)] px-1.5 py-0.2 text-[10px] text-[var(--text-muted)]">
                    {items.length}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="mt-0.5 space-y-0.5 pl-2">
                    {items.map((h) => {
                      const selected = selectedId === h.id
                      return (
                        <div
                          key={h.id}
                          onClick={() => setSelectedId(h.id)}
                          onDoubleClick={() => onConnect(h)}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            setSelectedId(h.id)
                            setContextMenu({
                              x: Math.max(8, Math.min(e.clientX, window.innerWidth - 180)),
                              y: Math.max(8, Math.min(e.clientY, window.innerHeight - 200)),
                              host: h,
                            })
                          }}
                          title={`${h.username}@${h.host}:${h.port}${h.remarks ? `\n${h.remarks}` : ''}`}
                          className="group flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                          style={{
                            background: selected ? 'var(--bg-active)' : undefined,
                          }}
                        >
                          <span
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                            style={{
                              background: selected
                                ? 'var(--accent-muted)'
                                : 'var(--bg-surface)',
                              color:
                                h.authType === 'KEY' || selected
                                  ? 'var(--accent)'
                                  : 'var(--text-secondary)',
                            }}
                          >
                            {h.authType === 'KEY' ? (
                              <KeyRound className="h-3.5 w-3.5" />
                            ) : (
                              <Server className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                              {h.name || h.host}
                            </div>
                            <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                              {h.username}@{h.host}:{h.port}
                            </div>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              onEditHost(h)
                            }}
                            title="编辑"
                            className="hidden h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] group-hover:flex"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Footer import/export */}
      <div
        className="flex items-center justify-between border-t px-2.5 py-1.5 text-[11.5px] text-[var(--text-muted)]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <span className="tabular-nums">{hosts.length} 台主机</span>
        <div className="flex items-center gap-1">
          <button
            onClick={onImportHosts}
            title="导入 hosts.json"
            className="flex items-center gap-1 rounded-lg px-2.5 py-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Upload className="h-3.5 w-3.5" />
            导入
          </button>
          <button
            onClick={onExportHosts}
            title="导出 hosts.json"
            className="flex items-center gap-1 rounded-lg px-2.5 py-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Download className="h-3.5 w-3.5" />
            导出
          </button>
        </div>
      </div>

      {/* Context Menu */}
      {contextMenu && (
        <div
          className="fixed z-50 min-w-[156px] rounded-xl border p-1.5 backdrop-blur-md"
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
            background: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-modal)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              onConnect(contextMenu.host)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
          >
            <Server className="h-3.5 w-3.5" /> 连接会话
          </button>
          <button
            onClick={() => {
              onEditHost(contextMenu.host)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Pencil className="h-3.5 w-3.5" /> 编辑配置
          </button>
          <button
            onClick={() => {
              onDuplicateHost(contextMenu.host)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Copy className="h-3.5 w-3.5" /> 克隆一份
          </button>
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            onClick={() => {
              onDeleteHost(contextMenu.host)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--danger)] hover:bg-[var(--bg-hover)]"
          >
            <Trash2 className="h-3.5 w-3.5" /> 删除主机
          </button>
        </div>
      )}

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
