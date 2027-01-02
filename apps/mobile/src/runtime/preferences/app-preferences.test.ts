import { expect, it, vi } from 'vite-plus/test'
import { defaultWorkspaceRowLayouts, moveWorkspaceRowItem } from '@dovo/protocol'

const storage = vi.hoisted(() => {
  const state: {
    getItem: () => Promise<string | null>
    setItem: (value: string) => Promise<void>
  } = {
    getItem: async () => null,
    setItem: async () => {},
  }
  return state
})

it('restores Unified independently of the terminal workspace and keeps retired mode fields saved', async () => {
  let saved = JSON.stringify({
    browserWorkspaceEnabled: true,
    terminalWorkspaceEnabled: false,
    unifiedWorkspaceEnabled: true,
    unifiedWorkspaceActive: true,
    hideNormalWorkspaceModes: true,
  })
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  const restored = preferences.readMobilePreferences()
  expect(restored).toMatchObject({
    browserWorkspaceEnabled: true,
    terminalWorkspaceEnabled: false,
    unifiedWorkspaceEnabled: true,
  })
  expect(restored).not.toHaveProperty('unifiedWorkspaceActive')
  expect(restored).not.toHaveProperty('hideNormalWorkspaceModes')
  preferences.updateMobilePreferences({ unifiedWorkspaceEnabled: false })
  // An older app that still reads the retired fields finds its values unchanged.
  await vi.waitFor(() =>
    expect(JSON.parse(saved)).toMatchObject({
      unifiedWorkspaceEnabled: false,
      unifiedWorkspaceActive: true,
      hideNormalWorkspaceModes: true,
      terminalWorkspaceEnabled: false,
    }),
  )
})

it('keeps Unified off until it is switched on', async () => {
  storage.getItem = async () => null
  storage.setItem = async () => {}
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().unifiedWorkspaceEnabled).toBe(false)
})
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: () => storage.getItem(),
    setItem: (_key: string, value: string) => storage.setItem(value),
  },
}))

async function loadPreferences() {
  vi.resetModules()
  return import('./app-preferences')
}

it('preserves unknown saved preferences across delayed loading, edits and reloads', async () => {
  let resolveRead!: (value: string) => void
  const read = new Promise<string>((resolve) => {
    resolveRead = resolve
  })
  let saved = ''
  storage.getItem = () => read
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  preferences.updateMobilePreferences({ keepScreenOn: true })
  resolveRead(
    JSON.stringify({
      futurePreference: { mode: 'custom', values: [1, 2] },
      taskSort: 'invalid',
      theme: 'light',
    }),
  )
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).not.toHaveProperty('futurePreference')
  await vi.waitFor(() =>
    expect(JSON.parse(saved)).toMatchObject({
      futurePreference: { mode: 'custom', values: [1, 2] },
      taskSort: 'priority',
      theme: 'light',
      keepScreenOn: true,
    }),
  )
  storage.getItem = async () => saved
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  reopened.updateMobilePreferences({ taskSort: 'title' })
  await vi.waitFor(() =>
    expect(JSON.parse(saved)).toMatchObject({
      futurePreference: { mode: 'custom', values: [1, 2] },
      taskSort: 'title',
      keepScreenOn: true,
    }),
  )
})

it('preserves unread settings through failed hydration and merges pending edits on retry', async () => {
  const saved = JSON.stringify({ taskSort: 'title', carMode: true })
  const writes: string[] = []
  storage.getItem = async () => {
    throw new Error('Storage temporarily unavailable')
  }
  storage.setItem = async (value) => {
    writes.push(value)
  }
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const preferences = await loadPreferences()
    await preferences.preferencesReady
    preferences.updateMobilePreferences({ keepScreenOn: true })
    await preferences.loadMobilePreferences()
    expect(writes).toEqual([])
    storage.getItem = async () => saved
    await preferences.loadMobilePreferences()
    await vi.waitFor(() => expect(writes).toHaveLength(1))
    expect(JSON.parse(writes[0])).toMatchObject({
      taskSort: 'title',
      carMode: true,
      keepScreenOn: true,
    })
  } finally {
    warning.mockRestore()
  }
})

