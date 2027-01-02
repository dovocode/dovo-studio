import { afterEach, expect, it, vi } from 'vite-plus/test'
import { defaultWorkspaceRowLayouts, moveWorkspaceRowItem } from '@dovo/protocol'

// Keep the real protocol schemas cached when vi.resetModules() simulates a preferences restart.
vi.mock(import('@dovo/protocol'), (importOriginal) => importOriginal())

const subscriptions = vi.hoisted(() => ({ cleanups: [] as (() => void)[] }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useSyncExternalStore: (
    subscribe: (notify: () => void) => () => void,
    snapshot: () => unknown,
  ) => {
    subscriptions.cleanups.push(subscribe(() => snapshot()))
    return snapshot()
  },
}))

afterEach(() => {
  for (const cleanup of subscriptions.cleanups.splice(0)) cleanup()
  vi.unstubAllGlobals()
  vi.resetModules()
})
const storage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    values,
  }
}

it.each(['desktop', 'web'] as const)(
  'keeps the last valid %s settings and pending edits when a read fails',
  async (platform) => {
    let saved = {
      theme: 'light',
      browserProfiles: [
        { id: 'default', name: 'Default' },
        { id: 'work', name: 'Work' },
      ],
      futurePreference: 'keep',
    }
    let failRead = false
    const read = vi.fn<() => typeof saved>(() => {
      if (failRead) throw new Error('Temporary read error')
      return saved
    })
    const write = vi.fn<(encoded: string) => void>((encoded) => {
      saved = JSON.parse(encoded)
    })
    vi.stubGlobal('localStorage', {
      getItem: () => (platform === 'web' ? JSON.stringify(read()) : null),
      setItem: (_key: string, encoded: string) => write(encoded),
    })
    if (platform === 'desktop')
      vi.stubGlobal('dovo', { readAppSettings: read, writeAppSettings: write })
    const prefs = await import('./preferences')
    expect(prefs.readAppPreferences().theme).toBe('light')
    failRead = true
    expect(prefs.updateAppPreferences({ textSize: 'large' })).toBe(false)
    expect(write).not.toHaveBeenCalled()
    expect(prefs.readAppPreferences()).toMatchObject({ theme: 'light', textSize: 'large' })
    expect(prefs.useAppPreferenceSaveError()).toContain('Temporary read error')
    failRead = false
    saved = { ...saved, theme: 'system', futurePreference: 'newer value' }
    expect(prefs.retryAppPreferences()).toBe(true)
    expect(saved).toMatchObject({
      theme: 'system',
      textSize: 'large',
      futurePreference: 'newer value',
    })
    expect(saved.browserProfiles).toHaveLength(2)
    expect(prefs.useAppPreferenceSaveError()).toBeNull()
  },
)

it('blocks writes after an unreadable first load, including an invalid legacy migration', async () => {
  const local = storage({ 'dovo.app-preferences.v1': '{broken' })
  vi.stubGlobal('localStorage', local)
  let saved: unknown = null
  const write = vi.fn<(encoded: string) => void>((encoded) => {
    saved = JSON.parse(encoded)
  })
  vi.stubGlobal('dovo', { readAppSettings: () => saved, writeAppSettings: write })
  const prefs = await import('./preferences')
  expect(prefs.updateAppPreferences({ textSize: 'large' })).toBe(false)
  expect(write).not.toHaveBeenCalled()
  expect(local.getItem('dovo.app-preferences.v1')).toBe('{broken')
  local.setItem('dovo.app-preferences.v1', JSON.stringify({ theme: 'light', future: 'keep' }))
  expect(prefs.retryAppPreferences()).toBe(true)
  expect(saved).toMatchObject({ theme: 'light', textSize: 'large', future: 'keep' })
})

it('keeps valid saved choices, fills in new defaults and ignores invalid values', async () => {
  vi.stubGlobal(
    'localStorage',
    storage({
      'dovo.app-preferences.v1': JSON.stringify({
        theme: 'light',
        projectPanelOpen: true,
        launchView: 'overview',
        lastThreadId: 'saved-thread',
        sendWith: 'bogus',
        threadSidebarWidth: -10,
        toolsSidebarWidth: 420,
      }),
    }),
  )
  const { readAppPreferences } = await import('./preferences')
  // The invalid field falls back alone; the valid saved theme survives.
  expect(readAppPreferences()).toMatchObject({
    theme: 'light',
    projectPanelOpen: true,
    themePalette: 'dovo',
    lastThreadId: 'saved-thread',
    threadListWidth: 288,
    toolsSidebarWidth: 420,
    sendWith: 'enter',
    textSize: 'default',
    collapseChangedFiles: true,
    browserAutoSettleMinutes: 0,
    browserCloseSettledMinutes: 0,
    browserLinkOpening: 'preview',
  })
  expect(readAppPreferences()).not.toHaveProperty('launchView')
})

it.each([
  ['unfolds Working when it was folded by default', {}, ['waiting', 'snoozed', 'settled']],
  [
    'keeps the same folded sections when they were chosen in this version',
    { threadListWidth: 260 },
    ['working', 'waiting', 'snoozed', 'settled'],
  ],
])('%s', async (_case, saved, expected) => {
  const collapsedThreadSections = ['working', 'waiting', 'snoozed', 'settled']
  vi.stubGlobal(
    'localStorage',
    storage({ 'dovo.app-preferences.v1': JSON.stringify({ ...saved, collapsedThreadSections }) }),
  )
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences().collapsedThreadSections).toEqual(expected)
})

