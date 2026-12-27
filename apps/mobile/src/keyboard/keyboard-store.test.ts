import { describe, expect, it } from 'vite-plus/test'
import {
  SCRATCH_PROJECT_ID,
  defaultTaskHarness,
  taskMessageSchema,
  decode,
  type RuntimeOverview,
  type RuntimeProfile,
} from '@dovo/protocol'
import {
  DEFAULT_KEYBOARD_CONFIG,
  KEYBOARD_AUTO_PROJECT_ID,
  KEYBOARD_CLIPBOARD_MAX_ITEMS,
  bridgeSavedPromptsToSnippets,
  buildKeyboardRuntimeCatalog,
  buildQuickThreadRequestPlan,
  clearUnpinnedClipboard,
  parseClipboardHistory,
  parseKeyboardConfig,
  parseSnippets,
  recordClipboardEntry,
  removeClipboardEntry,
  removeSnippet,
  toggleClipboardPin,
  upsertSnippet,
} from './keyboard-store'

describe('keyboard-store', () => {
  it('deduplicates clipboard history, respects pinned items, and caps at 50 entries', () => {
    let entries = recordClipboardEntry([], {
      id: 'c1',
      text: '  hello world  ',
      source: 'local',
      now: '2026-12-18T10:00:00.000Z',
    })
    entries = recordClipboardEntry(entries, {
      id: 'c2',
      text: 'second item',
      source: 'synced',
      sourceLabel: 'Mac Studio',
      now: '2026-12-18T10:01:00.000Z',
    })
    entries = toggleClipboardPin(entries, 'c1', '2026-12-18T10:02:00.000Z')
    expect(entries[0]?.id).toBe('c1')
    expect(entries[0]?.pinned).toBe(true)

    // Re-recording existing text updates timestamp without duplicating.
    entries = recordClipboardEntry(entries, {
      id: 'c3',
      text: 'hello world',
      source: 'synced',
      sourceLabel: 'MacBook',
      now: '2026-12-18T10:05:00.000Z',
    })
    expect(entries).toHaveLength(2)
    expect(entries[0]?.sourceLabel).toBe('MacBook')

    // Adding 60 more entries caps at 50 while keeping pinned entries intact.
    for (let i = 0; i < 60; i += 1) {
      entries = recordClipboardEntry(entries, {
        id: `extra-${i}`,
        text: `clipboard item ${i}`,
        source: 'local',
        now: `2026-12-18T11:${String(i).padStart(2, '0')}:00.000Z`,
      })
    }
    expect(entries).toHaveLength(KEYBOARD_CLIPBOARD_MAX_ITEMS)
    expect(entries.some((item) => item.id === 'c1' && item.pinned)).toBe(true)

    const onlyPinned = clearUnpinnedClipboard(entries)
    expect(onlyPinned.map((item) => item.id)).toEqual(['c1'])
    expect(removeClipboardEntry(onlyPinned, 'c1')).toEqual([])
  })

  it('upserts, parses, and removes snippets cleanly', () => {
    let snippets = upsertSnippet([], {
      id: 's1',
      title: 'PR review',
      text: 'Check edge cases and tests.',
      shortcut: '/pr',
      now: '2026-12-18T12:00:00.000Z',
    })
    snippets = upsertSnippet(snippets, {
      id: 's1',
      title: 'PR review updated',
      text: 'Check edge cases, types, and tests.',
      shortcut: '/pr',
      now: '2026-12-18T12:05:00.000Z',
    })
    expect(snippets).toHaveLength(1)
    expect(snippets[0]?.title).toBe('PR review updated')
    expect(parseSnippets(JSON.stringify(snippets))).toHaveLength(1)
    expect(removeSnippet(snippets, 's1')).toEqual([])
  })

  it('parses config safely with defaults on corrupt or empty input', () => {
    expect(parseKeyboardConfig(null)).toEqual(DEFAULT_KEYBOARD_CONFIG)
    expect(parseKeyboardConfig('{bad json')).toEqual(DEFAULT_KEYBOARD_CONFIG)
    expect(parseClipboardHistory('not-array')).toEqual([])
    const custom = parseKeyboardConfig(
      JSON.stringify({
        language: 'nl',
        keyHeight: 'tall',
        showNumberRow: true,
        keyPreviewPopup: false,
        autoCorrection: false,
        autoCapitalization: false,
        doubleSpacePeriod: false,
        textReplacements: false,
        quickPasteBar: false,
        spacebarTrackpad: false,
        dictationEnabled: false,
        hapticFeedback: false,
        defaultMachineId: 'rt-1',
        gifProvider: 'giphy',
        gifApiKey: '  test-giphy-key  ',
      }),
    )
    expect(custom.language).toBe('nl')
    expect(custom.secondaryLanguage).toBe('en')
    expect(custom.keyHeight).toBe('tall')
    expect(custom.showNumberRow).toBe(true)
    expect(custom.keyPreviewPopup).toBe(false)
    expect(custom.autoCorrection).toBe(false)
    expect(custom.autoCapitalization).toBe(false)
    expect(custom.doubleSpacePeriod).toBe(false)
    expect(custom.textReplacements).toBe(false)
    expect(custom.quickPasteBar).toBe(false)
    expect(custom.spacebarTrackpad).toBe(false)
    expect(custom.dictationEnabled).toBe(false)
    expect(custom.hapticFeedback).toBe(false)
    expect(custom.hapticStrength).toBe('off')
    expect(custom.defaultMachineId).toBe('rt-1')
    expect(custom.gifProvider).toBe('giphy')
    expect(custom.gifApiKey).toBe('test-giphy-key')
  })

  it('builds machine catalog with popularity-sorted projects, No Project, Auto Scope, and valid thread payload', () => {
    const nowMs = Date.parse('2026-12-18T16:00:00.000Z')
    const profiles: RuntimeProfile[] = [
      {
        id: 'mac-studio',
        name: 'Mac Studio',
        connection: { address: 'http://100.64.0.10:7777', token: 'tok-mac' },
      },
      {
        id: 'offline-pc',
        name: 'Offline PC',
        connection: { address: 'http://192.168.1.50:7777', token: 'tok-pc' },
      },
    ]
    const overviews: RuntimeOverview[] = [
      {
        profile: profiles[0]!,
        connected: true,
        lastSeen: null,
        error: null,
        pulls: null,
        pullError: null,
        snapshot: {
          runtimeId: 'rt-mac-studio',
          quickAiSupported: true,
          threadStartSupported: true,
          runtimeDictationSupported: true,
          dictationModelSelectionSupported: true,
          crossRuntimeDictationSupported: true,
          workspace: {
            repositories: [
              { id: SCRATCH_PROJECT_ID, name: 'No Project', kind: 'scratch', path: '/tmp/scratch' },
              { id: 'repo-alpha', name: 'Alpha', path: '/code/alpha', branch: 'main' },
              { id: 'repo-zeta', name: 'Zeta', path: '/code/zeta', branch: 'main' },
            ],
            tasks: [
              {
                id: 't1',
                repositoryId: 'repo-zeta',
                title: 'Recent Zeta work',
                agentId: 'a1',
                harness: defaultTaskHarness('codex'),
                execution: 'main',
                status: 'running',
                createdAt: '2026-12-18T15:30:00.000Z',
                updatedAt: '2026-12-18T15:55:00.000Z',
                messages: [],
                files: [],
                draft: '',
                example: false,
              },
            ],
            agents: [
              {
                id: 'a1',
                name: 'Codex High',
                provider: 'codex',
                model: 'gpt-6.3-astra',
                reasoning: 'high',
                instructions: '',
                endpoint: '',
                permission: 'workspace-write',
              },
            ],
          },
        } as unknown as RuntimeOverview['snapshot'],
      },
      {
        profile: profiles[1]!,
        connected: false,
        lastSeen: null,
        error: null,
        pulls: null,
        pullError: null,
        snapshot: null,
      },
    ]

    const catalog = buildKeyboardRuntimeCatalog({
      profiles,
      overviews,
      selectedRuntimeId: 'mac-studio',
      dictationPreferences: {
        defaultDictationRuntimeId: 'rt-mac-studio',
        runtimeDictationIds: ['rt-mac-studio'],
        dictationModelId: 'parakeet-tdt-0.6b-v3',
        dictationLanguage: 'nl',
      },
      nowMs,
    })

    expect(catalog.selectedMachineId).toBe('mac-studio')
    expect(catalog.dictationMode).toBe('runtime')
    expect(catalog.dictationMachineId).toBe('mac-studio')
    expect(catalog.dictationModelId).toBe('parakeet-tdt-0.6b-v3')
    expect(catalog.dictationLanguage).toBe('nl')
    expect(catalog.machines[0]?.runtimeDictationSupported).toBe(true)
    expect(catalog.machines[0]?.dictationModelSelectionSupported).toBe(true)
    expect(catalog.machines[0]?.id).toBe('mac-studio')
    // Preserves HTTP LAN/VPN address without upgrading to HTTPS.
    expect(catalog.machines[0]?.address).toBe('http://100.64.0.10:7777')
    // Projects: No Project, Auto Scope, then popularity-sorted Zeta before Alpha.
    expect(catalog.machines[0]?.projects.map((p) => p.id)).toEqual([
      SCRATCH_PROJECT_ID,
      KEYBOARD_AUTO_PROJECT_ID,
      'repo-zeta',
      'repo-alpha',
    ])

    const machine = catalog.machines[0]!
    const project = machine.projects[2]!
    const model = machine.models[0]!

    // Verify atomic thread-start payload validates cleanly against protocol taskMessageSchema.
    const planNoAttachment = buildQuickThreadRequestPlan({
      taskId: '11111111-1111-4111-8111-111111111111',
      messageId: '22222222-2222-4222-8222-222222222222',
      text: 'Investigate keyboard latency',
      machine,
      project,
      model,
      hasAttachment: false,
      now: '2026-12-18T16:00:00.000Z',
    })
    expect(planNoAttachment.useAtomicThreadStart).toBe(true)
    const decoded = decode(taskMessageSchema, {
      id: planNoAttachment.taskId,
      messageId: planNoAttachment.messageId,
      text: 'Investigate keyboard latency',
      attachmentIds: [],
      turnSettings: planNoAttachment.turnSettings,
      createTask: planNoAttachment.task,
    })
    expect(decoded.createTask?.repositoryId).toBe('repo-zeta')

    // With attachment, must create draft first instead of atomic thread-start.
    const planWithAttachment = buildQuickThreadRequestPlan({
      taskId: '11111111-1111-4111-8111-111111111112',
      messageId: '22222222-2222-4222-8222-222222222223',
      text: 'Check this screenshot',
      machine,
      project: machine.projects[1]!, // Auto Scope
      model,
      hasAttachment: true,
    })
    expect(planWithAttachment.useAtomicThreadStart).toBe(false)
    expect(planWithAttachment.task.autoProject).toBe(true)
    expect(planWithAttachment.task.repositoryId).toBe(SCRATCH_PROJECT_ID)
  })

  it('exports the identity and only the addresses the keyboard may use', () => {
    const room = 'a'.repeat(64)
    const peer = {
      address: `http://${room}.p2p.invalid`,
      token: 'token',
      runtimeId: 'runtime',
      peer: { origin: 'https://connect.example', secret: 'b'.repeat(64) },
      alternateAddresses: ['http://192.168.1.20:51464'],
    }
    const machine = (connection: RuntimeProfile['connection']) =>
      buildKeyboardRuntimeCatalog({
        profiles: [{ id: 'mac', name: 'Mac', connection }],
        overviews: [],
        selectedRuntimeId: 'mac',
      }).machines[0]

    expect(
      machine({
        address: 'http://192.168.1.20:51464',
        token: 'token',
        runtimeId: 'runtime',
        alternateAddresses: ['http://100.64.0.9:51464'],
      }),
    ).toMatchObject({ runtimeId: 'runtime', alternateAddresses: ['http://100.64.0.9:51464'] })
    expect(machine(peer)).toMatchObject({ runtimeId: 'runtime', alternateAddresses: [] })
    expect(machine({ ...peer, localNetwork: true })).toMatchObject({
      alternateAddresses: ['http://192.168.1.20:51464'],
    })
    const unidentified = machine({ address: 'http://192.168.1.20:51464', token: 'token' })
    expect(unidentified).not.toHaveProperty('runtimeId')
  })

  it('syncs discovered model catalogs, favorites, reasoning options, and active theme colors', () => {
    const profile: RuntimeProfile = {
      id: 'mac-studio',
      name: 'Mac Studio',
      connection: { address: 'http://100.64.0.10:7777', token: 'tok-mac' },
    }
    const overview: RuntimeOverview = {
      profile,
      connected: true,
      lastSeen: null,
      error: null,
      pulls: null,
      pullError: null,
      snapshot: {
        runtimeId: 'rt-mac-studio',
        defaults: {
          harness: {
            ...defaultTaskHarness('claude'),
            model: 'claude-opus-4-6',
            reasoning: 'high',
          },
          modelPreferences: {
            'codex:gpt-5.4': { favorite: true },
            'claude:claude-opus-4-6': { favorite: true },
            'codex:hidden-disabled': { disabled: true },
          },
        },
        workspace: {
          repositories: [],
          tasks: [],
          agents: [],
        },
      } as unknown as RuntimeOverview['snapshot'],
    }
    const catalogs = new Map([
      [
        'codex::',
        {
          models: [
            {
              id: 'gpt-5.4',
              name: 'GPT-5.4',
              reasoning: [
                { id: 'low', name: 'Low' },
                { id: 'high', name: 'High' },
              ],
            },
            { id: 'hidden-disabled', name: 'Hidden Disabled' },
          ],
          reasoning: [
            { id: 'low', name: 'Low' },
            { id: 'high', name: 'High' },
          ],
        },
      ],
    ])
    const theme = {
      dark: {
        background: '#0d1015',
        surface: '#141820',
        elevated: '#1b202a',
        border: '#272e3b',
        text: '#f5f7fb',
        muted: '#8d96a8',
        accent: '#6fa8e8',
        selection: '#1a2c40',
        onAccent: '#091019',
      },
      light: {
        background: '#f7f8fa',
        surface: '#ffffff',
        elevated: '#f0f3f7',
        border: '#dce1e9',
        text: '#11151c',
        muted: '#5d6676',
        accent: '#2563eb',
        selection: '#e6f0ff',
        onAccent: '#ffffff',
      },
    }
    const catalog = buildKeyboardRuntimeCatalog({
      profiles: [profile],
      overviews: [overview],
      selectedRuntimeId: 'mac-studio',
      modelCatalogsByRuntime: new Map([['mac-studio', catalogs]]),
      theme,
    })

    const models = catalog.machines[0]?.models ?? []
    expect(models.some((m) => m.model === 'gpt-5.4' && m.favorite)).toBe(true)
    expect(models.some((m) => m.model === 'claude-opus-4-6' && m.favorite)).toBe(true)
    expect(models.some((m) => m.model === 'hidden-disabled')).toBe(false)
    const gpt = models.find((m) => m.model === 'gpt-5.4')
    expect(gpt?.reasoningOptions).toEqual([
      { id: 'low', name: 'Low' },
      { id: 'high', name: 'High' },
    ])
    expect(catalog.machines[0]?.defaultModelId).toBe(
      models.find((m) => m.model === 'claude-opus-4-6')?.id,
    )
    expect(catalog.theme?.dark.accent).toBe('#6fa8e8')
  })
})