it('keeps an edit made while saved preferences are still loading', async () => {
  let resolveGet: (value: string) => void = () => {}
  storage.getItem = () =>
    new Promise((resolve) => {
      resolveGet = resolve
    })
  const writes: string[] = []
  storage.setItem = async (value) => {
    writes.push(value)
  }
  const preferences = await loadPreferences()
  preferences.updateMobilePreferences({ keepScreenOn: true })
  expect(preferences.readMobilePreferences().keepScreenOn).toBe(true)
  resolveGet(JSON.stringify({ carMode: true, taskSort: 'title' }))
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    carMode: true,
    taskSort: 'title',
    keepScreenOn: true,
    launchTab: 'tasks',
    speechRate: 1.25,
  })
  await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0))
  expect(JSON.parse(writes.at(-1) ?? '{}')).toMatchObject({
    carMode: true,
    taskSort: 'title',
    keepScreenOn: true,
  })
})

it('persists the latest preferences when saves overlap', async () => {
  storage.getItem = async () => null
  const writes: string[] = []
  let calls = 0
  let release: () => void = () => {}
  storage.setItem = (value) => {
    calls++
    if (calls === 1)
      return new Promise((resolve) => {
        release = () => {
          writes.push(value)
          resolve()
        }
      })
    writes.push(value)
    return Promise.resolve()
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  preferences.updateMobilePreferences({ taskSort: 'title' })
  await vi.waitFor(() => expect(calls).toBe(1))
  preferences.updateMobilePreferences({ taskSort: 'oldest' })
  release()
  await vi.waitFor(() => expect(writes.length).toBe(2))
  expect(JSON.parse(writes.at(-1) ?? '{}').taskSort).toBe('oldest')
})

it('hides finished subagents by default and remembers showing their history', async () => {
  storage.getItem = async () => JSON.stringify({ taskSort: 'title' })
  let saved = ''
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().hideFinishedSubagents).toBe(true)
  preferences.updateMobilePreferences({ hideFinishedSubagents: false })
  await vi.waitFor(() => expect(saved).not.toBe(''))
  storage.getItem = async () => saved
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences()).toMatchObject({
    hideFinishedSubagents: false,
    taskSort: 'title',
  })
})

it('defaults changed files to collapsed and restores an expanded preference', async () => {
  storage.getItem = async () => JSON.stringify({ taskSort: 'title' })
  const first = await loadPreferences()
  await first.preferencesReady
  expect(first.readMobilePreferences().collapseChangedFiles).toBe(true)
  expect(first.readMobilePreferences().showToolDetails).toBe(false)
  let saved = ''
  storage.setItem = async (value) => {
    saved = value
  }
  first.updateMobilePreferences({ collapseChangedFiles: false, showToolDetails: true })
  await vi.waitFor(() => expect(saved).not.toBe(''))
  storage.getItem = async () => saved
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences()).toMatchObject({
    collapseChangedFiles: false,
    showToolDetails: true,
    taskSort: 'title',
  })
})

it('restores battery choices independently and preserves defaults for older or invalid records', async () => {
  storage.getItem = async () =>
    JSON.stringify({ computerRefresh: 'obsolete', widgetUpdates: false, taskSort: 'title' })
  let saved = ''
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    computerRefresh: 'reduced',
    widgetUpdates: false,
    taskSort: 'title',
  })
  preferences.updateMobilePreferences({ computerRefresh: 'manual', widgetUpdates: true })
  await vi.waitFor(() => expect(saved).not.toBe(''))
  storage.getItem = async () => saved
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences()).toMatchObject({
    computerRefresh: 'manual',
    widgetUpdates: true,
    taskSort: 'title',
  })
})

it('merges shared scope edits with offline cached scopes that arrive during preference hydration', async () => {
  let resolveGet: (value: string) => void = () => {}
  storage.getItem = () =>
    new Promise((resolve) => {
      resolveGet = resolve
    })
  storage.setItem = async () => {}
  const preferences = await loadPreferences()
  const shared = { key: 'global', updatedAt: 2, changeId: 'new', value: {} }
  preferences.updateMobilePreferences({ sharedScopedSettings: [shared] })
  resolveGet(
    JSON.stringify({
      sharedScopedSettings: [
        {
          key: 'global',
          updatedAt: 1,
          changeId: 'old',
          value: { taskDefaults: { setupCommand: 'old' } },
        },
        {
          key: 'project:github.com/team/repo',
          updatedAt: 1,
          changeId: 'project',
          value: { taskDefaults: { setupCommand: 'project' } },
        },
      ],
    }),
  )
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().sharedScopedSettings).toEqual([
    shared,
    {
      key: 'project:github.com/team/repo',
      updatedAt: 1,
      changeId: 'project',
      value: { taskDefaults: { setupCommand: 'project' } },
    },
  ])
})