it.each([
  ['the old default', { threadSidebarWidth: 188 }, 288],
  ['a chosen width', { threadSidebarWidth: 340 }, 340],
  ['an existing saved 260 width', { threadListWidth: 260 }, 260],
  ['a width saved since', { threadSidebarWidth: 340, threadListWidth: 188 }, 188],
])('widens the thread list for %s without losing a choice', async (_case, saved, expected) => {
  vi.stubGlobal('localStorage', storage({ 'dovo.app-preferences.v1': JSON.stringify(saved) }))
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences().threadListWidth).toBe(expected)
})

it.each([
  [{}, 288],
  [{ browserSidebarWidth: 280 }, 280],
  [{ browserSidebarWidth: 184 }, 184],
])('uses the wider Browser default only for an unset width (%o)', async (saved, expected) => {
  vi.stubGlobal('localStorage', storage({ 'dovo.app-preferences.v1': JSON.stringify(saved) }))
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences().browserSidebarWidth).toBe(expected)
})

it('moves desktop preferences from browser storage to the settings bridge', async () => {
  const local = storage({
    'dovo.app-preferences.v1': JSON.stringify({ theme: 'light', themePalette: 'claude' }),
  })
  vi.stubGlobal('localStorage', local)
  let saved: unknown = null
  vi.stubGlobal('dovo', {
    readAppSettings: () => saved,
    writeAppSettings: (value: string) => {
      saved = JSON.parse(value)
    },
  })
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().theme).toBe('light')
  expect(local.values.has('dovo.app-preferences.v1')).toBe(false)
  updateAppPreferences({ textSize: 'large' })
  expect(saved).toMatchObject({ theme: 'light', themePalette: 'claude', textSize: 'large' })
})

it('persists updates and notifies subscribers', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  updateAppPreferences({ textSize: 'large', notifyDone: true, browserLinkOpening: 'tab' })
  expect(readAppPreferences()).toMatchObject({ textSize: 'large', notifyDone: true, theme: 'dark' })
  expect(JSON.parse(local.values.get('dovo.app-preferences.v1') ?? '{}')).toMatchObject({
    textSize: 'large',
    browserLinkOpening: 'tab',
  })
})

it('hides finished subagents by default and remembers showing their history', async () => {
  vi.stubGlobal('localStorage', storage())
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().hideFinishedSubagents).toBe(true)
  updateAppPreferences({ hideFinishedSubagents: false })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences().hideFinishedSubagents).toBe(false)
})

it('restores Thread Info customization across restarts and resets it independently', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')
  preferences.updateAppPreferences({
    threadInfoSections: { usage: false, scripts: false },
    theme: 'light',
  })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences().threadInfoSections).toEqual({ usage: false, scripts: false })
  reopened.updateAppPreferences({ threadInfoSections: {} })
  expect(reopened.readAppPreferences().theme).toBe('light')
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences().threadInfoSections).toEqual({})
})

it('persists independent row layouts and restores only the reset kind', async () => {
  vi.stubGlobal('localStorage', storage())
  const first = await import('./preferences')
  const website = moveWorkspaceRowItem(defaultWorkspaceRowLayouts.website, 'url', 'middle')
  const terminal = moveWorkspaceRowItem(defaultWorkspaceRowLayouts.terminal, 'directory', 'top')
  first.updateAppPreferences({ workspaceRowLayouts: { website, terminal } })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences().workspaceRowLayouts).toEqual({ website, terminal })
  reopened.updateAppPreferences((current) => ({
    workspaceRowLayouts: { ...current.workspaceRowLayouts, website: undefined },
  }))
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences().workspaceRowLayouts).toEqual({
    terminal,
  })
})

it('persists a palette independently of color scheme and restores it on reopening', async () => {
  vi.stubGlobal('localStorage', storage())
  const { updateAppPreferences } = await import('./preferences')
  updateAppPreferences({ themePalette: 'vscode', theme: 'system' })
  updateAppPreferences({ theme: 'light' })
  vi.resetModules()
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences()).toMatchObject({ themePalette: 'vscode', theme: 'light' })
})

it('falls back from an unknown palette without losing other saved preferences', async () => {
  vi.stubGlobal(
    'localStorage',
    storage({
      'dovo.app-preferences.v1': JSON.stringify({
        themePalette: 'removed',
        theme: 'system',
        textSize: 'large',
      }),
    }),
  )
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences()).toMatchObject({
    themePalette: 'dovo',
    theme: 'system',
    textSize: 'large',
  })
})

it.each(['showContextUsage', 'minimalComposer'] as const)(
  'persists %s independently',
  async (key) => {
    vi.stubGlobal('localStorage', storage())
    const { readAppPreferences, updateAppPreferences } = await import('./preferences')
    expect(readAppPreferences()[key]).toBe(true)
    updateAppPreferences({ [key]: false })
    vi.resetModules()
    const reopened = await import('./preferences')
    expect(reopened.readAppPreferences()[key]).toBe(false)
    reopened.updateAppPreferences({ [key]: true })
    expect(reopened.readAppPreferences()[key]).toBe(true)
  },
)

