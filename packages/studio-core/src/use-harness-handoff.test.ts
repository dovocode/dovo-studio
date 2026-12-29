import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { defaultTaskHarness, type Task } from '@dovo/protocol'

type HookSlot =
  | { kind: 'state'; value: unknown }
  | { kind: 'ref'; current: unknown }
  | { kind: 'effect'; deps?: unknown[]; fn: () => void | (() => void); cleanup?: () => void }

const harness = vi.hoisted(() => ({
  slots: [] as HookSlot[],
  index: 0,
  pendingEffects: [] as number[],
}))

vi.mock('react', () => ({
  useState: <T>(initial: T | (() => T)) => {
    const i = harness.index++
    if (!harness.slots[i]) {
      harness.slots[i] = {
        kind: 'state',
        value: typeof initial === 'function' ? (initial as () => T)() : initial,
      }
    }
    const slot = harness.slots[i] as { kind: 'state'; value: T }
    const set = (next: T | ((prev: T) => T)) => {
      slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next
    }
    return [slot.value, set] as const
  },
  useRef: <T>(initial: T) => {
    const i = harness.index++
    if (!harness.slots[i]) harness.slots[i] = { kind: 'ref', current: initial }
    return harness.slots[i] as { current: T }
  },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    const i = harness.index++
    const prev = harness.slots[i] as
      | { kind: 'effect'; deps?: unknown[]; fn: () => void | (() => void); cleanup?: () => void }
      | undefined
    const changed =
      !prev ||
      !deps ||
      !prev.deps ||
      deps.length !== prev.deps.length ||
      deps.some((d, idx) => !Object.is(d, prev.deps![idx]))
    harness.slots[i] = { kind: 'effect', deps, fn, cleanup: prev?.cleanup }
    if (changed) harness.pendingEffects.push(i)
  },
}))

import { normalizeHandoffScope, useHarnessHandoff } from './use-harness-handoff.js'

function flushEffects() {
  const queue = harness.pendingEffects.splice(0)
  for (const idx of queue) {
    const slot = harness.slots[idx]
    if (slot?.kind === 'effect') {
      slot.cleanup?.()
      const cleanup = slot.fn()
      slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
    }
  }
}

function resetComponent() {
  for (const slot of harness.slots) {
    if (slot?.kind === 'effect') slot.cleanup?.()
  }
  harness.slots = []
  harness.index = 0
  harness.pendingEffects = []
}

function renderHook<T>(fn: () => T): T {
  harness.index = 0
  const result = fn()
  flushEffects()
  return result
}

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: 'Thread',
  repositoryId: 'repo-1',
  agentId: '',
  harness: defaultTaskHarness('codex'),
  providerLock: 'codex',
  checkoutLocked: true,
  status: 'review',
  createdAt: '2026-12-12T10:00:00.000Z',
  messages: [{ id: 'm1', role: 'user', text: 'Original' }],
  files: [],
  draft: 'Unsent draft text',
  draftAttachments: [{ id: 'att-1', name: 'notes.txt', mime: 'text/plain', size: 12 }],
  example: false,
  ...overrides,
})

beforeEach(() => {
  resetComponent()
})

describe('normalizeHandoffScope', () => {
  it('keeps scope identical across LAN, Tailscale, and NetBird addresses for the same paired runtimeId', () => {
    const lan = normalizeHandoffScope(
      JSON.stringify(['profile-mac', { runtimeId: 'rt-123', address: 'http://192.168.1.5:4123' }]),
    )
    const tailscale = normalizeHandoffScope(
      JSON.stringify(['profile-mac', { runtimeId: 'rt-123', address: 'http://100.64.0.9:4123' }]),
    )
    const otherRuntime = normalizeHandoffScope(
      JSON.stringify(['profile-mac', { runtimeId: 'rt-999', address: 'http://100.64.0.9:4123' }]),
    )
    expect(lan).toBe(tailscale)
    expect(lan).not.toBe(otherRuntime)
  })

  it('preserves address scope when runtimeId is absent on legacy connections', () => {
    const a = normalizeHandoffScope(JSON.stringify(['owner', { address: 'http://a.local' }]))
    const b = normalizeHandoffScope(JSON.stringify(['owner', { address: 'http://b.local' }]))
    expect(a).not.toBe(b)
  })
})

