import { Menu, Tray, nativeImage } from 'electron'

export function studioTray(
  iconPath: string,
  show: () => void,
  quit: () => void,
  pause: (value: boolean) => void,
) {
  let tray: Tray | undefined
  let paused = false
  let summary = ''
  const refresh = () => {
    if (!tray) return
    tray.setToolTip('Dovo Studio · ' + summary)
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: summary, enabled: false },
        { label: 'Show Window', click: show },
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
      ]),
    )
  }
  const dispose = () => {
    tray?.destroy()
    tray = undefined
    summary = ''
    if (paused) pause(false)
    paused = false
  }
  return {
    get paused() {
      return paused
    },
    update(enabled: boolean, running: number, waiting: number) {
      if (!enabled) {
        if (tray) show()
        dispose()
        return
      }
      const next = `${running} active · ${waiting} waiting for input`
      if (tray && summary === next) return
      try {
        if (!tray) {
          const image = nativeImage.createFromPath(iconPath)
          if (image.isEmpty()) throw new Error('Missing Studio tray icon')
          tray = new Tray(image.resize({ width: process.platform === 'darwin' ? 18 : 24 }))
          tray.on('click', show)
        }
        summary = next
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