it('keeps Working separated by default and restores saved changes', async () => {
  storage.getItem = async () => JSON.stringify({ taskSort: 'title' })
  storage.setItem = async () => {}
  let preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().workingSection).toBe(true)
  preferences.updateMobilePreferences({ workingSection: false })
  expect(preferences.readMobilePreferences().workingSection).toBe(false)

  storage.getItem = async () => JSON.stringify({ workingSection: false, taskSort: 'title' })
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    workingSection: false,
    taskSort: 'title',
  })
})

it('migrates older font settings, rejects invalid values and persists Nerd Font choices', async () => {
  storage.getItem = async () =>
    JSON.stringify({ theme: 'light', terminalFontFamily: 'not bundled', terminalFontSize: 100 })
  let saved = ''
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    theme: 'light',
    terminalFontFamily: '',
    terminalFontSize: 12,
  })
  preferences.updateMobilePreferences({
    terminalFontFamily: 'JetBrains Mono Nerd Font',
    terminalFontSize: 18,
  })
  await vi.waitFor(() => expect(saved).not.toBe(''))
  storage.getItem = async () => saved
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences()).toMatchObject({
    theme: 'light',
    terminalFontFamily: 'JetBrains Mono Nerd Font',
    terminalFontSize: 18,
  })
})

it('restores complete section orders and falls back for invalid orders', async () => {
  const order = ['waiting', 'working', 'active', 'pinned', 'snoozed', 'settled']
  storage.getItem = async () => JSON.stringify({ threadSectionOrder: order })
  let preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().threadSectionOrder).toEqual(order)
  const writes: string[] = []
  storage.setItem = async (value) => {
    writes.push(value)
  }
  preferences.updateMobilePreferences({
    threadSectionOrder: ['settled', 'waiting', 'working', 'active', 'pinned', 'snoozed'],
  })
  await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0))
  expect(JSON.parse(writes.at(-1) ?? '{}').threadSectionOrder[0]).toBe('settled')
  storage.getItem = async () => JSON.stringify({ threadSectionOrder: ['waiting'], theme: 'light' })
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    theme: 'light',
    threadSectionOrder: ['pinned', 'active', 'working', 'waiting', 'snoozed', 'settled'],
  })
})

it('restores unified workspace custom sections and falls back for invalid configs', async () => {
  const custom = {
    pinAllOnTop: false,
    sections: [
      { id: 'captains', name: 'Captains', kinds: ['captain'], status: 'all', enabled: true },
      { id: 'pages', name: 'Pages', kinds: ['browser'], status: 'all', enabled: true },
    ],
  }
  storage.getItem = async () => JSON.stringify({ unifiedWorkspaceSections: custom })
  let preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().unifiedWorkspaceSections).toEqual(custom)
  storage.getItem = async () =>
    JSON.stringify({
      unifiedWorkspaceSections: { pinAllOnTop: false, sections: [] },
      theme: 'light',
    })
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().theme).toBe('light')
  expect(preferences.readMobilePreferences().unifiedWorkspaceSections.pinAllOnTop).toBe(true)
  expect(
    preferences
      .readMobilePreferences()
      .unifiedWorkspaceSections.sections.map((section) => section.id),
  ).toEqual(['needs-input', 'captains', 'threads', 'browser', 'terminals'])
})

it('merges early section toggles into unread saved groups and restores them after restart', async () => {
  let finishRead!: (value: string) => void
  const pending = new Promise<string>((resolve) => {
    finishRead = resolve
  })
  let saved: string | null = null
  storage.getItem = () => pending
  storage.setItem = async (value) => {
    saved = value
  }
  const first = await loadPreferences()
  first.setMobileThreadSectionCollapsed('working', false)
  first.setMobileThreadSectionCollapsed('status:pinned', true)
  first.setMobileThreadSectionCollapsed('project:another', true)
  first.setMobileThreadSectionCollapsed('project:another', false)
  expect(saved).toBeNull()
  finishRead(
    JSON.stringify({
      theme: 'light',
      collapsedThreadSections: ['working', 'project:saved-offline'],
    }),
  )
  await first.preferencesReady
  await vi.waitFor(() => expect(saved).not.toBeNull())
  storage.getItem = async () => saved
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences()).toMatchObject({
    theme: 'light',
    collapsedThreadSections: ['project:saved-offline', 'status:pinned'],
  })
})