it('persists glow intensity and gradients independently of the palette', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences()).toMatchObject({ themeGlow: 0, themeGradients: false })
  updateAppPreferences({ themeGlow: 0.35, themeGradients: false, themePalette: 'iris' })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences()).toMatchObject({
    themeGlow: 0.35,
    themeGradients: false,
    themePalette: 'iris',
  })
  reopened.updateAppPreferences({ themePalette: 'dovo' })
  expect(reopened.readAppPreferences()).toMatchObject({ themeGlow: 0.35, themeGradients: false })
})

it('defaults skin to none, persists opt-in skins independently, and rejects unknown skins', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences()).toMatchObject({ skin: 'none', skinEffects: 'gentle' })
  updateAppPreferences({ skin: 'winter', skinEffects: 'lively', themePalette: 'nord' })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences()).toMatchObject({
    skin: 'winter',
    skinEffects: 'lively',
    themePalette: 'nord',
  })
  reopened.updateAppPreferences({ skin: 'summer', themePalette: 'dovo', skinEffects: 'minimal' })
  expect(reopened.readAppPreferences()).toMatchObject({
    skin: 'summer',
    skinEffects: 'minimal',
    themePalette: 'dovo',
  })
  reopened.updateAppPreferences({ skin: 'terminal', skinEffects: 'gentle' })
  expect(reopened.readAppPreferences()).toMatchObject({
    skin: 'terminal',
    skinEffects: 'gentle',
    themePalette: 'dovo',
  })
  reopened.updateAppPreferences({ skin: 'none' })
  expect(reopened.readAppPreferences().skin).toBe('none')
  vi.resetModules()
  vi.stubGlobal(
    'localStorage',
    storage({
      'dovo.app-preferences.v1': JSON.stringify({
        skin: 'retired',
        skinEffects: 'blizzard',
        themePalette: 'iris',
      }),
    }),
  )
  const invalid = await import('./preferences')
  expect(invalid.readAppPreferences()).toMatchObject({
    skin: 'none',
    skinEffects: 'gentle',
    themePalette: 'iris',
  })
})

it.each([0, 1, -0.1, 1.1])('validates saved glow intensity %s', async (themeGlow) => {
  vi.stubGlobal(
    'localStorage',
    storage({
      'dovo.app-preferences.v1': JSON.stringify({ themeGlow }),
    }),
  )
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences().themeGlow).toBe(themeGlow < 0 || themeGlow > 1 ? 0 : themeGlow)
})

it('preserves the previous effects-off preference', async () => {
  vi.stubGlobal(
    'localStorage',
    storage({
      'dovo.app-preferences.v1': JSON.stringify({ themeEffects: false }),
    }),
  )
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences()).toMatchObject({ themeGlow: 0, themeGradients: false })
})

it('persists browser profiles, per-thread selections and opt-in agent access', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().browserProfiles).toEqual([{ id: 'default', name: 'Default' }])
  updateAppPreferences({
    browserProfiles: [
      { id: 'default', name: 'Default' },
      { id: 'work', name: 'Work' },
    ],
    browserProfileByThread: { thread: 'work' },
    browserAgentAccess: { thread: true },
  })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences()).toMatchObject({
    browserProfiles: [
      { id: 'default', name: 'Default' },
      { id: 'work', name: 'Work' },
    ],
    browserProfileByThread: { thread: 'work' },
    browserAgentAccess: { thread: true },
  })
})

it('keeps the changed-files expansion preference across reopening', async () => {
  vi.stubGlobal('localStorage', storage())
  const { updateAppPreferences } = await import('./preferences')
  expect((await import('./preferences')).readAppPreferences().showToolDetails).toBe(false)
  updateAppPreferences({ collapseChangedFiles: false, showToolDetails: true })
  vi.resetModules()
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences().collapseChangedFiles).toBe(false)
  expect(readAppPreferences().showToolDetails).toBe(true)
})

it('restores independent fonts and terminal size without losing older preferences', async () => {
  vi.stubGlobal('localStorage', storage())
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences()).toMatchObject({
    appFontFamily: '',
    codeFontFamily: '',
    terminalFontFamily: '',
    terminalFontSize: 12,
  })
  updateAppPreferences({
    appFontFamily: 'Georgia',
    codeFontFamily: 'Fira Code',
    terminalFontFamily: 'JetBrains Mono Nerd Font',
    terminalFontSize: 18,
  })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences()).toMatchObject({
    appFontFamily: 'Georgia',
    codeFontFamily: 'Fira Code',
    terminalFontFamily: 'JetBrains Mono Nerd Font',
    terminalFontSize: 18,
  })
})

it.each([0, 33, 12.5, '18', null])(
  'rejects invalid saved terminal size %s independently',
  async (terminalFontSize) => {
    vi.stubGlobal(
      'localStorage',
      storage({
        'dovo.app-preferences.v1': JSON.stringify({
          theme: 'light',
          terminalFontSize,
          appFontFamily: 'Georgia',
          codeFontFamily: 'invalid\nfont',
          terminalFontFamily: 'x'.repeat(101),
        }),
      }),
    )
    const { readAppPreferences } = await import('./preferences')
    expect(readAppPreferences()).toMatchObject({
      theme: 'light',
      terminalFontSize: 12,
      appFontFamily: 'Georgia',
      codeFontFamily: '',
      terminalFontFamily: '',
    })
  },
)

