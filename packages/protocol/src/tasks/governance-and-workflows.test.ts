import { describe, expect, it } from 'vite-plus/test'
import { decode, decodeResult } from '../shared/schema.js'
import {
  canonicalRepoScriptsPayload,
  dovoRepoConfigSchema,
  hasExecutableRepoScripts,
  matchVerificationMatrix,
} from '../scm/repo-config.js'
import {
  canonicalProofLedgerPayload,
  proofLedgerToolInputSchema,
  PROOFS_GIT_NOTES_REF,
} from './proof-receipt.js'
import { studioExtensionManifestSchema } from '../runtime/studio-extensions.js'
import {
  isEpisodicLessonStale,
  knowledgeBrainToolInputSchema,
  rankHybridKnowledgeScore,
} from './knowledge-brain.js'
import {
  capabilityLeaseToolInputSchema,
  evaluateCapabilityLeases,
  type CapabilityLease,
} from './capability-leases.js'
import {
  egressProxyToolInputSchema,
  evaluateEgressRequest,
  type EgressPolicy,
} from '../runtime/egress-proxy.js'
import {
  decisionDeckToolInputSchema,
  shouldTriggerRunawayLoopBreaker,
  sortDecisionDeckItems,
} from './decision-deck.js'
import { bugCapsuleToolInputSchema, redactBugCapsuleHeaders } from './bug-capsule.js'
import {
  planSovereignAppRollback,
  sovereignAppToolInputSchema,
  type SovereignApp,
} from './sovereign-app.js'
import {
  evaluateMissionProgramGate,
  missionProgramToolInputSchema,
  type MissionProgram,
} from './mission-program.js'
import { clientVaultToolInputSchema, evaluateClientVaultBoundary } from './client-vaults.js'
import { detectFileOwnershipCollisions, frontierOpsToolInputSchema } from './frontier-workflows.js'

