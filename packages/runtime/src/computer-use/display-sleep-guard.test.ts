import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  assertionCommands,
  DisplaySleepGuard,
  type SleepAssertion,
  type SleepAssertionAdapter,
} from './display-sleep-guard.js'

function fakeAdapter(missing: string[] = []) {
  const running: { command: string; end: (reason: string) => void }[] = []
  const start = vi.fn<SleepAssertionAdapter['start']>(async (command): Promise<SleepAssertion> => {
    if (missing.includes(command)) throw new Error(`spawn ${command} ENOENT`)
    let end: (reason: string) => void = () => {}
    const exited = new Promise<string>((resolve) => {
      end = resolve
    })
    const entry = { command, end }
    running.push(entry)
    void exited.then(() => running.splice(running.indexOf(entry), 1))
    return {
      exited,
      stop: async () => {
        end('stopped')
        await exited
      },
    }
  })
  return { adapter: { start }, start, running }
}

const guards: DisplaySleepGuard[] = []
afterEach(async () => {
  for (const guard of guards.splice(0)) await guard.dispose()
})
function guardWith(options: ConstructorParameters<typeof DisplaySleepGuard>[0]) {
  const guard = new DisplaySleepGuard(options)
  guards.push(guard)
  return guard
}

describe('DisplaySleepGuard', () => {
  it('holds one assertion until the last turn releases it', async () => {
    const fake = fakeAdapter()
    const guard = guardWith({ enabled: true, platform: 'darwin', pid: 42, adapter: fake.adapter })
    const first = await guard.acquire('turn-1')
    const second = await guard.acquire('turn-2')
    expect(fake.start).toHaveBeenCalledExactlyOnceWith('/usr/bin/caffeinate', [
      '-d',
      '-i',
      '-w',
      '42',
    ])
    await first()
    await first()
    expect(guard.status()).toMatchObject({ active: true, holders: 1 })
    await second()
    expect(guard.status()).toMatchObject({ active: false, holders: 0 })
    expect(fake.running).toEqual([])
  })

  it('stops at once when disabled and resumes for turns that are still running', async () => {
    const fake = fakeAdapter()
    const guard = guardWith({ platform: 'darwin', adapter: fake.adapter })
    await guard.acquire('turn-1')
    expect(fake.start).not.toHaveBeenCalled()
    await guard.setEnabled(true)
    expect(guard.status()).toMatchObject({ enabled: true, active: true })
    await guard.setEnabled(false)
    expect(fake.running).toEqual([])
    expect(guard.status()).toMatchObject({ enabled: false, active: false, holders: 1 })
  })

  it('converges on the last requested state when toggled during startup', async () => {
    const fake = fakeAdapter()
    const guard = guardWith({ enabled: true, platform: 'darwin', adapter: fake.adapter })
    const acquired = guard.acquire('turn-1')
    await Promise.all([guard.setEnabled(false), guard.setEnabled(true), guard.setEnabled(false)])
    await acquired
    expect(fake.running).toEqual([])
    expect(guard.status().active).toBe(false)
  })

  it('falls back to a degraded logind inhibitor when the desktop helper is missing', async () => {
    const fake = fakeAdapter(['kde-inhibit'])
    const guard = guardWith({
      enabled: true,
      platform: 'linux',
      desktop: 'KDE',
      adapter: fake.adapter,
    })
    await guard.acquire('turn-1')
    expect(fake.running.map((entry) => entry.command)).toEqual(['systemd-inhibit'])
    expect(guard.status()).toMatchObject({ active: true, degraded: true, error: null })
  })

  it('reports a failure without blocking the turn and retries for the next turn', async () => {
    const missing = ['/usr/bin/caffeinate']
    const fake = fakeAdapter(missing)
    const guard = guardWith({ enabled: true, platform: 'darwin', adapter: fake.adapter })
    await guard.acquire('turn-1')
    expect(guard.status()).toMatchObject({
      active: false,
      error: expect.stringContaining('ENOENT'),
    })
    missing.length = 0
    await guard.acquire('turn-2')
    expect(guard.status()).toMatchObject({ active: true, error: null })
    fake.running[0]!.end('caffeinate stopped (SIGKILL).')
    await vi.waitFor(() =>
      expect(guard.status()).toMatchObject({
        active: false,
        error: 'caffeinate stopped (SIGKILL).',
      }),
    )
  })

  it('reports unsupported platforms and rejects leases after shutdown', async () => {
    const guard = guardWith({ enabled: true, platform: 'freebsd' })
    expect(guard.status()).toMatchObject({ supported: false })
    await guard.dispose()
    await expect(guard.acquire('late')).rejects.toThrow('closed')
  })
})

it('sets and clears the documented Windows execution state', () => {
  const [command] = assertionCommands('win32', { pid: 1 })
  const script = Buffer.from(command!.args.at(-1)!, 'base64').toString('utf16le')
  expect(script).toContain(String(0x80000003))
  expect(script).toContain(String(0x80000000))
})

const inhibitors = () =>
  execFileSync('systemd-inhibit', ['--list', '--no-pager', '--no-legend'], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.startsWith('Dovo Studio') && line.includes('Computer use is active'))
const canInhibit =
  process.platform === 'linux' &&
  spawnSync('systemd-inhibit', ['--what=idle', '--mode=block', 'true']).status === 0

it.skipIf(!canInhibit)('registers and removes a real logind idle inhibitor', async () => {
  const before = inhibitors().length
  const guard = guardWith({ enabled: true, desktop: '' })
  const release = await guard.acquire('turn-1')
  expect(guard.status()).toMatchObject({ active: true, degraded: true })
  expect(inhibitors()).toHaveLength(before + 1)
  await release()
  await vi.waitFor(() => expect(inhibitors()).toHaveLength(before))
})
