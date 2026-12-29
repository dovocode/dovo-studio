import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import {
  lockedUseCanonicalPayload,
  type DesktopReadinessState,
  type LockedUseChallenge,
  type LockedUseEnrolledDevice,
} from '@dovo/protocol'
import {
  LOCKED_USE_RULE,
  LockedUseProvider,
  loopbackLockedUseTransport,
  mergeAuthorizationRule,
  normalizeEd25519PublicKey,
  removeAuthorizationRule,
  type AuthorizationRule,
  type LockedUseHostRequest,
  type LockedUseHostSnapshot,
} from './locked-use-provider.js'

type RuleCase = {
  name: string
  rule: AuthorizationRule
  added: AuthorizationRule | null
  removed: AuthorizationRule | null
}
/** The Swift broker and the recovery script run the same cases in scripts/packaging. */
const ruleCases: RuleCase[] = JSON.parse(
  readFileSync(
    new URL('../../../../apps/desktop/native/locked-use/unlock-rule-cases.json', import.meta.url),
    'utf8',
  ),
)

describe('macOS screen unlock rule', () => {
  const add = (rule: AuthorizationRule) => mergeAuthorizationRule(rule, LOCKED_USE_RULE)
  const remove = (rule: AuthorizationRule) => removeAuthorizationRule(rule, LOCKED_USE_RULE)

  it.each(ruleCases.filter(({ added }) => added))('adds Dovo to $name', ({ rule, added }) => {
    const before = structuredClone(rule)
    expect(add(rule)).toEqual(added)
    expect(rule).toEqual(before)
  })
  it.each(ruleCases.filter(({ added }) => !added))('refuses to add Dovo to $name', ({ rule }) => {
    expect(() => add(rule)).toThrow(/unlock rule/)
  })
  it.each(ruleCases.filter(({ removed }) => removed))(
    'removes only Dovo from $name',
    ({ rule, removed }) => {
      const before = structuredClone(rule)
      expect(remove(rule)).toEqual(removed)
      expect(rule).toEqual(before)
    },
  )
  it.each(ruleCases.filter(({ removed }) => !removed))(
    'refuses to remove Dovo from $name',
    ({ rule }) => {
      expect(() => remove(rule)).toThrow(/unlock/)
    },
  )
})

type Phone = { publicKey: string; privateKey: KeyObject }
function phone(): Phone {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey,
  }
}
const signWith = ({ privateKey }: Phone, challenge: LockedUseChallenge) =>
  sign(null, Buffer.from(lockedUseCanonicalPayload(challenge)), privateKey).toString('base64')

/** A Mac whose lock state follows the same host calls the desktop app serves. */
function fakeMac() {
  const none = { state: 'none' as const, grantId: null, expiresAt: null, message: null }
  const state: {
    desktop: DesktopReadinessState
    host: LockedUseHostSnapshot
    calls: LockedUseHostRequest[]
    before: (request: LockedUseHostRequest) => Promise<void> | void
  } = {
    desktop: 'ready',
    host: {
      supported: true,
      pluginInstalled: true,
      brokerRunning: true,
      inputMonitoringGranted: true,
      accessibilityGranted: true,
      screenLockImmediate: true,
      version: '1',
      error: null,
      grant: none,
    },
    calls: [],
    before: () => {},
  }
  const transport = async (request: LockedUseHostRequest) => {
    state.calls.push(request)
    await state.before(request)
    if (request.action === 'install') state.host = { ...state.host, pluginInstalled: true }
    if (request.action === 'uninstall') state.host = { ...state.host, pluginInstalled: false }
    if (request.action === 'prepare' || request.action === 'activate') {
      const active = request.action === 'activate'
      if (active) state.desktop = 'ready'
      state.host = {
        ...state.host,
        grant: {
          state: active ? 'active' : 'prepared',
          grantId: request.body.grantId,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          message: null,
        },
      }
    }
    if (request.action === 'revoke') {
      state.desktop = 'locked'
      state.host = { ...state.host, grant: none }
    }
    return state.host
  }
  return { state, transport, actions: () => state.calls.map(({ action }) => action) }
}

