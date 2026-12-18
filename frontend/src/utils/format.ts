export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let idx = 0
  let val = bytes
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx++
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s'
  return `${formatBytes(bytesPerSec)}/s`
}

export function formatDateTime(ms: number): string {
  if (!ms) return '-'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatUptime(sec: number): string {
  if (!sec || sec < 60) return `${sec || 0}s`
  const days = Math.floor(sec / 86400)
  const hours = Math.floor((sec % 86400) / 3600)
  const mins = Math.floor((sec % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

export function parseQuickConnectInput(raw: string): {
  username: string
  host: string
  port: number
} | null {
  const s = raw.trim()
  if (!s) return null
  let username = 'root'
  let rest = s
  const atIdx = s.lastIndexOf('@')
  if (atIdx > 0) {
    username = s.slice(0, atIdx).trim() || 'root'
    rest = s.slice(atIdx + 1).trim()
  }
  let host = rest
  let port = 22
  // Handle IPv6 [::1]:22 or host:port
  if (rest.startsWith('[')) {
    const endBracket = rest.indexOf(']')
    if (endBracket > 0) {
      host = rest.slice(1, endBracket)
      const tail = rest.slice(endBracket + 1)
      if (tail.startsWith(':')) {
        const parsed = parseInt(tail.slice(1), 10)
        if (parsed > 0 && parsed <= 65535) port = parsed
      }
    }
  } else {
    const colonIdx = rest.lastIndexOf(':')
    if (colonIdx > 0 && rest.indexOf(':') === colonIdx) {
      host = rest.slice(0, colonIdx).trim()
      const parsed = parseInt(rest.slice(colonIdx + 1).trim(), 10)
      if (parsed > 0 && parsed <= 65535) port = parsed
    }
  }
  if (!host) return null
  return { username, host, port }
}

export function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64)
  const len = bin.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i)
  }
  return bytes
}
