import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { sealSecureInput, type SecureInputStatus, type SecureInputRequest } from '@dovo/protocol'
import { SecureInputs } from './secure-input.js'

const stores: SecureInputs[] = []
afterEach(async () => {
  for (const store of stores.splice(0)) await store.close()
  vi.useRealTimers()
})
const request: SecureInputRequest = {
  key: 'credential',
  title: 'Sign in',
  prompt: 'Enter your private value',
  destination: { kind: 'command', command: '/fixture/consumer', args: [], appendNewline: false },
}
function setup() {
  const reports =
    vi.fn<(taskId: string, runId: string, id: string, status: SecureInputStatus) => void>()
  const changed = vi.fn<() => void>()
  const store = new SecureInputs(changed, reports)
  stores.push(store)
  const controller = new AbortController()
  return { store, reports, changed, controller }
}
it('keeps the human cancellation origin without delivering a value or repeating delivery', async () => {
  const { store, reports, controller } = setup()
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(async () => {})
  const result = store.request('thread', 'run', request, '/fixture', controller.signal, consume)
  expect(store.cancel('thread', result.id, 'user')).toEqual({
    id: result.id,
    status: 'cancelled',
    cancelledBy: 'user',
  })
  expect(store.replay('thread', 'run', request)).toEqual({
    id: result.id,
    status: 'cancelled',
    cancelledBy: 'user',
  })
  expect(consume).not.toHaveBeenCalled()
  expect(reports).toHaveBeenCalledExactlyOnceWith('thread', 'run', result.id, 'cancelled', 'user')
})
it('encrypts exact private text and exposes only status through requests, lists and reports', async () => {
  const { store, reports, controller } = setup()
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
    async (_value: string, _signal: AbortSignal) => {},
  )
  const result = store.request('thread', 'run', request, '/fixture', controller.signal, consume)
  const info = store.list()[0]
  const secret = '  synthetic/private-callback?code=confidential&state=private\n'
  const envelope = sealSecureInput(info, secret)
  expect(JSON.stringify(envelope)).not.toContain(secret)
  expect(await store.submit(envelope, 'phone')).toEqual({ id: result.id, status: 'completed' })
  expect(consume.mock.calls[0][0]).toBe(secret)
  expect(store.list()).toEqual([])
  expect(reports).toHaveBeenCalledExactlyOnceWith('thread', 'run', result.id, 'completed')
  expect(
    JSON.stringify([result, reports.mock.calls, store.status('thread', result.id)]),
  ).not.toContain(secret)
  expect(store.replay('thread', 'run', request)).toEqual({ id: result.id, status: 'completed' })
  expect(() => store.replay('thread', 'run', { ...request, prompt: 'Changed' })).toThrow(
    'key is already in use',
  )
})
it('admits one consumer across concurrent requests, lost replies and device replay', async () => {
  const { store, controller } = setup()
  let finish!: () => void
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  store.request('thread', 'run', request, '/fixture', controller.signal, consume)
  const info = store.list()[0]
  const envelope = sealSecureInput(info, 'synthetic-value')
  const first = store.submit(envelope, 'phone')
  await Promise.resolve()
  expect(await store.submit(envelope, 'phone')).toEqual({ id: info.id, status: 'running' })
  await expect(store.submit(envelope, 'other-phone')).rejects.toThrow('already been submitted')
  await expect(store.submit(sealSecureInput(info, 'other-value'), 'phone')).rejects.toThrow(
    'already been submitted',
  )
  finish()
  await first
  expect(await store.submit(envelope, 'phone')).toEqual({ id: info.id, status: 'completed' })
  expect(consume).toHaveBeenCalledTimes(1)
})
it('rejects tampering, wrong task binding and cross-request ciphertext without invoking a consumer', async () => {
  const { store, controller } = setup()
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
    async (_value: string, _signal: AbortSignal) => {},
  )
  store.request('thread', 'run', request, '/fixture', controller.signal, consume)
  const info = store.list()[0]
  const envelope = sealSecureInput(info, 'synthetic-secret')
  const tampered = {
    ...envelope,
    box: {
      ...envelope.box,
      ciphertext:
        (envelope.box.ciphertext.startsWith('00') ? '01' : '00') + envelope.box.ciphertext.slice(2),
    },
  }
  await expect(store.submit(tampered, 'phone')).rejects.toThrow('could not be authenticated')
  const wrongTask = sealSecureInput({ ...info, taskId: 'other' }, 'synthetic-secret')
  await expect(store.submit(wrongTask, 'phone')).rejects.toThrow('could not be authenticated')
  const other = store.request(
    'thread',
    'run',
    { ...request, key: 'other' },
    '/fixture',
    controller.signal,
    consume,
  )
  await expect(store.submit({ ...envelope, id: other.id }, 'phone')).rejects.toThrow(
    'could not be authenticated',
  )
  expect(() => store.status('other', info.id)).toThrow('another thread')
  expect(consume).not.toHaveBeenCalled()
  expect((await store.submit(envelope, 'phone')).status).toBe('completed')
})
it('keeps consumer errors private and retries status delivery without repeating the consumer', async () => {
  const { store, controller, reports } = setup()
  const secret = 'synthetic-sensitive-error'
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
    async (_value: string, _signal: AbortSignal) => {
      throw new Error(secret)
    },
  )
  reports.mockImplementationOnce(() => {
    throw new Error('Storage unavailable')
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    store.request('thread', 'run', request, '/fixture', controller.signal, consume)
    const envelope = sealSecureInput(store.list()[0], secret)
    expect((await store.submit(envelope, 'phone')).status).toBe('failed')
    expect((await store.submit(envelope, 'phone')).status).toBe('failed')
    expect(consume).toHaveBeenCalledTimes(1)
    expect(JSON.stringify([reports.mock.calls, log.mock.calls])).not.toContain(secret)
  } finally {
    log.mockRestore()
  }
})
it('expires requests, rejects late entry, and never resumes a stopped turn', async () => {
  vi.useFakeTimers()
  const { store, controller, reports } = setup()
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
    async (_value: string, _signal: AbortSignal) => {},
  )
  const first = store.request('thread', 'run', request, '/fixture', controller.signal, consume)
  const envelope = sealSecureInput(store.list()[0], 'synthetic-secret')
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect((await store.submit(envelope, 'phone')).status).toBe('expired')
  expect(reports).toHaveBeenCalledWith('thread', 'run', first.id, 'expired')
  const second = store.request('thread', 'next', request, '/fixture', controller.signal, consume)
  controller.abort()
  expect(store.status('thread', second.id).status).toBe('cancelled')
  expect(reports).toHaveBeenCalledTimes(1)
  expect(consume).not.toHaveBeenCalled()
})
it('cancels running delivery and drains consumers before shutdown', async () => {
  const { store, controller, reports } = setup()
  let stopped = false
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
    (_value: string, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            stopped = true
            resolve()
          },
          { once: true },
        )
      }),
  )
  store.request('thread', 'run', request, '/fixture', controller.signal, consume)
  const delivery = store.submit(sealSecureInput(store.list()[0], 'synthetic-value'), 'phone')
  await Promise.resolve()
  await store.close()
  expect(stopped).toBe(true)
  expect((await delivery).status).toBe('cancelled')
  expect(reports).not.toHaveBeenCalled()
})
it('supports escaped values at the UTF-8 size limit and rejects oversized input before transport', async () => {
  const { store, controller } = setup()
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
    async (_value: string, _signal: AbortSignal) => {},
  )
  store.request('thread', 'run', request, '/fixture', controller.signal, consume)
  const info = store.list()[0]
  expect(() => sealSecureInput(info, '🔐'.repeat(2049))).toThrow('8192')
  const value = '\u0000'.repeat(8192)
  expect((await store.submit(sealSecureInput(info, value), 'phone')).status).toBe('completed')
  expect(consume.mock.calls[0][0]).toBe(value)
})

