import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { decode, snapshotSchema } from '@dovo/protocol'
import { startRuntime } from '../index.js'

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
})

async function bootTempRuntime() {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-pcp-'))
  const ownerToken = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({
    databasePath: join(dir, 'dovo.db'),
    ownerToken,
    port: 0,
  })
  cleanups.push(async () => {
    await runtime.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const baseUrl = `http://127.0.0.1:${runtime.port}`
  const ownerHeaders = {
    Authorization: `Bearer ${ownerToken}`,
    'Content-Type': 'application/json',
  }
  const postJson = async (path: string, body: unknown, token = ownerToken) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    const text = await res.text()
    return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} }
  }
  const getJson = async (path: string, token = ownerToken) => {
    const res = await fetch(`${baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const text = await res.text()
    return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} }
  }
  return { runtime, baseUrl, ownerToken, ownerHeaders, postJson, getJson }
}

describe('proof-carrying protocols end-to-end across two live HTTP runtimes', () => {
  it('captures live browser observations, compiles local MCP, lifts directly to Meshware, and runs two-party delivery review + signed tactic sync over plain HTTP', async () => {
    const contractor = await bootTempRuntime()
    const clientRuntime = await bootTempRuntime()

    // Capability flag is advertised in runtime snapshot for newer runtimes.
    const snapRes = await contractor.getJson('/api/snapshot?scope=overview')
    expect(snapRes.status).toBe(200)
    const snap = decode(snapshotSchema, snapRes.json)
    expect(snap.proofCarryingProtocolsSupported).toBe(true)

    // -----------------------------------------------------------------------
    // Pillar 1: Browser network observations -> Protocol Compiler -> Meshware
    // -----------------------------------------------------------------------
    const captureRes = await contractor.postJson('/api/protocol-compiler', {
      command: {
        action: 'capture_from_browser',
        host: '100.64.0.10:3000',
        name: 'Vendor Release Portal',
      },
      details: {
        autoCompile: true,
        entries: [
          {
            url: 'http://100.64.0.10:3000/api/releases/42',
            method: 'GET',
            status: 200,
            responseKeys: ['id', 'status', 'authToken', 'cookie', 'revision'],
          },
          {
            url: 'http://100.64.0.10:3000/api/releases/42/approve',
            method: 'POST',
            status: 200,
            responseKeys: ['id', 'status', 'approvedAt'],
          },
        ],
      },
    })
    expect(captureRes.status).toBe(200)
    expect(captureRes.json.capturedCount).toBe(2)
    const compiledServer = captureRes.json.server as {
      id: string
      transitions: Array<{ outputFields: string[] }>
    }
    expect(compiledServer.id).toBeTruthy()
    // Sensitive keys were stripped before compiling transitions.
    expect(compiledServer.transitions.flatMap((t) => t.outputFields)).not.toContain('authToken')
    expect(compiledServer.transitions.flatMap((t) => t.outputFields)).not.toContain('cookie')

    const liftRes = await contractor.postJson('/api/protocol-compiler', {
      command: {
        action: 'lift_to_meshware',
        serverId: compiledServer.id,
      },
    })
    expect(liftRes.status).toBe(200)
    const liftedKernel = liftRes.json.kernel as { id: string; byteSize: number }
    const liftedChannel = liftRes.json.channel as { id: string }
    expect(liftedKernel.byteSize).toBeLessThanOrEqual(32768)
    expect(liftedChannel.id).toBeTruthy()

    // -----------------------------------------------------------------------
    // Pillar 2: Two-party Meshware Delivery Channel over plain HTTP + Scoped Grant
    // -----------------------------------------------------------------------
    const kernelRes = await contractor.postJson('/api/meshware', {
      command: {
        action: 'register_kernel',
        name: 'Milestone Delivery Kernel',
        sourceCode: `
          function transition(state, op) {
            if (op.transition === 'submit_milestone') {
              return { accepted: true, nextState: Object.assign({}, state, op.payload, { status: 'submitted' }) };
            }
            if (op.transition === 'request_clarification') {
              return { accepted: true, nextState: Object.assign({}, state, op.payload, { status: 'clarification_requested' }) };
            }
            if (op.transition === 'approve_milestone') {
              return { accepted: true, nextState: Object.assign({}, state, op.payload, { status: 'approved' }) };
            }
            if (op.transition === 'dispute_milestone') {
              return { accepted: true, nextState: Object.assign({}, state, op.payload, { status: 'disputed' }) };
            }
            if (op.transition === 'archive_milestone') {
              return { accepted: true, nextState: Object.assign({}, state, op.payload, { status: 'archived' }) };
            }
            return { accepted: false, reason: 'Unsupported transition' };
          }
        `,
      },
      details: {
        allowedTransitions: [
          'submit_milestone',
          'request_clarification',
          'approve_milestone',
          'dispute_milestone',
          'archive_milestone',
        ],
      },
    })
    expect(kernelRes.status).toBe(200)
    const msKernel = kernelRes.json.kernel as { id: string }

    const chanRes = await contractor.postJson('/api/meshware', {
      command: {
        action: 'create_channel',
        name: 'Client Portal Delivery',
        kernelId: msKernel.id,
      },
      details: {
        actorIds: ['dominic', 'acme'],
        lattice: {
          channelId: 'pending',
          defaultDeny: true,
          rules: [
            {
              fieldPath: 'title',
              scopeKeyId: 'scope:shared',
              readerActorIds: ['dominic', 'acme'],
              writerActorIds: ['dominic'],
            },
            {
              fieldPath: 'deliverableSummary',
              scopeKeyId: 'scope:shared',
              readerActorIds: ['dominic', 'acme'],
              writerActorIds: ['dominic'],
            },
            {
              fieldPath: 'status',
              scopeKeyId: 'scope:shared',
              readerActorIds: ['dominic', 'acme'],
              writerActorIds: ['dominic', 'acme'],
            },
            {
              fieldPath: 'reviewComment',
              scopeKeyId: 'scope:shared',
              readerActorIds: ['dominic', 'acme'],
              writerActorIds: ['acme'],
            },
            {
              fieldPath: 'internalHours',
              scopeKeyId: 'scope:contractor',
              readerActorIds: ['dominic'],
              writerActorIds: ['dominic'],
            },
            {
              fieldPath: 'internalNotes',
              scopeKeyId: 'scope:contractor',
              readerActorIds: ['dominic'],
              writerActorIds: ['dominic'],
            },
            {
              fieldPath: 'clientSignoffCode',
              scopeKeyId: 'scope:client',
              readerActorIds: ['acme'],
              writerActorIds: ['acme'],
            },
          ],
        },
        lenses: [
          {
            id: 'contractor-lens',
            appName: 'Dovo Studio',
            version: 1,
            mappings: [
              { externalField: 'title', canonicalField: 'title' },
              { externalField: 'deliverable', canonicalField: 'deliverableSummary' },
              { externalField: 'status', canonicalField: 'status' },
              { externalField: 'clientNotes', canonicalField: 'reviewComment' },
              { externalField: 'hoursLogged', canonicalField: 'internalHours' },
              { externalField: 'notes', canonicalField: 'internalNotes' },
            ],
          },
          {
            id: 'client-lens',
            appName: 'Client Review Portal',
            version: 1,
            mappings: [
              { externalField: 'milestone', canonicalField: 'title' },
              { externalField: 'summary', canonicalField: 'deliverableSummary' },
              { externalField: 'stage', canonicalField: 'status' },
              { externalField: 'reviewComment', canonicalField: 'reviewComment' },
              { externalField: 'signoffCode', canonicalField: 'clientSignoffCode' },
            ],
          },
        ],
      },
    })
    expect(chanRes.status).toBe(200)
    const msChannel = chanRes.json.channel as { id: string; kernelId: string }

    // Contractor submits milestone with contractor-private HKDF-encrypted fields.
    const submitRes = await contractor.postJson('/api/meshware', {
      command: {
        action: 'apply_operation',
        channelId: msChannel.id,
        actorId: 'dominic',
        transition: 'submit_milestone',
        recordKey: 'milestone-1',
      },
      details: {
        payload: {
          title: 'Phase 1 Auth & Sync',
          deliverableSummary: 'End-to-end offline draft sync',
          internalHours: 24,
          internalNotes: 'Passed all local device checks',
        },
      },
    })
    expect(submitRes.status).toBe(200)

    // Issue a scoped counterparty grant for the external client.
    const grantRes = await contractor.postJson('/api/meshware', {
      command: {
        action: 'issue_peer_grant',
        channelId: msChannel.id,
        actorId: 'acme',
        lensId: 'client-lens',
        label: 'Acme Sign-Off Portal',
        durationHours: 48,
      },
      details: { allowedTransitions: ['request_clarification', 'approve_milestone'] },
    })
    expect(grantRes.status).toBe(200)
    const grant = grantRes.json.grant as { id: string }
    const grantToken = grantRes.json.grantToken as string
    expect(grantToken.startsWith('dovo_mesh_')).toBe(true)

    // Raw grant token is NEVER returned on channel or grant listings.
    const listChannelsRes = await contractor.getJson('/api/meshware/channels')
    expect(listChannelsRes.status).toBe(200)
    expect(JSON.stringify(listChannelsRes.json)).not.toContain(grantToken)

    // Counterparty token CANNOT access paired runtime endpoints like /api/snapshot.
    const deniedSnap = await contractor.getJson('/api/snapshot?scope=overview', grantToken)
    expect(deniedSnap.status).toBe(401)

    // Counterparty reads through client-lens: contractor-private fields stay encrypted & hidden.
    const extRead = await contractor.postJson(
      '/api/meshware/external',
      { action: 'read', recordKey: 'milestone-1' },
      grantToken,
    )
    expect(extRead.status).toBe(200)
    expect(extRead.json.external).toMatchObject({
      milestone: 'Phase 1 Auth & Sync',
      stage: 'submitted',
    })
    const hiddenForClient = extRead.json.hiddenEncryptedFields as string[]
    expect(hiddenForClient).toContain('internalHours')
    expect(hiddenForClient).toContain('internalNotes')

    // Counterparty cannot invoke a transition outside its grant scope.
    const disallowedWrite = await contractor.postJson(
      '/api/meshware/external',
      {
        action: 'write',
        recordKey: 'milestone-1',
        transition: 'archive_milestone',
        externalUpdate: {},
      },
      grantToken,
    )
    expect(disallowedWrite.status).toBe(403)

    // Counterparty approves milestone via client-lens and writes its own client-private signoff code.
    const clientApprove = await contractor.postJson(
      '/api/meshware/external',
      {
        action: 'write',
        recordKey: 'milestone-1',
        transition: 'approve_milestone',
        externalUpdate: {
          reviewComment: 'Verified on staging',
          signoffCode: 'SIGNOFF-ACME-2026-88',
        },
      },
      grantToken,
    )
    expect(clientApprove.status).toBe(200)

    // Contractor reads back via contractor-lens: contractor-private fields preserved, client code hidden!
    const contractorRead = await contractor.postJson('/api/meshware', {
      command: {
        action: 'apply_lens',
        channelId: msChannel.id,
        lensId: 'contractor-lens',
        actorId: 'dominic',
        recordKey: 'milestone-1',
      },
    })
    expect(contractorRead.status).toBe(200)
    expect(contractorRead.json.external).toMatchObject({
      status: 'approved',
      clientNotes: 'Verified on staging',
      hoursLogged: 24,
      notes: 'Passed all local device checks',
    })
    expect(contractorRead.json.hiddenEncryptedFields).toContain('clientSignoffCode')

    // Upgrade kernel with a 1-bit Counterfactual Witness invariant, test enforcement, then roll back!
    const witnessAttach = await contractor.postJson('/api/meshware', {
      command: {
        action: 'attach_witness_invariant',
        channelId: msChannel.id,
        witnessId: 'witness-cap-1',
        label: 'Block disputes without comment',
        sourceCode: 'op.transition !== "dispute_milestone"',
      },
    })
    expect(witnessAttach.status).toBe(200)
    const v2Kernel = witnessAttach.json.kernel as { id: string; version: number }
    expect(v2Kernel.version).toBe(2)

    const blockedByWitness = await contractor.postJson('/api/meshware', {
      command: {
        action: 'apply_operation',
        channelId: msChannel.id,
        actorId: 'dominic',
        transition: 'dispute_milestone',
        recordKey: 'milestone-1',
      },
      details: { payload: {} },
    })
    expect(blockedByWitness.status).toBe(409)

    const rolledBack = await contractor.postJson('/api/meshware', {
      command: { action: 'rollback_kernel', channelId: msChannel.id },
    })
    expect(rolledBack.status).toBe(200)
    expect((rolledBack.json.kernel as { id: string }).id).toBe(msKernel.id)

    // Run Blinded Oracle Gate inside QuickJS-WASM (repoExposed: false).
    const oracleRes = await contractor.postJson('/api/meshware', {
      command: {
        action: 'verify_oracle_gate',
        channelId: msChannel.id,
        patchDigest: 'a'.repeat(64),
        testDigest: 'b'.repeat(64),
      },
      details: { verificationScript: 'return 2 + 2 === 4;' },
    })
    expect(oracleRes.status).toBe(200)
    const gate = oracleRes.json.gate as { id: string; passed: boolean; repoExposed: boolean }
    expect(gate.passed).toBe(true)
    expect(gate.repoExposed).toBe(false)

    // Cross-runtime DurableState replication over plain HTTP using the scoped peer grant!
    const contractorKernel = contractor.runtime.services.meshwareFabric
      .listKernels()
      .find((k) => k.id === msKernel.id)!
    const contractorChannel = contractor.runtime.services.meshwareFabric
      .listChannels()
      .find((c) => c.id === msChannel.id)!
    clientRuntime.runtime.services.meshwareFabric.importKernel(contractorKernel)
    clientRuntime.runtime.services.meshwareFabric.createChannel({
      id: contractorChannel.id,
      name: contractorChannel.name,
      kernelId: contractorChannel.kernelId,
      actorIds: contractorChannel.actorIds,
      lattice: contractorChannel.lattice,
      lenses: contractorChannel.lenses,
    })

    const syncRes = await clientRuntime.postJson('/api/meshware', {
      command: {
        action: 'sync_with_peer',
        channelId: msChannel.id,
        peerUrl: contractor.baseUrl,
      },
      details: { peerGrantToken: grantToken, peerId: 'contractor-runtime' },
    })
    expect(syncRes.status).toBe(200)
    expect(syncRes.json.synced).toBe(true)

    // Revoking the grant immediately blocks subsequent counterparty calls with 403.
    const revokeRes = await contractor.postJson('/api/meshware', {
      command: { action: 'revoke_peer_grant', grantId: grant.id },
    })
    expect(revokeRes.status).toBe(200)
    const afterRevoke = await contractor.postJson(
      '/api/meshware/external',
      { action: 'inspect' },
      grantToken,
    )
    expect(afterRevoke.status).toBe(403)

    // -----------------------------------------------------------------------
    // Pillar 3: Ed25519 Signed Tactic Commons Bundle Sync over Plain HTTP
    // -----------------------------------------------------------------------
    const distillRes = await contractor.postJson('/api/tactic-commons', {
      command: {
        action: 'distill',
        language: 'typescript',
        errorClass: 'NULL_MAP',
        preconditionKind: 'null_guard',
        astPattern: '$A.map($B)',
        astRewrite: '($A ?? []).map($B)',
      },
    })
    expect(distillRes.status).toBe(200)
    const distilled = distillRes.json.capsule as { id: string }

    // Prove locally on contractor runtime first.
    const localVerify = await contractor.postJson('/api/tactic-commons', {
      command: {
        action: 'verify',
        capsuleId: distilled.id,
        baseSample: 'const list = null; const out = list.map(x => x + 1);',
        checkExpression: 'Array.isArray(out) && out.length === 0',
      },
    })
    expect(localVerify.status).toBe(200)
    expect((localVerify.json.verification as { accepted: boolean }).accepted).toBe(true)

    // Export Ed25519-signed bundle from contractor HTTP endpoint.
    const bundleGet = await contractor.getJson('/api/tactic-commons/bundle?verifiedOnly=1')
    expect(bundleGet.status).toBe(200)
    const signedBundle = bundleGet.json.bundle as {
      publisherPeerId: string
      publisherPublicKeyBase64: string
      capsules: Array<{ id: string; verifiedRedOnBase: boolean; verifiedGreenCount: number }>
    }
    expect(signedBundle.capsules).toHaveLength(1)
    expect(signedBundle.capsules[0]?.verifiedRedOnBase).toBe(true)

    // Untrusted peer is rejected (403).
    const untrustedImport = await clientRuntime.postJson('/api/tactic-commons', {
      command: { action: 'import_bundle' },
      details: { bundle: signedBundle },
    })
    expect(untrustedImport.status).toBe(403)

    // Trust contractor's Ed25519 key with maxImportsPerHour = 1.
    const trustRes = await clientRuntime.postJson('/api/tactic-commons', {
      command: {
        action: 'trust_peer',
        peerId: signedBundle.publisherPeerId,
        name: 'Contractor Studio',
        publicKeyBase64: signedBundle.publisherPublicKeyBase64,
        maxImportsPerHour: 1,
      },
    })
    expect(trustRes.status).toBe(200)

    // Tampered bundle fails Ed25519 check (403).
    const tampered = {
      ...signedBundle,
      capsules: [
        {
          ...signedBundle.capsules[0],
          errorClass: 'TAMPERED_CLASS',
        },
      ],
    }
    const tamperedRes = await clientRuntime.postJson('/api/tactic-commons', {
      command: { action: 'import_bundle' },
      details: { bundle: tampered },
    })
    expect(tamperedRes.status).toBe(403)

    // Pull signed bundle directly over plain HTTP from contractor runtime!
    const syncBundleRes = await clientRuntime.postJson('/api/tactic-commons', {
      command: {
        action: 'sync_peer_bundle',
        mirrorUrl: `${contractor.baseUrl}/api/tactic-commons/bundle?verifiedOnly=1`,
      },
      details: { bearerToken: contractor.ownerToken },
    })
    expect(syncBundleRes.status).toBe(200)
    const admitted = syncBundleRes.json.admitted as Array<{
      id: string
      verifiedRedOnBase: boolean
      verifiedGreenCount: number
      privateSuitePassed: boolean
    }>
    expect(admitted).toHaveLength(1)
    // Remote verification claims MUST be reset on import!
    expect(admitted[0]?.verifiedRedOnBase).toBe(false)
    expect(admitted[0]?.verifiedGreenCount).toBe(0)
    expect(admitted[0]?.privateSuitePassed).toBe(false)

    // Second sync inside the same hour hits maxImportsPerHour = 1 -> HTTP 429!
    const rateLimited = await clientRuntime.postJson('/api/tactic-commons', {
      command: {
        action: 'sync_peer_bundle',
        mirrorUrl: `${contractor.baseUrl}/api/tactic-commons/bundle?verifiedOnly=1`,
      },
      details: { bearerToken: contractor.ownerToken },
    })
    expect(rateLimited.status).toBe(429)

    // Client runtime proves imported capsule locally inside QuickJS-WASM with 0 LLM tokens!
    const clientVerify = await clientRuntime.postJson('/api/tactic-commons', {
      command: {
        action: 'verify',
        capsuleId: admitted[0]!.id,
        baseSample: 'const items = undefined; const res = items.map(v => v * 2);',
        checkExpression: 'Array.isArray(res) && res.length === 0',
      },
    })
    expect(clientVerify.status).toBe(200)
    expect(clientVerify.json.verification).toMatchObject({
      accepted: true,
      redOnBase: true,
      greenFirst: true,
      greenSecond: true,
      zeroLlmTokens: true,
    })
  }, 30_000)
})
