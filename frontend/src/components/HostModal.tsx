import React, { useEffect, useState } from 'react'
import { FolderOpen, X } from 'lucide-react'
import { api } from '../api'
import type { HostConfig } from '../types'

interface HostModalProps {
  open: boolean
  mode: 'save' | 'quick-connect'
  initial?: Partial<HostConfig>
  groups: string[]
  onClose: () => void
  onSubmit: (cfg: HostConfig, saveToHosts: boolean) => Promise<void>
}

export const HostModal: React.FC<HostModalProps> = ({
  open,
  mode,
  initial,
  groups,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState('')
  const [group, setGroup] = useState('默认分组')
  const [host, setHost] = useState('')
  const [port, setPort] = useState('22')
  const [username, setUsername] = useState('root')
  const [authType, setAuthType] = useState<'PASSWORD' | 'KEY'>('PASSWORD')
  const [password, setPassword] = useState('')
  const [keyPath, setKeyPath] = useState('')
  const [keyPassphrase, setKeyPassphrase] = useState('')
  const [remarks, setRemarks] = useState('')
  const [saveToHosts, setSaveToHosts] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setName(initial?.name || initial?.host || '')
    setGroup(initial?.group || '默认分组')
    setHost(initial?.host || '')
    setPort(String(initial?.port || 22))
    setUsername(initial?.username || 'root')
    setAuthType(initial?.authType === 'KEY' ? 'KEY' : 'PASSWORD')
    setPassword(initial?.password || '')
    setKeyPath(initial?.keyPath || '')
    setKeyPassphrase(initial?.keyPassphrase || '')
    setRemarks(initial?.remarks || '')
    setSaveToHosts(true)
    setError('')
  }, [open, initial, mode])

  if (!open) return null

  const handlePickKey = async () => {
    try {
      const picked = await api.pickKeyFileDialog()
      if (picked) setKeyPath(picked)
    } catch {
      // ignore
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!host.trim()) {
      setError('请输入主机地址或 IP')
      return
    }
    const parsedPort = parseInt(port, 10)
    if (!parsedPort || parsedPort <= 0 || parsedPort > 65535) {
      setError('端口必须在 1 ~ 65535 之间')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      await onSubmit(
        {
          id: initial?.id || '',
          name: name.trim() || host.trim(),
          group: group.trim() || '默认分组',
          host: host.trim(),
          port: parsedPort,
          username: username.trim() || 'root',
          authType,
          password,
          keyPath: keyPath.trim(),
          keyPassphrase,
          charset: initial?.charset || 'UTF-8',
          remarks: remarks.trim(),
          lastConnected: initial?.lastConnected || 0,
        },
        saveToHosts
      )
      onClose()
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const fieldCls =
    'w-full rounded-xl bg-[var(--bg-surface)] px-3 py-2 text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:ring-1 focus:ring-[var(--accent)]/60'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-[490px] rounded-2xl border"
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
          <h3 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
            {mode === 'quick-connect'
              ? '快速连接认证'
              : initial?.id
                ? '编辑主机配置'
                : '新建 SSH 主机'}
          </h3>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5 text-[12.5px]">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-[11.5px] text-[var(--text-secondary)]">连接名称</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：生产网关"
                className={fieldCls}
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[11.5px] text-[var(--text-secondary)]">分组</span>
              <input
                list="openshell-host-groups"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
                placeholder="默认分组"
                className={fieldCls}
              />
              <datalist id="openshell-host-groups">
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <label className="col-span-3 space-y-1.5">
              <span className="text-[11.5px] text-[var(--text-secondary)]">主机地址 *</span>
              <input
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="192.168.1.100 或域名"
                className={`${fieldCls} font-mono`}
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-[11.5px] text-[var(--text-secondary)]">端口</span>
              <input
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className={`${fieldCls} font-mono`}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5">
              <span className="text-[11.5px] text-[var(--text-secondary)]">用户名</span>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="root"
                className={`${fieldCls} font-mono`}
              />
            </label>
            <div className="space-y-1.5">
              <span className="text-[11.5px] text-[var(--text-secondary)]">认证方式</span>
              <div
                className="flex h-[35px] rounded-xl p-1"
                style={{ background: 'var(--bg-surface)' }}
              >
                <button
                  type="button"
                  onClick={() => setAuthType('PASSWORD')}
                  className="flex-1 rounded-lg text-[12px] font-medium"
                  style={{
                    background: authType === 'PASSWORD' ? 'var(--bg-elevated)' : 'transparent',
                    color: authType === 'PASSWORD' ? 'var(--accent)' : 'var(--text-secondary)',
                    boxShadow: authType === 'PASSWORD' ? '0 1px 3px rgba(0,0,0,0.12)' : undefined,
                  }}
                >
                  密码
                </button>
                <button
                  type="button"
                  onClick={() => setAuthType('KEY')}
                  className="flex-1 rounded-lg text-[12px] font-medium"
                  style={{
                    background: authType === 'KEY' ? 'var(--bg-elevated)' : 'transparent',
                    color: authType === 'KEY' ? 'var(--accent)' : 'var(--text-secondary)',
                    boxShadow: authType === 'KEY' ? '0 1px 3px rgba(0,0,0,0.12)' : undefined,
                  }}
                >
                  私钥
                </button>
              </div>
            </div>
          </div>

          {authType === 'PASSWORD' ? (
            <label className="block space-y-1.5">
              <span className="text-[11.5px] text-[var(--text-secondary)]">登录密码</span>
              <input
                type="password"
                autoFocus={mode === 'quick-connect'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入 SSH 登录密码"
                className={fieldCls}
              />
            </label>
          ) : (
            <div className="space-y-3">
              <label className="block space-y-1.5">
                <span className="text-[11.5px] text-[var(--text-secondary)]">私钥文件路径</span>
                <div className="flex gap-2">
                  <input
                    value={keyPath}
                    onChange={(e) => setKeyPath(e.target.value)}
                    placeholder="~/.ssh/id_ed25519"
                    className={`${fieldCls} flex-1 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => void handlePickKey()}
                    className="flex items-center gap-1.5 rounded-xl px-3 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    style={{ background: 'var(--bg-surface)' }}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    浏览
                  </button>
                </div>
              </label>
              <label className="block space-y-1.5">
                <span className="text-[11.5px] text-[var(--text-secondary)]">私钥口令（若无留空）</span>
                <input
                  type="password"
                  value={keyPassphrase}
                  onChange={(e) => setKeyPassphrase(e.target.value)}
                  className={fieldCls}
                />
              </label>
            </div>
          )}

          <label className="block space-y-1.5">
            <span className="text-[11.5px] text-[var(--text-secondary)]">备注</span>
            <input
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="可选：环境说明或用途"
              className={fieldCls}
            />
          </label>

          {mode === 'quick-connect' && (
            <label className="flex cursor-pointer items-center gap-2 pt-1 text-[12px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={saveToHosts}
                onChange={(e) => setSaveToHosts(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              保存此连接以便下次一键登录
            </label>
          )}

          {error && (
            <div className="rounded-xl bg-[rgba(251,113,133,0.12)] px-3.5 py-2 text-[12px] text-[var(--danger)]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              style={{ background: 'var(--bg-surface)' }}
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl px-5 py-2 text-[12.5px] font-semibold shadow-sm hover:opacity-90 disabled:opacity-60"
              style={{ background: 'var(--accent)', color: 'var(--accent-text)' }}
            >
              {submitting
                ? '处理中...'
                : mode === 'quick-connect'
                  ? '立即连接'
                  : '保存主机'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
