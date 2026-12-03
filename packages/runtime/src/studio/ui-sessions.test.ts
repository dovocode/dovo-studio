import { afterEach, expect, it, vi } from 'vite-plus/test'
import { readFileSync } from 'node:fs'
import { HttpError } from '../errors.js'
import { StudioSessions } from './ui-sessions.js'
afterEach(() => vi.useRealTimers())
it('delivers commands to one explicitly selected paired session and resolves its result', async () => {
  vi.useFakeTimers()
  const sessions = new StudioSessions(() => true)
  const check = vi.fn<() => void>()
  const poll = sessions.poll('device-a', { sessionId: 'studio-a', label: 'Desktop' }, check)
  const result = sessions.command('studio-a', { action: 'snapshot', sessionId: 'studio-a' }, check)
  const { job } = await poll
  expect(job?.command.action).toBe('snapshot')
  expect(() =>
    sessions.command('studio-a', { action: 'snapshot', sessionId: 'studio-a' }, check),
  ).toThrow('busy')
  expect(job).not.toBeNull()
  const next = sessions.poll(
    'device-a',
    {
      sessionId: 'studio-a',
      label: 'Desktop',
      result: { id: job?.id ?? '', value: { text: 'Current UI' } },
    },
    check,
  )
  expect(await result).toEqual({ text: 'Current UI' })
  await vi.advanceTimersByTimeAsync(15000)
  expect(await next).toEqual({ job: null })
  await expect(
    sessions.poll('device-b', { sessionId: 'studio-a', label: 'Imposter' }, check),
  ).rejects.toThrow('another device')
  await vi.advanceTimersByTimeAsync(45001)
  expect(sessions.list()).toEqual([])
})
it('revalidates a queued command before delivery and rejects revoked access', async () => {
  vi.useFakeTimers()
  const sessions = new StudioSessions(() => true)
  const register = sessions.poll('device', { sessionId: 'studio', label: 'Web' }, () => {})
  await vi.advanceTimersByTimeAsync(15000)
  await register
  let revoked = false
  const result = sessions.command('studio', { action: 'snapshot', sessionId: 'studio' }, () => {
    if (revoked) throw new Error('Revoked')
  })
  const rejection = result.then(
    () => undefined,
    (error: unknown) => error,
  )
  revoked = true
  const poll = sessions.poll('device', { sessionId: 'studio', label: 'Web' }, () => {})
  expect(await poll).toEqual({ job: null })
  expect(await rejection).toMatchObject({ message: 'Revoked' })
})
it('rejects disabled sessions and expires commands without silently replaying them', async () => {
  vi.useFakeTimers()
  let enabled = true
  const sessions = new StudioSessions(() => enabled)
  const poll = sessions.poll('device', { sessionId: 'studio', label: 'Web' }, () => {})
  await vi.advanceTimersByTimeAsync(15000)
  await poll
  const result = sessions.command(
    'studio',
    { action: 'click', sessionId: 'studio', selector: 'button' },
    () => {},
  )
  const rejection = result.then(
    () => undefined,
    (error: unknown) => error,
  )
  await vi.advanceTimersByTimeAsync(20000)
  expect(await rejection).toMatchObject({
    message: expect.stringContaining('outcome may be unknown'),
  })
  enabled = false
  await expect(
    sessions.poll('device', { sessionId: 'studio', label: 'Web' }, () => {}),
  ).rejects.toThrow('disabled')
  expect(() =>
    sessions.command('studio', { action: 'snapshot', sessionId: 'studio' }, () => {}),
  ).toThrow('disabled')
})
it('frees the session at once when the client drops its long poll', async () => {
  vi.useFakeTimers()
  const sessions = new StudioSessions(() => true)
  const dropped = new AbortController()
  const first = sessions.poll(
    'device',
    { sessionId: 'studio', label: 'Web' },
    () => {},
    dropped.signal,
  )
  dropped.abort()
  expect(await first).toEqual({ job: null })
  const reconnect = sessions.poll('device', { sessionId: 'studio', label: 'Web' }, () => {})
  const result = sessions.command('studio', { action: 'snapshot', sessionId: 'studio' }, () => {})
  const { job } = await reconnect
  expect(job?.command.action).toBe('snapshot')
  const answer = sessions.poll(
    'device',
    { sessionId: 'studio', label: 'Web', result: { id: job?.id ?? '', value: 'ok' } },
    () => {},
  )
  expect(await result).toBe('ok')
  await vi.advanceTimersByTimeAsync(15000)
  await answer
})
it('matches the Lean StudioUiSession conformance cases', async () => {
  type LeanCase = {
    input: { revokeAt: 'never' | 'before-command' | 'after-delivery'; secondPoll: boolean }
    final: { deliveries: number; listed: boolean; outcome: 'resolved' | 'rejected' | 'unavailable' }
  }
  const fixture = new URL('../../../../verification/studio-ui-session-cases.jsonl', import.meta.url)
  const cases = readFileSync(fixture, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as LeanCase)
  expect(cases.length).toBe(6)
  for (const { input, final } of cases) {
    vi.useFakeTimers()
    const sessions = new StudioSessions(() => true)
    let revoked = false
    const device = () => {
      if (revoked) throw new HttpError(401, 'This device was revoked')
    }
    const delivered: string[] = []
    const poll = async (result?: { id: string; value: unknown }) => {
      const { job } = await sessions.poll(
        'device',
        { sessionId: 'studio', label: 'Web', ...(result ? { result } : {}) },
        device,
      )
      if (job) delivered.push(job.id)
      return job
    }
    const first = poll().catch(() => null)
    if (input.revokeAt === 'before-command') revoked = true
    // `pending` stays only if the command neither settles now nor through its own timeout.
    let outcome: LeanCase['final']['outcome'] | 'timed-out' | 'pending' = 'pending'
    try {
      void sessions
        .command('studio', { action: 'snapshot', sessionId: 'studio' }, () => {})
        .then(
          () => (outcome = 'resolved'),
          (error: unknown) =>
            (outcome =
              error instanceof HttpError && error.status === 504 ? 'timed-out' : 'rejected'),
        )
    } catch {
      outcome = 'unavailable'
    }
    if (input.revokeAt === 'after-delivery') revoked = true
    const job = await first
    if (input.secondPoll && !revoked) {
      const second = poll()
      await vi.advanceTimersByTimeAsync(15000)
      await second
    }
    if (job && !revoked) {
      const answer = poll({ id: job.id, value: 'done' })
      await vi.advanceTimersByTimeAsync(15000)
      await answer
    }
    await vi.advanceTimersByTimeAsync(0)
    expect({ deliveries: delivered.length, listed: sessions.list().length > 0, outcome }).toEqual(
      final,
    )
    vi.useRealTimers()
  }
})