it('restores section ordering across sessions and rejects incomplete saved orders', async () => {
  const saved = storage()
  vi.stubGlobal('localStorage', saved)
  const preferences = await import('./preferences')
  const order = ['waiting', 'working', 'active', 'pinned', 'snoozed', 'settled'] as const
  preferences.updateAppPreferences({ threadSectionOrder: [...order] })
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences().threadSectionOrder).toEqual(order)
  saved.setItem(
    'dovo.app-preferences.v1',
    JSON.stringify({ threadSectionOrder: ['waiting'], theme: 'light' }),
  )
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences()).toMatchObject({
    theme: 'light',
    threadSectionOrder: ['pinned', 'active', 'working', 'waiting', 'snoozed', 'settled'],
  })
})

it('restores unified workspace custom sections and falls back for invalid payloads', async () => {
  const saved = storage()
  vi.stubGlobal('localStorage', saved)
  const preferences = await import('./preferences')
  const custom = {
    pinAllOnTop: false,
    sections: [
      {
        id: 'captains',
        name: 'Captains',
        kinds: ['captain'] as const,
        status: 'all' as const,
        enabled: true,
      },
      {
        id: 'tools',
        name: 'Tools',
        kinds: ['browser', 'terminal'] as const,
        status: 'all' as const,
        enabled: true,
      },
    ],
  }
  preferences.updateAppPreferences({
    unifiedWorkspaceSections: {
      pinAllOnTop: custom.pinAllOnTop,
      sections: custom.sections.map((section) => ({ ...section, kinds: [...section.kinds] })),
    },
  })
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences().unifiedWorkspaceSections).toEqual(
    custom,
  )
  saved.setItem(
    'dovo.app-preferences.v1',
    JSON.stringify({
      unifiedWorkspaceSections: { pinAllOnTop: true, sections: [] },
      theme: 'light',
    }),
  )
  vi.resetModules()
  const recovered = (await import('./preferences')).readAppPreferences()
  expect(recovered.theme).toBe('light')
  expect(recovered.unifiedWorkspaceSections.pinAllOnTop).toBe(true)
  expect(recovered.unifiedWorkspaceSections.sections.map((section) => section.id)).toEqual([
    'needs-input',
    'captains',
    'threads',
    'browser',
    'terminals',
  ])
})

it('defaults thread density safely and persists minimal, compact, and comfortable modes', async () => {
  const saved = storage()
  vi.stubGlobal('localStorage', saved)
  saved.setItem(
    'dovo.app-preferences.v1',
    JSON.stringify({ threadDensity: 'obsolete', taskSort: 'title' }),
  )
  let preferences = await import('./preferences')
  expect(preferences.readAppPreferences()).toMatchObject({
    threadDensity: 'compact',
    taskSort: 'title',
  })
  for (const threadDensity of ['minimal', 'comfortable', 'compact'] as const) {
    preferences.updateAppPreferences({ threadDensity })
    vi.resetModules()
    preferences = await import('./preferences')
    expect(preferences.readAppPreferences()).toMatchObject({
      threadDensity,
      taskSort: 'title',
    })
  }
})

it('restores section collapse choices across restarts without depending on list items', async () => {
  vi.stubGlobal('localStorage', storage())
  const first = await import('./preferences')
  first.updateAppPreferences({ collapsedThreadSections: ['waiting', 'settled'] })
  vi.resetModules()
  const restarted = await import('./preferences')
  expect(restarted.readAppPreferences().collapsedThreadSections).toEqual(['waiting', 'settled'])
  restarted.updateAppPreferences({ collapsedThreadSections: [] })
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences().collapsedThreadSections).toEqual([])
})

it('keeps dictation opt-in and persists its language independently', async () => {
  vi.stubGlobal('localStorage', storage())
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences()).toMatchObject({ dictationEnabled: false, dictationLanguage: 'auto' })
  updateAppPreferences({ dictationEnabled: true, dictationLanguage: 'nl-NL' })
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences()).toMatchObject({
    dictationEnabled: true,
    dictationLanguage: 'nl-NL',
  })
})

it('restores accessibility settings without losing existing choices', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')
  expect(preferences.readAppPreferences()).toMatchObject({
    colorVision: 'default',
    highContrast: false,
    motion: 'system',
  })
  preferences.updateAppPreferences({
    colorVision: 'blue-orange',
    highContrast: true,
    motion: 'reduce',
    themePalette: 'iris',
  })
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences()).toMatchObject({
    colorVision: 'blue-orange',
    highContrast: true,
    motion: 'reduce',
    themePalette: 'iris',
  })
})

it('honors Reduce motion for scroll actions from either Dovo or the OS', async () => {
  vi.stubGlobal('localStorage', storage())
  let system = false
  vi.stubGlobal('matchMedia', () => ({ matches: system }))
  const { reducedMotion, updateAppPreferences } = await import('./preferences')
  expect(reducedMotion()).toBe(false)
  system = true
  expect(reducedMotion()).toBe(true)
  system = false
  updateAppPreferences({ motion: 'reduce' })
  expect(reducedMotion()).toBe(true)
})

