import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { api, onEvent } from './api'
import { HostKeyModal } from './components/HostKeyModal'
import { HostModal } from './components/HostModal'
import { HostSidebar } from './components/HostSidebar'
import { LeftMonitorPanel } from './components/LeftMonitorPanel'
import { RemoteEditorModal } from './components/RemoteEditorModal'
import { SettingsModal } from './components/SettingsModal'
import { SftpPanel, type BottomTabKey } from './components/SftpPanel'
import { TerminalView } from './components/TerminalView'
import { TitleBar } from './components/TitleBar'
import { WelcomeView } from './components/WelcomeView'
import type {
  HostConfig,
  HostKeyPrompt,
  MonitorHistoryPoint,
  MonitorSnapshot,
  Preferences,
  SessionInfo,
  Snippet,
  TabItem,
  TransferTask,
} from './types'

const DEFAULT_PREFS: Preferences = {
  theme: 'dark',
  terminalFontSize: 14,
  terminalFontFamily:
    "'JetBrains Mono', 'Cascadia Mono', 'Consolas', 'Microsoft YaHei UI', monospace",
  copyOnSelect: false,
  rightClickPaste: true,
  sidebarWidth: 256,
  bottomPanelHeight: 270,
  showMonitor: true,
  showHiddenFiles: false,
}