it('restores Thread Info choices after restart and resets without changing other preferences', async () => {
  let saved: string | null = JSON.stringify({ theme: 'light' })
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const first = await loadPreferences()
  await first.preferencesReady
  expect(first.readMobilePreferences().threadInfoSections).toEqual({})
  first.updateMobilePreferences({ threadInfoSections: { usage: false, scripts: false } })
  await vi.waitFor(() =>
    expect(JSON.parse(saved ?? '{}').threadInfoSections).toEqual({ usage: false, scripts: false }),
  )
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences().threadInfoSections).toEqual({
    usage: false,
    scripts: false,
  })
  reopened.updateMobilePreferences({ threadInfoSections: {} })
  await vi.waitFor(() => expect(JSON.parse(saved ?? '{}').threadInfoSections).toEqual({}))
  expect(reopened.readMobilePreferences().theme).toBe('light')
})

it('keeps each row type after a cold start and persists an independent reset', async () => {
  let saved = '{}'
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const first = await loadPreferences()
  await first.preferencesReady
  const thread = moveWorkspaceRowItem(defaultWorkspaceRowLayouts.thread, 'provider', 'top')
  const website = moveWorkspaceRowItem(defaultWorkspaceRowLayouts.website, 'url', 'middle')
  const terminal = moveWorkspaceRowItem(defaultWorkspaceRowLayouts.terminal, 'directory', 'top')
  first.updateMobilePreferences({ workspaceRowLayouts: { thread, website, terminal } })
  await vi.waitFor(() =>
    expect(JSON.parse(saved).workspaceRowLayouts).toEqual({ thread, website, terminal }),
  )
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences().workspaceRowLayouts).toEqual({
    thread,
    website,
    terminal,
  })
  reopened.updateMobilePreferences({
    workspaceRowLayouts: {
      ...reopened.readMobilePreferences().workspaceRowLayouts,
      thread: undefined,
    },
  })
  await vi.waitFor(() =>
    expect(JSON.parse(saved).workspaceRowLayouts).toEqual({ website, terminal }),
  )
})

it('keeps sequential section choices and explicit full-list replacement independent', async () => {
  let saved: string | null = JSON.stringify({
    collapsedThreadSections: ['working', 'project:saved'],
  })
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  preferences.setMobileThreadSectionCollapsed('working', false)
  preferences.setMobileThreadSectionCollapsed('waiting', true)
  preferences.setMobileThreadSectionCollapsed('project:current', true)
  await vi.waitFor(() =>
    expect(JSON.parse(saved ?? '{}').collapsedThreadSections).toEqual([
      'project:saved',
      'waiting',
      'project:current',
    ]),
  )
  preferences.updateMobilePreferences({ collapsedThreadSections: [] })
  await vi.waitFor(() => expect(JSON.parse(saved ?? '{}').collapsedThreadSections).toEqual([]))
})

it('restores section collapse choices across phone restarts independently of list items', async () => {
  let saved: string | null = null
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const first = await loadPreferences()
  await first.preferencesReady
  first.updateMobilePreferences({ collapsedThreadSections: ['waiting', 'settled'] })
  await vi.waitFor(() => expect(saved).not.toBeNull())
  const restarted = await loadPreferences()
  await restarted.preferencesReady
  expect(restarted.readMobilePreferences().collapsedThreadSections).toEqual(['waiting', 'settled'])
  restarted.updateMobilePreferences({ collapsedThreadSections: [] })
  await vi.waitFor(() => expect(JSON.parse(saved ?? '{}').collapsedThreadSections).toEqual([]))
  const expanded = await loadPreferences()
  await expanded.preferencesReady
  expect(expanded.readMobilePreferences().collapsedThreadSections).toEqual([])
})

it.each([undefined, 'obsolete'])(
  'defaults thread density safely for saved value %s and persists all three layouts',
  async (threadDensity) => {
    let saved = JSON.stringify({ threadDensity, taskSort: 'title' })
    storage.getItem = async () => saved
    storage.setItem = async (value) => {
      saved = value
    }
    let preferences = await loadPreferences()
    await preferences.preferencesReady
    expect(preferences.readMobilePreferences()).toMatchObject({
      threadDensity: 'compact',
      taskSort: 'title',
    })
    for (const density of ['minimal', 'comfortable', 'compact'] as const) {
      preferences.updateMobilePreferences({ threadDensity: density })
      await vi.waitFor(() => expect(JSON.parse(saved).threadDensity).toBe(density))
      preferences = await loadPreferences()
      await preferences.preferencesReady
      expect(preferences.readMobilePreferences()).toMatchObject({
        threadDensity: density,
        taskSort: 'title',
      })
    }
  },
)