it('falls back from invalid accessibility values independently', async () => {
  vi.stubGlobal(
    'localStorage',
    storage({
      'dovo.app-preferences.v1': JSON.stringify({
        colorVision: 'unknown',
        highContrast: 'yes',
        motion: 'always',
        theme: 'light',
      }),
    }),
  )
  expect((await import('./preferences')).readAppPreferences()).toMatchObject({
    colorVision: 'default',
    highContrast: false,
    motion: 'system',
    theme: 'light',
  })
})

it('enables the Browser workspace by default and persists turning it off or on', async () => {
  const saved = storage()
  vi.stubGlobal('localStorage', saved)
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().browserWorkspaceEnabled).toBe(true)
  updateAppPreferences({ browserWorkspaceEnabled: false })
  expect(readAppPreferences().browserWorkspaceEnabled).toBe(false)
  expect(JSON.parse(saved.getItem('dovo.app-preferences.v1')!).browserWorkspaceEnabled).toBe(false)
  updateAppPreferences({ browserWorkspaceEnabled: true })
  expect(readAppPreferences().browserWorkspaceEnabled).toBe(true)
})
it('keeps the unified workspace opt-in and persists it independently from Browser', async () => {
  const saved = storage()
  vi.stubGlobal('localStorage', saved)
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().unifiedWorkspaceEnabled).toBe(false)
  updateAppPreferences({ browserWorkspaceEnabled: false, unifiedWorkspaceEnabled: true })
  expect(readAppPreferences().unifiedWorkspaceEnabled).toBe(true)
  expect(readAppPreferences().browserWorkspaceEnabled).toBe(false)
  expect(JSON.parse(saved.getItem('dovo.app-preferences.v1')!).unifiedWorkspaceEnabled).toBe(true)
})

it('merges desktop updates with the latest settings from another window', async () => {
  let saved: Record<string, unknown> = { theme: 'dark', browserWorkspaceEnabled: false }
  vi.stubGlobal('dovo', {
    readAppSettings: () => saved,
    writeAppSettings: (value: string) => {
      saved = JSON.parse(value)
    },
  })
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().browserWorkspaceEnabled).toBe(false)
  // Another window writes before its asynchronous change event arrives here.
  saved = { ...saved, browserWorkspaceEnabled: true }
  updateAppPreferences({ textSize: 'large' })
  expect(saved).toMatchObject({ browserWorkspaceEnabled: true, textSize: 'large' })
})

it('keeps thread info closed by default and remembers opening it across reloads', async () => {
  vi.stubGlobal('localStorage', storage())
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().projectPanelOpen).toBe(false)
  updateAppPreferences({ projectPanelOpen: true })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences().projectPanelOpen).toBe(true)
})

it('defaults to activity sorting and remembers manual sorting across reloads', async () => {
  vi.stubGlobal('localStorage', storage())
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().browserSortByActivity).toBe(true)
  updateAppPreferences({ browserSortByActivity: false })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences().browserSortByActivity).toBe(false)
})

it.each(['showPlanButton', 'showSendOptions'] as const)(
  'keeps %s opt-in and persists it independently',
  async (key) => {
    vi.stubGlobal('localStorage', storage())
    const { readAppPreferences, updateAppPreferences } = await import('./preferences')
    expect(readAppPreferences()[key]).toBe(false)
    updateAppPreferences({ [key]: true })
    vi.resetModules()
    const reopened = await import('./preferences')
    expect(reopened.readAppPreferences()[key]).toBe(true)
    expect(
      reopened.readAppPreferences()[
        key === 'showPlanButton' ? 'showSendOptions' : 'showPlanButton'
      ],
    ).toBe(false)
  },
)

it('persists custom snooze durations and falls back only that field for invalid saved lists', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')
  preferences.updateAppPreferences({ taskSnoozeMinutes: [15, 90, 2880], theme: 'light' })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences().taskSnoozeMinutes).toEqual([15, 90, 2880])
  local.setItem(
    'dovo.app-preferences.v1',
    JSON.stringify({ taskSnoozeMinutes: [0], theme: 'light' }),
  )
  vi.resetModules()
  const invalid = await import('./preferences')
  expect(invalid.readAppPreferences().taskSnoozeMinutes).toEqual([60, 240, 1440, 2880, 4320, 10080])
  expect(invalid.readAppPreferences().theme).toBe('light')
})

it('persists calendar snoozes and info order independently of visibility and older defaults', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const first = await import('./preferences')
  const schedule = {
    morningTime: '08:30',
    eveningTime: '20:15',
    weekStartsOn: 0,
    presets: ['next-week', 'tomorrow-morning'] as ('next-week' | 'tomorrow-morning')[],
  }
  first.updateAppPreferences({
    taskSnoozeSchedule: schedule,
    threadInfoOrder: ['usage', 'project'],
    threadInfoSections: { scripts: false },
  })
  vi.resetModules()
  const reopened = await import('./preferences')
  expect(reopened.readAppPreferences()).toMatchObject({
    taskSnoozeSchedule: schedule,
    threadInfoOrder: ['usage', 'project'],
    threadInfoSections: { scripts: false },
  })
  local.setItem(
    'dovo.app-preferences.v1',
    JSON.stringify({
      taskSnoozeSchedule: { ...schedule, morningTime: '27:00' },
      threadInfoOrder: [12],
      theme: 'light',
    }),
  )
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences()).toMatchObject({
    theme: 'light',
    threadInfoOrder: [],
    taskSnoozeSchedule: { morningTime: '09:00', eveningTime: '18:00', weekStartsOn: 1 },
  })
})