describe('useHarnessHandoff recovery and idempotence', () => {
  it('keeps retry requestId across reconnect address change and component remount', async () => {
    const calls: unknown[] = []
    let fail = true
    const request = async (input: unknown) => {
      calls.push(structuredClone(input))
      if (fail) throw new Error('Reply lost')
      return { ok: true }
    }
    const task = makeTask({ id: 'task-remount' })
    let scope = JSON.stringify([
      'macbook',
      { runtimeId: 'rt-1', address: 'http://192.168.1.10:4000' },
    ])

    let state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    expect(await state.choose(defaultTaskHarness('claude'))).toBe(false)
    state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    expect(state.error).toBe('Reply lost')

    // Reconnect to the same paired runtime over VPN address and remount (e.g. mobile sheet reopen).
    scope = JSON.stringify(['macbook', { runtimeId: 'rt-1', address: 'http://100.64.0.5:4000' }])
    resetComponent()
    fail = false
    state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    expect(await state.choose(defaultTaskHarness('claude'))).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual(calls[0])
  })

  it('asks before a switch that holds queued messages, and sends nothing when cancelled', async () => {
    const calls: unknown[] = []
    const request = async (input: unknown) => {
      calls.push(structuredClone(input))
      return { ok: true }
    }
    const task = makeTask({
      id: 'task-held-queue',
      queue: [
        { id: 'first', role: 'user', text: 'First', createdAt: '2026-12-12T10:01:00.000Z' },
        { id: 'second', role: 'user', text: 'Second', createdAt: '2026-12-12T10:02:00.000Z' },
      ],
    })
    const render = (keepsQueue: boolean) =>
      renderHook(() =>
        useHarnessHandoff({
          task,
          scope: 'computer',
          supported: true,
          connected: true,
          keepsQueue,
          request,
        }),
      )
    expect(await render(true).choose(defaultTaskHarness('claude'))).toBe(true)
    expect(render(true).heldQueue.map((message) => message.id)).toEqual(['first', 'second'])
    render(true).cancel()
    expect(render(true).pending).toBeNull()
    expect(calls).toEqual([])

    await render(true).choose(defaultTaskHarness('claude'))
    expect(await render(true).confirm()).toBe(true)
    expect(calls).toMatchObject([{ id: 'task-held-queue', stop: false, keepQueue: true }])

    // Older computers cannot hold the queue, so the previous guidance stays.
    expect(await render(false).choose(defaultTaskHarness('claude'))).toBe(false)
    expect(render(false).error).toContain('Send or remove queued messages')
    expect(calls).toHaveLength(1)
  })

  it('reconciles a lost reply automatically when synced snapshot confirms harnessHandoff.id', async () => {
    let sentRequestId = ''
    const request = async (input: { requestId: string }) => {
      sentRequestId = input.requestId
      throw new Error('Reply lost')
    }
    const scope = JSON.stringify(['macbook', { runtimeId: 'rt-reconcile' }])
    let task = makeTask({ id: 'task-reconcile' })

    let state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    await state.choose(defaultTaskHarness('claude'))
    state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    expect(state.error).toBe('Reply lost')
    expect(state.pending?.provider).toBe('claude')

    // Snapshot sync delivers the committed handoff matching the interrupted requestId.
    task = {
      ...task,
      harness: defaultTaskHarness('claude'),
      providerLock: 'claude',
      harnessHandoff: {
        id: sentRequestId,
        provider: 'claude',
        createdAt: '2026-12-12T10:01:00.000Z',
      },
    }
    state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    expect(state.error).toBe('')
    expect(state.pending).toBeNull()
    expect(state.notice).toContain('Harness switched')
  })

  it('upgrades stop from false to true when confirming after a concurrent run started', async () => {
    const calls: Array<{ requestId: string; stop: boolean }> = []
    let rejectFirst = true
    const request = async (input: { requestId: string; stop: boolean }) => {
      calls.push({ requestId: input.requestId, stop: input.stop })
      if (rejectFirst) {
        rejectFirst = false
        throw new Error('Stop the current turn first.')
      }
      return { ok: true }
    }
    const scope = JSON.stringify(['macbook', { runtimeId: 'rt-upgrade' }])
    let task = makeTask({ id: 'task-upgrade', status: 'review' })

    let state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    expect(await state.choose(defaultTaskHarness('claude'))).toBe(false)
    task = { ...task, status: 'running' }
    state = renderHook(() =>
      useHarnessHandoff({ task, scope, supported: true, connected: true, request }),
    )
    expect(await state.confirm()).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[0].stop).toBe(false)
    expect(calls[1].stop).toBe(true)
    expect(calls[1].requestId).toBe(calls[0].requestId)
  })
})
