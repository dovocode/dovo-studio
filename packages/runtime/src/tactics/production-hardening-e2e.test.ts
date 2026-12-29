import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { decode, snapshotSchema } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { buildBotDesktopDockerArgs } from '../computer-use/bot-desktop.js'
import { KnowledgeBrain, type KnowledgeEmbedder } from '../memory/knowledge-brain.js'
import { EgressProxy } from '../policy/egress-proxy.js'
import { RuntimeRecordStore } from '../storage/runtime-records.js'
import { openDatabase } from '../storage/database.js'
import { RuntimeSigner, writeProof } from '../scm/proof-ledger.js'
import { runLocalDefenseAudit } from '../workflows/local-defense-audit.js'
import { runCheckpointRewindTool } from '../agent-tools/workflow-tools.js'
import type { Services } from '../services.js'

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
})

async function bootTempRuntime(envPatch?: Record<string, string | undefined>) {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-hardening-'))
  const ownerToken = randomBytes(32).toString('base64url')
  const prevEnv = new Map<string, string | undefined>()
  if (envPatch) {
    for (const [k, v] of Object.entries(envPatch)) {
      prevEnv.set(k, process.env[k])
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
  const runtime = await startRuntime({
    databasePath: join(dir, 'dovo.db'),
    ownerToken,
    port: 0,
  })
  cleanups.push(async () => {
    await runtime.close()
    for (const [k, v] of prevEnv.entries()) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const baseUrl = `http://127.0.0.1:${runtime.port}`
  const postJson = async (
    path: string,
    body: unknown,
    token = ownerToken,
    extraHeaders?: Record<string, string>,
  ) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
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
  return { dir, runtime, baseUrl, ownerToken, postJson, getJson }
}

async function startLocalHttpServer(
  handler: (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
  ) => void | Promise<void>,
): Promise<{ server: Server; url: string; port: number }> {
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      res.statusCode = 500
      res.end(String(err))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address() as { port: number }
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return { server, url: `http://127.0.0.1:${addr.port}`, port: addr.port }
}

function initGitRepo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@dovo.local'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Dovo Test'], { cwd: dir })
  writeFileSync(join(dir, 'file.txt'), 'v1\n')
  execFileSync('git', ['add', '-A'], { cwd: dir })
  execFileSync('git', ['commit', '-m', 'Initial'], { cwd: dir })
  return dir
}

describe('production hardening across Knowledge Brain, Egress, Vaults, Apps, Rails, Active Probing, and Peer Sync', () => {
  it('advertises new snapshot flags and supports Knowledge Brain custom ONNX-compatible embedder + fallback', async () => {
    const rt = await bootTempRuntime()
    const snapRes = await rt.getJson('/api/snapshot?scope=overview')
    expect(snapRes.status).toBe(200)
    const snap = decode(snapshotSchema, snapRes.json)
    expect(snap.sovereignAppRunnerSupported).toBe(true)
    expect(snap.peerSyncAndRailsSupported).toBe(true)

    const statusRes = await rt.getJson('/api/knowledge-brain/status')
    expect(statusRes.status).toBe(200)
    expect(typeof statusRes.json.backend).toBe('string')
    expect(typeof statusRes.json.dimension).toBe('number')

    // Unit-verify KnowledgeBrain with a custom semantic embedder adapter (same interface as ONNX).
    const db = openDatabase(':memory:')
    const store = new RuntimeRecordStore(db)
    cleanups.push(() => {
      store.close()
      db.close()
    })
    const customEmbedder: KnowledgeEmbedder = {
      backend: 'onnx',
      dimension: 512,
      modelPath: '/tmp/mock-bge.onnx',
      async embed(text: string) {
        const lower = text.toLowerCase()
        const out = new Int8Array(512)
        out[0] = lower.includes('reconnect') || lower.includes('network') ? 120 : 0
        out[1] = lower.includes('draft') || lower.includes('composer') ? 120 : 0
        out[2] = lower.includes('sqlite') || lower.includes('migration') ? 120 : 0
        return out
      },
      async dispose() {},
    }
    const brain = new KnowledgeBrain(store, { embedder: customEmbedder })
    expect(brain.embeddingStatus()).toMatchObject({
      backend: 'onnx',
      dimension: 512,
      onnxAvailable: true,
    })
    const scope = { repositoryId: 'repo-1' }
    await brain.indexAsync(scope, {
      id: 'doc-net',
      kind: 'document',
      title: 'Offline network recovery',
      content: 'Keep composer drafts intact across reconnect events',
    })
    await brain.indexAsync(scope, {
      id: 'doc-sql',
      kind: 'document',
      title: 'SQLite schema upgrades',
      content: 'Run reversible down migrations when rolling back',
    })
    const hits = await brain.searchAsync(scope, 'network draft', rt.dir, 5)
    expect(hits[0]?.documentId).toBe('doc-net')
    await brain.dispose()
  })

  it('mounts EgressProxy into Bot Desktop Docker args and enforces allow/deny over live loopback HTTP proxy', async () => {
    const db = openDatabase(':memory:')
    const store = new RuntimeRecordStore(db)
    cleanups.push(() => {
      store.close()
      db.close()
    })
    const egress = new EgressProxy(store, () => undefined)
    const scope = { scopeKind: 'bot' as const, scopeId: 'bot-sandbox-1' }
    egress.set(scope, {
      action: 'set_policy',
      mode: 'allowlisted',
      allowedDomains: ['127.0.0.1'],
      blockedDomains: ['blocked.invalid'],
      allowLocalNetwork: true,
    })

    const binding = await egress.prepareContainerProxy(scope)
    if (!binding) throw new Error('Expected container proxy binding')
    cleanups.push(() => binding.close())
    expect(binding.proxyUrl).toMatch(/^http:\/\/host\.docker\.internal:\d+$/)
    expect(binding.socketContainerPath).toBe('/run/dovo-egress/http.sock')

    const dockerArgs = buildBotDesktopDockerArgs({
      name: 'dovo-bot-test',
      cidFile: '/tmp/test.cid',
      resolution: '1280x800',
      seccompPath: '/tmp/seccomp.json',
      image: 'dovo-bot:latest',
      egressProxy: binding,
    })
    expect(dockerArgs).toContain(
      `type=bind,source=${binding.socketHostDir},target=/run/dovo-egress`,
    )
    expect(dockerArgs).toContain(`HTTP_PROXY=${binding.proxyUrl}`)
    expect(dockerArgs).toContain(`HTTPS_PROXY=${binding.proxyUrl}`)
    expect(dockerArgs).toContain('DOVO_EGRESS_SOCKET=/run/dovo-egress/http.sock')

    // Verify the live proxy blocks denied domains with 403 and allows an upstream plain-HTTP target.
    const upstream = await startLocalHttpServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ ok: true }))
    })

    const proxyPort = Number(new URL(binding.proxyUrl).port)
    const { request } = await import('node:http')
    const proxyGet = (targetUrl: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = request(
          { host: '127.0.0.1', port: proxyPort, method: 'GET', path: targetUrl },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (c: Buffer) => chunks.push(c))
            res.on('end', () =>
              resolve({
                status: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString('utf8'),
              }),
            )
          },
        )
        req.on('error', reject)
        req.end()
      })

    const blockedRes = await proxyGet('http://blocked.invalid/test')
    expect(blockedRes.status).toBe(403)
    const allowedRes = await proxyGet(`${upstream.url}/ping`)
    expect(allowedRes.status).toBe(200)
    expect(JSON.parse(allowedRes.body)).toEqual({ ok: true })
  })

  it('enforces ClientVault isolated filesystem roots, blocks path escapes, and rejects secret leaks in proofs and mission charters', async () => {
    const rt = await bootTempRuntime()
    const repoDir = initGitRepo('dovo-vault-repo-')
    const addRepoRes = await rt.postJson('/api/scm/repositories/add', {
      source: 'local',
      name: 'Client App',
      path: repoDir,
    })
    expect(addRepoRes.status).toBe(200)
    const repoId = String(addRepoRes.json.id)

    const vaultRes = await rt.postJson('/api/client-vault', {
      command: {
        action: 'create',
        name: 'Acme Isolated',
        repositoryIds: [repoId],
        strictIsolation: true,
      },
    })
    expect(vaultRes.status).toBe(200)
    const vault = vaultRes.json.vault as { id: string; isolationRoot?: string }
    expect(vault.isolationRoot).toBeTruthy()
    expect(statSync(join(vault.isolationRoot!, 'home')).mode & 0o077).toBe(0)

    const isoRes = await rt.postJson('/api/client-vault', {
      command: { action: 'isolation_status', vaultId: vault.id },
    })
    expect(isoRes.status).toBe(200)
    expect(isoRes.json.exists).toBe(true)
    expect((isoRes.json.env as Record<string, string>).DOVO_CLIENT_VAULT_ID).toBe(vault.id)

    // Path traversal outside vault + allowed repo must be rejected.
    expect(() =>
      rt.runtime.services.clientVaults.assertPathInVault(vault.id, '/etc/passwd', [repoDir]),
    ).toThrow(/escapes isolated client vault/i)
    expect(
      rt.runtime.services.clientVaults.assertPathInVault(
        vault.id,
        join(vault.isolationRoot!, 'home', 'notes.txt'),
        [repoDir],
      ),
    ).toContain(vault.isolationRoot!)

    // Secret leak rejection on Mission Charter signing.
    const leakedMissionRes = await rt.postJson('/api/mission-program', {
      command: {
        action: 'create',
        name: 'Leaked ghp_1234567890abcdefghijklmnopqrstuv1234',
        repositoryIds: [repoId],
        dailySpendCapUsd: 5,
        dailyRetryCap: 2,
      },
    })
    expect(leakedMissionRes.status).toBe(400)

    // Secret leak rejection on Proof Ledger Git notes.
    const db = openDatabase(':memory:')
    const store = new RuntimeRecordStore(db)
    cleanups.push(() => {
      store.close()
      db.close()
    })
    const signer = new RuntimeSigner(store)
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir }).toString().trim()
    const treeOid = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: repoDir })
      .toString()
      .trim()
    await expect(
      writeProof(
        repoDir,
        {
          version: 1,
          commitSha: headSha,
          treeOid,
          runtimeId: 'rt-1',
          checks: [
            {
              command:
                'export OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456 && pnpm test',
              exitCode: 0,
              outputSha256: 'a'.repeat(64),
              status: 'passed',
              verifiedAt: new Date().toISOString(),
            },
          ],
          sandboxMode: 'host',
          formalModelsPassed: 1,
          redTeamFindingsCount: 0,
          visualCaptureDigests: [],
          issuedAt: new Date().toISOString(),
        },
        signer,
      ),
    ).rejects.toThrow(/contains sensitive material/i)
  })

  it('launches SovereignApps with live SQLite preview rows and enforces strictly read-only SELECT queries', async () => {
    const rt = await bootTempRuntime()
    const repoDir = initGitRepo('dovo-app-repo-')
    const addRepoRes = await rt.postJson('/api/scm/repositories/add', {
      source: 'local',
      name: 'Apps Repo',
      path: repoDir,
    })
    expect(addRepoRes.status).toBe(200)
    const repoId = String(addRepoRes.json.id)

    const createRes = await rt.postJson('/api/sovereign-app', {
      repositoryId: repoId,
      command: {
        action: 'create',
        slug: 'invoice-tracker',
        name: 'Invoice Tracker',
        uiEntryKind: 'a2ui',
        uiSource: JSON.stringify({ surface: 'table', title: 'Invoices' }),
        pinnedDesktop: true,
      },
      details: {
        permissions: [
          {
            kind: 'sqlite',
            scope: 'local',
            granted: true,
            grantedAt: new Date().toISOString(),
          },
        ],
        migrations: [
          {
            version: 1,
            name: 'create_invoices',
            upSql:
              "CREATE TABLE invoices(id INTEGER PRIMARY KEY, client TEXT, amount_cents INTEGER); INSERT INTO invoices VALUES (1, 'Acme', 125000), (2, 'Globex', 80000);",
            downSql: 'DROP TABLE invoices;',
          },
        ],
      },
    })
    expect(createRes.status).toBe(200)
    const appId = (createRes.json.app as { id: string }).id

    // Launch live app preview without passing repositoryId (paired human lookup).
    const launchRes = await rt.postJson('/api/sovereign-app', {
      command: { action: 'launch', appId },
    })
    expect(launchRes.status).toBe(200)
    expect(launchRes.json.tables).toEqual(['invoices'])
    expect((launchRes.json.previewRows as Record<string, unknown[]>).invoices).toHaveLength(2)
    expect(launchRes.json.a2uiSurface).toEqual({ surface: 'table', title: 'Invoices' })

    // Read-only SELECT succeeds.
    const queryRes = await rt.postJson('/api/sovereign-app', {
      command: {
        action: 'query',
        appId,
        sql: 'SELECT client, amount_cents FROM invoices WHERE amount_cents > 100000',
      },
    })
    expect(queryRes.status).toBe(200)
    expect(queryRes.json.rows).toEqual([{ client: 'Acme', amount_cents: 125000 }])

    // Write statement is blocked.
    const dropRes = await rt.postJson('/api/sovereign-app', {
      command: { action: 'query', appId, sql: 'DELETE FROM invoices' },
    })
    expect(dropRes.status).toBe(403)

    // Reading internal dovo_* tables is blocked by SQLite authorizer.
    const internalRes = await rt.postJson('/api/sovereign-app', {
      command: { action: 'query', appId, sql: 'SELECT * FROM dovo_bundles' },
    })
    expect(internalRes.status).toBe(400)
  })

  it('runs owner-only local defense scanner + protocol boundary fuzz harness without any network access', () => {
    const scanDir = mkdtempSync(join(tmpdir(), 'dovo-defense-'))
    cleanups.push(() => rmSync(scanDir, { recursive: true, force: true }))
    mkdirSync(join(scanDir, 'src'), { recursive: true })
    writeFileSync(
      join(scanDir, 'src', 'bad.ts'),
      'const leaked = "ghp_1234567890abcdefghijklmnopqrstuv1234"\nconst x = eval("1+1")\n',
    )
    const report = runLocalDefenseAudit(scanDir)
    expect(report.mode).toBe('local-defense-audit')
    expect(report.networkDisabled).toBe(true)
    expect(report.boundaryFuzzTotal).toBe(6)
    expect(report.boundaryFuzzPassed).toBe(6)
    expect(report.findings.some((f) => f.kind === 'secret_leak')).toBe(true)
    expect(report.findings.some((f) => f.kind === 'dynamic_eval')).toBe(true)
  })

  it('executes live payment rails (Stripe mock + HMAC webhook, SEPA ISO 20022 XML, Lightning mock, internal ledger)', async () => {
    const webhookSecret = 'whsec_test_dovo_secret_12345'
    const stripeIdempotencyKeys: string[] = []
    const mockStripe = await startLocalHttpServer((req, res) => {
      if (req.headers['idempotency-key']) {
        stripeIdempotencyKeys.push(String(req.headers['idempotency-key']))
      }
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          id: 'plink_test_999',
          url: 'http://127.0.0.1/pay/plink_test_999',
          active: true,
        }),
      )
    })
    const mockLnd = await startLocalHttpServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ payment_hash: 'ln_hash_abc123', status: 'SUCCEEDED' }))
    })

    const rt = await bootTempRuntime({
      DOVO_SETTLEMENT_WEBHOOK_SECRET: webhookSecret,
      STRIPE_API_KEY: 'sk_test_mock_key',
      DOVO_LND_MACAROON_HEX: 'deadbeef',
    })

    // Bootstrap a milestone escrow channel with 5000 EUR budget.
    const bootRes = await rt.postJson('/api/meshware', {
      command: {
        action: 'bootstrap_milestone_escrow',
        name: 'Rail Delivery',
        totalBudgetCents: 500000,
        currency: 'EUR',
      },
    })
    expect(bootRes.status).toBe(200)
    const channelId = (bootRes.json.channel as { id: string }).id

    // Approve milestone + pass oracle gate.
    const submitRes = await rt.postJson('/api/meshware', {
      command: {
        action: 'apply_operation',
        channelId,
        actorId: 'contractor',
        transition: 'submit_milestone',
        recordKey: 'm-1',
      },
      details: {
        payload: {
          title: 'Milestone 1',
          deliverableSummary: 'Rail delivery',
          invoiceAmountCents: 50000,
          currency: 'EUR',
        },
      },
    })
    expect(submitRes.status).toBe(200)
    const approveRes = await rt.postJson('/api/meshware', {
      command: {
        action: 'apply_operation',
        channelId,
        actorId: 'client',
        transition: 'approve_milestone',
        recordKey: 'm-1',
      },
      details: { payload: {} },
    })
    expect(approveRes.status).toBe(200)
    const gateRes = await rt.postJson('/api/meshware', {
      command: {
        action: 'verify_oracle_gate',
        channelId,
        patchDigest: 'a'.repeat(64),
        testDigest: 'b'.repeat(64),
        oraclePassed: true,
      },
    })
    expect(gateRes.status).toBe(200)
    const gateId = (gateRes.json.gate as { id: string }).id

    // 1. Stripe Link execution + HMAC-SHA256 webhook confirmation + tampered signature rejection.
    const prepStripe = await rt.postJson('/api/protocol-compiler', {
      command: {
        action: 'prepare_settlement',
        channelId,
        amount: 50000,
        currency: 'EUR',
        rail: 'stripe_link',
        invoiceRef: 'INV-STRIPE-1',
        oracleGateId: gateId,
      },
      details: { milestoneKey: 'm-1', actorId: 'contractor' },
    })
    expect(prepStripe.status).toBe(200)
    const stripeReceipt = prepStripe.json.receipt as { id: string; proofHash: string }

    const execStripe = await rt.postJson('/api/protocol-compiler', {
      command: { action: 'execute_settlement', receiptId: stripeReceipt.id },
      details: { stripeApiBaseUrl: mockStripe.url },
    })
    expect(execStripe.status).toBe(200)
    expect(execStripe.json.execution).toMatchObject({
      mode: 'live',
      executed: true,
      externalReference: 'plink_test_999',
    })
    expect(stripeIdempotencyKeys).toHaveLength(1)

    const webhookBody = JSON.stringify({
      receiptId: stripeReceipt.id,
      proofHash: stripeReceipt.proofHash,
      status: 'succeeded',
      externalReference: 'pi_settled_1',
    })
    const badHook = await rt.postJson('/api/meshware/settlement-webhook', webhookBody, '', {
      'x-dovo-settlement-signature': 'sha256=' + '0'.repeat(64),
    })
    expect(badHook.status).toBe(401)

    const sig = createHmac('sha256', webhookSecret).update(webhookBody).digest('hex')
    const goodHook = await rt.postJson('/api/meshware/settlement-webhook', webhookBody, '', {
      'x-dovo-settlement-signature': `sha256=${sig}`,
    })
    expect(goodHook.status).toBe(200)
    expect((goodHook.json.receipt as { status: string }).status).toBe('settled')

    // 2. SEPA ISO 20022 pain.001 XML generation.
    const prepSepa = await rt.postJson('/api/protocol-compiler', {
      command: {
        action: 'prepare_settlement',
        channelId,
        amount: 25000,
        currency: 'EUR',
        rail: 'manual_sepa',
        invoiceRef: 'INV-SEPA-1',
        oracleGateId: gateId,
      },
      details: { milestoneKey: 'm-1', actorId: 'contractor' },
    })
    const sepaId = (prepSepa.json.receipt as { id: string }).id
    const execSepa = await rt.postJson('/api/protocol-compiler', {
      command: { action: 'execute_settlement', receiptId: sepaId },
      details: {
        debtorName: 'Client BV',
        debtorIban: 'NL91ABNA0417164300',
        creditorName: 'Dominic Studio',
        creditorIban: 'NL20INGB0001234567',
      },
    })
    expect(execSepa.status).toBe(200)
    const xml = (execSepa.json.execution as { sepaPain001Xml?: string }).sepaPain001Xml ?? ''
    expect(xml).toContain('pain.001.001.03')
    expect(xml).toContain('250.00')
    expect(xml).toContain('INV-SEPA-1')

    // 3. Lightning LND plain-HTTP mock auto-settles.
    const prepLn = await rt.postJson('/api/protocol-compiler', {
      command: {
        action: 'prepare_settlement',
        channelId,
        amount: 10000,
        currency: 'SAT',
        rail: 'lightning',
        invoiceRef: 'INV-LN-1',
        oracleGateId: gateId,
      },
      details: { milestoneKey: 'm-1', actorId: 'contractor' },
    })
    const lnId = (prepLn.json.receipt as { id: string }).id
    const execLn = await rt.postJson('/api/protocol-compiler', {
      command: { action: 'execute_settlement', receiptId: lnId },
      details: { lndRestUrl: mockLnd.url, paymentRequest: 'lnbc100n1testinvoice' },
    })
    expect(execLn.status).toBe(200)
    expect((execLn.json.receipt as { status: string }).status).toBe('settled')

    // 4. Internal ledger rail auto-settles immediately.
    const prepLedger = await rt.postJson('/api/protocol-compiler', {
      command: {
        action: 'prepare_settlement',
        channelId,
        amount: 5000,
        currency: 'EUR',
        rail: 'internal_ledger',
        invoiceRef: 'INV-LEDGER-1',
        oracleGateId: gateId,
      },
      details: { milestoneKey: 'm-1', actorId: 'contractor' },
    })
    const ledgerId = (prepLedger.json.receipt as { id: string }).id
    const execLedger = await rt.postJson('/api/protocol-compiler', {
      command: { action: 'execute_settlement', receiptId: ledgerId },
    })
    expect(execLedger.status).toBe(200)
    expect((execLedger.json.receipt as { status: string }).status).toBe('settled')
  })

  it('runs lease-governed active L* probing over plain HTTP and compiles discovered transitions', async () => {
    const mockApi = await startLocalHttpServer((req, res) => {
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/') {
        res.end(
          JSON.stringify({
            service: 'vendor-api',
            links: ['/api/projects/42', 'http://evil.external/leak'],
            authToken: 'never-record-this',
          }),
        )
        return
      }
      if (req.url === '/api/projects/42') {
        res.end(
          JSON.stringify({
            id: 42,
            status: 'active',
            next: '/api/projects/42/invoices',
            secretKey: 'strip-me',
          }),
        )
        return
      }
      if (req.url === '/api/projects/42/invoices') {
        res.end(JSON.stringify({ totalCents: 12000, paid: true }))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'not_found' }))
    })

    const rt = await bootTempRuntime()
    const leaseRes = await rt.postJson('/api/protocol-compiler', {
      command: {
        action: 'issue_probe_lease',
        host: '127.0.0.1',
        maxRequests: 10,
        durationMinutes: 30,
      },
    })
    expect(leaseRes.status).toBe(200)
    const leaseId = (leaseRes.json.lease as { id: string }).id

    const probeRes = await rt.postJson('/api/protocol-compiler', {
      command: {
        action: 'active_probe',
        leaseId,
        baseUrl: mockApi.url,
        name: 'Discovered Vendor API',
      },
      details: { seedPaths: ['/'], maxDepth: 2, autoCompile: true },
    })
    expect(probeRes.status).toBe(200)
    expect(probeRes.json.probedCount).toBe(3)
    const traces = probeRes.json.traces as Array<{
      pathTemplate: string
      responseFields: string[]
    }>
    const paths = traces.map((t) => t.pathTemplate).sort()
    expect(paths).toEqual(['/', '/api/projects/:id', '/api/projects/:id/invoices'])
    // Sensitive keys must never be stored.
    for (const tr of traces) {
      expect(tr.responseFields).not.toContain('authToken')
      expect(tr.responseFields).not.toContain('secretKey')
    }
    const server = probeRes.json.server as { transitions: unknown[] }
    expect(server.transitions.length).toBeGreaterThanOrEqual(3)

    // Cross-host mismatch with the same lease must fail closed with 403.
    const wrongHost = await rt.postJson('/api/protocol-compiler', {
      command: {
        action: 'active_probe',
        leaseId,
        baseUrl: 'http://other.local:9000',
      },
    })
    expect(wrongHost.status).toBe(403)
  })

  it('syncs Meshware channels and signed Tactic Commons bundles across two live plain-HTTP runtimes via PeerSyncScheduler', async () => {
    const peerA = await bootTempRuntime()
    const peerB = await bootTempRuntime()

    // Create a verified tactic on peerA and trust peerA on peerB.
    const pubKeyRes = await peerA.postJson('/api/tactic-commons', {
      command: { action: 'export_bundle' },
    })
    expect(pubKeyRes.status).toBe(200)
    const bundleA = pubKeyRes.json.bundle as {
      publisherPeerId: string
      publisherPublicKeyBase64: string
    }

    // Create and verify a tactic capsule on peerA.
    const createCap = await peerA.postJson('/api/tactic-commons', {
      command: {
        action: 'distill',
        language: 'typescript',
        errorClass: 'TS2532',
        preconditionKind: 'null_guard',
        astPattern: '$A.map($B)',
        astRewrite: '($A ?? []).map($B)',
      },
    })
    expect(createCap.status).toBe(200)
    const capsuleId = (createCap.json.capsule as { id: string }).id
    const verifyCap = await peerA.postJson('/api/tactic-commons', {
      command: {
        action: 'verify',
        capsuleId,
        baseSample: 'const list = null; const out = list.map(x => x + 1);',
        checkExpression: 'Array.isArray(out) && out.length === 0',
      },
    })
    expect(verifyCap.status).toBe(200)

    const trustRes = await peerB.postJson('/api/tactic-commons', {
      command: {
        action: 'trust_peer',
        peerId: bundleA.publisherPeerId,
        name: 'Peer A LAN',
        publicKeyBase64: bundleA.publisherPublicKeyBase64,
        maxImportsPerHour: 20,
      },
    })
    expect(trustRes.status).toBe(200)

    // Configure PeerSync reversibly on peerB and trigger sync_now.
    const enableRes = await peerB.postJson('/api/peer-sync', {
      enabled: true,
      intervalSeconds: 60,
      autoDiscoverPairedPeers: true,
      syncTactics: true,
      tacticMirrorUrls: [
        {
          url: `${peerA.baseUrl}/api/tactic-commons/bundle`,
          label: 'Peer A LAN',
          bearerToken: peerA.ownerToken,
        },
      ],
    })
    expect(enableRes.status).toBe(200)
    expect((enableRes.json.config as { enabled: boolean }).enabled).toBe(true)

    const syncNowRes = await peerB.postJson('/api/peer-sync', { action: 'sync_now' })
    expect(syncNowRes.status).toBe(200)
    expect((syncNowRes.json.run as { syncedTacticPeers: number }).syncedTacticPeers).toBe(1)

    const listB = await peerB.getJson('/api/tactic-commons')
    expect((listB.json.capsules as Array<{ id: string }>).some((c) => c.id === capsuleId)).toBe(
      true,
    )

    // Reversible disable turns off the background timer cleanly.
    const disableRes = await peerB.postJson('/api/peer-sync', { enabled: false })
    expect(disableRes.status).toBe(200)
    expect(disableRes.json.running).toBe(false)
  })

  it('preflights multi-checkout checkpoint rewind, supports dryRun, restores all checkouts, and fails closed when a linked tree is missing', async () => {
    const repoA = initGitRepo('dovo-rewind-a-')
    const repoB = initGitRepo('dovo-rewind-b-')
    const treeA1 = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: repoA })
      .toString()
      .trim()
    const treeB1 = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: repoB })
      .toString()
      .trim()

    // Mutate both repos to v2.
    writeFileSync(join(repoA, 'file.txt'), 'v2-a\n')
    writeFileSync(join(repoB, 'file.txt'), 'v2-b\n')

    const makeMockServices = (linkedTree: string) =>
      ({
        store: {
          task: () => ({
            id: 'task-1',
            status: 'completed',
            turns: [
              {
                id: 'turn-1',
                status: 'completed',
                checkpoint: {
                  after: treeA1,
                  files: ['file.txt'],
                  linked: [
                    {
                      checkoutId: 'link-b',
                      repositoryId: 'repo-b',
                      repositoryName: 'Repo B',
                      directory: repoB,
                      after: linkedTree,
                    },
                  ],
                },
              },
            ],
          }),
        },
        checkouts: {
          reviewDirectory: async () => repoA,
        },
        activity: {
          add: () => {},
        },
        git: {},
      }) as unknown as Services

    // Missing tree in linked checkout must fail preflight BEFORE touching repoA!
    await expect(
      runCheckpointRewindTool(makeMockServices('f'.repeat(40)), 'task-1', {
        action: 'rewind',
        turnId: 'turn-1',
      }),
    ).rejects.toThrow(/Saved checkpoint tree/i)
    expect(readFileSync(join(repoA, 'file.txt'), 'utf8')).toBe('v2-a\n')

    // dryRun previews both targets without modifying files.
    const dryRes = await runCheckpointRewindTool(makeMockServices(treeB1), 'task-1', {
      action: 'rewind',
      turnId: 'turn-1',
      dryRun: true,
    })
    expect(dryRes).toMatchObject({ ok: true, dryRun: true })
    expect((dryRes as { targets: unknown[] }).targets).toHaveLength(2)
    expect(readFileSync(join(repoA, 'file.txt'), 'utf8')).toBe('v2-a\n')

    // Real multi-checkout rewind restores BOTH repositories cleanly.
    const realRes = await runCheckpointRewindTool(makeMockServices(treeB1), 'task-1', {
      action: 'rewind',
      turnId: 'turn-1',
    })
    expect(realRes).toMatchObject({ ok: true })
    expect((realRes as { restoredTargets: unknown[] }).restoredTargets).toHaveLength(2)
    expect(readFileSync(join(repoA, 'file.txt'), 'utf8')).toBe('v1\n')
    expect(readFileSync(join(repoB, 'file.txt'), 'utf8')).toBe('v1\n')
  })
})
