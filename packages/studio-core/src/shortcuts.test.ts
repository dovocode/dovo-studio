import { expect, it } from 'vite-plus/test'
import {
  applicationShortcuts,
  captureApplicationShortcut,
  matchesApplicationShortcut,
  shortcutBinding,
  shortcutConflict,
  type ApplicationShortcut,
} from './shortcuts'

const key = (
  value: string,
  modifiers: Partial<{
    ctrlKey: boolean
    metaKey: boolean
    shiftKey: boolean
    altKey: boolean
  }> = {},
) => ({ key: value, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...modifiers })
it('keeps defaults, remaps, unassigns and restores without sharing platform modifiers', () => {
  expect(matchesApplicationShortcut(key('k', { ctrlKey: true }), 'palette', {}, false)).toBe(true)
  expect(matchesApplicationShortcut(key('k', { metaKey: true }), 'palette', {}, false)).toBe(false)
  expect(
    matchesApplicationShortcut(
      key('K', { metaKey: true, shiftKey: true }),
      'palette',
      { palette: 'Mod+Shift+k' },
      true,
    ),
  ).toBe(true)
  expect(
    matchesApplicationShortcut(key('k', { ctrlKey: true }), 'palette', { palette: null }, false),
  ).toBe(false)
  expect(shortcutBinding('palette', {})).toBe('Mod+k')
  expect(shortcutBinding('toggleSidebar', {})).toBe('Mod+b')
  expect(applicationShortcuts.toggleSidebar.label).toBe('Show or hide the sidebar')
  expect(applicationShortcuts.toggleSidebar.description).toBe(
    'Collapse or expand the left sidebar in the current section.',
  )
  expect(matchesApplicationShortcut(key('b', { metaKey: true }), 'toggleSidebar', {}, true)).toBe(
    true,
  )
  expect(matchesApplicationShortcut(key('b', { ctrlKey: true }), 'toggleSidebar', {}, false)).toBe(
    true,
  )
  expect(
    matchesApplicationShortcut(key('k', { ctrlKey: true, altKey: true }), 'palette', {}, false),
  ).toBe(false)
})
it('separates the tools pane shortcut from the sidebar shortcut on every platform', () => {
  expect(applicationShortcuts.toggleTools.label).toBe('Show or hide the tools pane')
  expect(shortcutBinding('toggleTools', {})).toBe('Mod+Shift+b')
  const mac = key('B', { metaKey: true, shiftKey: true })
  const other = key('B', { ctrlKey: true, shiftKey: true })
  expect(matchesApplicationShortcut(mac, 'toggleTools', {}, true)).toBe(true)
  expect(matchesApplicationShortcut(other, 'toggleTools', {}, false)).toBe(true)
  expect(matchesApplicationShortcut(mac, 'toggleSidebar', {}, true)).toBe(false)
  expect(matchesApplicationShortcut(other, 'toggleSidebar', {}, false)).toBe(false)
  expect(matchesApplicationShortcut(key('b', { ctrlKey: true }), 'toggleTools', {}, false)).toBe(
    false,
  )
  expect(matchesApplicationShortcut(other, 'toggleTools', { toggleTools: null }, false)).toBe(false)
})
it('captures modified keys and rejects ambiguous input and conflicting bindings', () => {
  expect(captureApplicationShortcut(key('J', { metaKey: true, shiftKey: true }), true)).toBe(
    'Mod+Shift+j',
  )
  expect(captureApplicationShortcut(key('j'), false)).toBeUndefined()
  expect(captureApplicationShortcut(key('Dead', { ctrlKey: true }), false)).toBeUndefined()
  expect(shortcutConflict('palette', 'Mod+n', {}, false)).toContain('New thread')
  expect(shortcutConflict('palette', 'Mod+n', { newThread: null }, false)).toBeUndefined()
  expect(shortcutConflict('palette', 'Mod+w', {}, false)).toContain('operating system')
})

it('assigns unique default bindings to every application shortcut including spawnSubagent and nextWaiting', () => {
  const ids = Object.keys(applicationShortcuts) as ApplicationShortcut[]
  expect(ids).toContain('toggleSidebar')
  expect(ids).toContain('toggleTools')
  expect(ids).toContain('needsYou')
  expect(ids).toContain('nextWaiting')
  expect(ids).toContain('spawnSubagent')
  for (const id of ids) {
    const binding = shortcutBinding(id, {})
    expect(binding).toBeTruthy()
    expect(shortcutConflict(id, binding!, {}, true)).toBeUndefined()
    expect(shortcutConflict(id, binding!, {}, false)).toBeUndefined()
  }
})

it('matches shifted punctuation and macOS Option shortcuts via event.code fallback', async () => {
  const { workspaceTabShortcutIndex } = await import('./shortcuts')
  // Shifted comma produces "<" on US keyboards; physical code "Comma" still matches Control+Shift+,
  expect(
    matchesApplicationShortcut(
      { key: '<', code: 'Comma', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false },
      'decreaseReasoning',
      {},
      true,
    ),
  ).toBe(true)
  expect(
    matchesApplicationShortcut(
      { key: '>', code: 'Period', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false },
      'increaseReasoning',
      {},
      false,
    ),
  ).toBe(true)
  // macOS Option+s produces "ß"; physical code "KeyS" still matches Mod+Alt+s
  expect(
    matchesApplicationShortcut(
      { key: 'ß', code: 'KeyS', ctrlKey: false, metaKey: true, shiftKey: false, altKey: true },
      'toggleReadAloud',
      {},
      true,
    ),
  ).toBe(true)
  expect(
    captureApplicationShortcut(
      { key: '<', code: 'Comma', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false },
      true,
    ),
  ).toBe('Control+Shift+,')
  expect(
    workspaceTabShortcutIndex(
      { key: '3', code: 'Digit3', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false },
      true,
    ),
  ).toBe(2)
  expect(
    workspaceTabShortcutIndex(
      { key: '3', code: 'Digit3', ctrlKey: false, metaKey: true, shiftKey: true, altKey: false },
      true,
    ),
  ).toBeNull()
})
