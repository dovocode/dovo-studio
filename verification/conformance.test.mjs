import assert from 'node:assert/strict'
import { generateKeyPairSync, sign, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const { it } = process.env.VITEST ? await import('vite-plus/test') : await import('node:test')
// The desktop takeover replay uses the guardrails config's mocked MCP client.
if (process.env.VITEST) {
  const { registerStudioTests } = await import('./studio-conformance.mjs')
  registerStudioTests(cases)
}

function cases(name) {
  return readFileSync(new URL('./' + name + '-cases.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

// Verification-only CI jobs do not build dist. Replay against the checkout's protocol source.
const runtime = createRequire(new URL('../packages/runtime/package.json', import.meta.url))
const { require: load } = runtime('tsx/cjs/api')
const protocol = (path) => load('../packages/protocol/src/' + path + '.ts', import.meta.url)

it('replays capability scope narrowing, risk and lease lifetime', () => {
  const { evaluateCapabilityLeases } = protocol('tasks/capability-leases')
  for (const row of cases('capability-leases')) {
    const lease = {
      id: 'dev',
      label: 'Development',
      scope: { pathGlobs: row.globs, commandPrefixes: row.commands, maxRiskTier: 'high' },
      expiresAt: new Date(row.expiry).toISOString(),
      revokedAt: row.revoked ? new Date(99).toISOString() : undefined,
      createdAt: new Date(0).toISOString(),
      usageCount: 0,
    }
    const result = evaluateCapabilityLeases([lease], row.request, row.now)
    assert.equal(result.riskTier === 'high', row.high, JSON.stringify(row))
    assert.equal(result.allowed, row.allowed, JSON.stringify(row))
  }
})

it('replays egress precedence, transport and exact credential matching', () => {
  const { evaluateEgressRequest } = protocol('runtime/egress-proxy')
  for (const row of cases('egress-proxy')) {
    const credential = {
      id: 'api',
      hostPattern: row.pattern,
      headerName: 'Authorization',
      secretRef: 'test',
    }
    const result = evaluateEgressRequest(
      {
        mode: row.mode,
        allowedDomains: ['example.org'],
        blockedDomains: row.blocked ? [row.host] : [],
        allowLocalNetwork: row.allowLocalNetwork,
        credentialInjections: [credential],
      },
      { host: row.host, protocol: row.protocol },
    )
    assert.equal(result.decision, row.decision, JSON.stringify(row))
    assert.equal(result.protocol, row.resultProtocol, JSON.stringify(row))
    assert.deepEqual(
      result.injectedCredential,
      row.inject ? credential : undefined,
      JSON.stringify(row),
    )
  }
})

it('binds canonical proof bytes to commit and tree across all check permutations', () => {
  const { canonicalProofLedgerPayload } = protocol('tasks/proof-receipt')
  const check = (id) => ({
    command: id === 'c' ? 'pnpm test' : 'pnpm build',
    exitCode: 0,
    outputSha256: id.repeat(64),
    status: 'passed',
    verifiedAt: new Date(id === 'b' ? 1000 : 0).toISOString(),
  })
  const payload = {
    version: 1,
    runtimeId: 'local',
    sandboxMode: 'host',
    issuedAt: new Date(2000).toISOString(),
    formalModelsPassed: 5,
    redTeamFindingsCount: 0,
    visualCaptureDigests: ['b'.repeat(64), 'a'.repeat(64)],
    commitSha: 'a'.repeat(40),
    treeOid: 'b'.repeat(40),
    checks: ['a', 'b', 'c'].map(check),
  }
  const reference = canonicalProofLedgerPayload(payload)
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const signature = sign(null, Buffer.from(reference), privateKey)
  for (const row of cases('proof-ledger')) {
    const bytes = canonicalProofLedgerPayload({
      ...payload,
      commitSha: row.commit.repeat(40),
      treeOid: row.tree.repeat(40),
      checks: row.checks.map(check),
    })
    assert.deepEqual(JSON.parse(bytes).checks, row.ordered.map(check))
    assert.equal(bytes === reference, row.matches, JSON.stringify(row))
    assert.equal(verify(null, Buffer.from(bytes), publicKey, signature), row.matches)
  }
})

it('replays rollback against verified releases with unique migration versions', () => {
  const { planSovereignAppRollback } = protocol('tasks/sovereign-app')
  for (const row of cases('sovereign-app-rollback')) {
    const plan = planSovereignAppRollback({
      activeVersion: row.active,
      previousVersion: row.previous ?? undefined,
      versions: row.verified.map((version) => ({ version, smokeTestPassed: true })),
      migrations: row.migrations.map((version) => ({ version, downSql: 'DROP TABLE v' + version })),
    })
    assert.equal(plan.ok, row.target !== null, JSON.stringify(row))
    if (plan.ok) {
      assert.equal(plan.targetVersion, row.target)
      assert.deepEqual(
        plan.downMigrations.map((m) => m.version),
        row.steps,
      )
    }
  }
})

it('replays charter gates, pause, kill and projected daily budgets', () => {
  const { evaluateMissionProgramGate } = protocol('tasks/mission-program')
  for (const row of cases('mission-program-budget')) {
    const program = {
      charter: {
        paused: row.paused,
        dailySpendCapUsd: 1,
        dailyRetryCap: 2,
        humanGates: ['merge', 'deploy', 'billing', 'secret_change', 'external_send'],
      },
      status: row.status,
      spendTodayUsd: 0.75,
      retriesToday: row.retries,
    }
    const result = evaluateMissionProgramGate(program, {
      actionKind: row.action,
      estimatedSpendUsd: row.cost / 100,
      isRetry: row.retry,
    })
    assert.equal(result.decision, row.decision, JSON.stringify(row))
  }
})
