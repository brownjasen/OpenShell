import React from 'react'
import { X } from 'lucide-react'
import type { Preferences } from '../types'

interface SettingsModalProps {
  open: boolean
  preferences: Preferences
  onUpdate: (next: Preferences) => void
  onClose: () => void
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  preferences,
  onUpdate,
  onClose,
}) => {
  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-[450px] rounded-2xl border"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h3 className="text-[14.5px] font-semibold text-[var(--text-primary)]">偏好设置</h3>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-[12.5px]">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium text-[var(--text-primary)]">界面主题</div>
              <div className="text-[11px] text-[var(--text-muted)]">深色温润石墨 / 浅色瓷白</div>
            </div>
            <div
              className="flex rounded-xl p-1"
              style={{ background: 'var(--bg-surface)' }}
            >
              {(['dark', 'light'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => onUpdate({ ...preferences, theme: t })}
                  className="rounded-lg px-3 py-1 text-[12px] font-medium"
                  style={{
                    background: preferences.theme === t ? 'var(--bg-elevated)' : 'transparent',
                    color: preferences.theme === t ? 'var(--accent)' : 'var(--text-secondary)',
                    boxShadow:
                      preferences.theme === t ? '0 1px 3px rgba(0,0,0,0.12)' : undefined,
                  }}
                >
                  {t === 'dark' ? '深色' : '浅色'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium text-[var(--text-primary)]">终端字号</div>
              <div className="text-[11px] text-[var(--text-muted)]">实时生效并同步 PTY 尺寸</div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={11}
                max={22}
                value={preferences.terminalFontSize}
                onChange={(e) =>
                  onUpdate({ ...preferences, terminalFontSize: Number(e.target.value) })
                }
                className="accent-[var(--accent)]"
              />
              <span className="tabular-nums w-9 text-right font-mono text-[var(--text-primary)]">
                {preferences.terminalFontSize}px
              </span>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 hover:bg-[var(--bg-hover)]">
            <div>
              <div className="font-medium text-[var(--text-primary)]">选中文本自动复制</div>
              <div className="text-[11px] text-[var(--text-muted)]">在终端拖选文本后直接写入剪贴板</div>
            </div>
            <input
              type="checkbox"
              checked={preferences.copyOnSelect}
              onChange={(e) => onUpdate({ ...preferences, copyOnSelect: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 hover:bg-[var(--bg-hover)]">
            <div>
              <div className="font-medium text-[var(--text-primary)]">右键快速复制 / 粘贴</div>
              <div className="text-[11px] text-[var(--text-muted)]">有选区时复制，无选区时直接粘贴</div>
            </div>
            <input
              type="checkbox"
              checked={preferences.rightClickPaste}
              onChange={(e) => onUpdate({ ...preferences, rightClickPaste: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 hover:bg-[var(--bg-hover)]">
            <div>
              <div className="font-medium text-[var(--text-primary)]">显示服务器实时资源监控</div>
              <div className="text-[11px] text-[var(--text-muted)]">在左侧监控面板展示 CPU / 内存 / 磁盘 / 网卡速率</div>
            </div>
            <input
              type="checkbox"
              checked={preferences.showMonitor}
              onChange={(e) => onUpdate({ ...preferences, showMonitor: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
        </div>

        <div
          className="flex justify-end border-t px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            onClick={onClose}
            className="rounded-xl px-5 py-2 text-[12.5px] font-semibold shadow-sm hover:opacity-90"
            style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
