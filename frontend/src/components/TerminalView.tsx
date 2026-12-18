import React, { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  RefreshCw,
  Search,
  TerminalSquare,
  X,
} from 'lucide-react'
import { api, onEvent, readClipboardText, writeClipboardText } from '../api'
import type { Preferences, SessionInfo } from '../types'
import { base64ToUint8Array } from '../utils/format'

interface TerminalViewProps {
  session: SessionInfo
  active: boolean
  preferences: Preferences
  bottomOpen: boolean
  onToggleBottom: () => void
  onOpenSnippets: () => void
  onReconnect: () => void
  onFocusReady?: (focusFn: () => void) => void
}

const SOFT_DARK_TERMINAL_THEME = {
  background: '#12151c',
  foreground: '#dce2ec',
  cursor: '#7aa2f7',
  cursorAccent: '#12151c',
  selectionBackground: 'rgba(108, 160, 246, 0.26)',
  black: '#1f2330',
  red: '#f7768e',
  green: '#73daca',
  yellow: '#e0af68',
  blue: '#7aa2f7',
  magenta: '#bb9af7',
  cyan: '#7dcfff',
  white: '#c0caf5',
  brightBlack: '#565f89',
  brightRed: '#ff94a8',
  brightGreen: '#9ece6a',
  brightYellow: '#f0c674',
  brightBlue: '#8db4ff',
  brightMagenta: '#c7a9ff',
  brightCyan: '#96dcff',
  brightWhite: '#edf2f8',
}

