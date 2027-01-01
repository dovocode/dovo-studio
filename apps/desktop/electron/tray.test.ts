import { expect, it, vi } from 'vite-plus/test'
import { studioTray } from './tray'
import { shouldNotify } from './desktop-notifications'

const fixture = vi.hoisted(() => ({
  template: vi.fn<(template: boolean) => void>(),
  representation: vi.fn<(options: Electron.AddRepresentationOptions) => void>(),
  menu: [] as Electron.MenuItemConstructorOptions[],
  click: () => {},
  destroy: vi.fn<() => void>(),
}))
vi.mock('electron', () => ({
  nativeImage: {
    createFromPath: () => ({ isEmpty: () => false, resize: () => ({}) }),
    createFromDataURL: () => ({
      isEmpty: () => false,
      resize: () => ({
        setTemplateImage: fixture.template,
        addRepresentation: fixture.representation,
      }),
    }),
  },
  Menu: {
    buildFromTemplate: (entries: Electron.MenuItemConstructorOptions[]) => {
      fixture.menu = entries
    },
  },
  Tray: class {
    on(_event: string, listener: () => void) {
      fixture.click = listener
    }
    isDestroyed() {
      return false
    }
    destroy = fixture.destroy
    setContextMenu() {}
    setToolTip() {}
  },
}))

it('hides only on ordinary close and restores access before removing the tray', () => {
  const show = vi.fn<() => void>()
  const quit = vi.fn<() => void>()
  const pause = vi.fn<(value: boolean) => void>()
  const tray = studioTray('icon.png', show, quit, pause)
  const event = { preventDefault: vi.fn<() => void>() }
  const window = { hide: vi.fn<() => void>() }
  tray.close(event, window, false)
  expect(window.hide).not.toHaveBeenCalled()
  tray.update(true, 2, 1)
  tray.close(event, window, false)
  expect(window.hide).toHaveBeenCalledOnce()
  expect(event.preventDefault).toHaveBeenCalledOnce()
  expect(fixture.menu[0].label).toBe('2 active · 1 waiting for input')
  const click = (label: string) => {
    const entry = fixture.menu.find((item) => item.label === label)
    if (!entry?.click) throw new Error('Missing action ' + label)
    Reflect.apply(entry.click, entry, [])
  }
  fixture.click()
  click('Show Window')
  expect(show).toHaveBeenCalledTimes(2)
  click('Pause Notifications')
  expect(tray.paused).toBe(true)
  click('Pause Notifications')
  expect(pause).toHaveBeenLastCalledWith(false)
  click('Quit')
  expect(quit).toHaveBeenCalledOnce()
  tray.close(event, window, true)
  expect(window.hide).toHaveBeenCalledOnce()
  tray.update(false, 0, 0)
  expect(show).toHaveBeenCalledTimes(3)
  expect(fixture.destroy).toHaveBeenCalledOnce()
})

it('only skips successful completions and can pause and restore every alert', () => {
  expect(shouldNotify('done', true, false)).toBe(false)
  expect(shouldNotify('done', false, false)).toBe(true)
  for (const kind of ['input', 'approval', 'question', 'mention', 'failed', 'checks-failed']) {
    expect(shouldNotify(kind, true, false)).toBe(true)
    expect(shouldNotify(kind, true, true)).toBe(false)
  }
})

it('exposes New Thread, Quick Launcher, and clickable waiting threads in the tray menu', () => {
  const onNewThread = vi.fn<() => void>()
  const onOpenLauncher = vi.fn<() => void>()
  const onOpenWaitingThread =
    vi.fn<(thread: { id: string; title: string; runtimeId: string }) => void>()
  const tray = studioTray(
    'icon.png',
    () => {},
    () => {},
    () => {},
    {
      onNewThread,
      onOpenLauncher,
      onOpenWaitingThread,
    },
  )
  tray.update(true, 1, 2, [
    { id: 't1', title: 'Review PR #42', runtimeId: 'rt-1' },
    { id: 't2', title: 'Approve deployment', runtimeId: 'rt-2' },
  ])
  const click = (label: string) => {
    const entry = fixture.menu.find((item) => item.label === label)
    if (!entry?.click) throw new Error('Missing action ' + label)
    Reflect.apply(entry.click, entry, [])
  }
  click('New Thread')
  click('Quick Launcher')
  click('Review PR #42')
  expect(onNewThread).toHaveBeenCalledOnce()
  expect(onOpenLauncher).toHaveBeenCalledOnce()
  expect(onOpenWaitingThread).toHaveBeenCalledWith({
    id: 't1',
    title: 'Review PR #42',
    runtimeId: 'rt-1',
  })
  tray.dispose()
})

it('uses a template with a Retina representation on macOS', () => {
  const tray = studioTray('icon.png', vi.fn(), vi.fn(), vi.fn())
  vi.stubGlobal('process', { ...process, platform: 'darwin' })
  try {
    tray.update(true, 0, 0)
    expect(fixture.template).toHaveBeenCalledWith(true)
    expect(fixture.representation).toHaveBeenCalledWith({
      scaleFactor: 2,
      dataURL: expect.stringMatching(/^data:image\/png;base64,/),
    })
  } finally {
    vi.unstubAllGlobals()
    tray.dispose()
  }
})
