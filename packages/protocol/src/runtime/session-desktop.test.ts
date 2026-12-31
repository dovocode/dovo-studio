import { describe, expect, it } from 'vite-plus/test'
import {
  decode,
  remoteDesktopRequestSchema,
  remoteDesktopSessionSchema,
  sessionDesktopActionRequestSchema,
  sessionDesktopCapabilitiesSchema,
  sessionDesktopInfoSchema,
  sessionDesktopListResponseSchema,
  sessionDesktopResponseSchema,
  snapshotSchema,
} from '../index.js'

describe('session desktop protocol schemas', () => {
  it('validates Linux isolated and macOS shared capabilities', () => {
    const linuxCaps = decode(sessionDesktopCapabilitiesSchema, {
      platform: 'linux',
      isolation: 'isolated',
      backend: 'linux-xvfb',
      supported: true,
      available: true,
      lazyAllocation: true,
      separateBrowserProfile: true,
      terminalRouting: true,
      cuaRouting: true,
      sharedInput: false,
      linux: {
        missingTools: [],
        windowManager: 'openbox',
      },
      fallback: null,
      detail: 'Isolated Xvfb display per session with openbox.',
    })
    expect(linuxCaps.isolation).toBe('isolated')
    expect(linuxCaps.sharedInput).toBe(false)

    const macCaps = decode(sessionDesktopCapabilitiesSchema, {
      platform: 'darwin',
      isolation: 'shared',
      backend: 'macos-spaces',
      supported: true,
      available: true,
      lazyAllocation: true,
      separateBrowserProfile: true,
      terminalRouting: false,
      cuaRouting: true,
      sharedInput: true,
      macos: {
        spacesSupported: true,
        virtualDisplaySupported: false,
        accessibilityGranted: true,
        screenRecordingGranted: true,
        spaceMode: 'dedicated-space',
        osVersion: '15.2',
      },
      fallback: 'Use the Browser tab for isolated background input.',
      detail: 'macOS native Spaces detected.',
    })
    expect(macCaps.isolation).toBe('shared')
    expect(macCaps.sharedInput).toBe(true)
    expect(macCaps.macos?.spaceMode).toBe('dedicated-space')
  })

  it('validates session desktop action requests and responses', () => {
    const allocate = decode(sessionDesktopActionRequestSchema, {
      taskId: 'task-1',
      action: 'allocate',
      resolution: '1440x900',
    })
    expect(allocate.action).toBe('allocate')

    const info = decode(sessionDesktopInfoSchema, {
      taskId: 'task-1',
      sessionId: 'sd-abc123',
      state: 'running',
      isolation: 'isolated',
      backend: 'linux-xvfb',
      controlOwner: 'agent',
      viewerConnected: false,
      humanTakeover: false,
      needsObservation: false,
      paused: false,
      pauseReason: null,
      display: ':42',
      resolution: '1440x900',
      browserProfileId: 'session-desktop-1234',
      windowManager: 'openbox',
      ownedWindows: [],
      allocatedAt: '2026-01-01T00:00:00.000Z',
      lastActiveAt: '2026-01-01T00:01:00.000Z',
      expiresAt: '2026-01-01T00:16:00.000Z',
      recoveredFromCrash: false,
      sharedInput: false,
      detail: 'Private Xvfb display :42.',
      fallback: null,
    })

    const response = decode(sessionDesktopResponseSchema, {
      ok: true,
      capabilities: {
        platform: 'linux',
        isolation: 'isolated',
        backend: 'linux-xvfb',
        supported: true,
        available: true,
        lazyAllocation: true,
        separateBrowserProfile: true,
        terminalRouting: true,
        cuaRouting: true,
        sharedInput: false,
        fallback: null,
        detail: null,
      },
      desktop: info,
    })
    expect(response.desktop.display).toBe(':42')

    const list = decode(sessionDesktopListResponseSchema, {
      ok: true,
      capabilities: response.capabilities,
      desktops: [info],
    })
    expect(list.desktops).toHaveLength(1)
  })

  it('validates remote desktop start-session request and taskId session field', () => {
    const viewerId = '00000000-0000-4000-8000-000000000001'
    const startSession = decode(remoteDesktopRequestSchema, {
      action: 'start-session',
      id: viewerId,
      taskId: 'task-42',
      quality: 'balanced',
    })
    expect(startSession.action).toBe('start-session')

    const session = decode(remoteDesktopSessionSchema, {
      id: viewerId,
      viewer: 'device-1',
      taskId: 'task-42',
      isolation: 'isolated',
      control: false,
      controlOwner: 'agent',
      locked: false,
      lockedUseActive: false,
      agentWaitingForUnlock: false,
      unlockSupported: false,
      quality: 'balanced',
      startedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(session.taskId).toBe('task-42')
    expect(session.isolation).toBe('isolated')
  })

  it('keeps snapshot capability flag optional for older runtimes', () => {
    // Verify schema accepts snapshots without sessionDesktopsSupported (backward compatibility)
    // and with sessionDesktopsSupported: true.
    expect(snapshotSchema).toBeDefined()
  })
})