export const TerminalView: React.FC<TerminalViewProps> = ({
  session,
  active,
  preferences,
  bottomOpen,
  onToggleBottom,
  onOpenSnippets,
  onReconnect,
  onFocusReady,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchAddonRef = useRef<SearchAddon | null>(null)
  const prefsRef = useRef(preferences)
  prefsRef.current = preferences

  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'block',
      fontFamily: prefsRef.current.terminalFontFamily,
      fontSize: prefsRef.current.terminalFontSize,
      lineHeight: 1.28,
      scrollback: 8000,
      allowProposedApi: true,
      theme: SOFT_DARK_TERMINAL_THEME,
    })

    const fit = new FitAddon()
    const searchAddon = new SearchAddon()
    const webLinks = new WebLinksAddon()

    term.loadAddon(fit)
    term.loadAddon(searchAddon)
    term.loadAddon(webLinks)
    term.open(el)

    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => webgl.dispose())
      term.loadAddon(webgl)
    } catch {
      // Fallback gracefully to canvas/dom renderer
    }

    fit.fit()
    termRef.current = term
    fitRef.current = fit
    searchAddonRef.current = searchAddon
    onFocusReady?.(() => term.focus())

    const sendPaste = async () => {
      try {
        const txt = await readClipboardText()
        if (txt) {
          term.paste(txt)
        }
      } catch {
        // ignore clipboard errors
      }
    }

    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (ev.type !== 'keydown') return true

      if (ev.ctrlKey && ev.shiftKey && ev.key.toUpperCase() === 'C') {
        const sel = term.getSelection()
        if (sel) {
          void writeClipboardText(sel)
        }
        return false
      }
      if (ev.ctrlKey && ev.shiftKey && ev.key.toUpperCase() === 'V') {
        void sendPaste()
        return false
      }
      if (ev.ctrlKey && ev.shiftKey && ev.key.toUpperCase() === 'F') {
        setSearchOpen(true)
        setTimeout(() => searchInputRef.current?.focus(), 20)
        return false
      }
      return true
    })

    const selDispose = term.onSelectionChange(() => {
      if (prefsRef.current.copyOnSelect) {
        const sel = term.getSelection()
        if (sel) {
          void writeClipboardText(sel)
        }
      }
    })

    const dataDispose = term.onData((data) => {
      void api.sendTerminalInput(session.sessionId, data)
    })

    let resizeTimer: number | undefined
    const emitResize = () => {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        if (!termRef.current || !fitRef.current) return
        try {
          fitRef.current.fit()
          void api.resizeTerminal(session.sessionId, term.rows, term.cols)
        } catch {
          // ignore fit while hidden
        }
      }, 60)
    }

    const observer = new ResizeObserver(() => {
      if (el.offsetWidth > 0 && el.offsetHeight > 0) {
        emitResize()
      }
    })
    observer.observe(el)

    void api.resizeTerminal(session.sessionId, term.rows, term.cols)

    const offData = onEvent<string>(`terminal:data:${session.sessionId}`, (b64) => {
      if (b64) {
        term.write(base64ToUint8Array(b64))
      }
    })

    let disposed = false
    void api
      .attachTerminal(session.sessionId)
      .then((initialB64) => {
        if (!disposed && initialB64) {
          term.write(base64ToUint8Array(initialB64))
        }
      })
      .catch(() => {
        // ignore if session already closed
      })

    return () => {
      disposed = true
      window.clearTimeout(resizeTimer)
      observer.disconnect()
      offData()
      selDispose.dispose()
      dataDispose.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
      searchAddonRef.current = null
    }
  }, [session.sessionId])

  useEffect(() => {
    const term = termRef.current
    const fit = fitRef.current
    if (!term || !fit) return
    term.options.fontSize = preferences.terminalFontSize
    term.options.fontFamily = preferences.terminalFontFamily
    if (active) {
      try {
        fit.fit()
        void api.resizeTerminal(session.sessionId, term.rows, term.cols)
      } catch {
        // ignore
      }
    }
  }, [preferences.terminalFontSize, preferences.terminalFontFamily, active, session.sessionId])

  useEffect(() => {
    if (!active) return
    const timer = window.setTimeout(() => {
      if (fitRef.current && termRef.current) {
        try {
          fitRef.current.fit()
          void api.resizeTerminal(session.sessionId, termRef.current.rows, termRef.current.cols)
          termRef.current.focus()
        } catch {
          // ignore
        }
      }
    }, 30)
    return () => window.clearTimeout(timer)
  }, [active, session.sessionId])

  const handleContextMenu = async (e: React.MouseEvent) => {
    if (!preferences.rightClickPaste) return
    e.preventDefault()
    const term = termRef.current
    if (!term) return
    const sel = term.getSelection()
    if (sel) {
      await writeClipboardText(sel)
      term.clearSelection()
      return
    }
    const text = await readClipboardText()
    if (text) {
      term.paste(text)
    }
  }

  const findNext = (backward = false) => {
    if (!searchQuery || !searchAddonRef.current) return
    if (backward) {
      searchAddonRef.current.findPrevious(searchQuery)
    } else {
      searchAddonRef.current.findNext(searchQuery)
    }
  }

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      style={{ background: 'var(--bg-terminal)' }}
      onContextMenu={handleContextMenu}
    >
      {/* Disconnected Banner */}
      {session.status !== 'connected' && (
        <div
          className="mx-3 mt-2 flex items-center justify-between rounded-xl px-3.5 py-2 text-[12px]"
          style={{
            background: 'rgba(251, 113, 133, 0.12)',
            border: '1px solid rgba(251, 113, 133, 0.25)',
            color: '#fda4af',
          }}
        >
          <span className="truncate">
            连接已断开{session.error ? `：${session.error}` : ''}
          </span>
          <button
            onClick={onReconnect}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--danger)] px-3 py-1 text-[11.5px] font-semibold text-white hover:opacity-90"
          >
            <RefreshCw className="h-3 w-3" />
            立即重连
          </button>
        </div>
      )}

      {/* Floating mini utility capsule (top-right, clear & balanced) */}
      {!searchOpen && (
        <div
          className="absolute top-2.5 right-3 z-10 flex items-center gap-1 rounded-xl border px-1.5 py-1 opacity-80 backdrop-blur-md transition-opacity hover:opacity-100"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            onClick={() => {
              setSearchOpen(true)
              setTimeout(() => searchInputRef.current?.focus(), 20)
            }}
            title="查找输出 (Ctrl+Shift+F)"
            className="flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">查找</span>
          </button>
          <button
            onClick={onOpenSnippets}
            title="快捷命令"
            className="flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <TerminalSquare className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">命令</span>
          </button>
          <button
            onClick={onToggleBottom}
            title={bottomOpen ? '收起 SFTP 面板' : '展开 SFTP 面板'}
            className="flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium"
            style={{
              color: bottomOpen ? 'var(--accent)' : 'var(--text-secondary)',
              background: bottomOpen ? 'var(--accent-muted)' : 'transparent',
            }}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>SFTP</span>
            {bottomOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      )}

      {/* Search Overlay */}
      {searchOpen && (
        <div
          className="absolute top-3 right-4 z-20 flex items-center gap-1 rounded-xl border px-2.5 py-1.5 backdrop-blur-md"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-modal)',
          }}
        >
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              if (e.target.value) {
                searchAddonRef.current?.findNext(e.target.value)
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') findNext(e.shiftKey)
              if (e.key === 'Escape') {
                setSearchOpen(false)
                termRef.current?.focus()
              }
            }}
            placeholder="查找终端输出..."
            className="w-44 bg-transparent px-1 py-0.5 text-[12px] text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
          />
          <button
            onClick={() => findNext(true)}
            title="上一个 (Shift+Enter)"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
          <button
            onClick={() => findNext(false)}
            title="下一个 (Enter)"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <ArrowDown className="h-4 w-4" />
          </button>
          <button
            onClick={() => {
              setSearchOpen(false)
              termRef.current?.focus()
            }}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* xterm mount point */}
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden" />
    </div>
  )
}
