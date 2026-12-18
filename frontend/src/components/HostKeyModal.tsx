import React from 'react'
import { ShieldAlert } from 'lucide-react'
import type { HostKeyPrompt } from '../types'

interface HostKeyModalProps {
  prompt: HostKeyPrompt | null
  onDecision: (accept: boolean) => void
}

export const HostKeyModal: React.FC<HostKeyModalProps> = ({ prompt, onDecision }) => {
  if (!prompt) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-[460px] rounded-2xl border p-5"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        <div className="flex items-start gap-3.5">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{ background: 'rgba(251, 191, 36, 0.14)', color: 'var(--warn)' }}
          >
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <h3 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
              验证服务器主机指纹
            </h3>
            <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              首次连接到{' '}
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {prompt.host}
              </span>
              ，请核对公钥指纹后再决定是否信任并写入 <code className="font-mono text-[11.5px]">known_hosts</code>：
            </p>
            <div
              className="selectable space-y-1.5 rounded-xl p-3 font-mono text-[11.5px]"
              style={{ background: 'var(--bg-surface)' }}
            >
              <div className="text-[var(--text-muted)]">
                算法：<span className="text-[var(--text-primary)]">{prompt.algorithm}</span>
              </div>
              <div className="break-all text-[var(--accent)]">{prompt.fingerprint}</div>
            </div>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={() => onDecision(false)}
            className="rounded-xl px-4 py-2 text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            style={{ background: 'var(--bg-surface)' }}
          >
            拒绝连接
          </button>
          <button
            onClick={() => onDecision(true)}
            className="rounded-xl px-4 py-2 text-[12.5px] font-semibold shadow-sm hover:opacity-90"
            style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            信任并保存
          </button>
        </div>
      </div>
    </div>
  )
}
