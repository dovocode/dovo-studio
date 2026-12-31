import { describe, expect, it } from 'vite-plus/test'
import {
  detectMacOsSessionDesktopCapabilities,
  MacOsDesktopCoordinator,
  parseHidIdleTimeMs,
  parseMacOsDisplaysJson,
  type MacOsFocusState,
  type MacOsPermissionState,
  type MacOsSessionState,
  type MacOsSystemProbe,
} from './session-desktop-macos.js'

function createMockProbe(overrides: Partial<MacOsSystemProbe> = {}): MacOsSystemProbe {
  return {
    osVersion: async () => '15.2',
    permissions: async (): Promise<MacOsPermissionState> => ({
      accessibilityGranted: true,
      screenRecordingGranted: true,
    }),
    displays: async () => [
      { id: '1', name: 'Built-in Retina Display', isVirtual: false, isMain: true },
    ],
    spacesEnabled: async () => true,
    hidIdleMs: async () => 10_000,
    focusState: async (): Promise<MacOsFocusState> => ({
      frontmostPid: 4242,
      frontmostApp: 'Google Chrome',
      frontmostWindowTitle: 'Dovo Session',
      frontmostWindowId: 101,
      activeSpaceId: 'space-2',
    }),
    listWindows: async () => [
      {
        pid: 4242,
        windowId: 101,
        app: 'Google Chrome',
        title: 'Dovo Session',
        spaceId: 'space-2',
        ownedBySession: true,
      },
    ],
    ...overrides,
  }
}

function createState(taskId = 'task-1'): MacOsSessionState {
  return {
    taskId,
    sessionId: `sd-${taskId}`,
    ownedWindows: [
      {
        pid: 4242,
        windowId: 101,
        app: 'Google Chrome',
        title: 'Dovo Session',
        spaceId: 'space-2',
        ownedBySession: true,
      },
    ],
    expectedSpaceId: 'space-2',
    paused: false,
    pauseReason: null,
    needsObservation: false,
    lastAgentInputAt: 0,
  }
}

