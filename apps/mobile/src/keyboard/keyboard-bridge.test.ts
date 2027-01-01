import type { RuntimeOverview, RuntimeProfile, RuntimeSnapshot, Task } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import {
  keyboardCatalogContentKey,
  sameKeyboardBridgeRuntime,
  type selectKeyboardBridgeRuntime,
} from './keyboard-bridge-selector'
import { createKeyboardLinkReceiver, parseKeyboardDeepLink } from './keyboard-links'
import { buildKeyboardRuntimeCatalog, type KeyboardRuntimeCatalog } from './keyboard-store'

type Slice = ReturnType<typeof selectKeyboardBridgeRuntime>

function makeSlice(overrides?: {
  connected?: boolean
  lastSeen?: string
  taskStatus?: Task['status']
  taskUpdatedAt?: string
  messageText?: string
  approvalIds?: string[]
}): Slice {
  const profile = {
    id: 'mac-1',
    name: 'Mac Studio',
    connection: { address: 'http://mac.local:3000', token: 'tok', runtimeId: 'rt-1' },
  } as unknown as RuntimeProfile
  const task = {
    id: 'task-1',
    title: 'Fix battery',
    status: overrides?.taskStatus ?? 'running',
    repositoryId: 'repo-1',
    updatedAt: overrides?.taskUpdatedAt ?? '2026-12-19T12:00:00.000Z',
    messages: [{ id: 'm-1', role: 'assistant', text: overrides?.messageText ?? 'Streaming...' }],
  } as unknown as Task
  const snapshot = {
    runtimeId: 'rt-1',
    runtimeHost: 'mac-studio',
    quickAiSupported: true,
    threadStartSupported: true,
    runtimeDictationSupported: true,
    dictationModelSelectionSupported: true,
    crossRuntimeDictationSupported: true,
    encryptedClipboardSupported: true,
    defaults: undefined,
    acpInstallations: undefined,
    approvals: (overrides?.approvalIds ?? []).map((id) => ({
      id,
      taskId: 'task-1',
      title: 'Approve',
      detail: 'Run command',
    })),
    questions: [],
    workspace: {
      repositories: [],
      agents: [],
      tasks: [task],
    },
  } as unknown as RuntimeSnapshot
  const overview = {
    profile,
    connected: overrides?.connected ?? true,
    lastSeen: overrides?.lastSeen ?? '2026-12-19T12:00:00.000Z',
    snapshot,
  } as unknown as RuntimeOverview
  const readRuntime = (() => Promise.resolve(null)) as unknown as Slice['readRuntime']
  return {
    profiles: [profile],
    overviews: [overview],
    selectedId: 'mac-1',
    readRuntime,
    registryLoaded: true,
  }
}

describe('parseKeyboardDeepLink', () => {
  it('parses dictate, settings, and thread deep links cleanly', () => {
    expect(parseKeyboardDeepLink('dovo://keyboard-dictate')).toEqual({ kind: 'dictate' })
    expect(parseKeyboardDeepLink('dovo://settings/keyboard')).toEqual({ kind: 'settings' })
    expect(parseKeyboardDeepLink('dovo://keyboard-thread?runtimeId=mac-1&taskId=task-42')).toEqual({
      kind: 'thread',
      runtimeId: 'mac-1',
      taskId: 'task-42',
    })
  })

  it('rejects unrelated or incomplete URLs', () => {
    expect(parseKeyboardDeepLink('https://example.com')).toBeNull()
    expect(parseKeyboardDeepLink('dovo://quick-ai')).toBeNull()
    expect(parseKeyboardDeepLink('dovo://keyboard-thread?runtimeId=mac-1')).toBeNull()
    expect(parseKeyboardDeepLink('')).toBeNull()
  })
})

