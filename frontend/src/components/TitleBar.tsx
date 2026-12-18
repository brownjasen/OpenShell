import React from 'react'
import {
  Minus,
  Moon,
  PanelLeft,
  Plus,
  Settings,
  Square,
  Sun,
  Terminal,
  X,
} from 'lucide-react'
import type { TabItem } from '../types'

interface TitleBarProps {
  tabs: TabItem[]
  activeTabId: string
  sidebarOpen: boolean
  theme: 'dark' | 'light'
  onToggleSidebar: () => void
  onSelectTab: (id: string) => void
  onCloseTab: (id: string) => void
  onNewWelcomeTab: () => void
  onToggleTheme: () => void
  onOpenSettings: () => void
  onMinimize: () => void
  onMaximize: () => void
  onCloseWindow: () => void
}

export const TitleBar: React.FC<TitleBarProps> = ({
  tabs,
  activeTabId,
  sidebarOpen,
  theme,
  onToggleSidebar,
  onSelectTab,
  onCloseTab,
  onNewWelcomeTab,
  onToggleTheme,
  onOpenSettings,
  onMinimize,
  onMaximize,
  onCloseWindow,
}) => {
  return (
    <header
      className="wails-drag flex h-[40px] shrink-0 items-center px-2.5"
      style={{ background: 'var(--bg-app)' }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('.wails-nodrag')) return
        onMaximize()
      }}
    >
      {/* Left: Sidebar toggle + Brand */}
      <div className="wails-nodrag flex items-center gap-2 pr-2">
        <button
          onClick={onToggleSidebar}
          title={sidebarOpen ? '收起主机列表 (Ctrl+B)' : '展开主机列表 (Ctrl+B)'}
          className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
          style={{ color: sidebarOpen ? 'var(--accent)' : 'var(--text-secondary)' }}
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 px-0.5">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-lg"
            style={{ background: 'var(--accent-muted)', color: 'var(--accent)' }}
          >
            <Terminal className="h-3.5 w-3.5" />
          </span>
          <span className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
            OpenShell
          </span>
        </div>
      </div>

      {/* Center: Session Tabs */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-1">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId
          const dotColor =
            tab.type === 'welcome'
              ? 'var(--accent)'
              : tab.status === 'connected'
                ? 'var(--success)'
                : tab.status === 'connecting'
                  ? 'var(--warn)'
                  : 'var(--danger)'
          return (
            <div
              key={tab.id}
              onClick={() => onSelectTab(tab.id)}
              className="wails-nodrag group flex h-[30px] max-w-[208px] min-w-[116px] cursor-pointer items-center gap-2 rounded-lg px-3 text-[12px] transition-all"
              style={{
                background: active ? 'var(--bg-elevated)' : 'transparent',
                boxShadow: active
                  ? '0 1px 4px rgba(0, 0, 0, 0.14), var(--highlight-top)'
                  : undefined,
                border: active ? '1px solid var(--border-subtle)' : '1px solid transparent',
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: dotColor }}
              />
              <span className="min-w-0 flex-1 truncate font-medium">{tab.title}</span>
              {tab.type === 'session' || tabs.length > 1 ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    onCloseTab(tab.id)
                  }}
                  title="关闭标签"
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md opacity-0 hover:bg-[var(--bg-hover)] group-hover:opacity-100"
                  style={{ opacity: active ? 0.75 : undefined }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          )
        })}

        <button
          onClick={onNewWelcomeTab}
          title="打开快速连接 / 欢迎页"
          className="wails-nodrag flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* Right: Actions + Window Controls */}
      <div className="wails-nodrag flex items-center gap-1 pl-2">
        <button
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
        <button
          onClick={onOpenSettings}
          title="设置"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Settings className="h-4 w-4" />
        </button>

        <div className="mx-1 h-4 w-px rounded-full bg-[var(--border-subtle)]" />

        <button
          onClick={onMinimize}
          title="最小化"
          className="flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          onClick={onMaximize}
          title="最大化 / 还原"
          className="flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Square className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={onCloseWindow}
          title="退出"
          className="flex h-8 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[rgba(251,113,133,0.9)] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </header>
  )
}
