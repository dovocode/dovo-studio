export type DesktopUpdateChannel = 'stable' | 'nightly'

export type DesktopUpdateState = {
  channel?: DesktopUpdateChannel
  status: 'idle' | 'available' | 'downloading' | 'downloaded' | 'restarting' | 'error'
  version?: string
  error?: string
  notes?: string
  waitingFor?: string[]
  installed?: { previous: string; version: string; notes: string; dismissed: boolean }
  progress?: number
  transferred?: number
  total?: number
  bytesPerSecond?: number
}

export type DesktopUpdateBridge = {
  state: () => Promise<DesktopUpdateState>
  check: () => Promise<void>
  setChannel: (channel: DesktopUpdateChannel) => Promise<void>
  install: () => Promise<void>
  cancelIdle?: () => Promise<void>
  dismissNotes?: () => Promise<void>
  subscribe: (listener: (state: DesktopUpdateState) => void) => () => void
}
