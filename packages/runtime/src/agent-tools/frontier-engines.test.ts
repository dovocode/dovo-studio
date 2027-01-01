import {
  decode,
  defaultTaskHarness,
  runtimeProfile,
  snapshotSchema,
  type RuntimeOverview,
} from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import type { Services } from '../services.js'
import {
  evaluateFormalGuardrails,
  prepareThreadTeleport,
  runQuantumBenchmarks,
  selectOptimalComputeRoute,
} from './frontier-engines'

describe('Frontier Engines (#4, #11, #19)', () => {
  it('blocks formal guardrails until exact-revision Lean/TLA/Bend checks pass (#4)', () => {
    const blocked = evaluateFormalGuardrails(
      ['packages/protocol/src/tasks/moonshots.ts', 'packages/runtime/src/storage/moonshots.ts'],
      'rev-10',
      [],
    )
    expect(blocked.blocked).toBe(true)
    expect(blocked.required.map((r) => r.verifier)).toEqual(['lean4', 'tla2', 'bend2'])

    const cleared = evaluateFormalGuardrails(
      ['packages/protocol/src/tasks/moonshots.ts'],
      'rev-10',
      [
        {
          revision: 'rev-10',
          command: 'lean4 check',
          status: 'passed',
          verifiedAt: '2026-12-06T12:00:00Z',
        },
        {
          revision: 'rev-10',
          command: 'bend2 check',
          status: 'passed',
          verifiedAt: '2026-12-06T12:00:01Z',
        },
      ],
    )
    expect(cleared.blocked).toBe(false)
  })

  it('runs parallel Quantum Worktree benchmarks and ranks passing candidates first (#11)', async () => {
    const ranked = await runQuantumBenchmarks([
      { id: 'fail-fast', label: 'Broken', cwd: process.cwd(), benchmarkCommand: 'exit 1' },
      { id: 'pass-fast', label: 'Fast OK', cwd: process.cwd(), benchmarkCommand: 'true' },
    ])
    expect(ranked[0]?.id).toBe('pass-fast')
    expect(ranked[0]?.passed).toBe(true)
    expect(ranked[1]?.passed).toBe(false)
    expect(ranked[0]?.samples).toBe(1)
    expect(ranked[0]?.p95Ms).toBeUndefined()
    expect(ranked[0]?.pixelDiffRatio).toBeUndefined()
    expect(ranked[0]?.memoryMb).toBeUndefined()
  })

  it('builds a single-executor atomic thread teleportation plan (#19)', () => {
    const plan = prepareThreadTeleport({
      taskId: 't-1',
      sourceRuntimeId: 'linux-box',
      targetRuntimeId: 'mac-studio',
      missingBlockCount: 3,
    })
    expect(plan.steps).toEqual([
      'pause_queue',
      'sync_delta_blocks',
      'flip_ownership_fence',
      'resume_queue',
    ])
    expect(plan.singleExecutorGuarded).toBe(true)
  })

  it('filters computers by online status, project, write access, provider, and tools before ranking (#30)', () => {
    const emptyServices = {} as Services
    const makeOverview = (input: {
      id: string
      name: string
      connected?: boolean
      repoId?: string
      provider?: 'claude' | 'codex'
      mcpServer?: string
      readOnly?: boolean
      runningTasks?: number
      fresh?: boolean
    }): RuntimeOverview => {
      const profile = {
        ...runtimeProfile(
          { address: `http://${input.id}.local:4310`, token: `${input.id}-token-1234567890` },
          input.name,
        ),
        id: input.id,
      }
      if (input.connected === false) {
        return {
          profile,
          snapshot: null,
          connected: false,
          lastSeen: null,
          error: 'offline',
          pulls: null,
          pullError: null,
        }
      }
      const agent = {
        ...defaultTaskHarness(input.provider ?? 'claude'),
        id: `agent-${input.id}`,
        name: input.provider ?? 'claude',
        ...(input.mcpServer
          ? {
              resources: {
                mcpServers: [
                  {
                    name: input.mcpServer,
                    enabled: true,
                    transport: 'stdio' as const,
                    command: 'node',
                    args: [],
                  },
                ],
                skills: [],
              },
            }
          : {}),
      }
      const snapshot = decode(snapshotSchema, {
        runtimeHost: `${input.id}.local`,
        revision: 1,
        owner: true,
        ...(input.readOnly
          ? {
              managedPolicy: {
                organization: 'Acme',
                fingerprint: 'fp-1',
                lockedSettings: [],
                maxPermission: 'read-only' as const,
                disabledCapabilities: [],
                lockedProviders: [],
                lockedProviderFields: {},
              },
            }
          : {}),
        workspace: {
          version: 1,
          runtimeAddress: '',
          agents: input.fresh ? [] : [agent],
          automations: [],
          tasks: Array.from({ length: input.runningTasks ?? 0 }, (_, idx) => ({
            id: `${input.id}-task-${idx}`,
            title: `Task ${idx}`,
            repositoryId: input.repoId ?? 'repo-1',
            agentId: agent.id,
            status: 'running' as const,
            createdAt: '2026-12-06T12:00:00Z',
            messages: [],
            files: [],
            draft: '',
            example: false,
          })),
          repositories: input.repoId
            ? [{ id: input.repoId, name: 'App', path: '/app', branch: 'main' }]
            : [],
        },
        approvals: [],
        questions: [],
        terminals: [],
        runs: [],
        devices: [],
        pendingDevices: [],
      })
      return {
        profile,
        snapshot,
        connected: true,
        lastSeen: '2026-12-06T12:00:00Z',
        error: null,
        pulls: null,
        pullError: null,
      }
    }

    const overviews: RuntimeOverview[] = [
      makeOverview({ id: 'offline-mac', name: 'Offline Mac', connected: false }),
      makeOverview({ id: 'wrong-repo', name: 'Linux Wrong Repo', repoId: 'other-repo' }),
      makeOverview({
        id: 'readonly-mac',
        name: 'Readonly Mac',
        repoId: 'repo-1',
        mcpServer: 'github',
        readOnly: true,
      }),
      makeOverview({
        id: 'wrong-provider',
        name: 'Mac Codex Only',
        repoId: 'repo-1',
        provider: 'codex',
        mcpServer: 'github',
      }),
      makeOverview({
        id: 'no-tools',
        name: 'Mac No GitHub MCP',
        repoId: 'repo-1',
        provider: 'claude',
      }),
      makeOverview({
        id: 'busy-mac',
        name: 'Busy Mac Studio',
        repoId: 'repo-1',
        provider: 'claude',
        mcpServer: 'github',
        runningTasks: 2,
      }),
      makeOverview({
        id: 'idle-mac',
        name: 'Idle MacBook',
        repoId: 'repo-1',
        provider: 'claude',
        mcpServer: 'github',
        runningTasks: 0,
      }),
    ]

    const fresh = makeOverview({ id: 'fresh', name: 'Fresh Mac', repoId: 'repo-1', fresh: true })
    expect(
      selectOptimalComputeRoute(emptyServices, [fresh], {
        requiredProvider: 'codex',
        requiredTools: ['github'],
      }),
    ).toMatchObject({ eligible: true, runtimeId: 'fresh' })

    const route = selectOptimalComputeRoute(emptyServices, overviews, {
      repositoryId: 'repo-1',
      requiresMac: true,
      requiredProvider: 'claude',
      requiredTools: ['github', 'xcode'],
      requireWritableAccess: true,
    })

    expect(route.eligible).toBe(true)
    expect(route.runtimeId).toBe('idle-mac')
    expect(route.runtimeName).toBe('Idle MacBook')
    expect(route.excluded).toEqual([
      { runtimeId: 'offline-mac', runtimeName: 'Offline Mac', reason: 'offline' },
      { runtimeId: 'wrong-repo', runtimeName: 'Linux Wrong Repo', reason: 'project-missing' },
      { runtimeId: 'readonly-mac', runtimeName: 'Readonly Mac', reason: 'access-denied' },
      {
        runtimeId: 'wrong-provider',
        runtimeName: 'Mac Codex Only',
        reason: 'provider-unavailable',
      },
      { runtimeId: 'no-tools', runtimeName: 'Mac No GitHub MCP', reason: 'missing-tools' },
    ])

    const noneEligible = selectOptimalComputeRoute(emptyServices, overviews, {
      repositoryId: 'repo-1',
      requiredTools: ['nonexistent-tool'],
    })
    expect(noneEligible.eligible).toBe(false)
    expect(noneEligible.runtimeId).toBe('')
  })
})
