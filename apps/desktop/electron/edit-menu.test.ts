import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vite-plus/test'
import { registerEditMenu } from './edit-menu'

const menu = vi.hoisted(() => {
  const popup = vi.fn<(options: Electron.PopupOptions) => void>()
  return {
    popup,
    build: vi.fn<(_: Electron.MenuItemConstructorOptions[]) => { popup: typeof popup }>(() => ({
      popup,
    })),
  }
})
vi.mock('electron', () => ({ Menu: { buildFromTemplate: menu.build } }))

it.each(['view', 'popup'])('uses the %s renderer for editing and spelling actions', (kind) => {
  const contents = Object.assign(new EventEmitter(), {
    replaceMisspelling: vi.fn<(word: string) => void>(),
  })
  const window = {
    webContents: kind === 'view' ? new EventEmitter() : contents,
  } as Electron.BrowserWindow
  registerEditMenu(
    window,
    kind === 'view' ? (contents as unknown as Electron.WebContents) : undefined,
  )
  contents.emit(
    'context-menu',
    {},
    {
      isEditable: true,
      misspelledWord: 'tset',
      dictionarySuggestions: ['test'],
      editFlags: { canCut: false, canCopy: true, canPaste: true, canSelectAll: true },
    },
  )
  expect(menu.popup).toHaveBeenCalledWith({ window })
  const items = menu.build.mock.lastCall![0]
  expect(items.filter((item) => item.role)).toEqual([
    { role: 'cut', enabled: false },
    { role: 'copy', enabled: true },
    { role: 'paste', enabled: true },
    { role: 'selectAll', enabled: true },
  ])
  Reflect.apply(items[0].click!, items[0], [])
  expect(contents.replaceMisspelling).toHaveBeenCalledWith('test')
  contents.emit(
    'context-menu',
    {},
    {
      selectionText: 'Selected output',
      editFlags: { canCopy: true, canSelectAll: true },
    },
  )
  expect(menu.build.mock.lastCall![0]).toEqual([
    { role: 'copy', enabled: true },
    { type: 'separator' },
    { role: 'selectAll', enabled: true },
  ])
})
