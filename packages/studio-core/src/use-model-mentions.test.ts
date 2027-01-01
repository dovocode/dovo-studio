import { describe, expect, it } from 'vite-plus/test'
import {
  defaultTaskHarness,
  modelMentionReference,
  type AcpInstallation,
  type ModelMention,
} from '@dovo/protocol'

import {
  ModelMentionCache,
  canonicalModelMentionKey,
  getStickyModelReasoning,
  isModelMentionQueryRefinement,
  modelMentionSuggestion,
  modelMentionSuggestions,
  modelMentionScopeKey,
  rememberModelMentionReasoning,
  resolvePreferredModelReasoning,
} from './use-model-mentions.js'

const neonMention: ModelMention = {
  reference: modelMentionReference('acp:antigravity-acp', 'gemini-4-neon'),
  name: 'Gemini 4 Neon',
  provider: 'antigravity-acp',
  model: 'gemini-4-neon',
}

const flashMention: ModelMention = {
  reference: modelMentionReference('acp:antigravity-acp', 'gemini-3.8-flash'),
  name: 'Gemini 3.8 Flash',
  provider: 'antigravity-acp',
  model: 'gemini-3.8-flash',
}

describe('modelMentionScopeKey', () => {
  it('invalidates unavailable ACP results when discovery changes and shares reordered config', () => {
    const agent = {
      ...defaultTaskHarness('acp'),
      id: 'local',
      name: 'Local',
      acpConfig: { a: '1', b: '2' },
    }
    const key = (patch: Partial<typeof agent> = {}) =>
      modelMentionScopeKey({ taskId: 'thread', agents: [{ ...agent, ...patch }] })
    expect(key({ model: 'new-model' })).not.toBe(key())
    expect(key({ acpMode: 'plan' })).not.toBe(key())
    expect(key({ acpConfig: { a: '1', b: '3' } })).not.toBe(key())
    expect(key({ acpConfig: { b: '2', a: '1' } })).toBe(key())
  })

  it('isolates runtimes, restarts, connections, generations, installations, and agents without leaking secrets', () => {
    const base = {
      activeRuntimeId: 'mac',
      connection: { address: 'http://mac.local:8787', token: 'secret-token', runtimeId: 'mac-id' },
      snapshot: {
        runtimeId: 'mac-id',
        runtimeInstanceId: 'boot-1',
        catalogGenerations: { codex: 'gen-1', 'acp:antigravity-acp': 'ag-1' },
        acpInstallations: [
          {
            id: 'antigravity-acp',
            registryId: 'antigravity-acp',
            name: 'Antigravity',
            version: '1.0',
            installedAt: '2026-12-01',
            distribution: 'binary' as const,
          },
        ] satisfies AcpInstallation[],
      },
      taskId: 'task-1',
      repositoryId: 'repo-1',
      agents: [
        {
          ...defaultTaskHarness('codex'),
          id: 'work',
          name: 'Work Codex',
          env: { API_KEY: 'super-secret-env' },
        },
      ],
    }

    const key = modelMentionScopeKey(base)
    expect(key).not.toContain('secret-token')
    expect(key).not.toContain('super-secret-env')

    // Another task in the same repository and runtime shares the model catalog scope.
    expect(modelMentionScopeKey({ ...base, taskId: 'task-2' })).toBe(key)

    // Without a repositoryId, distinct tasks stay isolated.
    expect(modelMentionScopeKey({ ...base, repositoryId: undefined, taskId: 'task-1' })).not.toBe(
      modelMentionScopeKey({ ...base, repositoryId: undefined, taskId: 'task-2' }),
    )

    // Any runtime, instance, connection, generation, installation, repo, or agent change isolates the scope.
    for (const variant of [
      { ...base, activeRuntimeId: 'linux' },
      { ...base, snapshot: { ...base.snapshot, runtimeId: 'linux-id' } },
      { ...base, snapshot: { ...base.snapshot, runtimeInstanceId: 'boot-2' } },
      { ...base, connection: { ...base.connection, address: 'http://linux.local:8787' } },
      { ...base, connection: { ...base.connection, token: 'rotated-token' } },
      {
        ...base,
        snapshot: {
          ...base.snapshot,
          catalogGenerations: { codex: 'gen-2', 'acp:antigravity-acp': 'ag-1' },
        },
      },
      {
        ...base,
        snapshot: {
          ...base.snapshot,
          acpInstallations: [{ ...base.snapshot.acpInstallations[0]!, version: '2.0' }],
        },
      },
      { ...base, repositoryId: 'repo-2' },
      {
        ...base,
        agents: [{ ...base.agents[0]!, env: { API_KEY: 'different-secret' } }],
      },
    ]) {
      expect(modelMentionScopeKey(variant)).not.toBe(key)
    }
  })
})

