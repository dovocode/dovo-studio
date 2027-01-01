/// <reference types="vite/client" />

interface Window {
  dovo: {
    shadowPairOcr: (capture: boolean) => Promise<string | undefined>
    configureStudioShortcuts: (enabled: boolean) => Promise<string[]>
    onStudioShortcut: (
      listener: (action: import('../electron/studio-shortcuts').StudioShortcut) => void,
    ) => () => void
    updateTray: (
      enabled: boolean,
      running: number,
      waiting: number,
      waitingThreads?: ReadonlyArray<{ id: string; title: string; runtimeId: string }>,
    ) => Promise<void>
    onTrayAction?: (listener: (action: 'new-thread') => void) => () => void
    onPowerResume?: (listener: () => void) => () => void
    keyring?: {
      status: () => Promise<import('../electron/linux-keyring-fallback').DesktopKeyringStatus>
      unlockPassphrase: (
        passphrase: string,
      ) => Promise<import('../electron/linux-keyring-fallback').DesktopKeyringStatus>
      lock: () => Promise<import('../electron/linux-keyring-fallback').DesktopKeyringStatus>
    }
    fileMenu: (address: string, path: string) => Promise<void>
    shouldNotify: (kind: string, skipFinished: boolean) => boolean
    onNativeTooltipDismiss: (listener: () => void) => () => void
    nativeTooltip?: (
      visible: boolean,
      regions: import('@dovo/studio-ui/native-tooltip').NativeTooltipRegion[],
    ) => Promise<void>
    terminalPorts: true
    browserPageOnly: boolean
    accountStorage: import('@dovo/protocol').AccountStorage
    runtimeSync: import('@dovo/protocol').DesktopRuntimeSyncBridge
    popOutThread: import('@dovo/protocol').ThreadWindowBridge
    settingsWindow?: import('@dovo/protocol').SettingsWindowBridge
    taskLauncher: import('@dovo/protocol').TaskLauncherBridge
    inputPreview: import('@dovo/protocol').InputPreviewBridge
    appInfo: NonNullable<import('@dovo/studio-core').StudioHostApi['appInfo']>
    platform: 'darwin' | 'win32' | 'linux'
    windowsRuntime?: import('@dovo/protocol').WindowsRuntimeBridge
    onOpenLink: (listener: (url: string) => void) => () => void
    openBrowserLink: NonNullable<import('@dovo/studio-core').StudioHostApi['openBrowserLink']>
    openExternalLink: NonNullable<import('@dovo/studio-core').StudioHostApi['openExternalLink']>
    openBrowserWindow: () => Promise<void>
    onBrowserMediaChange: NonNullable<
      import('@dovo/studio-core').StudioHostApi['onBrowserMediaChange']
    >
    onBrowserWorkspaceFocus: (listener: () => void) => () => void
    onBrowserPreviewInput: import('@dovo/protocol').BrowserPreviewInputBridge
    defaultBrowser: import('@dovo/protocol').DefaultBrowserBridge
    browser: import('@dovo/protocol').BrowserBridge
    browserFrames: import('@dovo/protocol').BrowserFrameBridge
    onBrowserContextAction: NonNullable<
      import('@dovo/studio-core').StudioHostApi['onBrowserContextAction']
    >
    onBrowserWebMcpTools?: NonNullable<
      import('@dovo/studio-core').StudioHostApi['onBrowserWebMcpTools']
    >
    browserExtensions: import('@dovo/protocol').BrowserExtensionBridge
    browserStorage?: import('@dovo/protocol').BrowserStorageBridge
    browserFolderSync?: import('@dovo/protocol').BrowserFolderSyncBridge
    updates: import('@dovo/protocol').DesktopUpdateBridge
    fileDrag: import('@dovo/protocol').FileDragBridge
    repositoryOpener: import('@dovo/protocol').RepositoryOpenerBridge
    pickDirectory(this: void, runtimeAddress: string): Promise<string | null>
    extensions(): Promise<import('@dovo/client-runtime').ExtensionInfo[]>
    activateExtension(id: string): Promise<import('@dovo/client-runtime').ExtensionInfo>
    setWindowColors(this: void, colors: { background: string; symbol: string }): Promise<void>
    listPortForwards?: (
      this: void,
      pairing?: { runtimeId: string; address: string; token: string },
    ) => Promise<import('@dovo/protocol').PortForwardEntry[]>
    startPortForward?: (
      this: void,
      input: {
        runtimeId: string
        address: string
        token: string
        remotePort: number
        remoteHost?: import('@dovo/protocol').PreviewTunnelHost
        localPort?: number
        label?: string
      },
    ) => Promise<import('@dovo/protocol').PortForwardEntry>
    stopPortForward?: (this: void, id: string) => Promise<boolean>
  }
}