const turn = {
  taskId: 'task-1',
  turnId: 'turn-1',
  purpose: 'Check the build',
  scope: 'input',
} as const

describe('LockedUseProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function setup() {
    const mac = fakeMac()
    const audit = vi.fn()
    let saved: LockedUseEnrolledDevice[] = []
    const provider = new LockedUseProvider({
      runtimeId: 'mac-1',
      enabled: true,
      platform: 'darwin',
      readiness: async () => ({ platform: 'darwin', state: mac.state.desktop }),
      transport: mac.transport,
      audit,
      loadDevices: () => saved,
      saveDevices: (devices) => {
        saved = devices
      },
    })
    const key = phone()
    await provider.enroll('iphone', { algorithm: 'ed25519', publicKey: key.publicKey })
    mac.state.desktop = 'locked'
    const approve = async (challenge: LockedUseChallenge, by = key, deviceId = 'iphone') =>
      provider.approve(deviceId, {
        challengeId: challenge.challengeId,
        signature: signWith(by, challenge),
      })
    const activate = async () => {
      const challenge = await provider.createChallenge(turn)
      await approve(challenge)
      return challenge
    }
    return { ...mac, provider, audit, key, approve, activate, saved: () => saved }
  }

  it('checks broker health without unlocking or disrupting an active grant and audits the actual relock', async () => {
    const mac = await setup()
    expect(await mac.provider.selfTest()).toMatchObject({ ok: true })
    mac.state.host.brokerRunning = false
    const failed = await mac.provider.selfTest()
    expect(failed.ok).toBe(false)
    expect(failed.checks.find((c) => c.id === 'broker')).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('LaunchDaemon'),
    })
    expect(mac.actions()).not.toContain('activate')
    mac.state.host.brokerRunning = true
    await mac.activate()
    const active = await mac.provider.selfTest()
    expect(active.checks.find((c) => c.id === 'relock')?.status).toBe('fail')
    expect(mac.provider.isGrantActive()).toBe(true)
    await mac.provider.revoke({ reason: 'Emergency relock' })
    expect(mac.state.desktop).toBe('locked')
    expect(mac.audit.mock.calls).toEqual([
      ['unlock', 'iphone', 'task-1'],
      ['relock', 'iphone', 'task-1'],
    ])
    expect(await mac.provider.selfTest()).toMatchObject({ ok: true })
  })

  it('unlocks after one signature and locks again when the turn ends', async () => {
    const mac = await setup()
    const challenge = await mac.provider.createChallenge(turn)
    expect(Buffer.from(challenge.nonce, 'base64url')).toHaveLength(32)
    expect(Date.parse(challenge.expiresAt) - Date.parse(challenge.createdAt)).toBe(120_000)
    expect((await mac.provider.status()).grant).toEqual({ state: 'pending_signature', challenge })
    expect(mac.provider.isGrantActive()).toBe(false)

    expect(await mac.approve(challenge)).toMatchObject({ state: 'active', deviceId: 'iphone' })
    expect(mac.provider.isGrantActive({ turnId: 'turn-1', scope: 'input' })).toBe(true)
    expect(mac.provider.isGrantActive({ turnId: 'turn-2' })).toBe(false)
    await mac.provider.endTurn('turn-2')
    expect(mac.provider.isGrantActive()).toBe(true)

    await mac.provider.endTurn('turn-1')
    expect(mac.provider.isGrantActive()).toBe(false)
    expect(mac.state.desktop).toBe('locked')
    expect(mac.provider.snapshot().grant).toEqual({ state: 'none' })
  })

  it('accepts each approval once, also when two copies arrive together', async () => {
    const mac = await setup()
    const challenge = await mac.provider.createChallenge(turn)
    const results = await Promise.allSettled([mac.approve(challenge), mac.approve(challenge)])
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected'])
    await mac.provider.revoke()
    await expect(mac.approve(challenge)).rejects.toThrow('already used')
    expect(mac.actions().filter((action) => action === 'activate')).toHaveLength(1)
  })

  it('rejects expired, altered, foreign and unknown-device signatures before the host runs', async () => {
    const mac = await setup()
    const other = phone()
    const challenge = await mac.provider.createChallenge(turn)
    await expect(mac.approve(challenge, other)).rejects.toMatchObject({ status: 403 })
    await expect(mac.approve(challenge, mac.key, 'ipad')).rejects.toMatchObject({ status: 403 })
    for (const change of [{ turnId: 'turn-9' }, { scope: 'observe' as const }, { runtimeId: 'x' }])
      await expect(mac.approve({ ...challenge, ...change })).rejects.toMatchObject({ status: 403 })
    await expect(
      mac.provider.approve('iphone', {
        challengeId: challenge.challengeId,
        signature: `${signWith(mac.key, challenge)}!`,
      }),
    ).rejects.toMatchObject({ status: 403 })
    vi.setSystemTime(Date.parse(challenge.expiresAt))
    await expect(mac.approve(challenge)).rejects.toThrow('expired')
    expect(mac.provider.listPendingChallenges()).toEqual([])
    expect(mac.actions()).not.toContain('prepare')
  })

  it('enrolls only while a person has the Mac unlocked', async () => {
    const mac = await setup()
    const request = { algorithm: 'ed25519' as const, publicKey: phone().publicKey }
    for (const desktop of ['locked', 'unknown', 'no_graphical_session'] as const) {
      mac.state.desktop = desktop
      await expect(mac.provider.enroll('ipad', request)).rejects.toThrow('Unlock this Mac')
    }
    mac.state.desktop = 'locked'
    await mac.activate()
    expect(mac.state.desktop).toBe('ready')
    await expect(mac.provider.enroll('ipad', request)).rejects.toThrow('Unlock this Mac')
    expect(mac.saved().map(({ deviceId }) => deviceId)).toEqual(['iphone'])
  })

  it('does not trust a key the person at the Mac rejected', async () => {
    const mac = await setup()
    mac.state.desktop = 'ready'
    mac.state.before = () => {
      throw new Error('Enrollment was canceled at the Mac.')
    }
    await expect(
      mac.provider.enroll('ipad', { algorithm: 'ed25519', publicKey: phone().publicKey }),
    ).rejects.toThrow('canceled')
    expect(mac.saved()).toHaveLength(1)
  })

  it('locks again after five minutes', async () => {
    const mac = await setup()
    await mac.activate()
    await vi.advanceTimersByTimeAsync(299_000)
    expect(mac.provider.isGrantActive()).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mac.provider.isGrantActive()).toBe(false)
    expect(mac.state.desktop).toBe('locked')
  })

  it.each([
    [
      'local input ended the grant',
      (mac: Awaited<ReturnType<typeof setup>>) => {
        mac.state.host = {
          ...mac.state.host,
          grant: { state: 'relocking', grantId: null, expiresAt: null, message: 'Local input' },
        }
      },
    ],
    [
      'the desktop app stopped answering',
      (mac: Awaited<ReturnType<typeof setup>>) => {
        mac.state.before = (request) => {
          if (request.action === 'status') throw new Error('connect ECONNREFUSED')
        }
      },
    ],
  ])('stops within a second when %s', async (_name, interrupt) => {
    const mac = await setup()
    await mac.activate()
    interrupt(mac)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mac.provider.isGrantActive()).toBe(false)
    expect(mac.actions().at(-1)).toBe('revoke')
  })

  it('locks again when the setting is turned off while the Mac is unlocking', async () => {
    const mac = await setup()
    const challenge = await mac.provider.createChallenge(turn)
    let release = () => {}
    mac.state.before = (request) =>
      request.action === 'activate'
        ? new Promise<void>((resolve) => {
            release = resolve
          })
        : undefined
    const approval = mac.approve(challenge).catch((error: unknown) => error)
    await vi.waitFor(() => expect(mac.actions()).toContain('activate'))
    await mac.provider.setEnabled(false)
    release()
    expect(await approval).toMatchObject({ message: 'The unlock was canceled.' })
    // The late unlock finished after the first revoke, so the provider must send another one.
    expect(mac.actions().slice(-2)).toEqual(['revoke', 'revoke'])
    expect(mac.state.desktop).toBe('locked')
    expect(mac.provider.isGrantActive()).toBe(false)
    await expect(mac.provider.createChallenge(turn)).rejects.toMatchObject({ status: 409 })
  })

  it('ignores a status reply that was sent before the unlock finished', async () => {
    const mac = await setup()
    const challenge = await mac.provider.createChallenge(turn)
    let reply = () => {}
    const stale = structuredClone(mac.state.host)
    mac.state.before = (request) =>
      request.action === 'status'
        ? new Promise<void>((resolve) => {
            reply = resolve
          })
        : undefined
    const status = mac.provider.status()
    await mac.approve(challenge)
    const active = mac.state.host
    mac.state.host = stale
    reply()
    await status
    mac.state.host = active
    expect(mac.provider.isGrantActive()).toBe(true)
  })

  it('reports a Mac that does not confirm the lock', async () => {
    const mac = await setup()
    await mac.activate()
    mac.state.before = (request) => {
      if (request.action === 'revoke') throw new Error('timeout')
    }
    await mac.provider.revoke()
    expect(mac.provider.isGrantActive()).toBe(false)
    expect(mac.provider.snapshot().grant).toMatchObject({
      state: 'failed',
      message: expect.stringContaining('did not confirm'),
    })
  })

  it('ends the grant and forgets the key when its device is removed', async () => {
    const mac = await setup()
    await mac.activate()
    await mac.provider.unenroll('iphone')
    expect(mac.actions().slice(-2)).toEqual(['revoke', 'unenroll'])
    expect(mac.provider.isGrantActive()).toBe(false)
    expect(await mac.provider.status()).toMatchObject({ state: 'not_enrolled' })
    await expect(mac.provider.createChallenge(turn)).rejects.toMatchObject({ status: 409 })
  })

  it('reuses a waiting challenge and never lets an observe grant send input', async () => {
    const mac = await setup()
    const first = await mac.provider.createChallenge(turn)
    expect(await mac.provider.createChallenge(turn)).toEqual(first)
    const observe = await mac.provider.createChallenge({ ...turn, scope: 'observe' })
    expect(mac.provider.listPendingChallenges()).toEqual([observe])
    await mac.approve(observe)
    expect(mac.provider.isGrantActive({ scope: 'observe' })).toBe(true)
    expect(mac.provider.isGrantActive({ scope: 'input' })).toBe(false)
  })

  it('refuses IDs that could shift fields in the signed payload', async () => {
    const mac = await setup()
    await expect(
      mac.provider.createChallenge({ ...turn, taskId: 'task\nturn-1' }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('asks for no approval while the Mac is unlocked, and drops a denied one', async () => {
    const mac = await setup()
    const challenge = await mac.provider.createChallenge(turn)
    await expect(
      mac.provider.deny('ipad', { challengeId: challenge.challengeId }),
    ).rejects.toMatchObject({ status: 403 })
    await mac.provider.deny('iphone', { challengeId: challenge.challengeId })
    await expect(mac.approve(challenge)).rejects.toThrow('already used')
    mac.state.desktop = 'ready'
    await expect(mac.provider.createChallenge(turn)).rejects.toThrow('not locked')
  })

  it.each([
    [{ pluginInstalled: false }, 'not_installed'],
    [{ brokerRunning: false }, 'approval_required'],
    [{ inputMonitoringGranted: false }, 'approval_required'],
    [{ screenLockImmediate: false }, 'error'],
    [{ error: 'The unlock rule changed.' }, 'error'],
    [{}, 'ready'],
  ] as const)('maps host setup %o to %s', async (change, state) => {
    const mac = await setup()
    mac.state.host = { ...mac.state.host, ...change }
    expect(await mac.provider.status()).toMatchObject({ provider: 'macos', state })
  })

  it('removes the plug-in and every enrolled key', async () => {
    const mac = await setup()
    await mac.activate()
    expect(await mac.provider.uninstall()).toMatchObject({
      state: 'not_installed',
      enrolledDevices: [],
    })
    expect(mac.actions().slice(-3)).toEqual(['revoke', 'uninstall', 'status'])
  })

  it('is unsupported on other platforms without calling a host', async () => {
    const transport = vi.fn<() => Promise<null>>(async () => null)
    const options = {
      runtimeId: 'pc',
      loadDevices: () => [],
      saveDevices: () => {},
      transport,
    }
    const linux = new LockedUseProvider({ ...options, platform: 'linux' })
    expect(await linux.status()).toMatchObject({ provider: 'none', state: 'unsupported' })
    await expect(linux.install()).rejects.toMatchObject({ status: 409 })
    expect(transport).not.toHaveBeenCalled()
    const headlessMac = new LockedUseProvider({ ...options, platform: 'darwin' })
    expect(await headlessMac.status()).toMatchObject({ provider: 'none', state: 'unsupported' })
  })
})

it('normalizes raw and SPKI keys and refuses anything else', () => {
  const { publicKey } = phone()
  const raw = Buffer.from(publicKey, 'base64').subarray(12).toString('base64')
  expect(normalizeEd25519PublicKey(raw)).toBe(publicKey)
  expect(normalizeEd25519PublicKey(publicKey)).toBe(publicKey)
  const x25519 = generateKeyPairSync('x25519').publicKey.export({ format: 'der', type: 'spki' })
  for (const value of [x25519.toString('base64'), `${raw.slice(0, 20)} ${raw.slice(20)}`, 'short'])
    expect(() => normalizeEd25519PublicKey(value)).toThrow('Ed25519')
})

describe('loopback transport', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('authenticates, sends the body and maps errors from the desktop app', async () => {
    const seen: unknown[] = []
    const server = createServer((request, response) => {
      let body = ''
      request.on('data', (chunk) => (body += String(chunk)))
      request.on('end', () => {
        seen.push([request.method, request.url, request.headers.authorization, body])
        const missing = request.url === '/locked-use/status'
        response.writeHead(missing ? 404 : 409).end(JSON.stringify({ error: 'Denied by broker' }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No port')
    vi.stubEnv('DOVO_CUA_HOST_URL', `http://127.0.0.1:${address.port}`)
    vi.stubEnv('DOVO_CUA_HOST_TOKEN', 'secret')
    try {
      expect(await loopbackLockedUseTransport({ action: 'status' })).toBeNull()
      await expect(
        loopbackLockedUseTransport({ action: 'activate', body: { grantId: 'g1' } }),
      ).rejects.toMatchObject({ status: 409, message: 'Denied by broker' })
      expect(seen).toEqual([
        ['GET', '/locked-use/status', 'Bearer secret', ''],
        ['POST', '/locked-use/activate', 'Bearer secret', '{"grantId":"g1"}'],
      ])
    } finally {
      server.close()
    }
  })

  it('never sends the token to a host outside this computer', async () => {
    vi.stubEnv('DOVO_CUA_HOST_URL', 'http://192.168.1.4:4000')
    vi.stubEnv('DOVO_CUA_HOST_TOKEN', 'secret')
    vi.stubEnv('DOVO_CUA_HOST_FILE', '')
    vi.stubEnv('DOVO_DATABASE_PATH', '')
    expect(await loopbackLockedUseTransport({ action: 'status' })).toBeNull()
  })
})
