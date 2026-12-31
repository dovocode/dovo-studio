import { generateKeyPairSync, sign } from 'node:crypto'
import { lockedUseCanonicalPayload } from '@dovo/protocol'
import { LockedUseProvider, type LockedUseHostSnapshot } from './locked-use-provider.js'
import { expect, it, vi } from 'vite-plus/test'
import type { CuaLockedUseStatus, DesktopReadinessState, LockedUseChallenge } from '@dovo/protocol'
import {
  ComputerUseBroker,
  brokerExchange,
  type ReadinessProbe,
  type LockedUseProviderAdapter,
} from './computer-use-broker.js'

const owner = { taskId: 'task', turnId: 'turn', source: 'dovo_cua', connectionId: 'device' }
const request = { ...owner, operation: 'observe' as const }
function fixture(state: DesktopReadinessState = 'ready', provider?: LockedUseProviderAdapter) {
  const settings = {
    cuaPreventDisplaySleep: true,
    cuaPrivateDesktop: false,
    cuaLockedUseEnabled: false,
  }
  const release = vi.fn<() => void>()
  const viewer = vi.fn<(taskId: string) => Promise<boolean>>(async () => true)
  const readiness = vi.fn<ReadinessProbe>(async () => ({ state, platform: 'darwin' }))
  const locked: CuaLockedUseStatus = {
    provider: 'macos',
    state: 'ready',
    enabled: true,
    pluginInstalled: true,
    brokerRunning: true,
    authModel: 'device-signed',
    grant: { state: 'none' },
    enrolledDevices: [
      {
        deviceId: 'phone',
        deviceName: 'phone',
        publicKey: 'key',
        keyFingerprint: 'fingerprint',
        algorithm: 'ed25519',
        enrolledAt: 'now',
      },
    ],
  }
  const createChallenge = vi.fn<LockedUseProviderAdapter['createChallenge']>(
    async (input: Pick<LockedUseChallenge, 'scope' | 'purpose' | 'turnId' | 'taskId'>) => {
      const challenge = {
        ...input,
        challengeId: 'id',
        nonce: 'abcdefghijklmnop',
        runtimeId: 'runtime',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 10000).toISOString(),
      }
      locked.grant = { state: 'pending_signature', challenge }
      return challenge
    },
  )
  const broker = new ComputerUseBroker({
    settings: () => settings,
    readiness,
    changed: vi.fn<() => void>(),
    onReleaseAgentViewer: viewer,
    proxyUrl: 'http://127.0.0.1:8080/gate',
    recovery: () => ({ remoteUnlockSupported: true, remoteDesktopEnabled: true }),
    displaySleep: {
      status: () => ({ enabled: true, supported: true, active: false }),
      acquire: async () => release,
    },
    privateDesktop: {
      status: () => ({ running: true, available: true, supported: true, enabled: true }),
      ensureStarted: async () => ({
        running: true,
        available: true,
        supported: true,
        enabled: true,
      }),
      launchEnv: () => ({ DISPLAY: ':55' }),
    },
    lockedUseProvider: provider ?? {
      status: async () => locked,
      snapshot: () => locked,
      listPendingChallenges: () =>
        locked.grant.state === 'pending_signature' ? [locked.grant.challenge] : [],
      isGrantActive: (input) =>
        locked.grant.state === 'active' &&
        (!input?.turnId || input.turnId === 'turn') &&
        input?.scope !== 'input',
      createChallenge,
      endTurn: async () => {
        locked.grant = { state: 'none' }
      },
    },
  })
  broker.registerTurn(owner)
  return { broker, settings, release, viewer, readiness, locked, createChallenge }
}
it('rotates single-use IPC tokens and drops the assertion on disconnect', async () => {
  const { broker, release } = fixture()
  const token = broker.mintTurnToken(owner)
  const result = await brokerExchange(broker, token, { action: 'acquire' })
  expect(result.kind).toBe('allowed')
  await expect(brokerExchange(broker, token, { action: 'acquire' })).rejects.toThrow(
    'Invalid turn token',
  )
  await broker.disconnect('device')
  expect(release).toHaveBeenCalledOnce()
  expect(broker.listTaskStatuses()).toEqual([])
  expect((await broker.acquire(request)).kind).toBe('unavailable')
})
it('surrenders the viewer and invalidates a stale lease on driver lock', async () => {
  const { broker, viewer, release } = fixture()
  const result = await broker.acquire(request)
  expect(await broker.handleDriverLockedError(request)).toMatchObject({
    kind: 'locked',
    recovery: 'remote-desktop',
  })
  expect(result.kind === 'allowed' && result.lease.valid()).toBe(false)
  expect(release).toHaveBeenCalledOnce()
  expect(viewer).toHaveBeenCalledWith(owner.taskId)
  expect(broker.listTaskStatuses()[0].state).toBe('waiting_for_unlock')
})
it('binds signed access to one turn and scope even when the OS reports ready', async () => {
  const { broker, settings, locked, createChallenge, readiness } = fixture('locked')
  settings.cuaLockedUseEnabled = true
  const results = await Promise.all([broker.acquire(request), broker.acquire(request)])
  expect(results[0]).toMatchObject({ kind: 'locked', recovery: 'device-signed' })
  expect(createChallenge).toHaveBeenCalledOnce()
  expect(broker.listPendingChallenges()).toHaveLength(1)
  locked.grant = {
    state: 'active',
    grantId: 'grant',
    taskId: 'task',
    deviceId: 'phone',
    expiresAt: new Date(Date.now() + 10000).toISOString(),
  }
  readiness.mockResolvedValue({ state: 'ready', platform: 'darwin' })
  expect(await broker.isLockedForRemoteDesktop()).toBe(true)
  expect((await broker.acquire(request)).kind).toBe('allowed')
  expect((await broker.acquire({ ...request, operation: 'input' })).kind).toBe('unavailable')
  broker.registerTurn({ ...owner, turnId: 'other' })
  expect((await broker.acquire({ ...request, turnId: 'other' })).kind).toBe('unavailable')
  await broker.dispose()
  expect(locked.grant.state).toBe('none')
})
it.each(['unknown', 'no_graphical_session'] as const)(
  'returns %s without polling',
  async (state) => {
    const { broker, readiness } = fixture(state)
    expect((await broker.waitForReady({ taskId: 'task', timeoutMs: 10000 })).state).toBe(state)
    expect(readiness).toHaveBeenCalledOnce()
    expect(await broker.acquire(request)).toEqual({ kind: 'unavailable', reason: state })
  },
)
it.runIf(process.platform === 'linux')(
  'keeps Xvfb separate from physical viewer checks',
  async () => {
    const { broker, settings, readiness } = fixture()
    settings.cuaPrivateDesktop = true
    expect((await broker.proxyConfig(owner)).env.DISPLAY).toBe(':55')
    await broker.acquire(request)
    expect(readiness).toHaveBeenCalledWith('private-desktop')
    await broker.isLockedForRemoteDesktop()
    expect(readiness).toHaveBeenLastCalledWith('physical')
  },
)

