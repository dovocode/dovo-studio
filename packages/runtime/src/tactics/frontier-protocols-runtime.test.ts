import { randomBytes, randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { Automation } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { RuntimeSigner } from '../scm/proof-ledger.js'
import { RuntimeRecordStore } from '../storage/runtime-records.js'
import { ConservedEscrow } from '../escrow/conserved-escrow.js'
import { MeshwareFabric } from '../meshware/meshware-fabric.js'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
})

describe('frontier protocol subsystems end-to-end', () => {
  it('transfers zero-IP tactic capsules over plain LAN HTTP, verifies in QuickJS at 0 tokens, and auto-retires forks', async () => {
    const tokenA = 'owner-a-' + randomUUID()
    const tokenB = 'owner-b-' + randomUUID()
    const runtimeA = await startRuntime({ databasePath: ':memory:', ownerToken: tokenA, port: 0 })
    const runtimeB = await startRuntime({ databasePath: ':memory:', ownerToken: tokenB, port: 0 })
    cleanups.push(async () => {
      runtimeA.services.runCredentials.dispose()
      runtimeB.services.runCredentials.dispose()
      await Promise.all([runtimeA.close(), runtimeB.close()])
    })

    const capsule = runtimeA.services.tacticCommons.distill({
      language: 'javascript',
      errorClass: 'NULL_MAP',
      preconditionKind: 'null_guard',
      astPattern: '$A.map($B)',
      astRewrite: '($A ?? []).map($B)',
    })
    expect(capsule.byteSize).toBeLessThanOrEqual(4096)

    // Transfer over plain LAN HTTP (no HTTPS requirement) with paired auth.
    const exportRes = await fetch(`http://127.0.0.1:${runtimeA.port}/api/tactic-commons`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: { action: 'export_capsule', capsuleId: capsule.id } }),
    })
    expect(exportRes.status).toBe(200)
    const exported = (await exportRes.json()) as { capsule: unknown }

    const importRes = await fetch(`http://127.0.0.1:${runtimeB.port}/api/tactic-commons`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command: { action: 'import_capsule' },
        details: { capsule: exported.capsule },
      }),
    })
    expect(importRes.status).toBe(200)

    const { verification, rewrittenSample } = await runtimeB.services.tacticCommons.verifyCapsule({
      capsuleId: capsule.id,
      baseSample: 'const list = null; const out = list.map((n) => n * 2);',
      checkExpression: 'Array.isArray(out) && out.length === 0',
      privateAssertion: 'Array.isArray(out) && ([2, 3] ?? []).map((n) => n * 2)[1] === 6',
    })
    expect(verification.accepted).toBe(true)
    expect(verification.redOnBase).toBe(true)
    expect(verification.greenFirst).toBe(true)
    expect(verification.greenSecond).toBe(true)
    expect(verification.zeroLlmTokens).toBe(true)
    expect(rewrittenSample).toContain('(list ?? []).map((n) => n * 2)')

    // Poisoned tactic that fails the local private regression assertion must be rejected.
    const poisoned = runtimeB.services.tacticCommons.distill({
      language: 'javascript',
      errorClass: 'NULL_MAP_POISON',
      preconditionKind: 'null_guard',
      astPattern: '$A.map($B)',
      astRewrite: '[999]',
    })
    const poisonedResult = await runtimeB.services.tacticCommons.verifyCapsule({
      capsuleId: poisoned.id,
      baseSample: 'const list = null; const out = list.map((n) => n * 2);',
      checkExpression: 'Array.isArray(out)',
      privateAssertion: 'out.length === 0',
    })
    expect(poisonedResult.verification.accepted).toBe(false)
    expect(poisonedResult.verification.privateSuitePassed).toBe(false)

    // Scoped blind prover rejects full runtime token and accepts scoped blind_prover token.
    await expect(
      runtimeB.services.tacticCommons.blindProve({
        capsuleId: capsule.id,
        proverToken: tokenB,
        baseSample: 'const list = null; const out = list.map((n) => n * 2);',
        checkExpression: 'Array.isArray(out)',
      }),
    ).rejects.toThrow()

    const prover = runtimeB.services.tacticCommons.issueProverToken('ci-prover', 30)
    const verdict = await runtimeB.services.tacticCommons.blindProve({
      capsuleId: capsule.id,
      proverToken: prover.secretToken,
      baseSample: 'const list = null; const out = list.map((n) => n * 2);',
      checkExpression: 'Array.isArray(out)',
    })
    expect(verdict.passed).toBe(true)

    // Behavioral fork auto-retires once upstream satisfies all obligations.
    const fork = runtimeB.services.tacticCommons.registerFork({
      name: 'Preserve offline drafts',
      upstreamRef: 'origin/main',
      obligations: [
        {
          id: 'ob-1',
          label: 'Keep draft on reconnect',
          predicateCode: 'true',
          passedOnUpstream: false,
        },
        {
          id: 'ob-2',
          label: 'Keep attachments on retry',
          predicateCode: 'true',
          passedOnUpstream: false,
        },
      ],
    })
    expect(fork.status).toBe('active')
    const partial = runtimeB.services.tacticCommons.checkFork(fork.id, ['ob-1'])
    expect(partial.status).toBe('active')
    const retired = runtimeB.services.tacticCommons.checkFork(fork.id, ['ob-2'])
    expect(retired.status).toBe('auto_retired')
    expect(retired.retiredAt).toBeDefined()
  })

  it('runs variational dryRunAutomation, synthesizes distinguishing witnesses, and enforces deny/ask beliefs', async () => {
    const owner = 'owner-sov-' + randomUUID()
    const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
    cleanups.push(async () => {
      runtime.services.runCredentials.dispose()
      await runtime.close()
    })

    const flow: Automation = {
      id: 'flow-release',
      name: 'Release check',
      enabled: true,
      nodes: [
        {
          id: 'n-trigger',
          type: 'automation',
          position: { x: 0, y: 0 },
          data: {
            kind: 'trigger',
            label: 'Manual',
            trigger: 'manual',
            schedule: '',
            timezone: 'UTC',
            objective: '',
            agentId: 'agent',
            repositoryId: 'repo-1',
          },
        },
        {
          id: 'n-ci',
          type: 'automation',
          position: { x: 100, y: 0 },
          data: {
            kind: 'review',
            label: 'Wait for CI',
            trigger: 'manual',
            schedule: '',
            timezone: 'UTC',
            objective: '',
            agentId: 'agent',
            repositoryId: 'repo-1',
            pipelineWait: {
              url: 'https://github.com/dovocode/dovo-studio/actions/runs/123456/attempts/1',
              timeoutMinutes: 20,
            },
          },
        },
        {
          id: 'n-review',
          type: 'automation',
          position: { x: 200, y: 0 },
          data: {
            kind: 'task',
            label: 'Summarize release',
            trigger: 'manual',
            schedule: '',
            timezone: 'UTC',
            objective: 'Summarize the verified release checklist.',
            agentId: 'agent',
            repositoryId: 'repo-1',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'n-trigger', target: 'n-ci' },
        { id: 'e2', source: 'n-ci', target: 'n-review' },
      ],
    }

    const report = runtime.services.counterfactualSovereignty.variationalDryRun(
      flow,
      {
        workspace: {
          agents: [
            {
              id: 'agent',
              name: 'Codex',
              provider: 'codex',
              model: 'gpt-5',
              instructions: '',
              permission: 'ask',
              endpoint: '',
            },
          ],
          repositories: [
            {
              id: 'repo-1',
              name: 'dovo-studio',
              path: '/tmp/dovo-studio',
              branch: 'main',
            },
          ],
          tasks: [],
        },
        now: Date.parse('2026-12-29T10:00:00.000Z'),
      },
      [
        { name: 'pipelineOutcome', values: ['success', 'failure', 'timed_out'] },
        { name: 'enabled', values: [true, false] },
      ],
    )
    expect(report.totalCombinations).toBe(6)
    expect(report.regions.reduce((sum, r) => sum + r.combinationCount, 0)).toBe(6)
    expect(report.regions.some((r) => r.outcome === 'completed')).toBe(true)
    expect(report.regions.some((r) => r.outcome === 'stopped')).toBe(true)

    const race = await runtime.services.counterfactualSovereignty.distinguishRace({
      leftCandidateId: 'clamp-zero',
      rightCandidateId: 'preserve-negative',
      leftCode: '(input) => (typeof input === "number" && input < 0 ? 0 : input)',
      rightCode: '(input) => input',
    })
    expect(race.distinguished).toBe(true)
    expect(race.witness?.inputJson).toBe('-1')
    const compiled = runtime.services.counterfactualSovereignty.compileChoice({
      witnessId: race.witness!.id,
      chosenCandidateId: 'clamp-zero',
    })
    expect(compiled.compiledTestCode).toContain('enforces compiled human choice for clamp-zero')

    const belief = runtime.services.counterfactualSovereignty.addBelief({
      scope: 'global',
      label: 'Never force push',
      matcherKind: 'command_prefix',
      pattern: 'git push --force',
      effect: 'deny',
      reason: 'History rewrites require explicit manual handling.',
    })
    expect(
      runtime.services.counterfactualSovereignty.evaluateBeliefs({
        command: 'git push --force origin main',
      }).decision,
    ).toBe('deny')
    runtime.services.counterfactualSovereignty.toggleBelief(belief.id, false)
    expect(
      runtime.services.counterfactualSovereignty.evaluateBeliefs({
        command: 'git push --force origin main',
      }).decision,
    ).toBe('undecided')

    const dark = runtime.services.counterfactualSovereignty.recordDarkCodeReport('billing', [
      {
        filePath: 'src/invoice.ts',
        totalBranches: 8,
        coveredBranches: 5,
        uncoveredLabels: ['refund-partial'],
      },
    ])
    expect(dark.honestStatus).toBe('partial')
    expect(dark.uncoveredBranches).toBe(3)
  })

  it('compiles a 4-state closed-box portal, enforces conserved SQLite escrow across offline DBs, and settles commons funding', async () => {
    const owner = 'owner-proto-' + randomUUID()
    const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
    cleanups.push(async () => {
      runtime.services.runCredentials.dispose()
      await runtime.close()
    })

    const lease = runtime.services.protocolCompiler.issueProbeLease({
      host: 'portal.vendor.local',
      allowedMethods: ['GET', 'HEAD'],
      maxRequests: 4,
      durationMinutes: 15,
      deviceId: 'dev-1',
    })
    // Mutating probe must fail closed.
    expect(() =>
      runtime.services.protocolCompiler.captureTrace(
        {
          host: 'portal.vendor.local',
          method: 'POST',
          pathTemplate: '/invoices/pay',
          fromState: 'open',
          toState: 'paid',
          statusCode: 200,
        },
        { leaseId: lease.id },
      ),
    ).toThrow(/blocked by the safe probe lease/)

    const steps = [
      {
        method: 'GET',
        pathTemplate: '/session',
        fromState: 'logged_out',
        toState: 'authenticated',
        responseFields: ['user_id'],
      },
      {
        method: 'GET',
        pathTemplate: '/invoices',
        fromState: 'authenticated',
        toState: 'invoice_list',
        responseFields: ['invoice_id', 'amount_cents'],
      },
      {
        method: 'GET',
        pathTemplate: '/invoices/:id',
        fromState: 'invoice_list',
        toState: 'invoice_detail',
        responseFields: ['invoice_id', 'status'],
      },
      {
        method: 'GET',
        pathTemplate: '/invoices/:id/receipt',
        fromState: 'invoice_detail',
        toState: 'receipt_ready',
        responseFields: ['receipt_hash'],
      },
    ]
    for (const step of steps) {
      runtime.services.protocolCompiler.captureTrace(
        { host: 'portal.vendor.local', ...step, statusCode: 200 },
        { leaseId: lease.id },
      )
    }

    const compiled = runtime.services.protocolCompiler.compileServer({
      host: 'portal.vendor.local',
      name: 'Vendor Portal',
    })
    expect(compiled.states).toHaveLength(5)
    expect(compiled.transitions).toHaveLength(4)
    expect(compiled.sqliteExportDdl).toContain(
      'CREATE TABLE IF NOT EXISTS portal_vendor_local_records',
    )
    const twinStep = runtime.services.protocolCompiler.simulateOfflineTwin(
      compiled.id,
      'logged_out',
      'GET /session',
    )
    expect(twinStep).toEqual({
      matched: true,
      nextState: 'authenticated',
      statusCode: 200,
      outputFields: ['user_id'],
    })

    // Bridge Protocol Compiler directly into a runnable Meshware Protocol Kernel!
    const lifted = runtime.services.protocolCompiler.compileToMeshwareKernelSource(compiled.id)
    const kernel = runtime.services.meshwareFabric.registerKernel(lifted)
    expect(kernel.allowedTransitions).toContain('GET /session')

    // Two independent offline SQLite databases enforce conservation independently.
    const dbA = new Database(':memory:')
    const dbB = new Database(':memory:')
    cleanups.push(() => {
      dbA.close()
      dbB.close()
    })
    const recA = new RuntimeRecordStore(dbA)
    const recB = new RuntimeRecordStore(dbB)
    const escrowA = new ConservedEscrow(dbA, recA)
    const escrowB = new ConservedEscrow(dbB, recB)

    escrowA.initAccount({
      id: 'gpu-hours',
      resourceName: 'GPU hours',
      totalQuota: 100,
      localQuota: 60,
    })
    escrowB.initAccount({
      id: 'gpu-hours',
      resourceName: 'GPU hours',
      totalQuota: 100,
      localQuota: 40,
    })

    const allocA = escrowA.allocate({
      accountId: 'gpu-hours',
      amount: 45,
      purpose: 'Train run',
      offlinePartition: true,
    })
    const allocB = escrowB.allocate({
      accountId: 'gpu-hours',
      amount: 35,
      purpose: 'Eval run',
      offlinePartition: true,
    })
    expect(allocA.allocation.state).toBe('quarantined')
    expect(allocB.allocation.state).toBe('quarantined')
    // Overflow beyond local quota fails atomically.
    expect(() =>
      escrowA.allocate({
        accountId: 'gpu-hours',
        amount: 20,
        purpose: 'Over quota',
        offlinePartition: true,
      }),
    ).toThrow(/exceeds conserved local escrow quota/)

    // Reconcile cleanly when sum (45 + 35 = 80 <= 100) conserves total quota.
    const recResult = escrowA.reconcile('gpu-hours', allocB.account.allocated)
    expect(recResult.reconciledCount).toBe(1)
    expect(recResult.rolledBackCount).toBe(0)
    expect(recResult.account.quarantinedAllocated).toBe(0)

    // Commons Exchange capped equal shares settle into one upstream work-task draft.
    const p1 = escrowA.pledgeCommons({
      poolId: 'pool-sqlite-fts',
      title: 'Upstream FTS5 ranking fix',
      upstreamTarget: 'upstream/sqlite-fts',
      targetCents: 1000,
      sponsorId: 'sp-1',
      sponsorName: 'Studio One',
      maxCapCents: 200,
    })
    escrowA.pledgeCommons({
      poolId: p1.id,
      sponsorId: 'sp-2',
      sponsorName: 'Studio Two',
      maxCapCents: 500,
    })
    escrowA.pledgeCommons({
      poolId: p1.id,
      sponsorId: 'sp-3',
      sponsorName: 'Studio Three',
      maxCapCents: 500,
    })
    const settled = escrowA.settleCommons(p1.id)
    expect(settled.funded).toBe(true)
    expect(settled.totalAllocatedCents).toBe(1000)
    expect(settled.pool.draftTaskSummary).toContain('Upstream FTS5 ranking fix')
  })

  it('replicates Meshware across 3 replicas while Dovo is offline, preserving encrypted and unknown fields through lenses', async () => {
    const sharedSecret = randomBytes(32)
    const makeReplica = (replicaId: string) => {
      const db = new Database(':memory:')
      const records = new RuntimeRecordStore(db)
      const signer = new RuntimeSigner(records)
      const fabric = new MeshwareFabric(db, records, signer, replicaId, sharedSecret)
      cleanups.push(async () => {
        await fabric.close()
        records.close()
        db.close()
      })
      return fabric
    }

    const appA = makeReplica('app-owner')
    const appB = makeReplica('app-vendor')
    const dovoStudio = makeReplica('dovo-studio')

    const kernel = appA.registerKernel({
      id: 'kernel-order',
      name: 'Order Workflow',
      allowedTransitions: ['create_order', 'update_eta'],
      sourceCode: `
        function transition(state, op) {
          if (op.transition === 'create_order') {
            return { accepted: true, nextState: Object.assign({}, state, op.payload, { status: 'open' }) };
          }
          if (op.transition === 'update_eta') {
            if (state.status === 'closed') return { accepted: false, reason: 'Order is closed' };
            return { accepted: true, nextState: Object.assign({}, state, op.payload) };
          }
          return { accepted: false, reason: 'Unknown transition' };
        }
      `,
    })
    appB.importKernel(kernel)
    dovoStudio.importKernel(kernel)

    const lattice = {
      channelId: 'ch-orders',
      defaultDeny: true as const,
      rules: [
        {
          fieldPath: 'status',
          scopeKeyId: 'scope:public',
          readerActorIds: ['owner', 'vendor'],
          writerActorIds: ['owner'],
        },
        {
          fieldPath: 'eta',
          scopeKeyId: 'scope:delivery',
          readerActorIds: ['owner', 'vendor'],
          writerActorIds: ['owner', 'vendor'],
        },
        {
          fieldPath: 'internalMargin',
          scopeKeyId: 'scope:margin',
          readerActorIds: ['owner'],
          writerActorIds: ['owner'],
        },
        {
          fieldPath: 'legacyTaxCode',
          scopeKeyId: 'scope:tax',
          readerActorIds: ['owner'],
          writerActorIds: ['owner'],
        },
      ],
    }
    const vendorLens = {
      id: 'lens-vendor',
      appName: 'VendorPortal',
      version: 1,
      mappings: [
        { externalField: 'deliveryEta', canonicalField: 'eta' },
        { externalField: 'orderStatus', canonicalField: 'status' },
      ],
    }
    const ownerLens = {
      id: 'lens-owner',
      appName: 'OwnerLedger',
      version: 1,
      mappings: [
        { externalField: 'eta', canonicalField: 'eta' },
        { externalField: 'status', canonicalField: 'status' },
        { externalField: 'margin', canonicalField: 'internalMargin' },
        { externalField: 'taxCode', canonicalField: 'legacyTaxCode' },
      ],
    }

    for (const replica of [appA, appB, dovoStudio]) {
      replica.createChannel({
        id: 'ch-orders',
        name: 'Orders',
        kernelId: kernel.id,
        actorIds: ['owner', 'vendor'],
        lattice,
        lenses: [vendorLens, ownerLens],
      })
    }

    // App A writes canonical order with private margin and legacyTaxCode.
    await appA.applyOperation({
      channelId: 'ch-orders',
      actorId: 'owner',
      transition: 'create_order',
      recordKey: 'order-1',
      payload: {
        eta: '2026-12-30',
        internalMargin: 42,
        legacyTaxCode: 'EU-VAT-99',
      },
    })

    // Replicate directly App A <-> App B while dovoStudio stays completely offline!
    const reqAB = await appA.prepareExchange('ch-orders', 'app-vendor')
    const resAB = await appB.exchangeBatch('ch-orders', reqAB)
    await appA.acceptExchange('ch-orders', resAB, 'app-vendor')

    // Vendor reads through its schema lens: sees deliveryEta/orderStatus, CANNOT decrypt internalMargin/legacyTaxCode!
    const vendorView = await appB.readWithLens({
      channelId: 'ch-orders',
      lensId: 'lens-vendor',
      actorId: 'vendor',
      recordKey: 'order-1',
    })
    expect(vendorView.external).toEqual({ deliveryEta: '2026-12-30', orderStatus: 'open' })
    expect(vendorView.hiddenEncryptedFields).toEqual(
      expect.arrayContaining(['internalMargin', 'legacyTaxCode']),
    )

    // Forged unauthorized write by vendor to internalMargin is rejected.
    await expect(
      appB.applyOperation({
        channelId: 'ch-orders',
        actorId: 'vendor',
        transition: 'update_eta',
        recordKey: 'order-1',
        payload: { internalMargin: 0 },
      }),
    ).rejects.toThrow(/lacks write capability/)

    // Vendor legitimately updates deliveryEta through its lens (knowing nothing about margin/taxCode).
    await appB.writeWithLens({
      channelId: 'ch-orders',
      lensId: 'lens-vendor',
      actorId: 'vendor',
      transition: 'update_eta',
      recordKey: 'order-1',
      externalUpdate: { deliveryEta: '2026-12-31' },
    })

    // Sync App B -> Dovo Studio once Dovo reconnects.
    const reqBD = await appB.prepareExchange('ch-orders', 'dovo-studio')
    const resBD = await dovoStudio.exchangeBatch('ch-orders', reqBD)
    await appB.acceptExchange('ch-orders', resBD, 'dovo-studio')

    // Dovo Studio reads as owner: vendor's updated ETA arrived AND App A's private encrypted/unknown fields survived untouched!
    const ownerViewOnDovo = await dovoStudio.readWithLens({
      channelId: 'ch-orders',
      lensId: 'lens-owner',
      actorId: 'owner',
      recordKey: 'order-1',
    })
    expect(ownerViewOnDovo.external).toEqual({
      eta: '2026-12-31',
      status: 'open',
      margin: 42,
      taxCode: 'EU-VAT-99',
    })

    // Blinded Oracle Gate verifies patch digest without exposing repository source.
    const gate = await dovoStudio.verifyOracleGate({
      channelId: 'ch-orders',
      patchDigest: 'a'.repeat(64),
      testDigest: 'b'.repeat(64),
      verificationScript: 'const check = (x) => x * 2 === 84; return check(42);',
    })
    expect(gate.passed).toBe(true)
    expect(gate.repoExposed).toBe(false)
  })
})
