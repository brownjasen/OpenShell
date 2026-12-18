import type {
  FileEntry,
  HostConfig,
  Preferences,
  SessionInfo,
  Snippet,
  TransferTask,
} from './types'

// Wails injects window.go.main.App and window.runtime at runtime.
declare global {
  interface Window {
    go?: {
      main?: {
        App?: Record<string, (...args: any[]) => Promise<any>>
      }
    }
    runtime?: {
      EventsOn: (eventName: string, callback: (...data: any[]) => void) => () => void
      EventsOff: (...eventNames: string[]) => void
      ClipboardGetText?: () => Promise<string>
      ClipboardSetText?: (text: string) => Promise<boolean>
    }
  }
}

function app(): Record<string, (...args: any[]) => Promise<any>> {
  const bound = window.go?.main?.App
  if (!bound) {
    throw new Error('Wails runtime 尚未就绪')
  }
  return bound
}

export const api = {
  listHosts: (): Promise<HostConfig[]> => app().ListHosts(),
  saveHost: (cfg: HostConfig): Promise<HostConfig> => app().SaveHost(cfg),
  deleteHost: (id: string): Promise<void> => app().DeleteHost(id),
  exportHosts: (): Promise<string> => app().ExportHosts(),
  importHosts: (): Promise<HostConfig[]> => app().ImportHosts(),

  getPreferences: (): Promise<Preferences> => app().GetPreferences(),
  savePreferences: (prefs: Preferences): Promise<Preferences> => app().SavePreferences(prefs),
  listSnippets: (): Promise<Snippet[]> => app().ListSnippets(),
  saveSnippet: (item: Snippet): Promise<Snippet[]> => app().SaveSnippet(item),
  deleteSnippet: (id: string): Promise<Snippet[]> => app().DeleteSnippet(id),

  connectHost: (hostId: string, cols: number, rows: number): Promise<SessionInfo> =>
    app().ConnectHost(hostId, cols, rows),
  quickConnect: (
    cfg: HostConfig,
    saveToHosts: boolean,
    cols: number,
    rows: number
  ): Promise<SessionInfo> => app().QuickConnect(cfg, saveToHosts, cols, rows),
  reconnectSession: (sessionId: string, cols: number, rows: number): Promise<SessionInfo> =>
    app().ReconnectSession(sessionId, cols, rows),
  closeSession: (sessionId: string): Promise<void> => app().CloseSession(sessionId),
  sendTerminalInput: (sessionId: string, data: string): Promise<void> =>
    app().SendTerminalInput(sessionId, data),
  attachTerminal: (sessionId: string): Promise<string> => app().AttachTerminal(sessionId),
  resizeTerminal: (sessionId: string, rows: number, cols: number): Promise<void> =>
    app().ResizeTerminal(sessionId, rows, cols),
  respondHostKey: (requestId: string, accept: boolean): Promise<void> =>
    app().RespondHostKey(requestId, accept),
  setMonitorActive: (sessionId: string, active: boolean): Promise<void> =>
    app().SetMonitorActive(sessionId, active),

  sftpHomeDir: (sessionId: string): Promise<string> => app().SftpHomeDir(sessionId),
  sftpListDir: (sessionId: string, dirPath: string): Promise<FileEntry[]> =>
    app().SftpListDir(sessionId, dirPath),
  sftpMkdir: (sessionId: string, remotePath: string): Promise<void> =>
    app().SftpMkdir(sessionId, remotePath),
  sftpRename: (sessionId: string, oldPath: string, newPath: string): Promise<void> =>
    app().SftpRename(sessionId, oldPath, newPath),
  sftpDelete: (sessionId: string, paths: string[]): Promise<void> =>
    app().SftpDelete(sessionId, paths),
  sftpReadText: (sessionId: string, remotePath: string): Promise<string> =>
    app().SftpReadText(sessionId, remotePath),
  sftpWriteText: (sessionId: string, remotePath: string, content: string): Promise<void> =>
    app().SftpWriteText(sessionId, remotePath, content),
  sftpUploadFilesDialog: (sessionId: string, remoteDir: string): Promise<TransferTask[]> =>
    app().SftpUploadFilesDialog(sessionId, remoteDir),
  sftpUploadPaths: (
    sessionId: string,
    localPaths: string[],
    remoteDir: string
  ): Promise<TransferTask[]> => app().SftpUploadPaths(sessionId, localPaths, remoteDir),
  sftpDownloadDialog: (sessionId: string, remotePath: string): Promise<TransferTask> =>
    app().SftpDownloadDialog(sessionId, remotePath),
  listTransfers: (sessionId: string): Promise<TransferTask[]> => app().ListTransfers(sessionId),
  cancelTransfer: (taskId: string): Promise<void> => app().CancelTransfer(taskId),
  clearTransfers: (sessionId: string): Promise<TransferTask[]> => app().ClearTransfers(sessionId),
  pickKeyFileDialog: (): Promise<string> => app().PickKeyFileDialog(),

  windowMinimize: (): Promise<void> => app().WindowMinimize(),
  windowToggleMaximise: (): Promise<void> => app().WindowToggleMaximise(),
  windowClose: (): Promise<void> => app().WindowClose(),
  isWindowMaximised: (): Promise<boolean> => app().IsWindowMaximised(),
}

export function onEvent<T = any>(eventName: string, handler: (payload: T) => void): () => void {
  const rt = window.runtime
  if (!rt?.EventsOn) {
    return () => {}
  }
  return rt.EventsOn(eventName, handler)
}

export async function readClipboardText(): Promise<string> {
  if (window.runtime?.ClipboardGetText) {
    try {
      return await window.runtime.ClipboardGetText()
    } catch {
      // fallback to navigator
    }
  }
  if (navigator.clipboard?.readText) {
    return navigator.clipboard.readText()
  }
  return ''
}

export async function writeClipboardText(text: string): Promise<void> {
  if (window.runtime?.ClipboardSetText) {
    try {
      await window.runtime.ClipboardSetText(text)
      return
    } catch {
      // fallback
    }
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
  }
}
