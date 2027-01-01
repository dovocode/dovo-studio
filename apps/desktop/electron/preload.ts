import { shouldNotify } from './desktop-notifications.js'
import { studioZoomFactor, zoomStep } from './studio-zoom.js'
import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'

// Terminal shortcuts run in the capture phase and adjust only the terminal font.
window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing) return
  const step = zoomStep(event.key, event.metaKey, event.ctrlKey, event.altKey)
  if (step === undefined) return
  event.preventDefault()
  webFrame.setZoomFactor(studioZoomFactor(webFrame.getZoomFactor(), step))
})

contextBridge.exposeInMainWorld('dovoTerminalFilePath', (file: File) =>
  webUtils.getPathForFile(file),
)

contextBridge.exposeInMainWorld('dovoCopyText', (text: string): Promise<void> =>
  ipcRenderer.invoke('clipboard:write-text', text),
)
contextBridge.exposeInMainWorld('dovoReadText', (): Promise<string> =>
  ipcRenderer.invoke('clipboard:read-text'),
)

function listen<T>(name: string, receive: (input: T) => void) {
  const channel = 'task-launcher:' + name
  const handler = (_event: Electron.IpcRendererEvent, value: T) => receive(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}
const browserFrameListeners = new Map<string, number>()

const runtimeSyncListeners = new Map<
  string,
  (event: import('@dovo/protocol').DesktopSyncEvent) => void
>()
const runtimeSyncError = (id: string, error: unknown) =>
  runtimeSyncListeners.get(id)?.({
    type: 'error',
    message:
      error instanceof Error ? error.message : 'Could not reach the runtime connection manager.',
  })
let paused = false
ipcRenderer.on('os:notifications-paused', (_event, value: unknown) => {
  paused = value === true
})
ipcRenderer.on('os:power-resume', () => {
  window.dispatchEvent(new CustomEvent('dovo:power-resume'))
  window.dispatchEvent(new Event('online'))
})
let appSettingsCache: { loaded: boolean; value: unknown } = { loaded: false, value: null }
ipcRenderer.on('app:settings-changed', () => {
  appSettingsCache = { loaded: false, value: null }
})
contextBridge.exposeInMainWorld('dovo', {
  shadowPairOcr: (capture: boolean): Promise<string | undefined> =>
    ipcRenderer.invoke('shadow-pair:ocr', capture),
  configureStudioShortcuts: (enabled: boolean): Promise<string[]> =>
    ipcRenderer.invoke('os:studio-shortcuts', enabled),
  onStudioShortcut: (
    listener: (action: import('./studio-shortcuts.js').StudioShortcut) => void,
  ) => {
    const handler = (_event: Electron.IpcRendererEvent, action: unknown) => {
      if (action === 'friction-report' || action === 'decision-deck') listener(action)
    }
    ipcRenderer.on('os:studio-shortcut', handler)
    return () => ipcRenderer.removeListener('os:studio-shortcut', handler)
  },
  shouldNotify: (kind: string, skipFinished: boolean) => shouldNotify(kind, skipFinished, paused),
  updateTray: (
    enabled: boolean,
    running: number,
    waiting: number,
    waitingThreads?: ReadonlyArray<{ id: string; title: string; runtimeId: string }>,
  ) => ipcRenderer.invoke('os:update-tray', enabled, running, waiting, waitingThreads),
  onTrayAction: (listener: (action: 'new-thread') => void) => {
    const handler = (_event: Electron.IpcRendererEvent, action: unknown) => {
      if (action === 'new-thread') listener(action)
    }
    ipcRenderer.on('os:tray-action', handler)
    return () => ipcRenderer.removeListener('os:tray-action', handler)
  },
  onPowerResume: (listener: () => void) => {
    const handler = () => listener()
    ipcRenderer.on('os:power-resume', handler)
    return () => ipcRenderer.removeListener('os:power-resume', handler)
  },
  keyring: {
    status: (): Promise<import('./linux-keyring-fallback.js').DesktopKeyringStatus> =>
      ipcRenderer.invoke('keyring:status'),
    unlockPassphrase: (
      passphrase: string,
    ): Promise<import('./linux-keyring-fallback.js').DesktopKeyringStatus> =>
      ipcRenderer.invoke('keyring:unlock-passphrase', passphrase),
    lock: (): Promise<import('./linux-keyring-fallback.js').DesktopKeyringStatus> =>
      ipcRenderer.invoke('keyring:lock'),
  },
  fileMenu: (address: string, path: string) => ipcRenderer.invoke('files:menu', address, path),
  terminalPorts: true,
  onNativeTooltipDismiss: (listener: () => void) => {
    const handler = () => listener()
    ipcRenderer.on('window:tooltip-dismiss', handler)
    return () => ipcRenderer.off('window:tooltip-dismiss', handler)
  },
  ...(process.argv.includes('--dovo-dom-tooltips')
    ? {}
    : {
        nativeTooltip: (
          visible: boolean,
          regions: import('@dovo/studio-ui/native-tooltip').NativeTooltipRegion[],
        ): Promise<void> => ipcRenderer.invoke('window:tooltip-visible', visible, regions),
      }),
  browserPageOnly: process.argv.includes('--dovo-browser-page'),
  defaultBrowser: {
    status: (): ReturnType<import('@dovo/protocol').DefaultBrowserBridge['status']> =>
      ipcRenderer.invoke('browser:default-status'),
    request: (): Promise<void> => ipcRenderer.invoke('browser:default-request'),
  },
  fileDrag: {
    prepare: (name: string, data: Uint8Array): Promise<string> =>
      ipcRenderer.invoke('files:prepare-drag', name, data),
    start: (id: string) => {
      const result: { error?: string } = ipcRenderer.sendSync('files:start-drag', id)
      if (result.error) throw new Error(result.error)
    },
  },
  repositoryOpener: {
    list: (): ReturnType<import('@dovo/protocol').RepositoryOpenerBridge['list']> =>
      ipcRenderer.invoke('repositories:local-openers'),
    open: (input: typeof import('@dovo/protocol').clientRepositoryOpenSchema.Type): Promise<void> =>
      ipcRenderer.invoke('repositories:local-open', input),
  },
  openBrowserWindow: (): Promise<void> => ipcRenderer.invoke('browser:new-window'),
  onBrowserMediaChange: (listener: () => void) => {
    const handler = () => listener()
    ipcRenderer.on('browser:media-changed', handler)
    return () => ipcRenderer.removeListener('browser:media-changed', handler)
  },
  onBrowserWorkspaceFocus: (listener: () => void) => {
    const handler = () => listener()
    ipcRenderer.on('browser:focus-workspace', handler)
    return () => ipcRenderer.removeListener('browser:focus-workspace', handler)
  },
  onBrowserPreviewInput: ((listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      input: import('@dovo/protocol').BrowserPreviewInput,
    ) => listener(input)
    ipcRenderer.on('browser:preview-input', handler)
    return () => ipcRenderer.removeListener('browser:preview-input', handler)
  }) satisfies import('@dovo/protocol').BrowserPreviewInputBridge,
  browserExtensions: (
    command: import('@dovo/protocol').BrowserExtensionCommand,
  ): Promise<import('@dovo/protocol').BrowserExtensionsResult | undefined> =>
    ipcRenderer.invoke('browser:extensions', command),
  dictation: {
    status: (
      modelId?: import('@dovo/protocol').DictationModelId,
    ): Promise<import('@dovo/protocol').DictationStatus> =>
      ipcRenderer.invoke('dictation:status', modelId),
    install: (
      id: string,
      modelId?: import('@dovo/protocol').DictationModelId,
      languages?: readonly import('@dovo/protocol').DictationLanguage[],
    ): Promise<void> => ipcRenderer.invoke('dictation:install', id, modelId, languages),
    start: (
      id: string,
      language: import('@dovo/protocol').DictationLanguage,
      provider?: import('@dovo/protocol').DictationProvider,
      modelId?: import('@dovo/protocol').DictationModelId,
    ): Promise<void> => ipcRenderer.invoke('dictation:start', id, language, provider, modelId),
    feed: (id: string, pcm: ArrayBuffer): Promise<void> =>
      ipcRenderer.invoke('dictation:feed', id, pcm),
    finish: (id: string): Promise<string> => ipcRenderer.invoke('dictation:finish', id),
    subscribe: (
      id: string,
      listener: (update: import('@dovo/protocol').DictationUpdate) => void,
    ) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        sessionId: string,
        update: import('@dovo/protocol').DictationUpdate,
      ) => {
        if (id === sessionId) listener(update)
      }
      ipcRenderer.on('dictation:update', handler)
      return () => ipcRenderer.removeListener('dictation:update', handler)
    },
    cancel: (id: string): Promise<void> => ipcRenderer.invoke('dictation:cancel', id),
  },
  runtimeSync: {
    subscribe: (
      input: import('@dovo/protocol').DesktopSyncSubscription,
      listener: (event: import('@dovo/protocol').DesktopSyncEvent) => void,
    ) => {
      let stopped = false
      runtimeSyncListeners.set(input.id, listener)
      const handler = (
        _event: Electron.IpcRendererEvent,
        id: string,
        update: import('@dovo/protocol').DesktopSyncEvent,
      ) => {
        if (!stopped && id === input.id) listener(update)
      }
      ipcRenderer.on('runtime:sync-event', handler)
      void ipcRenderer.invoke('runtime:sync-watch', input).catch((error: unknown) => {
        if (!stopped)
          listener({
            type: 'error',
            message:
              error instanceof Error ? error.message : 'Could not connect to the runtime manager.',
          })
      })
      return () => {
        stopped = true
        runtimeSyncListeners.delete(input.id)
        ipcRenderer.removeListener('runtime:sync-event', handler)
        void ipcRenderer
          .invoke('runtime:sync-unwatch', input.id)
          .catch((error: unknown) =>
            console.error('Could not release runtime subscription:', error),
          )
      }
    },
    update: (input: import('@dovo/protocol').DesktopSyncSubscription) => {
      void ipcRenderer
        .invoke('runtime:sync-watch', input)
        .catch((error: unknown) => runtimeSyncError(input.id, error))
    },
    refresh: (id: string, retry: boolean, cursor?: import('@dovo/protocol').DesktopSyncCursor) => {
      void ipcRenderer
        .invoke('runtime:sync-refresh', id, retry, cursor)
        .catch((error: unknown) => runtimeSyncError(id, error))
    },
    prepare: (input: import('@dovo/protocol').DesktopSyncPrepare) => {
      void ipcRenderer.invoke('runtime:sync-prepare', input).catch(() => undefined)
    },
  },
  popOutThread: (target: import('@dovo/protocol').ThreadWindowTarget): Promise<void> =>
    ipcRenderer.invoke('thread:pop-out', target),
  settingsWindow: {
    open: (target?: import('@dovo/protocol').SettingsWindowTarget): Promise<void> =>
      ipcRenderer.invoke('settings-window:open', target),
    onNavigate: (listener: (target: import('@dovo/protocol').SettingsWindowTarget) => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        target: import('@dovo/protocol').SettingsWindowTarget,
      ) => listener(target)
      ipcRenderer.on('settings-window:navigate', handler)
      return () => ipcRenderer.removeListener('settings-window:navigate', handler)
    },
  } satisfies import('@dovo/protocol').SettingsWindowBridge,
  taskLauncher: {
    studio: {
      files: (query) => ipcRenderer.invoke('task-launcher:files', query),
      file: (id, action: import('./launcher-files').FileAction) =>
        ipcRenderer.invoke('task-launcher:file', { id, action }),
      system: (action) => ipcRenderer.invoke('task-launcher:system', action),
      layouts: (request) => ipcRenderer.invoke('task-launcher:layouts', request),
      clips: (request) => ipcRenderer.invoke('task-launcher:clips', request),
      thread: (target) => ipcRenderer.invoke('thread:pop-out', target),
      onQuery: (receive) => listen('query', receive),
      onRun: (receive) => listen('run', receive),
      onEntries: (receive) => listen('entries', receive),
      publish: (key, entries) => ipcRenderer.invoke('task-launcher:publish', key, entries),
      browse: (query) => ipcRenderer.invoke('task-launcher:browse', query),
      run: (id) => ipcRenderer.invoke('task-launcher:run', id),
      context: () => ipcRenderer.invoke('task-launcher:context'),
      currency: (from, to) => ipcRenderer.invoke('task-launcher:currency', { from, to }),
      selection: () => ipcRenderer.invoke('task-launcher:selection'),
      replace: (expected, text) => ipcRenderer.invoke('task-launcher:replace', { expected, text }),
      pasteText: (text) => ipcRenderer.invoke('task-launcher:paste-text', text),
      setWindowPreset: (preset) => ipcRenderer.invoke('task-launcher:resize-mode', preset),
      setBlurPolicy: (policy) => ipcRenderer.invoke('task-launcher:blur-policy', policy),
      onDictationToggle: (receive) => listen('dictation-toggle', () => receive()),
      window: (action) => ipcRenderer.invoke('task-launcher:window', action),
      capture: (source) => ipcRenderer.invoke('task-launcher:capture', source),
      openSettings: (target) => ipcRenderer.invoke('task-launcher:open-settings', target),
    } satisfies import('@dovo/protocol').LauncherStudio,
    palette: (request: import('@dovo/protocol').PaletteRequest) =>
      ipcRenderer.invoke('task-launcher:palette', request),
    paletteSettings: (request: import('@dovo/protocol').PaletteRequest) =>
      ipcRenderer.invoke('task-launcher:settings', request),
    showPalette: (target: import('@dovo/protocol').PaletteTarget) =>
      ipcRenderer.invoke('task-launcher:show-palette', target),
    paletteTarget: () => ipcRenderer.invoke('task-launcher:target'),
    syncTargets: (machines: { id: string; runtimeId: string }[]) =>
      ipcRenderer.invoke('task-launcher:targets', machines),
    sync: (registry: import('@dovo/protocol').RuntimeRegistry) =>
      ipcRenderer.invoke('task-launcher:sync', registry),
    current: () => ipcRenderer.invoke('task-launcher:current'),
    open: () => ipcRenderer.invoke('task-launcher:open'),
    dismiss: () => ipcRenderer.invoke('task-launcher:dismiss'),
    configure: (shortcut: import('@dovo/protocol').TaskLauncherShortcut) =>
      ipcRenderer.invoke('task-launcher:configure', shortcut),
    subscribe: (listener: () => void) => {
      const handler = () => listener()
      ipcRenderer.on('task-launcher:open', handler)
      void ipcRenderer
        .invoke('task-launcher:ready')
        .catch((error: unknown) => console.error('Could not initialize the task launcher:', error))
      return () => ipcRenderer.removeListener('task-launcher:open', handler)
    },
  },
  inputPreview: {
    sync: (value: Parameters<import('@dovo/protocol').InputPreviewBridge['sync']>[0]) =>
      ipcRenderer.invoke('input-preview:sync', value),
    current: () => ipcRenderer.invoke('input-preview:current'),
    answer: (value: import('@dovo/protocol').InputPreviewAnswer) =>
      ipcRenderer.invoke('input-preview:answer', value),
    dismiss: (key: string) => ipcRenderer.invoke('input-preview:dismiss', key),
    openThread: (key: string) => ipcRenderer.invoke('input-preview:open', key),
    subscribe: (listener: (value: import('@dovo/protocol').InputPreview | null) => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        value: import('@dovo/protocol').InputPreview | null,
      ) => listener(value)
      ipcRenderer.on('input-preview:state', handler)
      return () => ipcRenderer.removeListener('input-preview:state', handler)
    },
    onOpenThread: (
      listener: (value: import('@dovo/protocol').InputPreviewThreadTarget) => void,
    ) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        value: import('@dovo/protocol').InputPreviewThreadTarget,
      ) => listener(value)
      ipcRenderer.on('input-preview:open-thread', handler)
      return () => ipcRenderer.removeListener('input-preview:open-thread', handler)
    },
  },
  onBrowserContextAction: (
    listener: (action: import('@dovo/protocol').BrowserContextAction) => void,
  ) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      action: import('@dovo/protocol').BrowserContextAction,
    ) => listener(action)
    ipcRenderer.on('browser:context-action', handler)
    return () => ipcRenderer.removeListener('browser:context-action', handler)
  },
  onBrowserWebMcpTools: (
    listener: (event: {
      key: string
      origin: string
      tools: Array<
        import('@dovo/protocol').WebMcpTool & { requiresApproval: boolean; risk: string }
      >
    }) => void,
  ) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: {
        key: string
        origin: string
        tools: Array<
          import('@dovo/protocol').WebMcpTool & { requiresApproval: boolean; risk: string }
        >
      },
    ) => listener(payload)
    ipcRenderer.on('browser:webmcp-tools', handler)
    return () => ipcRenderer.removeListener('browser:webmcp-tools', handler)
  },
  browserFrames: ((key, listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      frame: import('@dovo/protocol').BrowserFrame,
    ) => {
      if (frame.key === key) listener(frame)
    }
    ipcRenderer.on('browser:frame', handler)
    const watch = (enabled: boolean) =>
      ipcRenderer
        .invoke('preview:browser', { action: 'watch-frames', key, enabled })
        .catch((error: unknown) =>
          console.error('Could not update browser frame subscription.', error),
        )
    const count = browserFrameListeners.get(key) ?? 0
    browserFrameListeners.set(key, count + 1)
    if (!count) void watch(true)
    let active = true
    return () => {
      if (!active) return
      active = false
      ipcRenderer.removeListener('browser:frame', handler)
      const remaining = (browserFrameListeners.get(key) ?? 1) - 1
      if (remaining) browserFrameListeners.set(key, remaining)
      else {
        browserFrameListeners.delete(key)
        void watch(false)
      }
    }
  }) satisfies import('@dovo/protocol').BrowserFrameBridge,
  onOpenLink: (listener: (url: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, url: string) => listener(url)
    ipcRenderer.on('links:open', handler)
    void ipcRenderer
      .invoke('links:ready', true)
      .catch((error: unknown) => console.error('Could not register link receiver:', error))
    return () => {
      ipcRenderer.removeListener('links:open', handler)
      void ipcRenderer
        .invoke('links:ready', false)
        .catch((error: unknown) => console.error('Could not release link receiver:', error))
    }
  },
  openBrowserLink: (url: string): Promise<void> => ipcRenderer.invoke('links:browser', url),
  openExternalLink: (url: string): Promise<void> => ipcRenderer.invoke('links:external', url),
  appInfo: ipcRenderer.sendSync('app:info'),
  platform:
    process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'linux',
  browser: (
    command: import('@dovo/protocol').BrowserCommand,
  ): ReturnType<import('@dovo/protocol').BrowserBridge> =>
    ipcRenderer.invoke('preview:browser', command),
  browserStorage: (
    command: import('./browser-storage-ipc.js').BrowserStorageIpcCommand,
  ): Promise<unknown> => ipcRenderer.invoke('browser:storage', command),
  browserFolderSync: (
    command: import('@dovo/protocol').BrowserFolderSyncCommand,
  ): Promise<unknown> => ipcRenderer.invoke('browser:folder-sync', command),
  updates: {
    state: (): Promise<import('@dovo/protocol').DesktopUpdateState> =>
      ipcRenderer.invoke('updates:state'),
    check: (): Promise<void> => ipcRenderer.invoke('updates:check'),
    setChannel: (channel: import('@dovo/protocol').DesktopUpdateChannel): Promise<void> =>
      ipcRenderer.invoke('updates:channel', channel),
    install: (): Promise<void> => ipcRenderer.invoke('updates:install'),
    cancelIdle: (): Promise<void> => ipcRenderer.invoke('updates:cancelIdle'),
    dismissNotes: (): Promise<void> => ipcRenderer.invoke('updates:dismissNotes'),
    subscribe: (listener: (state: import('@dovo/protocol').DesktopUpdateState) => void) => {
      const onState = (
        _event: Electron.IpcRendererEvent,
        state: import('@dovo/protocol').DesktopUpdateState,
      ) => listener(state)
      ipcRenderer.on('updates:state', onState)
      return () => ipcRenderer.removeListener('updates:state', onState)
    },
  },
  pickDirectory: (runtimeAddress: string): Promise<string | null> =>
    ipcRenderer.invoke('repositories:pick-directory', runtimeAddress),
  runtimeConnection: () => ipcRenderer.invoke('runtime:connection'),
  windowsRuntime:
    process.platform === 'win32'
      ? {
          read: (): Promise<import('@dovo/protocol').WindowsRuntimeStatus> =>
            ipcRenderer.invoke('runtime:windows-read'),
          connection: (): Promise<{ address: string; token: string }> =>
            ipcRenderer.invoke('runtime:windows-connection'),
          security: (): Promise<import('@dovo/protocol').WindowsSecurityReport> =>
            ipcRenderer.invoke('runtime:windows-security'),
          save: (
            choice: import('@dovo/protocol').WindowsRuntimeChoice,
          ): Promise<{ address: string; token: string }> =>
            ipcRenderer.invoke('runtime:windows-save', choice),
        }
      : undefined,
  runtimeNetwork: (address: string, enabled?: boolean, port?: number): Promise<unknown> =>
    ipcRenderer.invoke('runtime:network', address, enabled, port),
  accountStorage: {
    readSharingKey: (origin: string, userId: string): Promise<string | null> =>
      ipcRenderer.invoke('sharing-key:read', origin, userId),
    writeSharingKey: (key: string, origin: string, userId: string): Promise<void> =>
      ipcRenderer.invoke('sharing-key:write', key, origin, userId),
    read: (origin?: string): Promise<string | null> => ipcRenderer.invoke('account:read', origin),
    write: (token: string | null, origin?: string): Promise<void> =>
      ipcRenderer.invoke('account:write', token, origin),
  },
  readRuntimeRegistry: (): Promise<string | null> => ipcRenderer.invoke('runtime:registry-read'),
  writeRuntimeRegistry: (value: string, before: string): Promise<string> =>
    ipcRenderer.invoke('runtime:registry-write', value, before),
  lockedUseKeys: {
    read: (runtimeId: string): Promise<string | null> =>
      ipcRenderer.invoke('locked-use:key-read', runtimeId),
    write: (runtimeId: string, secretKey: string): Promise<boolean> =>
      ipcRenderer.invoke('locked-use:key-write', runtimeId, secretKey),
    delete: (runtimeId: string): Promise<boolean> =>
      ipcRenderer.invoke('locked-use:key-delete', runtimeId),
  },
  subscribeRuntimeRegistry: (listener: () => void) => {
    const handler = () => listener()
    ipcRenderer.on('runtime:registry-changed', handler)
    return () => ipcRenderer.removeListener('runtime:registry-changed', handler)
  },
  subscribeAppSettings: (listener: () => void) => {
    const handler = () => listener()
    ipcRenderer.on('app:settings-changed', handler)
    return () => ipcRenderer.removeListener('app:settings-changed', handler)
  },
  readAppSettings: () => {
    if (appSettingsCache.loaded) return appSettingsCache.value
    const result: { value?: unknown; error?: string } = ipcRenderer.sendSync('app:settings-read')
    if (result.error) throw new Error(result.error)
    appSettingsCache = { loaded: true, value: result.value ?? null }
    return appSettingsCache.value
  },
  writeAppSettings: (value: string) => {
    const parsed: unknown = JSON.parse(value)
    appSettingsCache = { loaded: true, value: parsed }
    void ipcRenderer.invoke('app:settings-write-async', value).catch((error: unknown) => {
      appSettingsCache = { loaded: false, value: null }
      console.error('Could not save app settings:', error)
    })
  },
  extensions: () => ipcRenderer.invoke('runtime:list-extensions'),
  activateExtension: (id: string) => ipcRenderer.invoke('runtime:activate', id),
  setWindowColors: (colors: { background: string; symbol: string }): Promise<void> =>
    ipcRenderer.invoke('window:colors', colors),
  listPortForwards: (pairing?: { runtimeId: string; address: string; token: string }) =>
    ipcRenderer.invoke('port-forwards:list', pairing),
  startPortForward: (input: {
    runtimeId: string
    address: string
    token: string
    remotePort: number
    remoteHost?: import('@dovo/protocol').PreviewTunnelHost
    localPort?: number
    label?: string
  }) => ipcRenderer.invoke('port-forwards:start', input),
  stopPortForward: (id: string): Promise<boolean> => ipcRenderer.invoke('port-forwards:stop', id),
  setAttentionBadge: (count: number): Promise<void> =>
    ipcRenderer.invoke('os:set-attention-badge', count),
  notifyApproval: (payload: {
    title: string
    body: string
    runtimeId: string | null
    approvalId: string
    taskId: string
    silent?: boolean
  }): Promise<boolean> => ipcRenderer.invoke('os:notify-approval', payload),
  onApprovalAction: (
    listener: (action: {
      runtimeId: string | null
      approvalId: string
      taskId: string
      decision: 'approve' | 'deny'
    }) => void,
  ) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      action: {
        runtimeId: string | null
        approvalId: string
        taskId: string
        decision: 'approve' | 'deny'
      },
    ) => listener(action)
    ipcRenderer.on('os:approval-action', handler)
    return () => ipcRenderer.removeListener('os:approval-action', handler)
  },
  onNotificationOpen: (
    listener: (target: { runtimeId: string | null; taskId: string; approvalId?: string }) => void,
  ) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      target: { runtimeId: string | null; taskId: string; approvalId?: string },
    ) => listener(target)
    ipcRenderer.on('os:notification-open', handler)
    return () => ipcRenderer.removeListener('os:notification-open', handler)
  },
  localRuntimeRecovery: {
    restart: (): Promise<{
      ok: boolean
      address?: string
      error?: string
      logPath: string
      logTail: string
    }> => ipcRenderer.invoke('runtime:recover'),
    logTail: (): Promise<{ logPath: string; tail: string }> =>
      ipcRenderer.invoke('runtime:log-tail'),
  },
})

// Ports cross the isolated preload through postMessage, never contextBridge callbacks.
window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (
    event.source !== window ||
    !event.data ||
    typeof event.data !== 'object' ||
    !('id' in event.data) ||
    typeof event.data.id !== 'string' ||
    !('type' in event.data)
  )
    return
  if (event.data.type === 'dovo:terminal-cancel') {
    ipcRenderer.postMessage('terminal:cancel', { id: event.data.id })
  } else if (
    event.data.type === 'dovo:terminal-connect' &&
    'url' in event.data &&
    typeof event.data.url === 'string'
  ) {
    ipcRenderer.postMessage('terminal:connect', { id: event.data.id, url: event.data.url })
  }
})
ipcRenderer.on('terminal:port', (event, value: unknown) => {
  if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string')
    return
  window.postMessage({ type: 'dovo:terminal-port', id: value.id }, '*', event.ports)
})