it('restores accessibility choices independently and keeps older saved settings', async () => {
  storage.getItem = async () =>
    JSON.stringify({
      themePalette: 'iris',
      motion: 'unknown',
      highContrast: 'yes',
      colorVision: 'unknown',
    })
  const saved: string[] = []
  storage.setItem = async (value) => {
    saved.push(value)
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    themePalette: 'iris',
    motion: 'system',
    highContrast: false,
    colorVision: 'default',
  })
  preferences.updateMobilePreferences({
    highContrast: true,
    colorVision: 'blue-orange',
    motion: 'reduce',
  })
  await vi.waitFor(() => expect(saved).toHaveLength(1))
  storage.getItem = async () => saved[0]
  const restored = await loadPreferences()
  await restored.preferencesReady
  expect(restored.readMobilePreferences()).toMatchObject({
    themePalette: 'iris',
    motion: 'reduce',
    highContrast: true,
    colorVision: 'blue-orange',
  })
})

it('enables Browser and Terminal workspaces by default and persists turning them off', async () => {
  let saved: string | null = null
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().browserWorkspaceEnabled).toBe(true)
  expect(preferences.readMobilePreferences().terminalWorkspaceEnabled).toBe(true)
  preferences.updateMobilePreferences({ browserWorkspaceEnabled: false })
  await vi.waitFor(() => expect(JSON.parse(saved ?? '{}').browserWorkspaceEnabled).toBe(false))
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences().browserWorkspaceEnabled).toBe(false)
  expect(reopened.readMobilePreferences().terminalWorkspaceEnabled).toBe(true)
})

it('defaults skin to none, persists opt-in skins, and falls back for unknown saved skins', async () => {
  let saved: string | null = JSON.stringify({
    skin: 'retired',
    skinEffects: 'blizzard',
    themePalette: 'nord',
  })
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    skin: 'none',
    skinEffects: 'gentle',
    themePalette: 'nord',
  })
  preferences.updateMobilePreferences({ skin: 'winter', skinEffects: 'lively' })
  await vi.waitFor(() =>
    expect(JSON.parse(saved ?? '{}')).toMatchObject({ skin: 'winter', skinEffects: 'lively' }),
  )
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences()).toMatchObject({
    skin: 'winter',
    skinEffects: 'lively',
    themePalette: 'nord',
  })
  reopened.updateMobilePreferences({ skin: 'summer', skinEffects: 'minimal' })
  await vi.waitFor(() =>
    expect(JSON.parse(saved ?? '{}')).toMatchObject({ skin: 'summer', skinEffects: 'minimal' }),
  )
  reopened.updateMobilePreferences({ skin: 'terminal', skinEffects: 'gentle' })
  await vi.waitFor(() =>
    expect(JSON.parse(saved ?? '{}')).toMatchObject({ skin: 'terminal', skinEffects: 'gentle' }),
  )
  reopened.updateMobilePreferences({ skin: 'none' })
  await vi.waitFor(() => expect(JSON.parse(saved ?? '{}').skin).toBe('none'))
})

it('defaults both cleanup timers off and persists each timer independently on this device', async () => {
  let saved: string | null = null
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    browserAutoSettleMinutes: 0,
    browserCloseSettledMinutes: 0,
  })
  preferences.updateMobilePreferences({
    browserAutoSettleMinutes: 45,
    browserCloseSettledMinutes: 120,
  })
  await vi.waitFor(() =>
    expect(JSON.parse(saved ?? '{}')).toMatchObject({
      browserAutoSettleMinutes: 45,
      browserCloseSettledMinutes: 120,
    }),
  )
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences()).toMatchObject({
    browserAutoSettleMinutes: 45,
    browserCloseSettledMinutes: 120,
  })
})

it.each(['showContextUsage', 'minimalComposer', 'inAppNotifications'] as const)(
  'defaults %s on and saves opting out on this phone',
  async (key) => {
    storage.getItem = async () => null
    const writes: string[] = []
    storage.setItem = async (value) => {
      writes.push(value)
    }
    const preferences = await loadPreferences()
    await preferences.preferencesReady
    expect(preferences.readMobilePreferences()[key]).toBe(true)
    preferences.updateMobilePreferences({ [key]: false })
    await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0))
    storage.getItem = async () => writes.at(-1) ?? null
    const reopened = await loadPreferences()
    await reopened.preferencesReady
    expect(reopened.readMobilePreferences()[key]).toBe(false)
  },
)

