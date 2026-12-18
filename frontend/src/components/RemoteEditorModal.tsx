import React, { useEffect, useState } from 'react'
import { FileCode2, Save, X } from 'lucide-react'
import { api } from '../api'

interface RemoteEditorModalProps {
  sessionId: string | null
  remotePath: string | null
  onClose: () => void
  onSaved?: () => void
}

export const RemoteEditorModal: React.FC<RemoteEditorModalProps> = ({
  sessionId,
  remotePath,
  onClose,
  onSaved,
}) => {
  const [content, setContent] = useState('')
  const [original, setOriginal] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')

  const dirty = content !== original

  useEffect(() => {
    if (!sessionId || !remotePath) return
    let active = true
    setLoading(true)
    setError('')
    setStatusMsg('')
    void api
      .sftpReadText(sessionId, remotePath)
      .then((txt) => {
        if (!active) return
        setContent(txt)
        setOriginal(txt)
      })
      .catch((err: any) => {
        if (!active) return
        setError(err?.message || String(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [sessionId, remotePath])

  if (!sessionId || !remotePath) return null

  const handleSave = async () => {
    if (loading || saving || error) return
    setSaving(true)
    setStatusMsg('')
    try {
      await api.sftpWriteText(sessionId, remotePath, content)
      setOriginal(content)
      setStatusMsg('已保存')
      onSaved?.()
      setTimeout(() => setStatusMsg(''), 2000)
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6 backdrop-blur-sm">
      <div
        className="flex h-[82vh] w-full max-w-[920px] flex-col rounded-2xl border"
        style={{
          background: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <FileCode2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span className="truncate font-mono text-[12.5px] font-medium text-[var(--text-primary)]">
              {remotePath}
            </span>
            {dirty && (
              <span className="rounded-full bg-[var(--accent-muted)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
                未保存
              </span>
            )}
            {statusMsg && (
              <span className="text-[11.5px] text-[var(--success)]">{statusMsg}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void handleSave()}
              disabled={loading || saving || !!error || !dirty}
              className="flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-45"
              style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? '保存中...' : '保存 (Ctrl+S)'}
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col p-3.5">
          {loading ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--text-secondary)]">
              正在读取远端文件...
            </div>
          ) : error ? (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-[13px] text-[var(--danger)]">
              {error}
            </div>
          ) : (
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  void handleSave()
                }
              }}
              spellCheck={false}
              className="selectable h-full w-full resize-none rounded-xl p-4 font-mono text-[13px] leading-relaxed outline-none focus:ring-1 focus:ring-[var(--accent)]/50"
              style={{
                background: 'var(--bg-terminal)',
                color: '#dce2ec',
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
