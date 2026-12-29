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
  // Checks 'a' and 'b' share identical (command, verifiedAt) to verify outputSha256 tie-breaking.
  const check = (id) => ({
    command: id === 'c' ? 'pnpm test' : 'pnpm build',
    exitCode: 0,
    outputSha256: id.repeat(64),
    status: 'passed',
    verifiedAt: new Date(0).toISOString(),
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
      versions: row.releases,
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

it('replays tactic commons verification gates, auto-retirement, and scoped prover tokens', () => {
  const { canAcceptTacticVerification, shouldAutoRetireFork, isScopedProverTokenValid } =
    protocol('tasks/tactic-commons')
  for (const row of cases('tactic-commons')) {
    if (row.kind === 'verify') {
      const res = canAcceptTacticVerification({
        validCapsule: row.validCapsule,
        redOnBase: row.redOnBase,
        greenFirst: row.greenFirst,
        greenSecond: row.greenSecond,
        privateSuitePassed: row.privateSuitePassed,
      })
      assert.equal(res.accepted, row.accepted, JSON.stringify(row))
    } else if (row.kind === 'fork') {
      const obligations = row.obligations.map((passed, idx) => ({
        id: 'ob-' + idx,
        label: 'Ob ' + idx,
        predicateCode: 'true',
        passedOnUpstream: passed,
      }))
      assert.equal(shouldAutoRetireFork(obligations), row.retire, JSON.stringify(row))
    } else if (row.kind === 'prover') {
      const ok = isScopedProverTokenValid(
        {
          scope: row.scope,
          expiresAt: new Date(row.expiry).toISOString(),
          revokedAt: row.revoked ? new Date(99).toISOString() : undefined,
        },
        row.now,
      )
      assert.equal(ok, row.valid, JSON.stringify(row))
    }
  }
})

it('replays counterfactual sovereignty deny/ask precedence and honest dark code reporting', () => {
  const { evaluateCompiledBeliefs, summarizeDarkCode } = protocol(
    'tasks/counterfactual-sovereignty',
  )
  for (const row of cases('counterfactual-sovereignty')) {
    if (row.kind === 'belief') {
      const beliefs = [
        {
          id: 'ask',
          scope: 'global',
          label: 'Ask',
          matcherKind: 'command_prefix',
          pattern: row.askMatches ? 'deploy' : 'other',
          effect: 'ask',
          reason: 'Ask first',
          active: row.askActive,
          createdAt: new Date(0).toISOString(),
        },
        {
          id: 'deny',
          scope: 'global',
          label: 'Deny',
          matcherKind: 'command_prefix',
          pattern: row.denyMatches ? 'deploy' : 'other',
          effect: 'deny',
          reason: 'Blocked',
          active: row.denyActive,
          createdAt: new Date(0).toISOString(),
        },
      ]
      assert.equal(
        evaluateCompiledBeliefs(beliefs, { command: 'deploy prod' }).decision,
        row.decision,
        JSON.stringify(row),
      )
    } else if (row.kind === 'dark') {
      const summary = summarizeDarkCode([
        { filePath: 'src/a.ts', totalBranches: row.total, coveredBranches: row.covered },
      ])
      assert.equal(summary.honestStatus, row.status, JSON.stringify(row))
    }
  }
})

it('replays conserved escrow quota boundaries and fail-closed safe probe leases', () => {
  const { evaluateEscrowAllocation, evaluateSafeProbeLease } = protocol('tasks/protocol-compiler')
  for (const row of cases('conserved-escrow')) {
    if (row.kind === 'escrow') {
      const res = evaluateEscrowAllocation(
        { totalQuota: row.totalQuota, localQuota: row.localQuota, allocated: row.allocated },
        row.amount,
      )
      assert.equal(res.allowed, row.allowed, JSON.stringify(row))
    } else if (row.kind === 'probe') {
      const res = evaluateSafeProbeLease(
        {
          id: 'lease',
          host: 'portal.local',
          allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
          maxRequests: row.maxRequests,
          usedRequests: row.used,
          createdAt: new Date(0).toISOString(),
          expiresAt: new Date(row.expiry).toISOString(),
          revokedAt: row.revoked ? new Date(50).toISOString() : undefined,
        },
        { host: row.hostMatches ? 'portal.local' : 'other.local', method: row.method },
        row.now,
      )
      assert.equal(res.allowed, row.allowed, JSON.stringify(row))
    }
  }
})

it('replays meshware bidirectional schema lenses and default-deny field capability lattices', () => {
  const { applySchemaLensBackward, evaluateFieldCapability } = protocol('tasks/meshware')
  const lens = {
    id: 'l-1',
    appName: 'Vendor',
    version: 1,
    mappings: [
      { externalField: 'orderStatus', canonicalField: 'status' },
      { externalField: 'deliveryEta', canonicalField: 'eta' },
    ],
  }
  const lattice = {
    channelId: 'ch-1',
    defaultDeny: true,
    rules: [
      {
        fieldPath: 'eta',
        scopeKeyId: 's-eta',
        readerActorIds: ['owner', 'vendor'],
        writerActorIds: ['owner', 'vendor'],
      },
      {
        fieldPath: 'internalMargin',
        scopeKeyId: 's-margin',
        readerActorIds: ['owner'],
        writerActorIds: ['owner'],
      },
    ],
  }
  for (const row of cases('meshware-lenses')) {
    if (row.kind === 'lens') {
      const updated = applySchemaLensBackward(
        lens,
        { status: row.origStatus, eta: row.origEta, unknownMargin: row.origUnknown },
        { orderStatus: row.nextStatus, deliveryEta: row.nextEta },
      )
      assert.equal(updated.eta, row.resultEta, JSON.stringify(row))
      assert.equal(updated.unknownMargin, row.resultUnknown, JSON.stringify(row))
    } else if (row.kind === 'lattice') {
      const check = evaluateFieldCapability(lattice, row.actor, row.field, row.mode)
      assert.equal(check.allowed, row.allowed, JSON.stringify(row))
    }
  }
})

it('replays proof-carrying protocol peer grants, settlement gates, and signed tactic import policy', () => {
  const { evaluateMeshwarePeerGrant } = protocol('tasks/meshware')
  const { evaluateSettlementReleaseGate } = protocol('tasks/protocol-compiler')
  const { evaluateTacticImportPolicy } = protocol('tasks/tactic-commons')
  for (const row of cases('proof-carrying-protocols')) {
    if (row.kind === 'peer_grant') {
      const res = evaluateMeshwarePeerGrant(
        {
          id: 'mgrant-1',
          channelId: 'ch-1',
          actorId: 'client',
          lensId: 'client-lens',
          label: 'Client',
          allowedTransitions: ['approve_milestone', 'request_clarification'],
          createdAt: new Date(0).toISOString(),
          expiresAt: new Date(row.expiresAt).toISOString(),
          revokedAt: row.revoked ? new Date(50).toISOString() : undefined,
          grantedByDeviceId: 'dev-1',
        },
        { channelId: row.channelId, transition: row.transition },
        row.now,
      )
      assert.equal(res.allowed, row.allowed, JSON.stringify(row))
    } else if (row.kind === 'settlement') {
      const res = evaluateSettlementReleaseGate({
        milestoneApproved: row.milestoneApproved,
        oraclePassed: row.oraclePassed,
        amountCents: row.amount,
        remainingLocalQuota: row.remainingQuota,
      })
      assert.equal(res.allowed, row.allowed, JSON.stringify(row))
    } else if (row.kind === 'tactic_import') {
      const res = evaluateTacticImportPolicy({
        trustedPeer: row.trustedPeer,
        signatureValid: row.signatureValid,
        contentHashValid: row.contentHashValid,
        zeroIpValid: row.zeroIpValid,
        importedInWindow: row.importedInWindow,
        maxImportsPerHour: row.maxImportsPerHour,
      })
      assert.equal(res.admitted, row.admitted, JSON.stringify(row))
    }
  }
})