it('waits through lock and stops when the physical display is ready', async () => {
  vi.useFakeTimers()
  try {
    const { broker, readiness } = fixture('locked')
    readiness
      .mockResolvedValueOnce({ state: 'locked', platform: 'darwin' })
      .mockResolvedValue({ state: 'ready', platform: 'darwin' })
    const waiting = broker.waitForReady({ taskId: 'task', timeoutMs: 10000 })
    await vi.advanceTimersByTimeAsync(500)
    expect((await waiting).state).toBe('ready')
    expect(readiness).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})
it('falls back to human unlock without an enrolled device', async () => {
  const { broker, settings, locked, createChallenge } = fixture('locked')
  settings.cuaLockedUseEnabled = true
  locked.enrolledDevices = []
  expect(await broker.acquire(request)).toEqual({ kind: 'locked', recovery: 'remote-desktop' })
  expect(createChallenge).not.toHaveBeenCalled()
})

it('verifies a device signature through the provider, isolates the grant and relocks on cleanup', async () => {
  let desktop: DesktopReadinessState = 'ready'
  const idle = { state: 'none' as const, grantId: null, expiresAt: null, message: null }
  let grant: LockedUseHostSnapshot['grant'] = idle
  const provider = new LockedUseProvider({
    runtimeId: 'mac',
    platform: 'darwin',
    enabled: true,
    loadDevices: () => [],
    saveDevices: () => {},
    readiness: async () => ({ platform: 'darwin', state: desktop }),
    transport: async (command) => {
      if (command.action === 'prepare' || command.action === 'activate') {
        if (command.action === 'activate') desktop = 'ready'
        grant = {
          state: command.action === 'prepare' ? 'prepared' : 'active',
          grantId: command.body.grantId,
          expiresAt: new Date(Date.now() + 60000).toISOString(),
          message: null,
        }
      }
      if (command.action === 'revoke') {
        grant = idle
        desktop = 'locked'
      }
      return {
        supported: true,
        pluginInstalled: true,
        brokerRunning: true,
        inputMonitoringGranted: true,
        accessibilityGranted: true,
        screenLockImmediate: true,
        version: '1',
        error: null,
        grant,
      }
    },
  })
  const { broker, settings, readiness } = fixture('locked', provider)
  settings.cuaLockedUseEnabled = true
  readiness.mockImplementation(async () => ({ platform: 'darwin', state: desktop }))
  const keys = generateKeyPairSync('ed25519')
  try {
    await provider.enroll('phone', {
      algorithm: 'ed25519',
      publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    })
    desktop = 'locked'
    expect(await broker.acquire(request)).toMatchObject({
      kind: 'locked',
      recovery: 'device-signed',
    })
    const [challenge] = broker.listPendingChallenges()
    const approval = {
      challengeId: challenge.challengeId,
      signature: sign(
        null,
        Buffer.from(lockedUseCanonicalPayload(challenge)),
        keys.privateKey,
      ).toString('base64'),
    }
    await provider.approve('phone', approval)
    await expect(provider.approve('phone', approval)).rejects.toThrow('already used')
    expect(await broker.isLockedForRemoteDesktop()).toBe(true)
    expect((await broker.waitForReady({ taskId: owner.taskId, timeoutMs: 0 })).grantActive).toBe(
      true,
    )
    expect((await broker.acquire(request)).kind).toBe('allowed')
    expect((await broker.acquire({ ...request, operation: 'input' })).kind).toBe('unavailable')
    await broker.releaseTurn(owner.turnId, 'done')
    expect(provider.isGrantActive()).toBe(false)
    expect(desktop).toBe('locked')
  } finally {
    await provider.dispose()
  }
})

it('creates manual unlock challenges and publishes cross-machine lock summaries', async () => {
  const { broker, settings, createChallenge } = fixture('locked')
  settings.cuaLockedUseEnabled = true
  await broker.inspect('physical')
  const initialSummary = broker.lockSummary()
  expect(initialSummary).toMatchObject({
    platform: 'darwin',
    state: 'locked',
    remoteUnlockSupported: true,
    remoteDesktopEnabled: true,
    lockedUseEnabled: true,
    lockedUseState: 'ready',
    lockedUseGrantState: 'none',
    enrolledDeviceIds: ['phone'],
  })
  expect(initialSummary.checkedAt).toBeGreaterThan(0)

  const challenge = await broker.createManualChallenge({
    purpose: 'Open Simulator from Linux desktop',
    scope: 'input',
  })
  expect(createChallenge).toHaveBeenCalledOnce()
  expect(challenge.turnId.startsWith('manual:')).toBe(true)
  expect(challenge.taskId).toBe('manual-unlock')
  expect(broker.listPendingChallenges()).toEqual([challenge])
  expect(broker.lockSummary().lockedUseGrantState).toBe('pending_signature')
})