describe('Governance, policy, and engineering workflow contracts', () => {
  it('preserves v1 repo-config canonical payload and supports v2 verification matrix', () => {
    const v1 = decode(dovoRepoConfigSchema, {
      version: 1,
      scripts: { setup: 'pnpm install' },
    })
    expect(canonicalRepoScriptsPayload(v1)).toBe(
      JSON.stringify({ setup: 'pnpm install', archive: '', precheck: '', tabCommands: [] }),
    )

    const v2 = decode(dovoRepoConfigSchema, {
      version: 2,
      verificationMatrix: [
        {
          id: 'mobile-tests',
          label: 'Mobile unit tests',
          globs: ['apps/mobile/**'],
          command: 'pnpm --filter @dovo/mobile test',
          kind: 'test',
        },
      ],
      egressAllowlist: {
        mode: 'allowlisted',
        domains: ['registry.npmjs.org'],
        allowLocalNetwork: true,
      },
    })
    expect(hasExecutableRepoScripts(v2)).toBe(true)
    const matched = matchVerificationMatrix(v2, ['apps/mobile/src/app.tsx'])
    expect(matched).toHaveLength(1)
    expect(matched[0]?.id).toBe('mobile-tests')
    expect(matchVerificationMatrix(v2, ['packages/runtime/src/index.ts'])).toHaveLength(0)
  })

  it('produces deterministic canonical proof ledger payload regardless of check ordering', () => {
    expect(PROOFS_GIT_NOTES_REF).toBe('refs/notes/dovo-proof')
    const base = {
      version: 1 as const,
      commitSha: 'a'.repeat(40),
      treeOid: 'b'.repeat(40),
      runtimeId: 'rt-1',
      sandboxMode: 'container-allowlisted' as const,
      formalModelsPassed: 55,
      visualCaptureDigests: ['sha-b', 'sha-a'],
      redTeamFindingsCount: 0,
      issuedAt: '2026-12-29T04:00:00.000Z',
    }
    const p1 = canonicalProofLedgerPayload({
      ...base,
      checks: [
        {
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          outputSha256: 'h1',
          verifiedAt: '2026-12-29T04:00:00.000Z',
        },
        {
          command: 'pnpm check',
          status: 'passed',
          exitCode: 0,
          outputSha256: 'h2',
          verifiedAt: '2026-12-29T04:00:00.000Z',
        },
      ],
    })
    const p2 = canonicalProofLedgerPayload({
      ...base,
      visualCaptureDigests: ['sha-a', 'sha-b'],
      checks: [
        {
          command: 'pnpm check',
          status: 'passed',
          exitCode: 0,
          outputSha256: 'h2',
          verifiedAt: '2026-12-29T04:00:00.000Z',
        },
        {
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          outputSha256: 'h1',
          verifiedAt: '2026-12-29T04:00:00.000Z',
        },
      ],
    })
    expect(p1).toBe(p2)

    // Identical (command, verifiedAt) ties still produce identical canonical bytes in any order.
    const t1 = canonicalProofLedgerPayload({
      ...base,
      checks: [
        {
          command: 'pnpm test',
          status: 'failed',
          exitCode: 1,
          outputSha256: 'hb',
          verifiedAt: '2026-12-29T04:00:00.000Z',
        },
        {
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          outputSha256: 'ha',
          verifiedAt: '2026-12-29T04:00:00.000Z',
        },
      ],
    })
    const t2 = canonicalProofLedgerPayload({
      ...base,
      checks: [
        {
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          outputSha256: 'ha',
          verifiedAt: '2026-12-29T04:00:00.000Z',
        },
        {
          command: 'pnpm test',
          status: 'failed',
          exitCode: 1,
          outputSha256: 'hb',
          verifiedAt: '2026-12-29T04:00:00.000Z',
        },
      ],
    })
    expect(t1).toBe(t2)
  })

  it('accepts Extensions v2 placements and validates hook references', () => {
    const ok = decodeResult(studioExtensionManifestSchema, {
      id: 'ci-lens',
      version: 2,
      name: 'CI Lens',
      contributions: [
        {
          id: 'pill',
          title: 'Status',
          kind: 'view',
          placement: 'status-bar',
          view: { version: 1, root: 'main', nodes: [{ id: 'main', kind: 'stack', children: [] }] },
        },
      ],
      hooks: [
        { id: 'on-turn', event: 'turn.completed', contributionId: 'pill', permission: 'read-only' },
      ],
    })
    expect(ok.success).toBe(true)

    const bad = decodeResult(studioExtensionManifestSchema, {
      id: 'ci-lens',
      version: 2,
      name: 'CI Lens',
      contributions: [
        {
          id: 'pill',
          title: 'Status',
          kind: 'view',
          placement: 'diff-lens',
          view: { version: 1, root: 'main', nodes: [{ id: 'main', kind: 'stack', children: [] }] },
        },
      ],
      hooks: [
        {
          id: 'on-turn',
          event: 'turn.completed',
          contributionId: 'missing',
          permission: 'read-only',
        },
      ],
    })
    expect(bad.success).toBe(false)
  })

  it('enforces capability lease narrowing, expiration, and high-risk hard prompt invariant', () => {
    const now = Date.parse('2026-12-29T05:00:00.000Z')
    const lease: CapabilityLease = {
      id: 'lease-1',
      label: 'Mobile edits and tests',
      scope: {
        pathGlobs: ['apps/mobile/**'],
        commandPrefixes: ['pnpm test'],
        maxRiskTier: 'medium',
      },
      createdAt: '2026-12-29T04:00:00.000Z',
      expiresAt: '2026-12-29T06:00:00.000Z',
      usageCount: 0,
    }
    expect(
      evaluateCapabilityLeases([lease], { kind: 'file_edit', path: 'apps/mobile/src/x.tsx' }, now)
        .allowed,
    ).toBe(true)
    expect(
      evaluateCapabilityLeases(
        [lease],
        { kind: 'file_edit', path: 'packages/runtime/src/x.ts' },
        now,
      ).allowed,
    ).toBe(false)
    expect(evaluateCapabilityLeases([lease], { kind: 'git_push' }, now).allowed).toBe(false)
    expect(
      evaluateCapabilityLeases([lease], { kind: 'command', command: 'pnpm test --run' }, now)
        .allowed,
    ).toBe(true)
    expect(
      evaluateCapabilityLeases(
        [lease],
        { kind: 'file_edit', path: 'apps/mobile/src/x.tsx' },
        now + 2 * 3600_000,
      ).allowed,
    ).toBe(false)
  })

  it('preserves HTTP on LAN/VPN in egress proxy while gating external domains and wildcard secrets', () => {
    const policy: EgressPolicy = {
      scopeId: 'repo-1',
      scopeKind: 'repository',
      mode: 'allowlisted',
      allowedDomains: ['registry.npmjs.org'],
      blockedDomains: ['evil.example'],
      allowLocalNetwork: true,
      credentialInjections: [
        {
          id: 'gh',
          hostPattern: 'api.github.com',
          headerName: 'Authorization',
          secretRef: 'github_token',
          scheme: 'Bearer',
        },
        {
          id: 'bad-wild',
          hostPattern: '*.npmjs.org',
          headerName: 'Authorization',
          secretRef: 'npm_token',
          scheme: 'Bearer',
        },
      ],
      updatedAt: '2026-12-29T04:00:00.000Z',
    }
    const lan = evaluateEgressRequest(policy, { host: '100.80.10.2', protocol: 'http', port: 4000 })
    expect(lan.decision).toBe('allowed')
    expect(lan.protocol).toBe('http')

    const npm = evaluateEgressRequest(policy, {
      host: 'registry.npmjs.org',
      protocol: 'https',
      port: 443,
    })
    expect(npm.decision).toBe('allowed')
    expect(npm.injectedCredential).toBeUndefined()

    expect(
      evaluateEgressRequest(policy, { host: 'evil.example', protocol: 'https' }).decision,
    ).toBe('blocked')
    expect(
      evaluateEgressRequest(policy, { host: 'unknown.example', protocol: 'https' }).decision,
    ).toBe('prompted')
  })

  it('checks knowledge staleness, decision deck ordering, loop breaker, redaction, rollback, budget gate, vault isolation, and file collisions', () => {
    expect(isEpisodicLessonStale({ citedFileHashes: { 'a.ts': 'sha1' } }, { 'a.ts': 'sha2' })).toBe(
      true,
    )
    expect(rankHybridKnowledgeScore(0.8, 0.9, 0.1)).toBeGreaterThan(0.8)

    const sorted = sortDecisionDeckItems([
      {
        id: 'b',
        kind: 'question',
        runtimeId: 'r1',
        runtimeName: 'Mac',
        title: 'Normal',
        summary: 's',
        urgency: 'normal',
        createdAt: '2026-12-29T04:00:00.000Z',
        actionChoices: [],
      },
      {
        id: 'a',
        kind: 'captcha',
        runtimeId: 'r1',
        runtimeName: 'Mac',
        title: 'Critical',
        summary: 's',
        urgency: 'critical',
        createdAt: '2026-12-29T04:05:00.000Z',
        actionChoices: [],
      },
    ])
    expect(sorted[0]?.id).toBe('a')
    expect(shouldTriggerRunawayLoopBreaker(['E1', 'E2', 'E2', 'E2'], 3)).toBe(true)
    expect(shouldTriggerRunawayLoopBreaker(['E1', 'E2', 'E1'], 3)).toBe(false)

    const redacted = redactBugCapsuleHeaders({
      Authorization: 'Bearer tok',
      'Content-Type': 'application/json',
    })
    expect(redacted.redactedCount).toBe(1)
    expect(redacted.headers.Authorization).toBe('[REDACTED]')

    const app: SovereignApp = {
      id: 'app-1',
      slug: 'crm',
      name: 'Private CRM',
      description: 'Local CRM',
      activeVersion: 2,
      previousVersion: 1,
      status: 'running',
      pinnedDesktop: true,
      pinnedMobile: true,
      databaseFile: 'crm.sqlite',
      uiEntryKind: 'a2ui',
      uiSource: '{}',
      migrations: [
        { version: 1, name: 'init', upSql: 'CREATE TABLE a(id INT);', downSql: 'DROP TABLE a;' },
        { version: 2, name: 'add_b', upSql: 'CREATE TABLE b(id INT);', downSql: 'DROP TABLE b;' },
      ],
      permissions: [],
      versions: [
        {
          version: 1,
          bundleHash: 'h1',
          summary: 'v1',
          smokeTestPassed: true,
          createdAt: '2026-12-29T01:00:00.000Z',
        },
        {
          version: 2,
          bundleHash: 'h2',
          summary: 'v2',
          smokeTestPassed: true,
          createdAt: '2026-12-29T02:00:00.000Z',
        },
      ],
      createdAt: '2026-12-29T01:00:00.000Z',
      updatedAt: '2026-12-29T02:00:00.000Z',
    }
    const plan = planSovereignAppRollback(app)
    expect(plan.ok).toBe(true)
    if (plan.ok) {
      expect(plan.targetVersion).toBe(1)
      expect(plan.downMigrations.map((m) => m.version)).toEqual([2])
    }
    expect(
      planSovereignAppRollback({
        ...app,
        versions: [
          {
            version: 1,
            bundleHash: 'h1',
            summary: 'v1',
            smokeTestPassed: false,
            createdAt: '2026-12-29T01:00:00.000Z',
          },
          {
            version: 2,
            bundleHash: 'h2',
            summary: 'v2',
            smokeTestPassed: true,
            createdAt: '2026-12-29T02:00:00.000Z',
          },
        ],
      }).ok,
    ).toBe(false)
    expect(
      planSovereignAppRollback({
        ...app,
        migrations: [
          { version: 2, name: 'a', upSql: 'SELECT 1;', downSql: 'SELECT 1;' },
          { version: 2, name: 'b', upSql: 'SELECT 2;', downSql: 'SELECT 2;' },
        ],
      }).ok,
    ).toBe(false)

    const program: MissionProgram = {
      id: 'mp-1',
      charter: {
        id: 'ch-1',
        name: 'Reliability',
        repositoryIds: ['r1'],
        domainInvariants: ['Keep HTTP LAN/VPN'],
        allowedEgressDomains: [],
        dailySpendCapUsd: 25,
        dailyRetryCap: 5,
        humanGates: ['deploy', 'merge'],
        paused: false,
      },
      kpis: [],
      squadBotIds: [],
      spendTodayUsd: 20,
      retriesToday: 1,
      status: 'active',
      createdAt: '2026-12-29T01:00:00.000Z',
      updatedAt: '2026-12-29T02:00:00.000Z',
    }
    expect(
      evaluateMissionProgramGate(program, { actionKind: 'deploy', estimatedSpendUsd: 1 }).decision,
    ).toBe('require_human_approval')
    expect(
      evaluateMissionProgramGate(program, { actionKind: 'autonomous_step', estimatedSpendUsd: 6 })
        .decision,
    ).toBe('halt_budget')
    expect(
      evaluateMissionProgramGate(program, { actionKind: 'autonomous_step', estimatedSpendUsd: 2 })
        .decision,
    ).toBe('allow')

    expect(
      evaluateClientVaultBoundary(
        { id: 'v1', strictIsolation: true },
        { id: 'v2', strictIsolation: true },
      ).allowed,
    ).toBe(false)
    expect(
      evaluateClientVaultBoundary(
        { id: 'v1', strictIsolation: true },
        { id: 'v1', strictIsolation: true },
      ).allowed,
    ).toBe(true)

    const collisions = detectFileOwnershipCollisions([
      {
        filePath: 'src/index.ts',
        taskId: 't1',
        taskTitle: 'A',
        repositoryId: 'r1',
        mode: 'exclusive',
        claimedAt: '2026-12-29T04:00:00.000Z',
      },
      {
        filePath: 'src/index.ts',
        taskId: 't2',
        taskTitle: 'B',
        repositoryId: 'r1',
        mode: 'advisory',
        claimedAt: '2026-12-29T04:01:00.000Z',
      },
    ])
    expect(collisions).toHaveLength(1)
    expect(collisions[0]?.severity).toBe('blocked')
  })

  it('validates all 10 strict domain and workflow MCP tool input schemas', () => {
    expect(
      decodeResult(knowledgeBrainToolInputSchema, { action: 'search', query: 'reconnect' }).success,
    ).toBe(true)
    expect(decodeResult(capabilityLeaseToolInputSchema, { action: 'list' }).success).toBe(true)
    expect(
      decodeResult(egressProxyToolInputSchema, { action: 'get_policy', scopeId: 'r1' }).success,
    ).toBe(true)
    expect(decodeResult(decisionDeckToolInputSchema, { action: 'list' }).success).toBe(true)
    expect(decodeResult(bugCapsuleToolInputSchema, { action: 'list' }).success).toBe(true)
    expect(decodeResult(proofLedgerToolInputSchema, { action: 'list' }).success).toBe(true)
    expect(decodeResult(sovereignAppToolInputSchema, { action: 'list' }).success).toBe(true)
    expect(decodeResult(missionProgramToolInputSchema, { action: 'list' }).success).toBe(true)
    expect(decodeResult(clientVaultToolInputSchema, { action: 'list' }).success).toBe(true)
    expect(decodeResult(frontierOpsToolInputSchema, { action: 'intent_diff' }).success).toBe(true)
    expect(
      decodeResult(frontierOpsToolInputSchema, { action: 'intent_diff', unknownField: 1 }).success,
    ).toBe(false)
  })
})