it.each(['showPlanButton'] as const)(
  'defaults %s off and saves opting in on this phone',
  async (key) => {
    storage.getItem = async () => null
    const writes: string[] = []
    storage.setItem = async (value) => {
      writes.push(value)
    }
    const preferences = await loadPreferences()
    await preferences.preferencesReady
    expect(preferences.readMobilePreferences()[key]).toBe(false)
    preferences.updateMobilePreferences({ [key]: true })
    await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0))
    storage.getItem = async () => writes.at(-1) ?? null
    const reopened = await loadPreferences()
    await reopened.preferencesReady
    expect(reopened.readMobilePreferences()[key]).toBe(true)
  },
)

it('persists custom snooze durations and restores defaults for invalid saved lists', async () => {
  let saved = JSON.stringify({ taskSnoozeMinutes: [0], theme: 'light' })
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().taskSnoozeMinutes).toEqual([
    60, 240, 1440, 2880, 4320, 10080,
  ])
  expect(preferences.readMobilePreferences().theme).toBe('light')
  preferences.updateMobilePreferences({ taskSnoozeMinutes: [15, 90, 2880] })
  await vi.waitFor(() => expect(JSON.parse(saved).taskSnoozeMinutes).toEqual([15, 90, 2880]))
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences().taskSnoozeMinutes).toEqual([15, 90, 2880])
})

it('persists calendar snoozes and info order, with field-wise fallback on malformed saved values', async () => {
  let saved = JSON.stringify({
    taskSnoozeSchedule: { morningTime: 'invalid' },
    threadInfoOrder: [false],
    theme: 'light',
  })
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  const first = await loadPreferences()
  await first.preferencesReady
  expect(first.readMobilePreferences()).toMatchObject({
    theme: 'light',
    threadInfoOrder: [],
    taskSnoozeSchedule: { morningTime: '09:00', eveningTime: '18:00' },
  })
  const schedule = {
    morningTime: '08:30',
    eveningTime: '20:15',
    weekStartsOn: 0,
    presets: ['next-week', 'tomorrow-morning'] as ('next-week' | 'tomorrow-morning')[],
  }
  first.updateMobilePreferences({
    taskSnoozeSchedule: schedule,
    threadInfoOrder: ['usage', 'project'],
    threadInfoSections: { scripts: false },
  })
  await vi.waitFor(() =>
    expect(JSON.parse(saved)).toMatchObject({
      taskSnoozeSchedule: schedule,
      threadInfoOrder: ['usage', 'project'],
    }),
  )
  const reopened = await loadPreferences()
  await reopened.preferencesReady
  expect(reopened.readMobilePreferences()).toMatchObject({
    theme: 'light',
    taskSnoozeSchedule: schedule,
    threadInfoOrder: ['usage', 'project'],
    threadInfoSections: { scripts: false },
  })
})

it('reports failed saves and explicitly retries the latest edit', async () => {
  storage.getItem = async () => JSON.stringify({ taskSort: 'title' })
  storage.setItem = async () => {
    throw new Error('Disk full')
  }
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  preferences.updateMobilePreferences({ keepScreenOn: true })
  await vi.waitFor(() =>
    expect(preferences.readMobilePreferenceStorage().error).toContain('Could not save'),
  )
  expect(preferences.readMobilePreferenceStorage().pending).toBe(true)
  await expect(preferences.retryMobilePreferences()).rejects.toThrow('Could not save')
  let saved = ''
  storage.setItem = async (value) => {
    saved = value
  }
  preferences.updateMobilePreferences({ taskSort: 'oldest' })
  await preferences.retryMobilePreferences()
  expect(JSON.parse(saved)).toMatchObject({ keepScreenOn: true, taskSort: 'oldest' })
  expect(preferences.readMobilePreferenceStorage()).toEqual({ pending: false, error: null })
})