describe('sameKeyboardBridgeRuntime', () => {
  it('counts secure input without copying its prompt and gates question actions by capability', () => {
    const base = makeSlice()
    const overview = base.overviews[0]!
    const snapshot = {
      ...overview.snapshot!,
      secureInputs: [{ id: 'secret', taskId: 'task-1', prompt: 'private label' }],
    } as unknown as RuntimeSnapshot
    const secure = { ...base, overviews: [{ ...overview, snapshot }] }
    expect(sameKeyboardBridgeRuntime(base, secure)).toBe(false)
    const catalog = buildKeyboardRuntimeCatalog(secure)
    expect(catalog.pendingCount).toBe(1)
    expect(catalog.attentionItems?.[0]).toMatchObject({ kind: 'secureInput', taskId: 'task-1' })
    expect(JSON.stringify(catalog)).not.toContain('private label')

    const questions = Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      taskId: 'task-1',
      prompt: { questions: [{ id: 'q', question: 'Where?', options: [] }] },
    })) as unknown as RuntimeSnapshot['questions']
    const withDeck = (decisionDeckSupported: boolean) => ({
      ...base,
      overviews: [
        {
          ...overview,
          snapshot: {
            ...snapshot,
            questions,
            decisionDeckSupported: decisionDeckSupported ? (true as const) : undefined,
          },
        },
      ],
    })
    expect(sameKeyboardBridgeRuntime(withDeck(false), withDeck(true))).toBe(false)
    expect(buildKeyboardRuntimeCatalog(withDeck(false)).decisionDeckItems).toBeUndefined()
    const deck = buildKeyboardRuntimeCatalog(withDeck(true))
    expect(deck.pendingCount).toBe(13)
    expect(deck.attentionItems).toHaveLength(12)
    expect(deck.decisionDeckItems?.[0]?.actionChoices.map((choice) => choice.id)).toEqual([
      'answer',
      'snooze',
    ])
  })

  it('ignores streamed message deltas, task updatedAt, and heartbeat lastSeen churn', () => {
    const base = makeSlice()
    const streamed: Slice = {
      ...base,
      overviews: [
        {
          ...base.overviews[0]!,
          lastSeen: '2026-12-19T12:00:05.000Z',
          snapshot: {
            ...base.overviews[0]!.snapshot!,
            workspace: {
              ...base.overviews[0]!.snapshot!.workspace,
              tasks: [
                {
                  ...base.overviews[0]!.snapshot!.workspace.tasks[0]!,
                  updatedAt: '2026-12-19T12:00:05.000Z',
                  messages: [
                    {
                      id: 'm-1',
                      role: 'assistant',
                      text: 'Streaming much more text token by token...',
                    } as unknown as Task['messages'][number],
                  ],
                },
              ],
            },
          },
        } as unknown as RuntimeOverview,
      ],
    }
    expect(sameKeyboardBridgeRuntime(base, streamed)).toBe(true)
  })

  it('detects meaningful status, connectivity, and approval changes', () => {
    const base = makeSlice()
    const disconnected: Slice = {
      ...base,
      overviews: [{ ...base.overviews[0]!, connected: false }],
    }
    expect(sameKeyboardBridgeRuntime(base, disconnected)).toBe(false)

    const withApproval: Slice = {
      ...base,
      overviews: [
        {
          ...base.overviews[0]!,
          snapshot: {
            ...base.overviews[0]!.snapshot!,
            approvals: [
              { id: 'appr-1', taskId: 'task-1', title: 'Approve', detail: 'Run' },
            ] as unknown as RuntimeSnapshot['approvals'],
          },
        },
      ],
    }
    expect(sameKeyboardBridgeRuntime(base, withApproval)).toBe(false)
  })

  it('ignores structurally identical defaults, repositories, agents, and ACP installations with new references', () => {
    const base = makeSlice()
    const baseSnapshot = base.overviews[0]!.snapshot!
    const snapshotWithMeta = {
      ...baseSnapshot,
      defaults: { model: 'gpt-5', provider: 'codex' },
      acpInstallations: [{ id: 'acp-1', name: 'Claude' }],
      workspace: {
        ...baseSnapshot.workspace,
        repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/repo' }],
        agents: [{ id: 'agent-1', name: 'Codex', provider: 'codex' }],
      },
    } as unknown as RuntimeSnapshot
    const first: Slice = {
      ...base,
      overviews: [{ ...base.overviews[0]!, snapshot: snapshotWithMeta }],
    }
    const cloned: Slice = {
      ...base,
      overviews: [
        {
          ...base.overviews[0]!,
          snapshot: {
            ...snapshotWithMeta,
            defaults: { model: 'gpt-5', provider: 'codex' },
            acpInstallations: [{ id: 'acp-1', name: 'Claude' }],
            workspace: {
              ...snapshotWithMeta.workspace,
              repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/repo' }],
              agents: [{ id: 'agent-1', name: 'Codex', provider: 'codex' }],
            },
          } as unknown as RuntimeSnapshot,
        },
      ],
    }
    expect(sameKeyboardBridgeRuntime(first, cloned)).toBe(true)

    const changedRepo: Slice = {
      ...base,
      overviews: [
        {
          ...base.overviews[0]!,
          snapshot: {
            ...snapshotWithMeta,
            workspace: {
              ...snapshotWithMeta.workspace,
              repositories: [{ id: 'repo-2', name: 'other', path: '/other' }],
            },
          } as unknown as RuntimeSnapshot,
        },
      ],
    }
    expect(sameKeyboardBridgeRuntime(first, changedRepo)).toBe(false)
  })
})

describe('keyboardCatalogContentKey', () => {
  it('treats catalogs that differ only by updatedAt as identical', () => {
    const first: KeyboardRuntimeCatalog = {
      updatedAt: '2026-12-19T12:00:00.000Z',
      selectedMachineId: 'mac-1',
      machines: [],
    }
    const second: KeyboardRuntimeCatalog = {
      ...first,
      updatedAt: '2026-12-19T12:05:00.000Z',
    }
    expect(keyboardCatalogContentKey(first)).toBe(keyboardCatalogContentKey(second))
  })
})

describe('createKeyboardLinkReceiver', () => {
  it('opens one screen for a link that both URL modules report, and opens it again later', () => {
    let now = 0
    const opened: string[] = []
    const receive = createKeyboardLinkReceiver(
      (link) => opened.push(link.kind),
      () => now,
    )
    receive('dovo://keyboard-dictate')
    now = 40
    receive('dovo://keyboard-dictate')
    expect(opened).toEqual(['dictate'])
    receive('dovo://settings/other')
    receive(null)
    now = 1500
    receive('dovo://keyboard-dictate')
    expect(opened).toEqual(['dictate', 'dictate'])
  })
})