export function App() {
  const [hosts, setHosts] = useState<HostConfig[]>([])
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFS)
  const [snippets, setSnippets] = useState<Snippet[]>([])
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarMode, setSidebarMode] = useState<'hosts' | 'monitor'>('hosts')

  const [tabs, setTabs] = useState<TabItem[]>([
    { id: 'welcome', type: 'welcome', title: '快速连接' },
  ])
  const [activeTabId, setActiveTabId] = useState<string>('welcome')

  // Per-session UI states
  const [bottomOpenMap, setBottomOpenMap] = useState<Record<string, boolean>>({})
  const [bottomTabMap, setBottomTabMap] = useState<Record<string, BottomTabKey>>({})
  const [monitors, setMonitors] = useState<Record<string, MonitorSnapshot>>({})
  const [monitorHistory, setMonitorHistory] = useState<Record<string, MonitorHistoryPoint[]>>({})
  const [cwds, setCwds] = useState<Record<string, string>>({})
  const [transfers, setTransfers] = useState<TransferTask[]>([])
  const focusMapRef = useRef<Record<string, () => void>>({})

  // Modals & notifications
  const [hostModal, setHostModal] = useState<{
    open: boolean
    mode: 'save' | 'quick-connect'
    initial?: Partial<HostConfig>
  }>({ open: false, mode: 'save' })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [hostKeyQueue, setHostKeyQueue] = useState<HostKeyPrompt[]>([])
  const [editorTarget, setEditorTarget] = useState<{
    sessionId: string
    path: string
  } | null>(null)
  const [connectingLabel, setConnectingLabel] = useState<string | null>(null)
  const [toast, setToast] = useState<{ msg: string; type: 'info' | 'error' } | null>(null)
  const [dropEvent, setDropEvent] = useState<{
    sessionId: string
    id: number
    paths: string[]
  } | null>(null)

  const activeTabIdRef = useRef(activeTabId)
  activeTabIdRef.current = activeTabId

  const notify = useCallback((msg: string, type: 'info' | 'error' = 'info') => {
    setToast({ msg, type })
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3800)
    return () => window.clearTimeout(timer)
  }, [toast])

  // Apply theme attribute
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme)
  }, [prefs.theme])

  // Initial load from Go backend
  useEffect(() => {
    void (async () => {
      try {
        const [h, p, s] = await Promise.all([
          api.listHosts(),
          api.getPreferences(),
          api.listSnippets(),
        ])
        setHosts(h || [])
        if (p) setPrefs(p)
        setSnippets(s || [])
      } catch (err: any) {
        notify(`初始化配置失败: ${err?.message || err}`, 'error')
      }
    })()
  }, [notify])

  // Global keyboard shortcuts (Ctrl+B toggle sidebar)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setSidebarOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Prevent WebView2 from navigating when dropping files anywhere on the window
  useEffect(() => {
    const preventNav = (e: DragEvent) => {
      e.preventDefault()
    }
    window.addEventListener('dragover', preventNav)
    window.addEventListener('drop', preventNav)
    return () => {
      window.removeEventListener('dragover', preventNav)
      window.removeEventListener('drop', preventNav)
    }
  }, [])

  // Subscribe to global backend events
  useEffect(() => {
    const offHostKey = onEvent<HostKeyPrompt>('ssh:hostkey:prompt', (prompt) => {
      if (prompt?.requestId) {
        setHostKeyQueue((q) => [...q, prompt])
      }
    })
    const offMonitor = onEvent<MonitorSnapshot>('monitor:update', (snap) => {
      if (snap?.sessionId) {
        setMonitors((prev) => ({ ...prev, [snap.sessionId]: snap }))
        if (snap.available) {
          setMonitorHistory((prev) => {
            const list = prev[snap.sessionId] || []
            const next = [
              ...list,
              {
                cpu: snap.cpuPercent,
                mem: snap.memPercent,
                rx: snap.netRxBytesPerSec,
                tx: snap.netTxBytesPerSec,
              },
            ].slice(-30)
            return { ...prev, [snap.sessionId]: next }
          })
        }
      }
    })
    const offTransfer = onEvent<TransferTask[]>('transfer:update', (list) => {
      if (Array.isArray(list)) {
        setTransfers(list)
      }
    })
    const offDrop = onEvent<{ paths?: string[] }>('app:file-drop', (payload) => {
      const paths = payload?.paths || []
      if (paths.length === 0) return
      const curId = activeTabIdRef.current
      if (!curId || curId === 'welcome') {
        notify('请先打开并连接到一个服务器会话，再拖入文件上传', 'error')
        return
      }
      setBottomOpenMap((prev) => ({ ...prev, [curId]: true }))
      setDropEvent({ sessionId: curId, id: Date.now(), paths })
    })

    return () => {
      offHostKey()
      offMonitor()
      offTransfer()
      offDrop()
    }
  }, [notify])

  // Automatically switch left panel between Host List (welcome) and Monitor (session)
  useEffect(() => {
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (activeTab?.type === 'session') {
      setSidebarMode('monitor')
    } else {
      setSidebarMode('hosts')
    }
  }, [activeTabId, tabs])

  // Tell backend which session should be actively monitored
  useEffect(() => {
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (activeTab?.type === 'session' && activeTab.status === 'connected') {
      void api.setMonitorActive(activeTab.id, prefs.showMonitor)
    } else {
      void api.setMonitorActive('', false)
    }
  }, [activeTabId, tabs, prefs.showMonitor])

  // Per-session closed/CWD subscriptions
  const sessionCleanupMapRef = useRef<Record<string, () => void>>({})
  useEffect(() => {
    for (const tab of tabs) {
      if (tab.type !== 'session') continue
      const sid = tab.id
      if (sessionCleanupMapRef.current[sid]) continue

      const offClose = onEvent<string>(`session:closed:${sid}`, (reason) => {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === sid && t.session
              ? {
                  ...t,
                  status: 'disconnected',
                  session: { ...t.session, status: 'disconnected', error: reason },
                }
              : t
          )
        )
      })
      const offCwd = onEvent<string>(`terminal:cwd:${sid}`, (cwd) => {
        if (cwd) {
          setCwds((prev) => ({ ...prev, [sid]: cwd }))
        }
      })
      sessionCleanupMapRef.current[sid] = () => {
        offClose()
        offCwd()
      }
    }
  }, [tabs])

  useEffect(() => {
    return () => {
      Object.values(sessionCleanupMapRef.current).forEach((cleanup) => cleanup())
      sessionCleanupMapRef.current = {}
    }
  }, [])

  const updatePreferences = useCallback((next: Preferences) => {
    setPrefs(next)
    void api.savePreferences(next).catch(() => {})
  }, [])

  const openSessionTab = useCallback((info: SessionInfo) => {
    setTabs((prev) => [
      ...prev,
      {
        id: info.sessionId,
        type: 'session',
        title: info.title || info.host,
        host: info.host,
        status: 'connected',
        session: info,
      },
    ])
    setBottomOpenMap((prev) => ({ ...prev, [info.sessionId]: true }))
    setBottomTabMap((prev) => ({ ...prev, [info.sessionId]: 'files' }))
    setActiveTabId(info.sessionId)
    setSidebarMode('monitor')
  }, [])

  const handleConnectHost = async (host: HostConfig) => {
    setConnectingLabel(`${host.username}@${host.host}:${host.port}`)
    try {
      const info = await api.connectHost(host.id, 120, 32)
      openSessionTab(info)
      const updated = await api.listHosts()
      setHosts(updated || [])
    } catch (err: any) {
      notify(err?.message || String(err), 'error')
    } finally {
      setConnectingLabel(null)
    }
  }

  const handleReconnect = async (sessionId: string) => {
    try {
      const info = await api.reconnectSession(sessionId, 120, 32)
      setTabs((prev) =>
        prev.map((t) =>
          t.id === sessionId
            ? { ...t, status: 'connected', session: { ...info, status: 'connected', error: '' } }
            : t
        )
      )
      notify('已重新建立 SSH 连接')
    } catch (err: any) {
      notify(`重连失败: ${err?.message || err}`, 'error')
    }
  }

  const handleCloseTab = (tabId: string) => {
    const target = tabs.find((t) => t.id === tabId)
    if (target?.type === 'session') {
      sessionCleanupMapRef.current[tabId]?.()
      delete sessionCleanupMapRef.current[tabId]
      void api.closeSession(tabId)
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== tabId)
      if (next.length === 0) {
        const welcome: TabItem = { id: 'welcome', type: 'welcome', title: '快速连接' }
        setActiveTabId('welcome')
        return [welcome]
      }
      if (activeTabId === tabId) {
        const idx = prev.findIndex((t) => t.id === tabId)
        const fallback = next[Math.max(0, idx - 1)] || next[0]
        setActiveTabId(fallback.id)
      }
      return next
    })
  }

  const handleNewWelcomeTab = () => {
    const existing = tabs.find((t) => t.id === 'welcome')
    if (existing) {
      setActiveTabId('welcome')
      return
    }
    setTabs((prev) => [{ id: 'welcome', type: 'welcome', title: '快速连接' }, ...prev])
    setActiveTabId('welcome')
  }

  const handleHostModalSubmit = async (cfg: HostConfig, saveToHosts: boolean) => {
    if (hostModal.mode === 'quick-connect') {
      setConnectingLabel(`${cfg.username}@${cfg.host}:${cfg.port}`)
      try {
        const info = await api.quickConnect(cfg, saveToHosts, 120, 32)
        openSessionTab(info)
        if (saveToHosts) {
          const updated = await api.listHosts()
          setHosts(updated || [])
        }
      } finally {
        setConnectingLabel(null)
      }
      return
    }

    await api.saveHost(cfg)
    const updated = await api.listHosts()
    setHosts(updated || [])
    notify(`已保存主机 ${cfg.name || cfg.host}`)
  }

  const handleDeleteHost = async (host: HostConfig) => {
    try {
      await api.deleteHost(host.id)
      setHosts((prev) => prev.filter((h) => h.id !== host.id))
      notify(`已删除主机 ${host.name || host.host}`)
    } catch (err: any) {
      notify(`删除失败: ${err?.message || err}`, 'error')
    }
  }

  const handleHostKeyDecision = (accept: boolean) => {
    const cur = hostKeyQueue[0]
    if (!cur) return
    setHostKeyQueue((q) => q.slice(1))
    void api.respondHostKey(cur.requestId, accept)
  }

  const groups = useMemo(() => {
    const set = new Set<string>(['默认分组'])
    for (const h of hosts) {
      if (h.group) set.add(h.group)
    }
    return Array.from(set)
  }, [hosts])

  const activeSessionTab = useMemo(() => {
    const cur = tabs.find((t) => t.id === activeTabId)
    if (cur?.type === 'session' && cur.session) return cur.session
    return tabs.find((t) => t.type === 'session' && t.session)?.session
  }, [tabs, activeTabId])

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden" style={{ background: 'var(--bg-app)' }}>
      {/* Top Custom TitleBar + Tabs */}
      <TitleBar
        tabs={tabs}
        activeTabId={activeTabId}
        sidebarOpen={sidebarOpen}
        theme={prefs.theme}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onNewWelcomeTab={handleNewWelcomeTab}
        onToggleTheme={() =>
          updatePreferences({ ...prefs, theme: prefs.theme === 'dark' ? 'light' : 'dark' })
        }
        onOpenSettings={() => setSettingsOpen(true)}
        onMinimize={() => void api.windowMinimize()}
        onMaximize={() => void api.windowToggleMaximise()}
        onCloseWindow={() => void api.windowClose()}
      />

      {/* Main Workspace (FinalShell-style Left Monitor / Host Switch + Right Terminal & SFTP) */}
      <div className="flex min-h-0 flex-1 gap-2 overflow-hidden px-2 pb-2 pt-0.5">
        {sidebarOpen &&
          (sidebarMode === 'monitor' && activeSessionTab ? (
            <LeftMonitorPanel
              session={activeSessionTab}
              snapshot={monitors[activeSessionTab.sessionId]}
              history={monitorHistory[activeSessionTab.sessionId] || []}
              width={prefs.sidebarWidth}
              showMonitor={prefs.showMonitor}
              onResizeWidth={(w) => updatePreferences({ ...prefs, sidebarWidth: w })}
              onSwitchToHosts={() => setSidebarMode('hosts')}
              onToggleMonitor={() =>
                updatePreferences({ ...prefs, showMonitor: !prefs.showMonitor })
              }
              onReconnect={() => void handleReconnect(activeSessionTab.sessionId)}
            />
          ) : (
            <HostSidebar
              hosts={hosts}
              width={prefs.sidebarWidth}
              hasActiveSession={!!activeSessionTab}
              onSwitchToMonitor={() => setSidebarMode('monitor')}
              onResizeWidth={(w) => updatePreferences({ ...prefs, sidebarWidth: w })}
              onConnect={(h) => void handleConnectHost(h)}
              onAddHost={() => setHostModal({ open: true, mode: 'save', initial: {} })}
              onEditHost={(h) => setHostModal({ open: true, mode: 'save', initial: h })}
              onDuplicateHost={(h) =>
                setHostModal({
                  open: true,
                  mode: 'save',
                  initial: { ...h, id: '', name: `${h.name || h.host} (副本)` },
                })
              }
              onDeleteHost={(h) => void handleDeleteHost(h)}
              onImportHosts={() =>
                void api
                  .importHosts()
                  .then((list) => {
                    setHosts(list || [])
                    notify('主机配置导入完成')
                  })
                  .catch((err) => notify(`导入失败: ${err?.message || err}`, 'error'))
              }
              onExportHosts={() =>
                void api
                  .exportHosts()
                  .then((p) => {
                    if (p) notify(`已导出到 ${p}`)
                  })
                  .catch((err) => notify(`导出失败: ${err?.message || err}`, 'error'))
              }
            />
          ))}

        {/* Right Tab Viewport */}
        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId
            if (tab.type === 'welcome') {
              return (
                <div
                  key={tab.id}
                  className={isActive ? 'flex min-h-0 flex-1' : 'hidden'}
                >
                  <WelcomeView
                    hosts={hosts}
                    onConnectHost={(h) => void handleConnectHost(h)}
                    onQuickConnectTrigger={(parsed) =>
                      setHostModal({
                        open: true,
                        mode: 'quick-connect',
                        initial: {
                          name: `${parsed.username}@${parsed.host}`,
                          host: parsed.host,
                          port: parsed.port,
                          username: parsed.username,
                          authType: 'PASSWORD',
                        },
                      })
                    }
                    onAddHost={() => setHostModal({ open: true, mode: 'save', initial: {} })}
                  />
                </div>
              )
            }

            const session = tab.session!
            const bottomOpen = bottomOpenMap[session.sessionId] ?? true
            const bottomTab = bottomTabMap[session.sessionId] ?? 'files'
            const sessionTransfers = transfers.filter(
              (t) => t.sessionId === session.sessionId
            )

            return (
              <div
                key={tab.id}
                className={
                  isActive ? 'flex min-h-0 flex-1 flex-col gap-2 overflow-hidden' : 'hidden'
                }
              >
                <div
                  className="panel-card flex min-h-0 flex-1 flex-col overflow-hidden"
                  style={{ background: 'var(--bg-terminal)' }}
                >
                  <TerminalView
                    session={session}
                    active={isActive}
                    preferences={prefs}
                    bottomOpen={bottomOpen}
                    onToggleBottom={() =>
                      setBottomOpenMap((prev) => ({
                        ...prev,
                        [session.sessionId]: !bottomOpen,
                      }))
                    }
                    onOpenSnippets={() => {
                      setBottomOpenMap((prev) => ({ ...prev, [session.sessionId]: true }))
                      setBottomTabMap((prev) => ({ ...prev, [session.sessionId]: 'snippets' }))
                    }}
                    onReconnect={() => void handleReconnect(session.sessionId)}
                    onFocusReady={(fn) => {
                      focusMapRef.current[session.sessionId] = fn
                    }}
                  />
                </div>

                {bottomOpen && (
                  <SftpPanel
                    session={session}
                    activeTab={bottomTab}
                    onTabChange={(k) =>
                      setBottomTabMap((prev) => ({ ...prev, [session.sessionId]: k }))
                    }
                    height={prefs.bottomPanelHeight}
                    onResizeHeight={(h) =>
                      updatePreferences({ ...prefs, bottomPanelHeight: h })
                    }
                    showHiddenFiles={prefs.showHiddenFiles}
                    onToggleHiddenFiles={() =>
                      updatePreferences({
                        ...prefs,
                        showHiddenFiles: !prefs.showHiddenFiles,
                      })
                    }
                    transfers={sessionTransfers}
                    snippets={snippets}
                    terminalCwd={cwds[session.sessionId]}
                    onOpenEditor={(path) =>
                      setEditorTarget({ sessionId: session.sessionId, path })
                    }
                    onSendTerminalCommand={(cmd, autoSend) => {
                      void api.sendTerminalInput(
                        session.sessionId,
                        autoSend ? `${cmd}\r` : cmd
                      )
                      focusMapRef.current[session.sessionId]?.()
                    }}
                    onSaveSnippet={async (item) => {
                      const next = await api.saveSnippet(item)
                      setSnippets(next || [])
                    }}
                    onDeleteSnippet={async (id) => {
                      const next = await api.deleteSnippet(id)
                      setSnippets(next || [])
                    }}
                    onNotify={notify}
                    externalDropTick={
                      dropEvent?.sessionId === session.sessionId ? dropEvent : null
                    }
                  />
                )}
              </div>
            )
          })}

          {/* Connecting overlay */}
          {connectingLabel && (
            <div className="absolute inset-0 z-40 flex items-center justify-center rounded-xl bg-black/40 backdrop-blur-sm">
              <div
                className="flex items-center gap-3 rounded-2xl border px-5 py-3.5"
                style={{
                  background: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: 'var(--shadow-modal)',
                }}
              >
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                <span className="text-[13px] font-medium text-[var(--text-primary)]">
                  正在连接 <span className="font-mono">{connectingLabel}</span> ...
                </span>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Modals */}
      <HostModal
        open={hostModal.open}
        mode={hostModal.mode}
        initial={hostModal.initial}
        groups={groups}
        onClose={() => setHostModal({ open: false, mode: 'save' })}
        onSubmit={handleHostModalSubmit}
      />

      <HostKeyModal
        prompt={hostKeyQueue[0] || null}
        onDecision={handleHostKeyDecision}
      />

      <RemoteEditorModal
        sessionId={editorTarget?.sessionId || null}
        remotePath={editorTarget?.path || null}
        onClose={() => setEditorTarget(null)}
      />

      <SettingsModal
        open={settingsOpen}
        preferences={prefs}
        onUpdate={updatePreferences}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Toast */}
      {toast && (
        <div
          className="fixed right-4 bottom-4 z-50 max-w-[380px] rounded-xl border px-4 py-2.5 text-[12.5px] backdrop-blur-md"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: toast.type === 'error' ? 'var(--danger)' : 'var(--border-strong)',
            color: toast.type === 'error' ? '#fda4af' : 'var(--text-primary)',
            boxShadow: 'var(--shadow-modal)',
          }}
        >
          {toast.msg}
        </div>
      )}
    </div>
  )
}

export default App