it('uses the same harness identity for the picker and the inserted mention', () => {
  expect(modelMentionSuggestion(neonMention, [])).toMatchObject({
    name: 'Antigravity + 4 Neon',
    iconProvider: 'antigravity',
    value: neonMention.reference,
  })
})

it('exposes reasoning levels and expands direct reasoning queries only when supported', () => {
  const neonWithReasoning: ModelMention = {
    ...neonMention,
    defaultReasoning: 'high',
    reasoningLevels: [
      { id: 'low', name: 'Low' },
      { id: 'high', name: 'High' },
      { id: 'xhigh', name: 'XHigh' },
    ],
  }
  // Older runtimes omit reasoning support and keep base references only.
  expect(
    modelMentionSuggestions([neonWithReasoning], [], {
      query: 'neon-xhigh',
      reasoningSupported: false,
    }),
  ).toEqual([
    {
      kind: 'model',
      name: 'Antigravity + 4 Neon',
      value: neonMention.reference,
      detail: 'gemini-4-neon',
      iconProvider: 'antigravity',
    },
  ])

  // Supported runtimes attach reasoning choices for base queries.
  expect(
    modelMentionSuggestions([neonWithReasoning], [], {
      query: 'neon',
      reasoningSupported: true,
    }),
  ).toEqual([
    {
      kind: 'model',
      name: 'Antigravity + 4 Neon',
      value: neonMention.reference,
      detail: 'gemini-4-neon',
      iconProvider: 'antigravity',
      reasoningLevels: neonWithReasoning.reasoningLevels,
      defaultReasoning: 'high',
    },
  ])

  // Direct reasoning queries expand directly to the matched reasoning reference.
  expect(
    modelMentionSuggestions([neonWithReasoning], [], {
      query: 'neon-xhigh',
      reasoningSupported: true,
    }),
  ).toEqual([
    {
      kind: 'model',
      name: 'Antigravity + 4 Neon · Extra',
      value: modelMentionReference('acp:antigravity-acp', 'gemini-4-neon', 'xhigh'),
      detail: 'gemini-4-neon',
      iconProvider: 'antigravity',
      reasoning: 'xhigh',
    },
  ])

  // A trailing colon expands all available reasoning levels for a single matching model.
  expect(
    modelMentionSuggestions([neonWithReasoning], [], {
      query: 'neon:',
      reasoningSupported: true,
    }).map((item) => [item.name, item.value]),
  ).toEqual([
    [
      'Antigravity + 4 Neon · Low',
      modelMentionReference('acp:antigravity-acp', 'gemini-4-neon', 'low'),
    ],
    [
      'Antigravity + 4 Neon · High',
      modelMentionReference('acp:antigravity-acp', 'gemini-4-neon', 'high'),
    ],
    [
      'Antigravity + 4 Neon · Extra',
      modelMentionReference('acp:antigravity-acp', 'gemini-4-neon', 'xhigh'),
    ],
  ])

  // Multi-model trailing-colon queries keep one row per model so other models stay visible.
  const flashWithReasoning: ModelMention = {
    ...flashMention,
    defaultReasoning: 'medium',
    reasoningLevels: [
      { id: 'low', name: 'Low' },
      { id: 'medium', name: 'Medium' },
      { id: 'high', name: 'High' },
    ],
  }
  const multiColon = modelMentionSuggestions([neonWithReasoning, flashWithReasoning], [], {
    query: 'gemini:',
    reasoningSupported: true,
  })
  expect(multiColon).toHaveLength(2)
  expect(multiColon.map((item) => item.value)).toEqual([
    neonMention.reference,
    flashMention.reference,
  ])
})