it('keeps hiding normal modes opt-in and persisted separately from unified', async () => {
  const saved = storage()
  vi.stubGlobal('localStorage', saved)
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().unifiedWorkspaceHideNormalModes).toBe(false)
  updateAppPreferences({ unifiedWorkspaceHideNormalModes: true })
  expect(readAppPreferences()).toMatchObject({
    unifiedWorkspaceHideNormalModes: true,
    unifiedWorkspaceEnabled: false,
  })
  expect(
    JSON.parse(saved.getItem('dovo.app-preferences.v1')!).unifiedWorkspaceHideNormalModes,
  ).toBe(true)
})

it('shares one native settings read across all consumers after another window changes settings', async () => {
  let saved = { theme: 'dark' }
  const read = vi.fn<() => { theme: string }>(() => saved)
  const callbacks = new Set<() => void>()
  const stop = vi.fn<() => void>()
  const subscribe = vi.fn<(callback: () => void) => () => void>((callback) => {
    callbacks.add(callback)
    return () => {
      callbacks.delete(callback)
      stop()
    }
  })
  vi.stubGlobal('dovo', {
    readAppSettings: read,
    writeAppSettings: vi.fn<(value: string) => void>(),
    subscribeAppSettings: subscribe,
  })
  const preferences = await import('./preferences')
  for (let i = 0; i < 100; i++) preferences.useAppPreferences()
  expect(subscribe).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledTimes(1)
  saved = { theme: 'light' }
  for (const callback of callbacks) callback()
  expect(read).toHaveBeenCalledTimes(2)
  expect(preferences.readAppPreferences().theme).toBe('light')
  for (const cleanup of subscriptions.cleanups.splice(0)) cleanup()
  expect(stop).toHaveBeenCalledTimes(1)
})

it('does not broadcast unchanged desktop settings when browser windows receive focus', async () => {
  const write = vi.fn<(value: string) => void>()
  vi.stubGlobal('dovo', {
    readAppSettings: () => ({ browserWorkspaceEnabled: true }),
    writeAppSettings: write,
  })
  const preferences = await import('./preferences')
  preferences.updateAppPreferences({ browserWorkspaceEnabled: true })
  expect(write).not.toHaveBeenCalled()
  preferences.updateAppPreferences({ browserWorkspaceEnabled: false })
  expect(write).toHaveBeenCalledTimes(1)
})

it('retains failed web saves, reports failure and retries all pending choices', async () => {
  const local = storage({ 'dovo.app-preferences.v1': JSON.stringify({ theme: 'dark' }) })
  const write = vi.spyOn(local, 'setItem').mockImplementation(() => {
    throw new Error('Disk full')
  })
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')
  expect(preferences.updateAppPreferences({ theme: 'light' })).toBe(false)
  expect(preferences.useAppPreferenceSaveError()).toBe('Disk full')
  expect(preferences.readAppPreferences().theme).toBe('light')
  expect(preferences.updateAppPreferences({ textSize: 'large' })).toBe(false)
  write.mockRestore()
  expect(preferences.retryAppPreferences()).toBe(true)
  expect(preferences.useAppPreferenceSaveError()).toBeNull()
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences()).toMatchObject({
    theme: 'light',
    textSize: 'large',
  })
})

it('merges pending desktop edits with newer settings when retrying after failure', async () => {
  let saved = { theme: 'dark', textSize: 'default' }
  let fail = true
  vi.stubGlobal('dovo', {
    readAppSettings: () => saved,
    writeAppSettings: (value: string) => {
      if (fail) throw new Error('Settings unavailable')
      saved = JSON.parse(value)
    },
  })
  const preferences = await import('./preferences')
  expect(preferences.updateAppPreferences({ theme: 'light' })).toBe(false)
  saved = { ...saved, textSize: 'large' }
  fail = false
  expect(preferences.retryAppPreferences()).toBe(true)
  expect(saved).toMatchObject({ theme: 'light', textSize: 'large' })
})

it.each([false, true])(
  'retains newer stored fields without exposing them (desktop=%s)',
  async (desktop) => {
    const key = 'dovo.app-preferences.v1'
    const future = { layout: ['new-client-choice'] }
    const local = storage({ [key]: JSON.stringify({ theme: 'light', futureSetting: future }) })
    vi.stubGlobal('localStorage', local)
    let saved: unknown = { theme: 'light', futureSetting: future }
    if (desktop)
      vi.stubGlobal('dovo', {
        readAppSettings: () => saved,
        writeAppSettings: (value: string) => {
          saved = JSON.parse(value)
        },
      })
    const { readAppPreferences, updateAppPreferences } = await import('./preferences')
    expect(readAppPreferences()).not.toHaveProperty('futureSetting')
    expect(updateAppPreferences({ theme: 'dark' })).toBe(true)
    expect(desktop ? saved : JSON.parse(local.values.get(key) ?? '{}')).toMatchObject({
      theme: 'dark',
      futureSetting: future,
    })
  },
)

