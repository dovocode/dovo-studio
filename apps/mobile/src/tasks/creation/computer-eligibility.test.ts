import { describe, expect, it } from 'vite-plus/test'
import { defaultTaskHarness, type Repository, type RuntimeOverview } from '@dovo/protocol'
import {
  computerCandidate,
  computerRepository,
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

  it('does not treat empty custom workspace.agents on a paired runtime as provider unavailable', () => {
    const repo = {
      id: 'repo-1',
      name: 'Dovo Mobile',
      path: '/work/dovo',
      kind: 'git',
    } as unknown as Repository
    const overview = {
      profile: {
        id: 'mac-mini',
        name: 'Mac Mini',
        connection: { address: 'http://mac-mini:4242' },
      },
      connected: true,
      lastSeen: '2026-04-01T10:00:00.000Z',
      snapshot: {
        workspace: {
          repositories: [repo],
          agents: [
            {
              ...defaultTaskHarness('claude'),
              id: 'custom-claude',
              name: 'Custom Claude',
            },
          ],
          tasks: [],
        },
      },
    } as unknown as RuntimeOverview
    const freshOverview = {
      ...overview,
      profile: {
        id: 'linux-box',
        name: 'Linux Box',
        connection: { address: 'http://linux-box:4242' },
      },
      snapshot: {
        workspace: {
          repositories: [repo],
          agents: [],
          tasks: [],
        },
      },
    } as unknown as RuntimeOverview

    const macCandidate = computerCandidate(overview, repo)
    const linuxCandidate = computerCandidate(freshOverview, repo)

    expect(macCandidate.availableProviders).toBeUndefined()
    expect(linuxCandidate.availableProviders).toBeUndefined()

    expect(
      diagnoseComputerStartBlocker(macCandidate, {
        projectName: repo.name,
        requireProject: true,
        requiredProvider: 'codex',
      }),
    ).toEqual({ ok: true })
    expect(
      diagnoseComputerStartBlocker(linuxCandidate, {
        projectName: repo.name,
        requireProject: true,
        requiredProvider: 'claude',
      }),
    ).toEqual({ ok: true })

    const recommendation = recommendEligibleComputer([macCandidate, linuxCandidate], {
      projectName: repo.name,
      requireProject: true,
      requiredProvider: 'codex',
      nowMs: Date.parse('2026-04-01T10:00:10.000Z'),
    })
    expect(recommendation.recommended?.runtimeId).toBe('linux-box')
    expect(recommendation.excluded).toEqual([])
    expect(recommendation.reason).not.toContain('codex')

    const recheck = recheckSelectedComputerBeforeSend('linux-box', [linuxCandidate], {
      projectName: repo.name,
      requireProject: true,
      requiredProvider: 'codex',
    })
    expect(recheck.ok).toBe(true)

    const probedMissing = diagnoseComputerStartBlocker(
      computerCandidate(freshOverview, repo, ['claude']),
      {
        projectName: repo.name,
        requireProject: true,
        requiredProvider: 'codex',
      },
    )
    expect(probedMissing.ok).toBe(false)
    if (probedMissing.ok) throw new Error('Unexpected result')
    expect(probedMissing.kind).toBe('provider-unavailable')
  })
})

describe('computer choices before a project loads', () => {
  const scratch: Repository = {
    id: 'scratch',
    name: 'Scratch',
    path: '',
    branch: '',
    kind: 'scratch',
  }
  const dovo: Repository = {
    id: 'dovo',
    name: 'Dovo',
    path: '/work/dovo',
    branch: 'main',
    gitIdentity: 'github.com/dovo',
  }
  const peer = (repositories: Repository[], connected = true) =>
    ({
      profile: { id: 'peer', name: 'Peer', connection: { address: 'http://peer' } },
      connected,
      snapshot: { workspace: { repositories, agents: [], tasks: [] } },
    }) as unknown as RuntimeOverview
  const diagnose = (source: RuntimeOverview, selected?: Repository) =>
    diagnoseComputerStartBlocker(
      computerCandidate(
        source,
        computerRepository(source.snapshot!.workspace.repositories, selected, false),
      ),
      { projectName: selected?.name, requireProject: !!selected },
    )

  it('offers an online computer when the starting computer has no workspace', () => {
    expect(computerRepository([dovo, scratch], undefined, false)).toBe(scratch)
    expect(diagnose(peer([dovo, scratch]))).toEqual({ ok: true })
    expect(diagnose(peer([dovo, scratch], false))).toMatchObject({ kind: 'offline' })
  })

  it('matches a loaded project by its Git identity and reports where it is missing', () => {
    const copy = { ...dovo, id: 'copy' }
    expect(computerRepository([scratch, copy], dovo, false)).toBe(copy)
    expect(diagnose(peer([scratch]), dovo)).toMatchObject({ kind: 'project-removed' })
  })

  it('keeps a project without a Git identity on its own computer', () => {
    const folder = { ...dovo, gitIdentity: undefined }
    expect(computerRepository([folder], folder, true)).toBe(folder)
    expect(computerRepository([folder], folder, false)).toBeUndefined()
  })
})
