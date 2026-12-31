import { generateKeyPairSync, sign } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import { Effect } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import {
  lockedUseCanonicalPayload,
  type CuaComputerUseStatus,
  type DesktopReadinessState,
  type LockedUseChallenge,
  type LockedUseEnrolledDevice,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { route } from '../http/routes.js'
import { RuntimeServices } from '../runtime-services.js'
import { ComputerUseBroker } from './computer-use-broker.js'
import {
  LockedUseProvider,
  type LockedUseHostRequest,
  type LockedUseHostSnapshot,
} from './locked-use-provider.js'

const OWNER_TOKEN = 'locked-cua-integration-owner-token-at-least-32-chars'

function makeSimulatedMacTransport() {
  let grant: LockedUseHostSnapshot['grant'] = {
    state: 'none',
    grantId: null,
    expiresAt: null,
    message: null,
  }
  const snapshot = (): LockedUseHostSnapshot => ({
    supported: true,
    pluginInstalled: true,
    brokerRunning: true,
    inputMonitoringGranted: true,
    accessibilityGranted: true,
    screenLockImmediate: true,
    version: '1.0.0',
    error: null,
    grant: { ...grant },
  })
  return {
    snapshot,
    async transport(request: LockedUseHostRequest): Promise<LockedUseHostSnapshot> {
      if (request.action === 'prepare') {
        grant = {
          state: 'prepared',
          grantId: request.body.grantId,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          message: null,
        }
      } else if (request.action === 'activate') {
        grant = {
          state: 'active',
          grantId: request.body.grantId,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          message: null,
        }
      } else if (request.action === 'revoke') {
        grant = { state: 'none', grantId: null, expiresAt: null, message: null }
      }
      return snapshot()
    },
  }
}

describe('Locked-device Cua runtime HTTP integration', () => {
  it('publishes capabilities, preserves legacy command saves, and enforces loopback broker auth', async () => {
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: OWNER_TOKEN,
      port: 0,
    })
    const baseUrl = `http://127.0.0.1:${runtime.port}`
    const headers = {
      authorization: `Bearer ${OWNER_TOKEN}`,
      'content-type': 'application/json',
    }
    try {
      const snapRes = await fetch(`${baseUrl}/api/snapshot`, { headers })
      expect(snapRes.status).toBe(200)
      const snapshot = (await snapRes.json()) as {
        cuaLockAwarenessSupported?: boolean
        cuaDisplaySleepGuardSupported?: boolean
        cuaUnlockRecoverySupported?: boolean
        cuaPrivateDesktopSupported?: boolean
        cuaLockedUseSupported?: boolean
        cuaLockedUseSetupSupported?: boolean
        crossMachineUnlockSupported?: boolean
        directDeviceHostsSupported?: boolean
        deviceHubControlsV2Supported?: boolean
        desktopLockSummary?: { platform: string; state: string }
      }
      expect(snapshot.cuaLockAwarenessSupported).toBe(true)
      expect(snapshot.cuaDisplaySleepGuardSupported).toBe(true)
      expect(snapshot.cuaUnlockRecoverySupported).toBe(true)
      expect(snapshot.crossMachineUnlockSupported).toBe(true)
      expect(snapshot.directDeviceHostsSupported).toBe(true)
      expect(snapshot.deviceHubControlsV2Supported).toBe(true)
      expect(snapshot.desktopLockSummary?.platform).toBe(process.platform)
      expect(snapshot.cuaPrivateDesktopSupported).toBe(
        process.platform === 'linux' ? true : undefined,
      )
      expect(snapshot.cuaLockedUseSupported).toBe(process.platform === 'darwin' ? true : undefined)
      expect(snapshot.cuaLockedUseSetupSupported).toBe(
        process.platform === 'darwin' ? true : undefined,
      )

      const cuRes = await fetch(`${baseUrl}/api/commands/cua/computer-use`, {
        method: 'POST',
        headers,
        body: '{}',
      })
      expect(cuRes.status).toBe(200)
      const computerUse = (await cuRes.json()) as CuaComputerUseStatus
      expect(computerUse.readiness.platform).toBe(process.platform)
      expect(computerUse.lockedUse.authModel).toBe('device-signed')

      // Enable new settings and verify legacy clients omitting them preserve values cleanly.
      const readRes = await fetch(`${baseUrl}/api/commands/read`, {
        method: 'POST',
        headers,
        body: '{}',
      })
      const initial = (await readRes.json()) as { settings: Record<string, unknown> }
      const updatedRes = await fetch(`${baseUrl}/api/commands/save`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          before: initial.settings,
          after: {
            ...initial.settings,
            cuaEnabled: true,
            cuaPreventDisplaySleep: true,
            cuaPrivateDesktop: process.platform === 'linux',
          },
        }),
      })
      expect(updatedRes.status).toBe(200)
      expect(runtime.services.displaySleepGuard.status().enabled).toBe(true)

      const legacyBefore: Record<string, unknown> = { ...initial.settings, cuaEnabled: true }
      delete legacyBefore.cuaPreventDisplaySleep
      delete legacyBefore.cuaPrivateDesktop
      delete legacyBefore.cuaLockedUseEnabled
      const legacyAfter = { ...legacyBefore, shell: '/bin/sh' }
      const legacySave = await fetch(`${baseUrl}/api/commands/save`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ before: legacyBefore, after: legacyAfter }),
      })
      expect(legacySave.status).toBe(200)
      const legacySaved = (await legacySave.json()) as {
        settings: {
          shell: string
          cuaPreventDisplaySleep: boolean
          cuaPrivateDesktop: boolean
        }
      }
      expect(legacySaved.settings.shell).toBe('/bin/sh')
      expect(legacySaved.settings.cuaPreventDisplaySleep).toBe(true)
      expect(legacySaved.settings.cuaPrivateDesktop).toBe(process.platform === 'linux')

      // Loopback broker endpoint rejects missing/invalid turn tokens and non-loopback sockets.
      const unauthBroker = await fetch(`${baseUrl}/api/commands/cua/broker`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'release' }),
      })
      expect(unauthBroker.status).toBe(401)

      const badTokenBroker = await fetch(`${baseUrl}/api/commands/cua/broker`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer invalid-turn-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'release' }),
      })
      expect(badTokenBroker.status).toBe(401)

      const remoteRequest = Object.assign(Readable.from([JSON.stringify({ action: 'release' })]), {
        method: 'POST',
        url: '/api/commands/cua/broker',
        headers: {
          authorization: 'Bearer some-token',
          'content-type': 'application/json',
        },
        socket: { remoteAddress: '192.168.1.42' },
      }) as unknown as IncomingMessage
      await expect(
        Effect.runPromise(
          route(remoteRequest, new URL('http://127.0.0.1/api/commands/cua/broker')).pipe(
            Effect.provideService(RuntimeServices, runtime.services),
          ),
        ),
      ).rejects.toMatchObject({ status: 403 })

      // Valid loopback turn token rotates on acquire and blocks replay of old token.
      const owner = { taskId: 'task-broker-1', turnId: 'turn-broker-1', source: 'dovo_cua' }
      runtime.services.computerUseBroker.registerTurn(owner)
      const firstToken = runtime.services.computerUseBroker.mintTurnToken(owner)
      const acquireRes = await fetch(`${baseUrl}/api/commands/cua/broker`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${firstToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'acquire', operation: 'observe', purpose: 'test' }),
      })
      expect(acquireRes.status).toBe(200)
      const acquireBody = (await acquireRes.json()) as { kind: string; token?: string }
      expect(acquireBody.token).toBeTruthy()
      expect(acquireBody.token).not.toBe(firstToken)

      // Replaying the consumed token fails with 401.
      const replayRes = await fetch(`${baseUrl}/api/commands/cua/broker`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${firstToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'release' }),
      })
      expect(replayRes.status).toBe(401)

      // Releasing with the rotated token succeeds.
      const releaseRes = await fetch(`${baseUrl}/api/commands/cua/broker`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${acquireBody.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'release' }),
      })
      expect(releaseRes.status).toBe(200)
      expect(await releaseRes.json()).toEqual({ kind: 'released' })

      // Agent-marked clients are rejected on paired-human locked-use endpoints.
      const agentEnroll = await fetch(`${baseUrl}/api/commands/cua/locked-use/enroll`, {
        method: 'POST',
        headers: { ...headers, 'x-dovo-agent-access': '1' },
        body: JSON.stringify({
          algorithm: 'ed25519',
          publicKey: Buffer.alloc(32, 1).toString('base64'),
        }),
      })
      expect(agentEnroll.status).toBe(403)

      const agentSetup = await fetch(`${baseUrl}/api/commands/cua/action`, {
        method: 'POST',
        headers: { ...headers, 'x-dovo-agent-access': '1' },
        body: JSON.stringify({ path: '', action: 'locked-use-status' }),
      })
      expect(agentSetup.status).toBe(403)
    } finally {
      await runtime.close()
    }
  }, 30_000)

  it('completes the device-signed Ed25519 HTTP flow and revokes enrolled device on device revoke', async () => {
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: OWNER_TOKEN,
      port: 0,
    })
    const baseUrl = `http://127.0.0.1:${runtime.port}`
    const ownerHeaders = {
      authorization: `Bearer ${OWNER_TOKEN}`,
      'content-type': 'application/json',
    }
    try {
      // Pair a second human device so we exercise real paired-device identity + revocation.
      const phoneToken = 'paired-phone-token-for-locked-cua-integration-test-32'
      const pairedId = runtime.services.devices.add('Dominic iPhone', phoneToken)
      const phoneHeaders = {
        authorization: `Bearer ${phoneToken}`,
        'content-type': 'application/json',
      }

      // Inject a deterministic macOS locked-use provider backed by our simulated Mac host.
      let desktopState: DesktopReadinessState = 'ready'
      let storedDevices: LockedUseEnrolledDevice[] = []
      const host = makeSimulatedMacTransport()
      const provider = new LockedUseProvider({
        runtimeId: runtime.services.runtimeId,
        platform: 'darwin',
        enabled: true,
        readiness: async () => ({ platform: 'darwin', state: desktopState }),
        transport: host.transport,
        loadDevices: () => storedDevices,
        saveDevices: (next) => {
          storedDevices = next
        },
        onChange: () => runtime.services.store.bumpRevision(),
      })
      const broker = new ComputerUseBroker({
        settings: () => runtime.services.commands.get(),
        readiness: async () => ({ platform: 'darwin', state: desktopState }),
        displaySleep: runtime.services.displaySleepGuard,
        privateDesktop: runtime.services.privateDesktop,
        lockedUseProvider: provider,
        recovery: () => ({ remoteDesktopEnabled: true, remoteUnlockSupported: true }),
        onReleaseAgentViewer: async () => false,
        changed: () => runtime.services.store.bumpRevision(),
        proxyUrl: `http://127.0.0.1:${runtime.port}/api/commands/cua/broker`,
      })
      runtime.services.lockedUseProvider = provider
      runtime.services.computerUseBroker = broker

      runtime.services.commands.save({
        ...runtime.services.commands.get(),
        cuaEnabled: true,
        cuaLockedUseEnabled: true,
      })

      const { publicKey, privateKey } = generateKeyPairSync('ed25519')
      const spkiBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')

      // Enroll paired phone while Mac is unlocked.
      const enrollRes = await fetch(`${baseUrl}/api/commands/cua/locked-use/enroll`, {
        method: 'POST',
        headers: phoneHeaders,
        body: JSON.stringify({ algorithm: 'ed25519', publicKey: spkiBase64 }),
      })
      expect(enrollRes.status).toBe(200)
      expect(storedDevices).toHaveLength(1)
      expect(storedDevices[0]?.deviceId).toBe(pairedId)

      // Lock the simulated Mac; enrolling while locked must fail with 409.
      desktopState = 'locked'
      const lockedEnroll = await fetch(`${baseUrl}/api/commands/cua/locked-use/enroll`, {
        method: 'POST',
        headers: phoneHeaders,
        body: JSON.stringify({ algorithm: 'ed25519', publicKey: spkiBase64 }),
      })
      expect(lockedEnroll.status).toBe(409)

      // Agent turn tries to acquire while locked -> broker creates a single-use challenge.
      const turnOwner = { taskId: 'task-mac-1', turnId: 'turn-mac-1', source: 'dovo_cua' }
      broker.registerTurn(turnOwner)
      const acq = await broker.acquire({
        ...turnOwner,
        operation: 'input',
        purpose: 'Click Submit',
      })
      expect(acq.kind).toBe('locked')
      if (acq.kind !== 'locked' || acq.recovery !== 'device-signed') {
        throw new Error(`Expected locked device-signed acquisition, got ${acq.kind}`)
      }
      const challenge: LockedUseChallenge = acq.challenge

      // Snapshot exposes the pending challenge and waiting task status.
      const snapRes = await fetch(`${baseUrl}/api/snapshot`, { headers: phoneHeaders })
      const snap = (await snapRes.json()) as {
        lockedUseChallenges?: LockedUseChallenge[]
        computerUseTasks?: Array<{ taskId: string; state: string }>
      }
      expect(snap.lockedUseChallenges?.some((c) => c.challengeId === challenge.challengeId)).toBe(
        true,
      )
      expect(
        snap.computerUseTasks?.some(
          (t) => t.taskId === 'task-mac-1' && t.state === 'waiting_for_approval',
        ),
      ).toBe(true)

      // Bad signature is rejected with 403.
      const badApprove = await fetch(`${baseUrl}/api/commands/cua/locked-use/approve`, {
        method: 'POST',
        headers: phoneHeaders,
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          signature: Buffer.alloc(64, 7).toString('base64'),
        }),
      })
      expect(badApprove.status).toBe(403)

      // Valid Ed25519 signature over lockedUseCanonicalPayload activates the grant.
      const signature = sign(
        null,
        Buffer.from(lockedUseCanonicalPayload(challenge), 'utf8'),
        privateKey,
      ).toString('base64')
      const okApprove = await fetch(`${baseUrl}/api/commands/cua/locked-use/approve`, {
        method: 'POST',
        headers: phoneHeaders,
        body: JSON.stringify({ challengeId: challenge.challengeId, signature }),
      })
      expect(okApprove.status).toBe(200)
      expect(provider.isGrantActive({ turnId: 'turn-mac-1', scope: 'input' })).toBe(true)

      // Even if OS reports ready during an active grant, Remote Desktop stays locked.
      desktopState = 'ready'
      expect(await broker.isLockedForRemoteDesktop()).toBe(true)

      // Non-owner cannot unenroll a different device.
      const crossUnenroll = await fetch(`${baseUrl}/api/commands/cua/locked-use/unenroll`, {
        method: 'POST',
        headers: phoneHeaders,
        body: JSON.stringify({ deviceId: 'owner' }),
      })
      expect(crossUnenroll.status).toBe(403)

      // Revoking the paired phone unenrolls its key and revokes its active grant.
      const revokeDevice = await fetch(`${baseUrl}/api/devices/revoke`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ id: pairedId }),
      })
      expect(revokeDevice.status).toBe(200)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(storedDevices).toHaveLength(0)
      expect(provider.isGrantActive()).toBe(false)
    } finally {
      await runtime.close()
    }
  }, 20_000)

  it.skipIf(process.platform !== 'linux')(
    'starts and stops a real Linux Xvfb private desktop when available on the host',
    async () => {
      const runtime = await startRuntime({
        databasePath: ':memory:',
        ownerToken: OWNER_TOKEN,
        port: 0,
      })
      try {
        const detected = runtime.services.privateDesktop.detect()
        if (!detected.available) return
        await runtime.services.privateDesktop.setEnabled(true)
        const started = await runtime.services.privateDesktop.ensureStarted()
        expect(started.running).toBe(true)
        expect(started.display).toMatch(/^:\d+$/)

        runtime.services.commands.save({
          ...runtime.services.commands.get(),
          cuaEnabled: true,
          cuaPrivateDesktop: true,
        })
        const status = await runtime.services.computerUseBroker.inspect()
        expect(status.readiness.target).toBe('private-desktop')
        expect(status.readiness.state).toBe('ready')
        expect(status.privateDesktop.running).toBe(true)

        await runtime.services.privateDesktop.stop()
        expect(runtime.services.privateDesktop.status().running).toBe(false)
      } finally {
        await runtime.close()
      }
    },
    20_000,
  )
})