it('preserves newer fields when migrating legacy preferences to desktop storage', async () => {
  const local = storage({
    'dovo.app-preferences.v1': JSON.stringify({ theme: 'light', futureSetting: 'kept' }),
  })
  vi.stubGlobal('localStorage', local)
  let saved: unknown = null
  vi.stubGlobal('dovo', {
    readAppSettings: () => saved,
    writeAppSettings: (value: string) => {
      saved = JSON.parse(value)
    },
  })
  const { readAppPreferences } = await import('./preferences')
  expect(readAppPreferences()).not.toHaveProperty('futureSetting')
  expect(saved).toMatchObject({ theme: 'light', futureSetting: 'kept' })
  expect(local.values.size).toBe(0)
})

it('restores validated optional fields that have no default', async () => {
  const local = storage({
    'dovo.app-preferences.v1': JSON.stringify({ preferredRepositoryOpenTarget: 'zed' }),
  })
  vi.stubGlobal('localStorage', local)
  const { readAppPreferences, updateAppPreferences } = await import('./preferences')
  expect(readAppPreferences().preferredRepositoryOpenTarget).toBe('zed')
  updateAppPreferences({ theme: 'light' })
  vi.resetModules()
  expect((await import('./preferences')).readAppPreferences().preferredRepositoryOpenTarget).toBe(
    'zed',
  )
})

it('defaults and saves the device voice pause', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')
  expect(preferences.readAppPreferences().botVoicePause).toBe(1100)
  preferences.updateAppPreferences({ botVoicePause: 3000 })
  expect(JSON.parse(local.getItem('dovo.app-preferences.v1') ?? '{}').botVoicePause).toBe(3000)
})

it('persists thread overview custom sections and syncs legacy threadSectionOrder', async () => {
  const local = storage({
    'dovo.app-preferences.v1': JSON.stringify({
      threadSectionOrder: ['pinned', 'waiting', 'active', 'working', 'snoozed', 'settled'],
      theme: 'light',
    }),
  })
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')
  const migrated = preferences.readAppPreferences()
  expect(migrated.theme).toBe('light')
  expect(migrated.threadOverviewSections.pinAllOnTop).toBe(true)
  expect(migrated.threadOverviewSections.sections.map((section) => section.id)).toEqual([
    'needs-input',
    'captains',
    'waiting',
    'active',
    'working',
    'snoozed',
    'settled',
  ])

  const custom = {
    pinAllOnTop: false,
    sections: [
      {
        id: 'custom-captains',
        name: 'Lead Captains',
        kinds: ['captain'] as ('captain' | 'thread')[],
        status: 'all' as const,
        enabled: true,
      },
      {
        id: 'working',
        name: 'Working',
        kinds: ['thread'] as ('captain' | 'thread')[],
        status: 'working' as const,
        enabled: true,
      },
      {
        id: 'active',
        name: 'Open',
        kinds: ['thread'] as ('captain' | 'thread')[],
        status: 'active' as const,
        enabled: true,
      },
    ],
  }
  preferences.updateAppPreferences({ threadOverviewSections: custom })
  expect(preferences.readAppPreferences().threadSectionOrder).toEqual([
    'pinned',
    'working',
    'active',
    'waiting',
    'snoozed',
    'settled',
  ])
  vi.resetModules()
  const reopened = (await import('./preferences')).readAppPreferences()
  expect(reopened.threadOverviewSections).toEqual(custom)

  local.setItem(
    'dovo.app-preferences.v1',
    JSON.stringify({ threadOverviewSections: { pinAllOnTop: true, sections: [] }, theme: 'light' }),
  )
  vi.resetModules()
  const recovered = (await import('./preferences')).readAppPreferences()
  expect(recovered.theme).toBe('light')
  expect(recovered.threadOverviewSections.sections.map((section) => section.id)).toEqual([
    'needs-input',
    'captains',
    'active',
    'working',
    'waiting',
    'snoozed',
    'settled',
  ])
})

