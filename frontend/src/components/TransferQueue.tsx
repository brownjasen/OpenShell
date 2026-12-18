import React from 'react'
import { ArrowDown, ArrowUp, CheckCircle2, Trash2, X, XCircle } from 'lucide-react'
import type { TransferTask } from '../types'
import { formatBytes, formatSpeed } from '../utils/format'

interface TransferQueueProps {
  tasks: TransferTask[]
  onCancel: (id: string) => void
  onClearFinished: () => void
  onUploadClick: () => void
}

export const TransferQueue: React.FC<TransferQueueProps> = ({
  tasks,
  onCancel,
  onClearFinished,
  onUploadClick,
}) => {
  const hasFinished = tasks.some(
    (t) => t.status === 'done' || t.status === 'failed' || t.status === 'canceled'
  )

  return (
    <div className="flex h-full flex-col">
      <div
        className="flex items-center justify-between border-b px-3.5 py-2 text-[12px]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <span className="text-[var(--text-secondary)]">
          独立 SFTP 通道传输队列（支持拖入本地文件或文件夹）
        </span>
        <div className="flex items-center gap-2">
          <button
            onClick={onUploadClick}
            className="h-7 rounded-lg px-3 font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
            style={{ background: 'var(--accent-muted)' }}
          >
            + 上传文件
          </button>
          {hasFinished && (
            <button
              onClick={onClearFinished}
              className="flex h-7 items-center gap-1.5 rounded-lg px-3 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清理已完成
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {tasks.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[12px] text-[var(--text-muted)]">
            <p>暂无传输任务</p>
            <p className="text-[11px]">可将电脑上的文件或文件夹直接拖入下方 SFTP 面板上传</p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {tasks.map((t) => {
              const pct =
                t.totalBytes > 0
                  ? Math.min(100, Math.round((t.transferredBytes / t.totalBytes) * 100))
                  : t.status === 'done'
                    ? 100
                    : 0
              return (
                <div
                  key={t.id}
                  className="flex items-center gap-3 rounded-xl px-3 py-2 text-[12px] transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ background: 'var(--bg-elevated)' }}
                >
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                    style={{
                      background:
                        t.direction === 'upload'
                          ? 'var(--accent-muted)'
                          : 'rgba(125, 207, 255, 0.14)',
                      color: t.direction === 'upload' ? 'var(--accent)' : '#7dcfff',
                    }}
                  >
                    {t.direction === 'upload' ? (
                      <ArrowUp className="h-3.5 w-3.5" />
                    ) : (
                      <ArrowDown className="h-3.5 w-3.5" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {t.fileName}
                      </span>
                      <span className="tabular-nums shrink-0 font-mono text-[11px] text-[var(--text-secondary)]">
                        {formatBytes(t.transferredBytes)} / {formatBytes(t.totalBytes)}
                        {t.status === 'running' && t.speedBytesPerSec > 0
                          ? ` · ${formatSpeed(t.speedBytesPerSec)}`
                          : ''}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                        <div
                          className="h-full rounded-full transition-all duration-150"
                          style={{
                            width: `${pct}%`,
                            background:
                              t.status === 'failed'
                                ? 'var(--danger)'
                                : t.status === 'done'
                                  ? 'var(--success)'
                                  : 'var(--accent)',
                          }}
                        />
                      </div>
                      <span className="tabular-nums w-9 text-right font-mono text-[10.5px] text-[var(--text-muted)]">
                        {pct}%
                      </span>
                    </div>
                    {t.error && (
                      <div className="mt-1 truncate text-[11px] text-[var(--danger)]">
                        {t.error}
                      </div>
                    )}
                  </div>

                  <div className="flex w-16 shrink-0 items-center justify-end">
                    {t.status === 'done' && (
                      <CheckCircle2 className="h-4 w-4 text-[var(--success)]" />
                    )}
                    {t.status === 'failed' && <XCircle className="h-4 w-4 text-[var(--danger)]" />}
                    {t.status === 'canceled' && (
                      <span className="text-[11px] text-[var(--text-muted)]">已取消</span>
                    )}
                    {(t.status === 'running' || t.status === 'queued') && (
                      <button
                        onClick={() => onCancel(t.id)}
                        title="取消传输"
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--danger)]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