it('never writes defaults over unread settings when an explicit retry still cannot load', async () => {
  storage.getItem = async () => {
    throw new Error('Unavailable')
  }
  const save = vi.fn<(value: string) => Promise<void>>(async () => {})
  storage.setItem = save
  const preferences = await loadPreferences()
  await preferences.preferencesReady
  preferences.updateMobilePreferences({ keepScreenOn: true })
  await expect(preferences.retryMobilePreferences()).rejects.toThrow('Could not load')
  expect(save).not.toHaveBeenCalled()
  storage.getItem = async () => JSON.stringify({ taskSort: 'title' })
  await preferences.retryMobilePreferences()
  expect(JSON.parse(save.mock.calls.at(-1)?.[0] ?? '{}')).toMatchObject({
    taskSort: 'title',
    keepScreenOn: true,
  })
  expect(preferences.readMobilePreferenceStorage()).toEqual({ pending: false, error: null })
})

it('keeps Bot layout across restarts and defaults invalid saved values', async () => {
  let saved = JSON.stringify({ botLayout: 'invalid', taskSort: 'title' })
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  let preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().botLayout).toBe('horizontal')
  for (const botLayout of ['grid-2', 'grid-3', 'grid-4', 'rows', 'horizontal'] as const) {
    preferences.updateMobilePreferences({ botLayout })
    await vi.waitFor(() => expect(JSON.parse(saved).botLayout).toBe(botLayout))
    preferences = await loadPreferences()
    await preferences.preferencesReady
    expect(preferences.readMobilePreferences()).toMatchObject({ botLayout, taskSort: 'title' })
  }
}, 15_000)

it('keeps inline Bots and the separate overview independent across restarts', async () => {
  let saved = '{}'
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  let preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    botsInThreads: true,
    botsOverviewEnabled: false,
  })
  for (const [botsInThreads, botsOverviewEnabled] of [
    [false, true],
    [true, true],
    [false, false],
    [true, false],
  ]) {
    preferences.updateMobilePreferences({ botsInThreads, botsOverviewEnabled })
    await vi.waitFor(() =>
      expect(JSON.parse(saved)).toMatchObject({ botsInThreads, botsOverviewEnabled }),
    )
    preferences = await loadPreferences()
    await preferences.preferencesReady
    expect(preferences.readMobilePreferences()).toMatchObject({
      botsInThreads,
      botsOverviewEnabled,
    })
  }
}, 15_000)

it('defaults and saves the device voice pause across reloads', async () => {
  let saved = '{}'
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  let preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().botVoicePause).toBe(1100)
  preferences.updateMobilePreferences({ botVoicePause: 3000 })
  await vi.waitFor(() => expect(JSON.parse(saved).botVoicePause).toBe(3000))
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().botVoicePause).toBe(3000)
})

it('persists thread overview custom sections and syncs legacy threadSectionOrder across reloads', async () => {
  let saved = JSON.stringify({
    threadSectionOrder: ['pinned', 'waiting', 'active', 'working', 'snoozed', 'settled'],
    theme: 'light',
  })
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  let preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().theme).toBe('light')
  expect(
    preferences
      .readMobilePreferences()
      .threadOverviewSections.sections.map((section) => section.id),
  ).toEqual(['needs-input', 'captains', 'waiting', 'active', 'working', 'snoozed', 'settled'])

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
  preferences.updateMobilePreferences({ threadOverviewSections: custom })
  await vi.waitFor(() => expect(JSON.parse(saved).threadOverviewSections).toEqual(custom))
  expect(JSON.parse(saved).threadSectionOrder).toEqual([
    'pinned',
    'working',
    'active',
    'waiting',
    'snoozed',
    'settled',
  ])
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().threadOverviewSections).toEqual(custom)

  saved = JSON.stringify({
    threadOverviewSections: { pinAllOnTop: true, sections: [] },
    theme: 'light',
  })
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().theme).toBe('light')
  expect(
    preferences
      .readMobilePreferences()
      .threadOverviewSections.sections.map((section) => section.id),
  ).toEqual(['needs-input', 'captains', 'active', 'working', 'waiting', 'snoozed', 'settled'])
})

