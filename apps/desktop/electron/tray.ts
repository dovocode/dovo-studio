import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron'
import trayTemplate from './trayTemplate.png?inline'

export type TrayWaitingThread = {
  id: string
  title: string
  runtimeId: string
}

export type StudioTrayActions = {
  onNewThread?: () => void
  onOpenLauncher?: () => void
  onOpenWaitingThread?: (thread: TrayWaitingThread) => void
}

export function studioTray(
  iconPath: string,
  show: () => void,
  quit: () => void,
  pause: (value: boolean) => void,
  actions: StudioTrayActions = {},
) {
  let tray: Tray | undefined
  let paused = false
  let summary = ''
  let waitingThreads: TrayWaitingThread[] = []
  let waitingKey = ''
  const refresh = () => {
    if (!tray) return
    tray.setToolTip('Dovo Studio · ' + summary)
    const template: MenuItemConstructorOptions[] = [
      { label: summary, enabled: false },
      { label: 'Show Window', click: show },
    ]
    if (actions.onNewThread) {
      template.push({ label: 'New Thread', click: actions.onNewThread })
    }
    if (actions.onOpenLauncher) {
      template.push({ label: 'Quick Launcher', click: actions.onOpenLauncher })
    }
    if (waitingThreads.length > 0 && actions.onOpenWaitingThread) {
      template.push({ type: 'separator' })
      template.push({ label: 'Waiting for input', enabled: false })
      for (const thread of waitingThreads.slice(0, 6)) {
        const label = thread.title.length > 48 ? `${thread.title.slice(0, 47)}…` : thread.title
        template.push({
          label,
          click: () => actions.onOpenWaitingThread?.(thread),
        })
      }
    }
    template.push(
      { type: 'separator' },
      {
        label: 'Pause Notifications',
        type: 'checkbox',
        checked: paused,
        click: () => {
          paused = !paused
          pause(paused)
          refresh()
        },
      },
      { type: 'separator' },
      { label: 'Quit', click: quit },
    )
    tray.setContextMenu(Menu.buildFromTemplate(template))
  }
  const dispose = () => {
    tray?.destroy()
    tray = undefined
    summary = ''
    waitingThreads = []
    waitingKey = ''
    if (paused) pause(false)
    paused = false
  }
  return {
    get paused() {
      return paused
    },
    update(
      enabled: boolean,
      running: number,
      waiting: number,
      nextWaitingThreads: readonly TrayWaitingThread[] = [],
    ) {
      if (!enabled) {
        if (tray) show()
        dispose()
        return
      }
      const next = `${running} active · ${waiting} waiting for input`
      const normalizedThreads = nextWaitingThreads.slice(0, 6)
      const nextKey = JSON.stringify(normalizedThreads)
      if (tray && summary === next && waitingKey === nextKey) return
      try {
        if (!tray) {
          const mac = process.platform === 'darwin'
          const image = mac
            ? nativeImage.createFromDataURL(trayTemplate)
            : nativeImage.createFromPath(iconPath)
          if (image.isEmpty()) throw new Error('Missing Studio tray icon')
          const resized = image.resize({ width: mac ? 18 : 24 })
          if (mac) {
            resized.addRepresentation({ scaleFactor: 2, dataURL: trayTemplate })
            resized.setTemplateImage(true)
          }
          tray = new Tray(resized)
          tray.on('click', show)
        }
        summary = next
        waitingThreads = normalizedThreads
        waitingKey = nextKey
        refresh()
      } catch (error) {
        dispose()
        show()
        throw error
      }
    },
    close(
      event: Pick<Electron.Event, 'preventDefault'>,
      window: Pick<Electron.BrowserWindow, 'hide'>,
      exiting: boolean,
    ) {
      if (exiting || !tray || tray.isDestroyed()) return
      event.preventDefault()
      window.hide()
    },
    dispose,
  }
}