it('does not let the 10-minute prompt expiry abort an active credential delivery', async () => {
  vi.useFakeTimers()
  const { store, controller, reports } = setup()
  let finish!: () => void
  let aborted = false
  const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
    (_value, signal) =>
      new Promise<void>((resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            aborted = true
            reject(new Error('aborted'))
          },
          { once: true },
        )
        finish = resolve
      }),
  )
  const created = store.request('thread', 'run', request, '/fixture', controller.signal, consume)
  const envelope = sealSecureInput(store.list()[0], 'synthetic-secret')
  await vi.advanceTimersByTimeAsync(10 * 60_000 - 5_000)
  const submitting = store.submit(envelope, 'phone')
  await Promise.resolve()
  // Passing the 10-minute prompt deadline while delivery is running stays within the 60s command window.
  await vi.advanceTimersByTimeAsync(10_000)
  expect(aborted).toBe(false)
  expect(store.status('thread', created.id).status).toBe('running')
  finish()
  expect(await submitting).toEqual({ id: created.id, status: 'completed' })
  expect(reports).toHaveBeenCalledExactlyOnceWith('thread', 'run', created.id, 'completed')
})

it('matches the Lean SecureInput conformance cases', async () => {
  type LeanCase = {
    input: { expireBeforeSubmit: boolean; expireWhileRunning: boolean; duplicateSubmit: boolean }
    final: { status: SecureInputStatus; deliveries: number }
  }
  const fixture = new URL('../../../../verification/secure-input-cases.jsonl', import.meta.url)
  const cases = readFileSync(fixture, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as LeanCase)
  expect(cases.length).toBe(8)
  for (const row of cases) {
    vi.useFakeTimers()
    const { store, controller } = setup()
    let finish: (() => void) | undefined
    let deliveries = 0
    const consume = vi.fn<(value: string, signal: AbortSignal) => Promise<void>>(
      (_value, signal) =>
        new Promise<void>((resolve, reject) => {
          deliveries += 1
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          finish = resolve
        }),
    )
    const created = store.request('thread', 'run', request, '/fixture', controller.signal, consume)
    const envelope = sealSecureInput(store.list()[0], 'synthetic-secret')
    let finalStatus: SecureInputStatus
    let duplicateStatus: SecureInputStatus | undefined
    if (row.input.expireBeforeSubmit) {
      await vi.advanceTimersByTimeAsync(10 * 60_000 + 1_000)
      finalStatus = (await store.submit(envelope, 'phone')).status
    } else {
      await vi.advanceTimersByTimeAsync(10 * 60_000 - 5_000)
      const first = store.submit(envelope, 'phone')
      await Promise.resolve()
      if (row.input.duplicateSubmit) {
        duplicateStatus = (await store.submit(envelope, 'phone')).status
      }
      if (row.input.expireWhileRunning) {
        await vi.advanceTimersByTimeAsync(10_000)
      }
      finish?.()
      finalStatus = (await first).status
    }
    expect(duplicateStatus).toBe(
      !row.input.expireBeforeSubmit && row.input.duplicateSubmit ? 'running' : undefined,
    )
    expect(finalStatus).toBe(row.final.status)
    expect(store.status('thread', created.id).status).toBe(row.final.status)
    expect(deliveries).toBe(row.final.deliveries)
    await store.close()
    vi.useRealTimers()
  }
})