it('persists browser and PR overview custom sections with safe fallback on invalid storage', async () => {
  let saved = '{}'
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  let preferences = await loadPreferences()
  await preferences.preferencesReady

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

  preferences.updateMobilePreferences({
    browserOverviewSections: customBrowser,
    pullOverviewSections: customPulls,
    pinnedPullUrls: ['https://github.com/team/repo/pull/42'],
    collapsedPullSections: ['drafts'],
  })
  await vi.waitFor(() => {
    const parsed = JSON.parse(saved)
    expect(parsed.browserOverviewSections).toEqual(customBrowser)
    expect(parsed.pullOverviewSections).toEqual(customPulls)
  })
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().browserOverviewSections).toEqual(customBrowser)
  expect(preferences.readMobilePreferences().pullOverviewSections).toEqual(customPulls)
  expect(preferences.readMobilePreferences().pinnedPullUrls).toEqual([
    'https://github.com/team/repo/pull/42',
  ])
  expect(preferences.readMobilePreferences().collapsedPullSections).toEqual(['drafts'])

  saved = JSON.stringify({
    browserOverviewSections: { pinAllOnTop: true, sections: [] },
    pullOverviewSections: { pinAllOnTop: true, sections: [] },
    theme: 'light',
  })
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().theme).toBe('light')
  expect(
    preferences
      .readMobilePreferences()
      .browserOverviewSections.sections.map((section) => section.id),
  ).toEqual(['local', 'remote', 'thread', 'private', 'snoozed', 'settled'])
  expect(
    preferences.readMobilePreferences().pullOverviewSections.sections.map((section) => section.id),
  ).toEqual(['review-requests', 'blocked', 'ready-to-merge', 'open', 'drafts', 'merged', 'closed'])
})

it('defaults mobile browser nested tabs and tab groups on, persists collapse state, and recovers from invalid values', async () => {
  let saved = '{}'
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  let preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    browserTabGroupsEnabled: true,
    browserNestedTabsEnabled: true,
    collapsedBrowserTabGroupNames: [],
    collapsedBrowserTabIds: [],
  })

  preferences.updateMobilePreferences({
    browserTabGroupsEnabled: false,
    browserNestedTabsEnabled: false,
    collapsedBrowserTabGroupNames: ['Docs', 'Review'],
    collapsedBrowserTabIds: ['tab-1', 'tab-2'],
  })
  await vi.waitFor(() => {
    const parsed = JSON.parse(saved)
    expect(parsed.browserTabGroupsEnabled).toBe(false)
    expect(parsed.browserNestedTabsEnabled).toBe(false)
    expect(parsed.collapsedBrowserTabGroupNames).toEqual(['Docs', 'Review'])
    expect(parsed.collapsedBrowserTabIds).toEqual(['tab-1', 'tab-2'])
  })

  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    browserTabGroupsEnabled: false,
    browserNestedTabsEnabled: false,
    collapsedBrowserTabGroupNames: ['Docs', 'Review'],
    collapsedBrowserTabIds: ['tab-1', 'tab-2'],
  })

  saved = JSON.stringify({
    theme: 'light',
    browserTabGroupsEnabled: 'no',
    browserNestedTabsEnabled: 0,
    collapsedBrowserTabGroupNames: [123],
    collapsedBrowserTabIds: 'tab-1',
  })
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences()).toMatchObject({
    theme: 'light',
    browserTabGroupsEnabled: true,
    browserNestedTabsEnabled: true,
    collapsedBrowserTabGroupNames: [],
    collapsedBrowserTabIds: [],
  })
})

it('persists custom section advanced filters and sharedOverviewSections across mobile reloads', async () => {
  let saved = '{}'
  storage.getItem = async () => saved
  storage.setItem = async (value) => {
    saved = value
  }
  let preferences = await loadPreferences()
  await preferences.preferencesReady

  const pullSections = {
    pinAllOnTop: true,
    sections: [
      {
        id: 'custom-urgent',
        name: 'Urgent PRs',
        roles: ['review-requested', 'authored'] as (
          | 'review-requested'
          | 'authored'
          | 'assigned'
          | 'involved'
          | 'other'
        )[],
        status: 'open' as const,
        enabled: true,
        filter: {
          mode: 'all' as const,
          rules: [
            { field: 'label' as const, operator: 'is' as const, value: 'urgent' },
            { field: 'checks' as const, operator: 'is-not' as const, value: 'failing' },
          ],
        },
      },
    ],
  }
  const shared = {
    pulls: { sections: pullSections, updatedAt: 200, changeId: 'mobile-1' },
  }

  preferences.updateMobilePreferences({
    pullOverviewSections: pullSections,
    sharedOverviewSections: shared,
  })
  await vi.waitFor(() => {
    const parsed = JSON.parse(saved)
    expect(parsed.pullOverviewSections).toEqual(pullSections)
    expect(parsed.sharedOverviewSections).toEqual(shared)
  })
  preferences = await loadPreferences()
  await preferences.preferencesReady
  expect(preferences.readMobilePreferences().pullOverviewSections).toEqual(pullSections)
  expect(preferences.readMobilePreferences().sharedOverviewSections).toEqual(shared)
})