describe('macOS session desktop backend and shared-input coordinator', () => {
  it('parses ioreg HIDIdleTime and system_profiler displays JSON', () => {
    expect(parseHidIdleTimeMs('  "HIDIdleTime" = 3500000000\n')).toBe(3500)
    expect(parseHidIdleTimeMs('no idle time here')).toBeNull()

    const displays = parseMacOsDisplaysJson(
      JSON.stringify({
        SPDisplaysDataType: [
          {
            spdisplays_ndrvs: [
              {
                _name: 'Built-in Liquid Retina XDR',
                _spdisplays_displayID: '1',
                spdisplays_main: 'spdisplays_yes',
              },
              {
                _name: 'BetterDisplay Virtual Screen',
                _spdisplays_displayID: '2',
                spdisplays_connection_type: 'spdisplays_virtual',
              },
            ],
          },
        ],
      }),
    )
    expect(displays).toHaveLength(2)
    expect(displays[0]?.isMain).toBe(true)
    expect(displays[0]?.isVirtual).toBe(false)
    expect(displays[1]?.isVirtual).toBe(true)
  })

  it('detects macOS Spaces and virtual display capabilities honestly as shared input', async () => {
    const spacesCaps = await detectMacOsSessionDesktopCapabilities(createMockProbe())
    expect(spacesCaps.isolation).toBe('shared')
    expect(spacesCaps.backend).toBe('macos-spaces')
    expect(spacesCaps.available).toBe(true)
    expect(spacesCaps.sharedInput).toBe(true)
    expect(spacesCaps.macos?.spacesSupported).toBe(true)
    expect(spacesCaps.macos?.virtualDisplaySupported).toBe(false)

    const virtualCaps = await detectMacOsSessionDesktopCapabilities(
      createMockProbe({
        displays: async () => [
          { id: '1', name: 'Built-in', isVirtual: false, isMain: true },
          { id: '2', name: 'Virtual Display', isVirtual: true, isMain: false },
        ],
      }),
    )
    expect(virtualCaps.isolation).toBe('shared')
    expect(virtualCaps.backend).toBe('macos-virtual-display')
    expect(virtualCaps.macos?.virtualDisplaySupported).toBe(true)
  })

  it('falls back safely to unavailable when Accessibility or Screen Recording permissions are denied', async () => {
    const caps = await detectMacOsSessionDesktopCapabilities(
      createMockProbe({
        permissions: async () => ({
          accessibilityGranted: false,
          screenRecordingGranted: true,
        }),
      }),
    )
    expect(caps.isolation).toBe('unavailable')
    expect(caps.backend).toBe('none')
    expect(caps.available).toBe(false)
    expect(caps.detail).toContain('Accessibility')
    expect(caps.fallback).toContain('Browser tab')
  })

  it('reuses still-open session-owned windows across reconnects and drops closed ones', async () => {
    const probe = createMockProbe({
      listWindows: async () => [
        {
          pid: 4242,
          windowId: 101,
          app: 'Google Chrome',
          title: 'Dovo Session - Updated Tab',
          spaceId: 'space-2',
          ownedBySession: false,
        },
      ],
    })
    const coordinator = new MacOsDesktopCoordinator(probe)
    const state = createState()
    state.ownedWindows.push({
      pid: 9999,
      windowId: 202,
      app: 'Terminal',
      title: 'Closed Window',
      spaceId: 'space-2',
      ownedBySession: true,
    })

    const retained = await coordinator.refreshOwnedWindows(state)
    expect(retained).toHaveLength(1)
    expect(retained[0]?.windowId).toBe(101)
    expect(retained[0]?.title).toBe('Dovo Session - Updated Tab')
    expect(retained[0]?.ownedBySession).toBe(true)
  })

  it('serializes input across two concurrent macOS sessions without interleaving', async () => {
    let activeApp = 'Google Chrome'
    let activePid = 4242
    let activeWindowId = 101

    const probe = createMockProbe({
      focusState: async () => ({
        frontmostPid: activePid,
        frontmostApp: activeApp,
        frontmostWindowTitle: 'Window',
        frontmostWindowId: activeWindowId,
        activeSpaceId: 'space-2',
      }),
    })
    const coordinator = new MacOsDesktopCoordinator(probe)
    const stateA = createState('task-a')
    const stateB = createState('task-b')
    stateB.ownedWindows = [
      {
        pid: 5353,
        windowId: 202,
        app: 'Firefox',
        title: 'Window',
        spaceId: 'space-2',
        ownedBySession: true,
      },
    ]

    const timeline: string[] = []
    const first = coordinator.runSerializedInput(stateA, async () => {
      timeline.push('a:start')
      await new Promise((r) => setTimeout(r, 30))
      timeline.push('a:end')
      // Switch focus to B after A completes so B's guard succeeds when its turn starts.
      activePid = 5353
      activeApp = 'Firefox'
      activeWindowId = 202
      return 'A'
    })
    const second = coordinator.runSerializedInput(stateB, async () => {
      timeline.push('b:start')
      await new Promise((r) => setTimeout(r, 10))
      timeline.push('b:end')
      return 'B'
    })

    const [resA, resB] = await Promise.all([first, second])
    expect(resA.ok).toBe(true)
    expect(resB.ok).toBe(true)
    expect(timeline).toEqual(['a:start', 'a:end', 'b:start', 'b:end'])
  })

  it('blocks input and pauses on local user HID activity', async () => {
    const coordinator = new MacOsDesktopCoordinator(
      createMockProbe({ hidIdleMs: async () => 400 }),
      { userActivityThresholdMs: 2_500 },
    )
    const state = createState()
    let dispatched = false
    const result = await coordinator.runSerializedInput(state, async () => {
      dispatched = true
      return 'sent'
    })
    expect(dispatched).toBe(false)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.guard.pauseReason).toBe('user-activity')
    expect(state.paused).toBe(true)
    expect(state.pauseReason).toBe('user-activity')
    expect(state.needsObservation).toBe(true)
  })

  it('blocks input and pauses on focus loss to a non-owned window (never typing into another window)', async () => {
    const coordinator = new MacOsDesktopCoordinator(
      createMockProbe({
        focusState: async () => ({
          frontmostPid: 7777,
          frontmostApp: 'Slack',
          frontmostWindowTitle: '#general',
          frontmostWindowId: 999,
          activeSpaceId: 'space-2',
        }),
      }),
    )
    const state = createState()
    let typed = false
    const result = await coordinator.runSerializedInput(state, async () => {
      typed = true
      return 'typed'
    })
    expect(typed).toBe(false)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.guard.pauseReason).toBe('focus-loss')
      expect(result.guard.detail).toContain('Slack')
    }
    expect(state.paused).toBe(true)
    expect(state.pauseReason).toBe('focus-loss')
  })

  it('blocks input and pauses when the active macOS Space changes without switching Space', async () => {
    const coordinator = new MacOsDesktopCoordinator(
      createMockProbe({
        focusState: async () => ({
          frontmostPid: 4242,
          frontmostApp: 'Google Chrome',
          frontmostWindowTitle: 'Dovo Session',
          frontmostWindowId: 101,
          activeSpaceId: 'space-1',
        }),
      }),
    )
    const state = createState()
    const result = await coordinator.runSerializedInput(state, async () => 'typed')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.guard.pauseReason).toBe('space-changed')
      expect(result.guard.detail).toContain('never silently switches')
    }
    expect(state.paused).toBe(true)
    expect(state.pauseReason).toBe('space-changed')
  })

  it('blocks input and pauses on target mismatch even within owned windows', async () => {
    const coordinator = new MacOsDesktopCoordinator(createMockProbe())
    const state = createState()
    const result = await coordinator.runSerializedInput(state, async () => 'typed', {
      app: 'Safari',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.guard.pauseReason).toBe('target-mismatch')
    expect(state.paused).toBe(true)
    expect(state.pauseReason).toBe('target-mismatch')
  })
})
