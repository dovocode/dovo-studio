import { createPublicKey, verify } from 'node:crypto'
import { describe, expect, it } from 'vite-plus/test'
import { decode } from '../shared/schema.js'
import {
  commandsSchema,
  cuaActionDisabled,
  cuaCheckResponse,
  type CuaCheck,
} from '../shared/commands.js'
import { remoteDesktopSessionSchema } from './remote-desktop.js'
import { deviceHostSchema, deviceHostTransport } from './previews/device-hosts.js'
import {
  computerUseTaskStatusSchema,
  desktopLockSummarySchema,
  generateLockedUseKeyPair,
  lockedUseApproveRequestSchema,
  lockedUseCanonicalPayload,
  lockedUseChallengeSchema,
  lockedUseCreateChallengeRequestSchema,
  lockedUseEnrollRequestSchema,
  lockedUsePublicKeyFromSecret,
  signLockedUseChallenge,
} from './locked-use.js'

describe('locked-use protocol contracts', () => {
  it('decodes legacy command settings with locked-device options defaulting to false', () => {
    const decoded = decode(commandsSchema, { cuaEnabled: true })
    expect(decoded.cuaEnabled).toBe(true)
    expect(decoded.cuaPreventDisplaySleep).toBe(false)
    expect(decoded.cuaPrivateDesktop).toBe(false)
    expect(decoded.cuaLockedUseEnabled).toBe(false)
  })

  it('decodes legacy CuaCheck and RemoteDesktopSession payloads without new optional fields', () => {
    const legacyCheck = decode(cuaCheckResponse, {
      path: '/usr/local/bin/cua-driver',
      available: true,
      version: 'cua-driver 0.87.0',
      detail: 'ok',
      daemon: null,
      permissions: null,
      platform: 'darwin',
    })
    expect(legacyCheck.computerUse).toBeNull()

    const legacySession = decode(remoteDesktopSessionSchema, {
      id: '11111111-1111-4111-8111-111111111111',
      viewer: 'Dominic iPhone',
      control: false,
      locked: true,
      unlockSupported: true,
    })
    expect(legacySession.controlOwner).toBeUndefined()
    expect(legacySession.agentWaitingForUnlock).toBeUndefined()
    expect(legacySession.lockedUseActive).toBeUndefined()
  })

  it('builds deterministic canonical signing payloads for device-signed unlock challenges', () => {
    const challenge = decode(lockedUseChallengeSchema, {
      challengeId: 'ch-123',
      nonce: '0123456789abcdef0123456789abcdef',
      runtimeId: 'rt-mac-studio',
      taskId: 'task-1',
      turnId: 'turn-2',
      purpose: 'Continue browser checkout check',
      scope: 'input',
      createdAt: '2026-12-27T11:00:00.000Z',
      expiresAt: '2026-12-27T11:05:00.000Z',
    })
    expect(lockedUseCanonicalPayload(challenge)).toBe(
      [
        'dovo-locked-use-v1',
        'rt-mac-studio',
        'ch-123',
        '0123456789abcdef0123456789abcdef',
        'task-1',
        'turn-2',
        'input',
        '2026-12-27T11:05:00.000Z',
      ].join('\n'),
    )
  })

  it('gates locked-use actions accurately based on CuaCheck status', () => {
    const baseCheck: CuaCheck = decode(cuaCheckResponse, {
      path: '/usr/local/bin/cua-driver',
      available: true,
      version: 'cua-driver 0.87.0',
      detail: 'ok',
      daemon: null,
      permissions: null,
      platform: 'darwin',
      computerUse: {
        readiness: { platform: 'darwin', state: 'locked', target: 'physical' },
        displaySleep: { supported: true, enabled: false, active: false },
        privateDesktop: { supported: false, available: false, enabled: false, running: false },
        recovery: { remoteUnlockSupported: true, remoteDesktopEnabled: true },
        lockedUse: {
          provider: 'macos',
          authModel: 'device-signed',
          state: 'not_installed',
          enabled: false,
          pluginInstalled: false,
          brokerRunning: false,
          enrolledDevices: [],
          grant: { state: 'none' },
        },
      },
    })
    expect(cuaActionDisabled('locked-use-install', baseCheck)).toBe(false)
    expect(cuaActionDisabled('locked-use-uninstall', baseCheck)).toBe(true)
    expect(cuaActionDisabled('locked-use-revoke', baseCheck)).toBe(true)

    const activeCheck: CuaCheck = {
      ...baseCheck,
      computerUse: {
        ...baseCheck.computerUse!,
        lockedUse: {
          ...baseCheck.computerUse!.lockedUse,
          state: 'ready',
          enabled: true,
          pluginInstalled: true,
          brokerRunning: true,
          grant: {
            state: 'active',
            grantId: 'grant-1',
            taskId: 'task-1',
            deviceId: 'iphone-1',
            expiresAt: '2026-12-27T11:10:00.000Z',
          },
        },
      },
    }
    expect(cuaActionDisabled('locked-use-install', activeCheck)).toBe(true)
    expect(cuaActionDisabled('locked-use-uninstall', activeCheck)).toBe(false)
    expect(cuaActionDisabled('locked-use-revoke', activeCheck)).toBe(false)
  })

  it('validates enrollment, approval, and task waiting schemas', () => {
    const enroll = decode(lockedUseEnrollRequestSchema, {
      publicKey: 'MCowBQYDK2VwAyEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
      algorithm: 'ed25519',
      deviceName: 'iPhone van Dominic',
    })
    expect(enroll.algorithm).toBe('ed25519')

    const approve = decode(lockedUseApproveRequestSchema, {
      challengeId: 'ch-123',
      signature:
        'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    })
    expect(approve.challengeId).toBe('ch-123')

    const status = decode(computerUseTaskStatusSchema, {
      taskId: 'task-1',
      state: 'waiting_for_approval',
      recovery: 'device-signed',
      updatedAt: 1700000000000,
    })
    expect(status.recovery).toBe('device-signed')

    const manualChallenge = decode(lockedUseCreateChallengeRequestSchema, {
      purpose: 'Unlock Mac mini from Linux desktop',
      scope: 'input',
    })
    expect(manualChallenge.scope).toBe('input')

    const summary = decode(desktopLockSummarySchema, {
      platform: 'darwin',
      state: 'locked',
      remoteUnlockSupported: true,
      remoteDesktopEnabled: true,
      lockedUseEnabled: true,
      lockedUseState: 'ready',
      lockedUseGrantState: 'none',
      enrolledDeviceIds: ['phone-1'],
      checkedAt: 1700000000000,
    })
    expect(summary.state).toBe('locked')
  })

  it('generates portable Ed25519 keys and signatures accepted by Node crypto verifiers', () => {
    const pair = generateLockedUseKeyPair()
    expect(lockedUsePublicKeyFromSecret(pair.secretKey)).toBe(pair.publicKey)
    const challenge = decode(lockedUseChallengeSchema, {
      challengeId: 'ch-portable',
      nonce: 'fedcba9876543210fedcba9876543210',
      runtimeId: 'rt-mac-mini',
      taskId: 'manual-unlock',
      turnId: 'manual:1',
      purpose: 'Manual remote unlock',
      scope: 'input',
      createdAt: '2026-12-30T10:00:00.000Z',
      expiresAt: '2026-12-30T10:05:00.000Z',
    })
    const signature = signLockedUseChallenge(challenge, pair.secretKey)
    const publicKey = createPublicKey({
      key: Buffer.from(pair.publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    })
    expect(
      verify(
        null,
        Buffer.from(lockedUseCanonicalPayload(challenge), 'utf8'),
        publicKey,
        Buffer.from(signature, 'base64'),
      ),
    ).toBe(true)
    expect(
      verify(
        null,
        Buffer.from(lockedUseCanonicalPayload({ ...challenge, nonce: '0000000000000000' }), 'utf8'),
        publicKey,
        Buffer.from(signature, 'base64'),
      ),
    ).toBe(false)
  })

  it('accepts direct paired device hosts without SSH fields and still requires SSH fields for SSH transport', () => {
    const direct = decode(deviceHostSchema, {
      id: 'mac-direct',
      name: 'Mac mini',
      transport: 'direct',
      runtimeAddress: 'http://100.64.0.10:3000',
      token: 'paired-token',
      agentAccess: true,
    })
    expect(deviceHostTransport(direct)).toBe('direct')
    expect(direct.sshHost).toBeUndefined()
    expect(direct.sshUser).toBeUndefined()

    expect(() =>
      decode(deviceHostSchema, {
        id: 'mac-ssh-missing',
        name: 'Mac mini',
        transport: 'ssh',
        runtimeAddress: 'http://127.0.0.1:3000',
        agentAccess: false,
      }),
    ).toThrow(/sshHost|SSH/)
  })
})