it('persists browser and PR overview custom sections with safe fallback on invalid storage', async () => {
  const local = storage({})
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')

  const customBrowser = {
    pinAllOnTop: false,
    sections: [
      {
        id: 'custom-remote',
        name: 'Remote Focus',
        kinds: ['remote', 'thread'] as ('local' | 'remote' | 'thread' | 'private')[],
        status: 'active' as const,
        enabled: true,
      },
      {
        id: 'local',
        name: 'Local',
        kinds: ['local'] as ('local' | 'remote' | 'thread' | 'private')[],
        status: 'active' as const,
        enabled: true,
      },
    ],
  }
  const customPulls = {
    pinAllOnTop: false,
    sections: [
      {
        id: 'review-requests',
        name: 'Needs My Review',
        roles: ['review-requested'] as (
          | 'review-requested'
          | 'authored'
          | 'assigned'
          | 'involved'
          | 'other'
        )[],
        status: 'open' as const,
        enabled: true,
      },
      {
        id: 'authored',
        name: 'My PRs',
        roles: ['authored'] as (
          | 'review-requested'
          | 'authored'
          | 'assigned'
          | 'involved'
          | 'other'
        )[],
        status: 'all' as const,
        enabled: true,
      },
    ],
  }

  preferences.updateAppPreferences({
    browserOverviewSections: customBrowser,
    pullOverviewSections: customPulls,
    pinnedPullUrls: ['https://github.com/team/repo/pull/42'],
    collapsedPullSections: ['drafts'],
  })
  vi.resetModules()
  const reopened = (await import('./preferences')).readAppPreferences()
  expect(reopened.browserOverviewSections).toEqual(customBrowser)
  expect(reopened.pullOverviewSections).toEqual(customPulls)
  expect(reopened.pinnedPullUrls).toEqual(['https://github.com/team/repo/pull/42'])
  expect(reopened.collapsedPullSections).toEqual(['drafts'])

  local.setItem(
    'dovo.app-preferences.v1',
    JSON.stringify({
      browserOverviewSections: { pinAllOnTop: true, sections: [] },
      pullOverviewSections: { pinAllOnTop: true, sections: [] },
      theme: 'light',
    }),
  )
  vi.resetModules()
  const recovered = (await import('./preferences')).readAppPreferences()
  expect(recovered.theme).toBe('light')
  expect(recovered.browserOverviewSections.sections.map((section) => section.id)).toEqual([
    'local',
    'remote',
    'thread',
    'private',
    'snoozed',
    'settled',
  ])
  expect(recovered.pullOverviewSections.sections.map((section) => section.id)).toEqual([
    'review-requests',
    'blocked',
    'ready-to-merge',
    'open',
    'drafts',
    'merged',
    'closed',
  ])
})

it('defaults browser nested tabs and tab groups on, persists collapse state, and recovers from invalid values', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')
  expect(preferences.readAppPreferences()).toMatchObject({
    browserTabGroupsEnabled: true,
    browserNestedTabsEnabled: true,
    collapsedBrowserTabGroupNames: [],
    collapsedBrowserTabIds: [],
  })

  preferences.updateAppPreferences({
    browserTabGroupsEnabled: false,
    browserNestedTabsEnabled: false,
    collapsedBrowserTabGroupNames: ['Docs', 'Review'],
    collapsedBrowserTabIds: ['tab-1', 'tab-2'],
  })
  vi.resetModules()
  const reopened = (await import('./preferences')).readAppPreferences()
  expect(reopened).toMatchObject({
    browserTabGroupsEnabled: false,
    browserNestedTabsEnabled: false,
    collapsedBrowserTabGroupNames: ['Docs', 'Review'],
    collapsedBrowserTabIds: ['tab-1', 'tab-2'],
  })

  local.setItem(
    'dovo.app-preferences.v1',
    JSON.stringify({
      theme: 'light',
      browserTabGroupsEnabled: 'no',
      browserNestedTabsEnabled: 0,
      collapsedBrowserTabGroupNames: [123],
      collapsedBrowserTabIds: 'tab-1',
    }),
  )
  vi.resetModules()
  const recovered = (await import('./preferences')).readAppPreferences()
  expect(recovered).toMatchObject({
    theme: 'light',
    browserTabGroupsEnabled: true,
    browserNestedTabsEnabled: true,
    collapsedBrowserTabGroupNames: [],
    collapsedBrowserTabIds: [],
  })
})

it('persists custom section advanced filters and sharedOverviewSections across reloads', async () => {
  const local = storage()
  vi.stubGlobal('localStorage', local)
  const preferences = await import('./preferences')

  const threadSections = {
    pinAllOnTop: true,
    sections: [
      {
        id: 'custom-release',
        name: 'Release Work',
        kinds: ['thread'] as ('captain' | 'thread')[],
        status: 'all' as const,
        enabled: true,
        filter: {
          mode: 'all' as const,
          rules: [
            { field: 'branch' as const, operator: 'matches' as const, value: 'release/*' },
            { field: 'has-pr' as const, operator: 'is-true' as const },
          ],
        },
      },
      {
        id: 'active',
        name: 'Open',
        kinds: ['thread'] as ('captain' | 'thread')[],
        status: 'active' as const,
        enabled: true,
      },
    ],
  }
  const browserSections = {
    pinAllOnTop: true,
    sections: [
      {
        id: 'custom-docs',
        name: 'GitHub Docs',
        kinds: ['local', 'remote'] as ('local' | 'remote' | 'thread' | 'private')[],
        status: 'active' as const,
        enabled: true,
        filter: {
          mode: 'any' as const,
          rules: [
            { field: 'domain' as const, operator: 'matches' as const, value: '*.github.com' },
          ],
        },
      },
    ],
  }
  const shared = {
    threads: { sections: threadSections, updatedAt: 100, changeId: 'edit-1' },
    browser: { sections: browserSections, updatedAt: 101, changeId: 'edit-2' },
  }

  preferences.updateAppPreferences({
    threadOverviewSections: threadSections,
    browserOverviewSections: browserSections,
    sharedOverviewSections: shared,
  })
  vi.resetModules()
  const reopened = (await import('./preferences')).readAppPreferences()
  expect(reopened.threadOverviewSections).toEqual(threadSections)
  expect(reopened.browserOverviewSections).toEqual(browserSections)
  expect(reopened.sharedOverviewSections).toEqual(shared)
})