describe('bridgeSavedPromptsToSnippets', () => {
  const prompt = (id: string, text = `Text of ${id}`) => ({ id, name: id, text })
  const computer = (
    id: string,
    defaults: ReturnType<typeof prompt>[],
    project: ReturnType<typeof prompt>[] = [],
  ) =>
    ({
      profile: { id, name: id },
      snapshot: {
        defaults: { scopedSettings: { environment: { prompts: defaults } } },
        workspace: { repositories: [{ id: 'repo', name: 'App', prompts: project }] },
      },
    }) as unknown as RuntimeOverview
  const manual = upsertSnippet([], {
    id: 'mine',
    title: 'Address',
    text: 'Main street 1',
    now: '2026-12-18T10:00:00.000Z',
  })

  it('follows edits and removals of saved prompts and keeps snippets added by hand', () => {
    const first = bridgeSavedPromptsToSnippets(manual, [
      computer('mac', [prompt('review'), prompt('ship')], [prompt('test')]),
    ])
    expect(first.map((item) => item.title)).toEqual(['Address', '#review', '#ship', 'App: #test'])

    const next = bridgeSavedPromptsToSnippets(first, [
      computer('mac', [prompt('review', 'Changed')], [prompt('test')]),
    ])
    expect(next.map((item) => item.text)).toEqual(['Main street 1', 'Changed', 'Text of test'])
    expect(next[2]).toBe(first[3])
  })

  it('keeps the prompts of an offline computer and drops those of an unpaired one', () => {
    const both = bridgeSavedPromptsToSnippets(manual, [
      computer('mac', [prompt('review')]),
      computer('linux', [prompt('review')]),
    ])
    expect(both).toHaveLength(3)
    const offline = { profile: { id: 'mac', name: 'mac' } } as unknown as RuntimeOverview
    expect(bridgeSavedPromptsToSnippets(both, [offline])).toEqual([both[0], both[1]])
  })

  it('never pushes out a snippet added by hand when the list is full', () => {
    const many = Array.from({ length: 80 }, (_, index) => prompt(`p${index}`))
    const next = bridgeSavedPromptsToSnippets(manual, [computer('mac', many)])
    expect(next).toHaveLength(60)
    expect(next[0].id).toBe('mine')
  })
})
