import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  ChevronRight,
  Compass,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react'
import { api, writeClipboardText } from '../api'
import type { FileEntry, SessionInfo, Snippet, TransferTask } from '../types'
import { formatBytes, formatDateTime } from '../utils/format'
import { SnippetsTab } from './SnippetsTab'
import { TransferQueue } from './TransferQueue'

export type BottomTabKey = 'files' | 'transfers' | 'snippets'

interface SftpPanelProps {
  session: SessionInfo
  activeTab: BottomTabKey
  onTabChange: (tab: BottomTabKey) => void
  height: number
  onResizeHeight: (h: number) => void
  showHiddenFiles: boolean
  onToggleHiddenFiles: () => void
  transfers: TransferTask[]
  snippets: Snippet[]
  terminalCwd?: string
  onOpenEditor: (remotePath: string) => void
  onSendTerminalCommand: (cmd: string, autoSend: boolean) => void
  onSaveSnippet: (item: Snippet) => Promise<void>
  onDeleteSnippet: (id: string) => Promise<void>
  onNotify: (msg: string, type?: 'info' | 'error') => void
  externalDropTick?: { id: number; paths: string[] } | null
}

type SortField = 'name' | 'size' | 'modTime'

export const SftpPanel: React.FC<SftpPanelProps> = ({
  session,
  activeTab,
  onTabChange,
  height,
  onResizeHeight,
  showHiddenFiles,
  onToggleHiddenFiles,
  transfers,
  snippets,
  terminalCwd,
  onOpenEditor,
  onSendTerminalCommand,
  onSaveSnippet,
  onDeleteSnippet,
  onNotify,
  externalDropTick,
}) => {
  const [currentDir, setCurrentDir] = useState<string>('')
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [filterText, setFilterText] = useState('')
  const [sortField, setSortField] = useState<SortField>('name')
  const [sortAsc, setSortAsc] = useState(true)
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [followTerminal, setFollowTerminal] = useState(false)

  const [editingPath, setEditingPath] = useState(false)
  const [pathDraft, setPathDraft] = useState('')

  const [inlineAction, setInlineAction] = useState<
    | { type: 'mkdir'; value: string }
    | { type: 'rename'; entry: FileEntry; value: string }
    | { type: 'delete'; paths: string[] }
    | null
  >(null)

  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    entry: FileEntry
  } | null>(null)

  const [dragOver, setDragOver] = useState(false)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const completedUploadsRef = useRef<Set<string>>(new Set())
  const prevStatusRef = useRef(session.status)

  const loadDirectory = useCallback(
    async (targetDir?: string) => {
      if (session.status !== 'connected') return
      setLoading(true)
      setError('')
      try {
        let dir = targetDir ?? currentDir
        if (!dir) {
          dir = await api.sftpHomeDir(session.sessionId)
        }
        const list = await api.sftpListDir(session.sessionId, dir)
        setCurrentDir(dir)
        setEntries(list || [])
        setSelectedPaths([])
      } catch (err: any) {
        setError(err?.message || String(err))
      } finally {
        setLoading(false)
      }
    },
    [session.sessionId, session.status, currentDir]
  )

  useEffect(() => {
    if (session.status === 'connected' && !currentDir) {
      void loadDirectory('')
    }
  }, [session.status, currentDir, loadDirectory])

  // Auto-refresh directory when session reconnects
  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = session.status
    if (prev !== 'connected' && session.status === 'connected' && currentDir) {
      void loadDirectory(currentDir)
    }
  }, [session.status, currentDir, loadDirectory])

  // Auto-refresh directory when upload tasks newly complete
  useEffect(() => {
    let shouldRefresh = false
    for (const t of transfers) {
      if (t.sessionId === session.sessionId && t.direction === 'upload' && t.status === 'done') {
        if (!completedUploadsRef.current.has(t.id)) {
          completedUploadsRef.current.add(t.id)
          shouldRefresh = true
        }
      }
    }
    if (shouldRefresh && session.status === 'connected' && currentDir) {
      void loadDirectory(currentDir)
    }
  }, [transfers, session.sessionId, session.status, currentDir, loadDirectory])

  useEffect(() => {
    if (followTerminal && terminalCwd && terminalCwd !== currentDir && session.status === 'connected') {
      void loadDirectory(terminalCwd)
    }
  }, [followTerminal, terminalCwd, currentDir, session.status, loadDirectory])

  useEffect(() => {
    if (!externalDropTick || externalDropTick.paths.length === 0) return
    if (session.status !== 'connected') return
    const targetDir = currentDir || '/'
    void (async () => {
      try {
        await api.sftpUploadPaths(session.sessionId, externalDropTick.paths, targetDir)
        onTabChange('transfers')
        onNotify(`已加入 ${externalDropTick.paths.length} 项上传队列 -> ${targetDir}`)
      } catch (err: any) {
        onNotify(`上传失败: ${err?.message || err}`, 'error')
      }
    })()
  }, [externalDropTick])

  const displayedEntries = useMemo(() => {
    const q = filterText.trim().toLowerCase()
    const filtered = entries.filter((e) => {
      if (!showHiddenFiles && e.name.startsWith('.')) return false
      if (q && !e.name.toLowerCase().includes(q)) return false
      return true
    })

    return [...filtered].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      let cmp = 0
      if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
      } else if (sortField === 'size') {
        cmp = a.size - b.size
      } else {
        cmp = a.modTime - b.modTime
      }
      return sortAsc ? cmp : -cmp
    })
  }, [entries, filterText, showHiddenFiles, sortField, sortAsc])

  const breadcrumbs = useMemo(() => {
    const dir = currentDir || '/'
    if (dir === '/') return [{ label: '/', path: '/' }]
    const parts = dir.split('/').filter(Boolean)
    const items = [{ label: '/', path: '/' }]
    let acc = ''
    for (const part of parts) {
      acc += '/' + part
      items.push({ label: part, path: acc })
    }
    return items
  }, [currentDir])

  const activeTransferCount = useMemo(
    () => transfers.filter((t) => t.status === 'running' || t.status === 'queued').length,
    [transfers]
  )

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((v) => !v)
    } else {
      setSortField(field)
      setSortAsc(true)
    }
  }

  const goParent = () => {
    if (!currentDir || currentDir === '/') return
    const idx = currentDir.lastIndexOf('/')
    const parent = idx <= 0 ? '/' : currentDir.slice(0, idx)
    void loadDirectory(parent)
  }

  const handleUploadDialog = async () => {
    if (session.status !== 'connected') return
    try {
      const created = await api.sftpUploadFilesDialog(session.sessionId, currentDir || '/')
      if (created && created.length > 0) {
        onTabChange('transfers')
        onNotify(`已开始上传 ${created.length} 个文件`)
      }
    } catch (err: any) {
      onNotify(`上传失败: ${err?.message || err}`, 'error')
    }
  }

  const handleDownload = async (entry: FileEntry) => {
    if (entry.isDir) {
      onNotify('请双击进入目录后选择文件下载', 'error')
      return
    }
    try {
      const task = await api.sftpDownloadDialog(session.sessionId, entry.path)
      if (task?.id) {
        onTabChange('transfers')
        onNotify(`开始下载 ${entry.name}`)
      }
    } catch (err: any) {
      onNotify(`下载失败: ${err?.message || err}`, 'error')
    }
  }

  const submitInlineAction = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!inlineAction) return
    try {
      if (inlineAction.type === 'mkdir') {
        const name = inlineAction.value.trim()
        if (!name) return
        const base = currentDir === '/' ? '' : currentDir
        await api.sftpMkdir(session.sessionId, `${base}/${name}`)
        setInlineAction(null)
        await loadDirectory(currentDir)
      } else if (inlineAction.type === 'rename') {
        const nextName = inlineAction.value.trim()
        if (!nextName || nextName === inlineAction.entry.name) {
          setInlineAction(null)
          return
        }
        const parent = inlineAction.entry.path.slice(
          0,
          inlineAction.entry.path.lastIndexOf('/')
        )
        const nextPath = `${parent}/${nextName}`
        await api.sftpRename(session.sessionId, inlineAction.entry.path, nextPath)
        setInlineAction(null)
        await loadDirectory(currentDir)
      } else if (inlineAction.type === 'delete') {
        await api.sftpDelete(session.sessionId, inlineAction.paths)
        setInlineAction(null)
        await loadDirectory(currentDir)
      }
    } catch (err: any) {
      onNotify(`操作失败: ${err?.message || err}`, 'error')
    }
  }

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startY = e.clientY
    const startH = height
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(180, Math.min(560, startH - (ev.clientY - startY)))
      onResizeHeight(next)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <section
      ref={panelRef}
      style={{
        height,
        background: 'var(--bg-sidebar)',
      }}
      className="panel-card relative flex shrink-0 flex-col overflow-hidden"
      onClick={() => setContextMenu(null)}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={() => setDragOver(false)}
    >
      {/* Subtle Top Resize Pill */}
      <div
        onMouseDown={startResize}
        className="group absolute top-0 left-0 z-20 flex h-2 w-full cursor-row-resize items-center justify-center"
      >
        <div className="h-0.5 w-12 rounded-full bg-transparent transition-colors group-hover:bg-[var(--accent)]/60" />
      </div>

      {/* Drawer Tab Header */}
      <div
        className="flex h-[38px] shrink-0 items-center justify-between border-b px-3"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-1">
          <button
            onClick={() => onTabChange('files')}
            className="rounded-lg px-3 py-1.5 text-[12.5px] font-medium"
            style={{
              background: activeTab === 'files' ? 'var(--bg-active)' : 'transparent',
              color: activeTab === 'files' ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            文件管理
          </button>
          <button
            onClick={() => onTabChange('transfers')}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium"
            style={{
              background: activeTab === 'transfers' ? 'var(--bg-active)' : 'transparent',
              color: activeTab === 'transfers' ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            传输队列
            {activeTransferCount > 0 && (
              <span
                className="tabular-nums rounded-full px-1.5 py-0 text-[10px] font-semibold"
                style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
              >
                {activeTransferCount}
              </span>
            )}
          </button>
          <button
            onClick={() => onTabChange('snippets')}
            className="rounded-lg px-3 py-1.5 text-[12.5px] font-medium"
            style={{
              background: activeTab === 'snippets' ? 'var(--bg-active)' : 'transparent',
              color: activeTab === 'snippets' ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            快捷命令
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
          {terminalCwd && activeTab === 'files' && (
            <button
              onClick={() => void loadDirectory(terminalCwd)}
              title={`跳转到终端当前目录: ${terminalCwd}`}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
            >
              <Compass className="h-3.5 w-3.5" />
              <span className="max-w-[200px] truncate font-mono">{terminalCwd}</span>
            </button>
          )}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'transfers' ? (
        <div className="min-h-0 flex-1">
          <TransferQueue
            tasks={transfers}
            onCancel={(id) => void api.cancelTransfer(id)}
            onClearFinished={() => void api.clearTransfers(session.sessionId)}
            onUploadClick={() => void handleUploadDialog()}
          />
        </div>
      ) : activeTab === 'snippets' ? (
        <div className="min-h-0 flex-1">
          <SnippetsTab
            snippets={snippets}
            onExecute={onSendTerminalCommand}
            onSaveSnippet={onSaveSnippet}
            onDeleteSnippet={onDeleteSnippet}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Sleek Borderless SFTP Toolbar */}
          <div
            className="flex flex-wrap items-center gap-1.5 border-b px-2.5 py-1.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              onClick={goParent}
              disabled={!currentDir || currentDir === '/'}
              title="上级目录"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
            <button
              onClick={() => void loadDirectory(currentDir)}
              title="刷新目录"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>

            {/* Breadcrumb / Editable path */}
            <div
              className="flex h-8 min-w-[200px] flex-1 items-center overflow-hidden rounded-lg px-2.5 font-mono text-[12px] transition-all"
              style={{
                background: 'var(--bg-surface)',
                boxShadow: editingPath ? '0 0 0 1px var(--accent)' : undefined,
              }}
              onClick={() => {
                if (!editingPath) {
                  setPathDraft(currentDir || '/')
                  setEditingPath(true)
                }
              }}
            >
              {editingPath ? (
                <input
                  autoFocus
                  value={pathDraft}
                  onChange={(e) => setPathDraft(e.target.value)}
                  onBlur={() => setEditingPath(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      setEditingPath(false)
                      void loadDirectory(pathDraft.trim() || '/')
                    } else if (e.key === 'Escape') {
                      setEditingPath(false)
                    }
                  }}
                  className="w-full bg-transparent text-[var(--text-primary)] outline-none"
                />
              ) : (
                <div className="flex items-center overflow-x-auto whitespace-nowrap">
                  {breadcrumbs.map((b, idx) => (
                    <React.Fragment key={b.path}>
                      {idx > 0 && <ChevronRight className="mx-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />}
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          void loadDirectory(b.path)
                        }}
                        className="rounded-md px-1.5 py-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {b.label}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>

            {/* Filter */}
            <div
              className="flex h-8 w-40 items-center gap-1.5 rounded-lg px-2.5 focus-within:ring-1 focus-within:ring-[var(--accent)]/40"
              style={{ background: 'var(--bg-surface)' }}
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="过滤文件..."
                className="w-full bg-transparent text-[12px] text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
              />
            </div>

            {/* Action Buttons */}
            <button
              onClick={() => {
                if (currentDir) {
                  const quoted = `'${currentDir.replace(/'/g, "'\\''")}'`
                  onSendTerminalCommand(`cd ${quoted}`, true)
                }
              }}
              title="让终端切换到此目录"
              className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Terminal className="h-4 w-4" />
              <span className="hidden lg:inline">终端 cd</span>
            </button>
            <button
              onClick={() => setFollowTerminal((v) => !v)}
              title="开启后文件管理器自动跟随终端目录变化 (需 Shell 支持 OSC 7)"
              className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px]"
              style={{
                color: followTerminal ? 'var(--accent)' : 'var(--text-secondary)',
                background: followTerminal ? 'var(--accent-muted)' : 'transparent',
              }}
            >
              <Compass className="h-4 w-4" />
              <span className="hidden xl:inline">跟随终端</span>
            </button>
            <button
              onClick={onToggleHiddenFiles}
              title={showHiddenFiles ? '隐藏点文件' : '显示隐藏文件'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              style={{
                color: showHiddenFiles ? 'var(--accent)' : undefined,
                background: showHiddenFiles ? 'var(--accent-muted)' : undefined,
              }}
            >
              {showHiddenFiles ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
            </button>
            <button
              onClick={() => setInlineAction({ type: 'mkdir', value: '' })}
              title="新建文件夹"
              className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <FolderPlus className="h-4 w-4" />
              <span className="hidden md:inline">新建目录</span>
            </button>
            <button
              onClick={() => void handleUploadDialog()}
              title="上传本地文件到当前目录"
              className="flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-semibold shadow-sm hover:opacity-90"
              style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
            >
              <Upload className="h-4 w-4" />
              上传
            </button>
          </div>

          {/* Inline prompt bar */}
          {inlineAction && (
            <form
              onSubmit={submitInlineAction}
              className="flex items-center gap-2 border-b px-3.5 py-2 text-[12px]"
              style={{
                background: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {inlineAction.type === 'delete' ? (
                <>
                  <span className="text-[var(--danger)]">
                    确认永久删除 {inlineAction.paths.length} 个项目（目录将递归删除）？
                  </span>
                  <button
                    type="submit"
                    className="rounded-lg bg-[var(--danger)] px-3 py-1 font-medium text-white"
                  >
                    确认删除
                  </button>
                </>
              ) : (
                <>
                  <span className="text-[var(--text-secondary)]">
                    {inlineAction.type === 'mkdir' ? '新建文件夹：' : '重命名为：'}
                  </span>
                  <input
                    autoFocus
                    value={inlineAction.value}
                    onChange={(e) =>
                      setInlineAction({ ...inlineAction, value: e.target.value })
                    }
                    placeholder={inlineAction.type === 'mkdir' ? '输入文件夹名称' : '输入新名称'}
                    className="w-64 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[var(--text-primary)] outline-none focus:ring-1 focus:ring-[var(--accent)]/60"
                  />
                  <button
                    type="submit"
                    className="rounded-lg px-3 py-1 font-medium"
                    style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
                  >
                    确定
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setInlineAction(null)}
                className="rounded-lg px-2.5 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                取消
              </button>
            </form>
          )}

          {/* Error banner */}
          {error && (
            <div
              className="border-b bg-[rgba(251,113,133,0.12)] px-3.5 py-1.5 text-[12px] text-[var(--danger)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {error}
            </div>
          )}

          {/* Quick Path Sidebar + File Table */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* FinalShell-style quick directory shortcuts */}
            <div
              className="hidden w-[124px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-1.5 text-[12px] sm:flex"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--text-muted)]">
                常用目录
              </div>
              <button
                onClick={() => void loadDirectory('')}
                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Home className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate">用户目录</span>
              </button>
              {[
                { label: '根目录 /', path: '/' },
                { label: '/etc', path: '/etc' },
                { label: '/var/log', path: '/var/log' },
                { label: '/tmp', path: '/tmp' },
              ].map((item) => {
                const active = currentDir === item.path
                return (
                  <button
                    key={item.path}
                    onClick={() => void loadDirectory(item.path)}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: active ? 'var(--bg-active)' : undefined,
                      color: active ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    <HardDrive className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="truncate font-mono">{item.label}</span>
                  </button>
                )
              })}
              {terminalCwd && (
                <button
                  onClick={() => void loadDirectory(terminalCwd)}
                  title={`终端目录: ${terminalCwd}`}
                  className="mt-1 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--accent)] hover:bg-[var(--bg-hover)]"
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">终端目录</span>
                </button>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1">
              <table className="w-full border-collapse text-left text-[12px]">
              <thead
                className="sticky top-0 z-10 text-[11px] font-medium text-[var(--text-muted)]"
                style={{ background: 'var(--bg-sidebar)' }}
              >
                <tr>
                  <th
                    onClick={() => handleSort('name')}
                    className="cursor-pointer rounded-l-lg px-3 py-1.5 hover:text-[var(--text-primary)]"
                  >
                    名称 {sortField === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                  </th>
                  <th
                    onClick={() => handleSort('size')}
                    className="w-24 cursor-pointer px-3 py-1.5 text-right hover:text-[var(--text-primary)]"
                  >
                    大小 {sortField === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                  </th>
                  <th className="hidden w-28 px-3 py-1.5 font-mono sm:table-cell">权限</th>
                  <th
                    onClick={() => handleSort('modTime')}
                    className="w-36 cursor-pointer px-3 py-1.5 hover:text-[var(--text-primary)]"
                  >
                    修改时间 {sortField === 'modTime' ? (sortAsc ? '↑' : '↓') : ''}
                  </th>
                  <th className="w-28 rounded-r-lg px-3 py-1.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {displayedEntries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-[var(--text-muted)]">
                      {session.status !== 'connected'
                        ? '会话未连接'
                        : loading
                          ? '正在加载目录...'
                          : '当前目录为空（可直接拖入文件上传）'}
                    </td>
                  </tr>
                ) : (
                  displayedEntries.map((entry) => {
                    const selected = selectedPaths.includes(entry.path)
                    return (
                      <tr
                        key={entry.path}
                        onClick={() => setSelectedPaths([entry.path])}
                        onDoubleClick={() => {
                          if (entry.isDir) {
                            void loadDirectory(entry.path)
                          } else {
                            onOpenEditor(entry.path)
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setSelectedPaths([entry.path])
                          setContextMenu({
                            x: Math.max(8, Math.min(e.clientX, window.innerWidth - 180)),
                            y: Math.max(8, Math.min(e.clientY, window.innerHeight - 220)),
                            entry,
                          })
                        }}
                        className="group cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                        style={{
                          background: selected ? 'var(--bg-active)' : undefined,
                        }}
                      >
                        <td className="rounded-l-lg px-3 py-1.5">
                          <div className="flex items-center gap-2">
                            {entry.isDir ? (
                              <Folder className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                            ) : (
                              <FileText className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                            )}
                            <span className="truncate font-medium text-[var(--text-primary)]">
                              {entry.name}
                            </span>
                          </div>
                        </td>
                        <td className="tabular-nums px-3 py-1.5 text-right font-mono text-[11.5px] text-[var(--text-secondary)]">
                          {entry.isDir ? '-' : formatBytes(entry.size)}
                        </td>
                        <td className="hidden px-3 py-1.5 font-mono text-[11px] text-[var(--text-muted)] sm:table-cell">
                          {entry.mode}
                        </td>
                        <td className="tabular-nums px-3 py-1.5 font-mono text-[11px] text-[var(--text-muted)]">
                          {formatDateTime(entry.modTime)}
                        </td>
                        <td className="rounded-r-lg px-2.5 py-1 text-right">
                          <div className="flex items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                            {!entry.isDir && (
                              <>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    onOpenEditor(entry.path)
                                  }}
                                  title="在线编辑"
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--accent)]"
                                >
                                  <FileCode2 className="h-4 w-4" />
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void handleDownload(entry)
                                  }}
                                  title="下载"
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--accent)]"
                                >
                                  <Download className="h-4 w-4" />
                                </button>
                              </>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                setInlineAction({ type: 'delete', paths: [entry.path] })
                              }}
                              title="删除"
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* Drag & Drop visual overlay */}
      {dragOver && (
        <div
          className="pointer-events-none absolute inset-2.5 z-30 flex items-center justify-center rounded-xl border-2 border-dashed backdrop-blur-sm"
          style={{
            borderColor: 'var(--accent)',
            background: 'rgba(17, 19, 23, 0.72)',
          }}
        >
          <div className="text-center">
            <Upload className="mx-auto mb-2 h-8 w-8 text-[var(--accent)]" />
            <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              松开即可上传到 {currentDir || '/'}
            </p>
          </div>
        </div>
      )}

      {/* File Context Menu */}
      {contextMenu && (
        <div
          className="fixed z-50 min-w-[158px] rounded-xl border p-1.5 backdrop-blur-md"
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
            background: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-modal)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.entry.isDir ? (
            <button
              onClick={() => {
                void loadDirectory(contextMenu.entry.path)
                setContextMenu(null)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Folder className="h-3.5 w-3.5 text-[var(--accent)]" /> 打开目录
            </button>
          ) : (
            <>
              <button
                onClick={() => {
                  onOpenEditor(contextMenu.entry.path)
                  setContextMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" /> 在线编辑
              </button>
              <button
                onClick={() => {
                  void handleDownload(contextMenu.entry)
                  setContextMenu(null)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Download className="h-3.5 w-3.5" /> 下载到本地
              </button>
            </>
          )}
          <button
            onClick={() => {
              setInlineAction({
                type: 'rename',
                entry: contextMenu.entry,
                value: contextMenu.entry.name,
              })
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            重命名
          </button>
          <button
            onClick={() => {
              void writeClipboardText(contextMenu.entry.path)
              onNotify(`已复制路径: ${contextMenu.entry.path}`)
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Copy className="h-3.5 w-3.5" /> 复制完整路径
          </button>
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            onClick={() => {
              setInlineAction({ type: 'delete', paths: [contextMenu.entry.path] })
              setContextMenu(null)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[var(--danger)] hover:bg-[var(--bg-hover)]"
          >
            <Trash2 className="h-3.5 w-3.5" /> 删除
          </button>
        </div>
      )}
    </section>
  )
}