it('persists sticky per-model reasoning levels and falls back to model default', () => {
  const levels = [
    { id: 'low', name: 'Low' },
    { id: 'high', name: 'High' },
    { id: 'xhigh', name: 'Extra' },
  ]
  const key = canonicalModelMentionKey(neonMention.reference)
  expect(key).toBe(neonMention.reference)
  expect(
    canonicalModelMentionKey(modelMentionReference('acp:antigravity-acp', 'gemini-4-neon', 'low')),
  ).toBe(neonMention.reference)
  rememberModelMentionReasoning(neonMention.reference, 'xhigh')
  expect(getStickyModelReasoning(neonMention.reference)).toBe('xhigh')
  expect(
    resolvePreferredModelReasoning({
      reference: neonMention.reference,
      defaultReasoning: 'high',
      reasoningLevels: levels,
    }),
  ).toEqual({ reasoning: 'xhigh', source: 'sticky' })
  expect(
    resolvePreferredModelReasoning(
      {
        reference: neonMention.reference,
        defaultReasoning: 'high',
        reasoningLevels: levels,
      },
      {},
    ),
  ).toEqual({ reasoning: 'high', source: 'default' })
  expect(
    resolvePreferredModelReasoning(
      {
        reference: neonMention.reference,
        reasoningLevels: levels,
      },
      {},
    ),
  ).toEqual({ reasoning: 'low', source: 'first' })
})

describe('ModelMentionCache', () => {
  it('serves exact and refined queries from cache without reloading, and refreshes truncated prefixes', async () => {
    expect(isModelMentionQueryRefinement(['an'], ['antigravity', 'neon'])).toBe(true)
    expect(isModelMentionQueryRefinement(['antigravity', 'neon'], ['an'])).toBe(false)

    let now = 1_000
    const cache = new ModelMentionCache()
    const scope = 'runtime-a'

    const fetched = await cache.load(
      scope,
      'an',
      async () => ({ models: [neonMention, flashMention], unavailable: [] }),
      { now: () => now },
    )
    expect(fetched.models).toEqual([neonMention, flashMention])

    // Exact repeat and stricter refinements hit the cache with zero reloads.
    expect(cache.peek(scope, 'an', now)).toEqual({
      status: 'hit',
      models: [neonMention, flashMention],
      unavailable: [],
    })
    expect(cache.peek(scope, 'antigravity', now)).toEqual({
      status: 'hit',
      models: [flashMention, neonMention],
      unavailable: [],
    })
    expect(cache.peek(scope, 'antigravity neon', now)).toEqual({
      status: 'hit',
      models: [neonMention],
      unavailable: [],
    })

    // Refining a cached model with a reasoning level hits the cache without reloading.
    const neonReasoning: ModelMention = {
      ...neonMention,
      reasoningLevels: [
        { id: 'medium', name: 'Medium' },
        { id: 'xhigh', name: 'XHigh' },
      ],
    }
    await cache.load(scope, 'ne', async () => ({ models: [neonReasoning], unavailable: [] }), {
      now: () => now,
    })
    expect(cache.peek(scope, 'neon-xhigh', now)).toEqual({
      status: 'hit',
      models: [neonReasoning],
      unavailable: [],
    })

    // Expired entries miss so stale data refreshes.
    now += 60_001
    expect(cache.peek(scope, 'antigravity', now).status).toBe('miss')

    // A truncated result (12 items) gives instant optimistic matches on refinement,
    // while signaling a miss so the caller still checks the host for truncated matches.
    const twelve: ModelMention[] = Array.from({ length: 12 }, (_, idx) => ({
      reference: modelMentionReference('harness:codex', `gpt-5.${idx}`),
      name: `GPT 5.${idx}`,
      provider: 'codex',
      model: `gpt-5.${idx}`,
    }))
    await cache.load(scope, 'co', async () => ({ models: twelve, unavailable: [] }), {
      now: () => now,
    })
    expect(cache.peek(scope, 'co', now).status).toBe('hit')
    const refined = cache.peek(scope, 'codex 5.1', now)
    expect(refined.status).toBe('miss')
    expect(refined.models.length).toBeGreaterThan(0)
  })
})

it('coalesces overlapping queries but never answers from another computer', async () => {
  const cache = new ModelMentionCache()
  const request = cache.load('mac', 'ne', async () => ({ models: [neonMention], unavailable: [] }))
  expect(cache.coveringInFlight('mac', 'neon')).toBe(request)
  expect(cache.coveringInFlight('linux', 'neon')).toBeUndefined()
  await request
  expect(cache.peek('mac', 'neon').models).toEqual([neonMention])
  expect(cache.peek('linux', 'neon').models).toEqual([])
})
