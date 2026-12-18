import React, { useState } from 'react'
import { Play, Plus, Send, Trash2 } from 'lucide-react'
import type { Snippet } from '../types'

interface SnippetsTabProps {
  snippets: Snippet[]
  onExecute: (command: string, autoSend: boolean) => void
  onSaveSnippet: (item: Snippet) => Promise<void>
  onDeleteSnippet: (id: string) => Promise<void>
}

export const SnippetsTab: React.FC<SnippetsTabProps> = ({
  snippets,
  onExecute,
  onSaveSnippet,
  onDeleteSnippet,
}) => {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [group, setGroup] = useState('常用')
  const [command, setCommand] = useState('')
  const [autoSend, setAutoSend] = useState(true)

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !command.trim()) return
    await onSaveSnippet({
      id: '',
      name: name.trim(),
      group: group.trim() || '常用',
      command: command.trim(),
      autoSend,
    })
    setName('')
    setCommand('')
    setAdding(false)
  }

  return (
    <div className="flex h-full flex-col">
      <div
        className="flex items-center justify-between border-b px-3.5 py-2 text-[12px]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <span className="text-[var(--text-secondary)]">
          点击直接发送或填入终端（填入后可继续编辑再回车）
        </span>
        <button
          onClick={() => setAdding((v) => !v)}
          className="flex h-7 items-center gap-1.5 rounded-lg px-3 font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
          style={{ background: 'var(--accent-muted)' }}
        >
          <Plus className="h-3.5 w-3.5" />
          {adding ? '取消' : '新增命令'}
        </button>
      </div>

      {adding && (
        <form
          onSubmit={handleAdd}
          className="flex flex-wrap items-center gap-2 border-b p-2.5 text-[12px]"
          style={{
            background: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="名称（如：重启 Nginx）"
            className="w-40 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] outline-none focus:ring-1 focus:ring-[var(--accent)]/50"
          />
          <input
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            placeholder="分组"
            className="w-24 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 text-[var(--text-primary)] outline-none focus:ring-1 focus:ring-[var(--accent)]/50"
          />
          <input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="命令内容"
            className="min-w-[220px] flex-1 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[var(--text-primary)] outline-none focus:ring-1 focus:ring-[var(--accent)]/50"
          />
          <label className="flex cursor-pointer items-center gap-1.5 px-1 text-[11.5px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={autoSend}
              onChange={(e) => setAutoSend(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            自动回车
          </label>
          <button
            type="submit"
            className="rounded-lg px-3.5 py-1.5 font-semibold"
            style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            保存
          </button>
        </form>
      )}

      <div className="flex-1 overflow-y-auto p-2.5">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {snippets.map((s) => (
            <div
              key={s.id}
              className="group flex flex-col justify-between rounded-xl border p-3 transition-all hover:border-[var(--accent)]/40"
              style={{
                background: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                      {s.name}
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {s.group}
                    </span>
                  </div>
                  <div
                    className="mt-1.5 truncate font-mono text-[11px] text-[var(--text-secondary)]"
                    title={s.command}
                  >
                    {s.command}
                  </div>
                </div>
                <button
                  onClick={() => void onDeleteSnippet(s.id)}
                  title="删除"
                  className="hidden h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)] group-hover:flex"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-2.5 flex items-center justify-end gap-1.5">
                <button
                  onClick={() => onExecute(s.command, false)}
                  className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Send className="h-3.5 w-3.5" />
                  填入
                </button>
                <button
                  onClick={() => onExecute(s.command, true)}
                  className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium"
                  style={{ background: 'var(--accent-muted)', color: 'var(--accent)' }}
                >
                  <Play className="h-3.5 w-3.5" />
                  执行
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
