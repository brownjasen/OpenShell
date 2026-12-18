export interface HostConfig {
  id: string
  name: string
  group: string
  host: string
  port: number
  username: string
  authType: 'PASSWORD' | 'KEY'
  password?: string
  keyPath?: string
  keyPassphrase?: string
  charset: string
  remarks?: string
  lastConnected: number
}

export interface Preferences {
  theme: 'dark' | 'light'
  terminalFontSize: number
  terminalFontFamily: string
  copyOnSelect: boolean
  rightClickPaste: boolean
  sidebarWidth: number
  bottomPanelHeight: number
  showMonitor: boolean
  showHiddenFiles: boolean
}

export interface Snippet {
  id: string
  name: string
  group: string
  command: string
  autoSend: boolean
}

export interface SessionInfo {
  sessionId: string
  hostId: string
  title: string
  host: string
  port: number
  username: string
  status: 'connected' | 'disconnected' | 'error'
  error?: string
  cwd?: string
  config: HostConfig
}

export interface HostKeyPrompt {
  requestId: string
  host: string
  algorithm: string
  fingerprint: string
}

export interface DiskMount {
  mount: string
  usedBytes: number
  totalBytes: number
  percent: number
}

export interface ProcessItem {
  pid: string
  name: string
  cpuPercent: number
  memPercent: number
}

export interface MonitorSnapshot {
  sessionId: string
  available: boolean
  error?: string
  cpuPercent: number
  memUsedBytes: number
  memTotalBytes: number
  memPercent: number
  swapUsedBytes: number
  swapTotalBytes: number
  swapPercent: number
  diskUsedBytes: number
  diskTotalBytes: number
  diskPercent: number
  disks?: DiskMount[]
  topProcesses?: ProcessItem[]
  netRxBytesPerSec: number
  netTxBytesPerSec: number
  loadAvg: string
  uptimeSec: number
  osInfo?: string
  timestampMs: number
}

export interface MonitorHistoryPoint {
  cpu: number
  mem: number
  rx: number
  tx: number
}

export interface FileEntry {
  name: string
  path: string
  isDir: boolean
  size: number
  mode: string
  modTime: number
}

export type TransferStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled'

export interface TransferTask {
  id: string
  sessionId: string
  direction: 'upload' | 'download'
  localPath: string
  remotePath: string
  fileName: string
  totalBytes: number
  transferredBytes: number
  speedBytesPerSec: number
  status: TransferStatus
  error?: string
  createdAtMs: number
}

export interface TabItem {
  id: string // 'welcome' or sessionId
  type: 'welcome' | 'session'
  title: string
  host?: string
  status?: 'connected' | 'disconnected' | 'error' | 'connecting'
  session?: SessionInfo
}
