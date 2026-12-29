import { describe, expect, it } from 'vite-plus/test'
import {
  suggestedBuildTools,
  diagnoseComputerStartBlocker,
  recheckSelectedComputerBeforeSend,
  recommendEligibleComputer,
  type ComputerCandidate,
} from './computer-eligibility'

describe('eligible computer recommendation and start blockers (#30, #70)', () => {
  const idleLinux: ComputerCandidate = {
    runtimeId: 'linux-1',
    name: 'Linux Workstation',
    connected: true,
    platform: 'linux',
    hasProject: true,
    projectName: 'Dovo Mobile',
    hasWriteAccess: true,
    availableProviders: ['claude', 'codex'],
    availableTools: ['git', 'docker'],
    activeTaskCount: 0,
    activityUpdatedAtMs: 1_700_000_000_000,
  }

  const busyMac: ComputerCandidate = {
    runtimeId: 'mac-busy',
    name: 'MacBook Pro',
    connected: true,
    platform: 'macos',
    hasProject: true,
    projectName: 'Dovo Mobile',
    hasWriteAccess: true,
    availableProviders: ['claude'],
    availableTools: ['git', 'xcodebuild', 'ios-simulator'],
    activeTaskCount: 3,
    activityUpdatedAtMs: 1_700_000_000_000,
  }

  const offlineMac: ComputerCandidate = {
    runtimeId: 'mac-offline',
    name: 'Mac Studio',
    connected: false,
    platform: 'macos',
    hasProject: true,
    projectName: 'Dovo Mobile',
    hasWriteAccess: true,
    availableProviders: ['claude'],
    availableTools: ['git', 'xcodebuild', 'ios-simulator'],
    activeTaskCount: 0,
    activityUpdatedAtMs: 1_700_000_000_000,
  }

  it('recommends the busy Mac over idle Linux and offline Mac for an iOS build, then keeps draft if it disconnects (#30)', () => {
    const requirements = {
      projectName: 'Dovo Mobile',
      requireProject: true,
      requireWriteAccess: true,
      requiredProvider: 'claude',
      requiredTools: suggestedBuildTools('Build and install the iPhone app'),
      nowMs: 1_700_000_010_000,
    }

    const result = recommendEligibleComputer([idleLinux, busyMac, offlineMac], requirements)
    expect(result.recommended?.runtimeId).toBe('mac-busy')
    expect(result.reason).toContain('MacBook Pro')
    expect(result.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ runtimeId: 'linux-1', reason: 'missing-tool:ios' }),
        expect.objectContaining({ runtimeId: 'mac-offline', reason: 'offline' }),
      ]),
    )

    // Before sending, if the busy Mac disconnects, keep the draft and ask again (never silently send to Linux).
    const recheck = recheckSelectedComputerBeforeSend(
      'mac-busy',
      [idleLinux, { ...busyMac, connected: false }, offlineMac],
      requirements,
    )
    expect(recheck.ok).toBe(false)
    if (recheck.ok) throw new Error('Unexpected result')
    expect(recheck.keepDraft).toBe(true)
    expect(recheck.askAgain).toBe(true)
    expect(recheck.diagnosis.kind).toBe('offline')
    expect(recheck.diagnosis.message).toContain('MacBook Pro')
  })

  it('does not infer an Xcode installation from a computer name or a Mac alone', () => {
    const tools = suggestedBuildTools('Compile the iOS app')
    expect(tools).toEqual(['ios', 'xcodebuild'])
    expect(suggestedBuildTools('Review the iOS changes')).toEqual([])
    expect(
      recommendEligibleComputer([{ ...busyMac, availableTools: [] }], { requiredTools: tools })
        .recommended,
    ).toBeNull()
  })

  it('distinguishes offline, pairing revoked, project removed, and provider unavailable without rerouting draft (#70)', () => {
    const offline = diagnoseComputerStartBlocker(offlineMac, {
      projectName: 'Dovo Mobile',
      requireProject: true,
      requiredProvider: 'claude',
    })
    const missingProject = diagnoseComputerStartBlocker(
      { ...busyMac, hasProject: false },
      { projectName: 'Dovo Mobile', requireProject: true, requiredProvider: 'claude' },
    )
    const revoked = diagnoseComputerStartBlocker(
      { ...busyMac, connected: false, error: '401 Unauthorized: pairing revoked' },
      { projectName: 'Dovo Mobile', requireProject: true, requiredProvider: 'claude' },
    )
    const missingProvider = diagnoseComputerStartBlocker(
      { ...busyMac, availableProviders: ['codex'] },
      { projectName: 'Dovo Mobile', requireProject: true, requiredProvider: 'claude' },
    )

    expect(offline.ok).toBe(false)
    expect(missingProject.ok).toBe(false)
    expect(revoked.ok).toBe(false)
    expect(missingProvider.ok).toBe(false)

    if (offline.ok || missingProject.ok || revoked.ok || missingProvider.ok)
      throw new Error('Unexpected result')
    expect(offline.kind).toBe('offline')
    expect(offline.recovery.kind).toBe('reconnect')
    expect(offline.keepDraft).toBe(true)

    expect(missingProject.kind).toBe('project-removed')
    expect(missingProject.recovery.kind).toBe('add-project')
    expect(missingProject.keepDraft).toBe(true)
    expect(missingProject.message).not.toBe(offline.message)
    expect(missingProject.message).toContain('MacBook Pro')

    expect(revoked.kind).toBe('pairing-revoked')
    expect(revoked.recovery.kind).toBe('re-pair')

    expect(missingProvider.kind).toBe('provider-unavailable')
    expect(missingProvider.recovery.kind).toBe('choose-provider')
  })
})
