import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { openDatabase } from './database.js'
import { RuntimeRecordStore } from './runtime-records.js'
import { RuntimeSigner } from '../scm/proof-ledger.js'
import { CapabilityLeases } from '../policy/capability-leases.js'
import { EgressProxy } from '../policy/egress-proxy.js'
import { KnowledgeBrain, canonicalRemote } from '../memory/knowledge-brain.js'
import { SovereignApps } from '../sovereign-apps/sovereign-apps.js'
import { BugCapsules, auditLayout } from '../previews/bug-capsules.js'
import { migrationWaves, planDiff } from '../workflows/engineering-planning.js'
import { BotRecorder } from '../computer-use/bot-recorder.js'
import { ReviewRooms } from '../scm/reviews/review-rooms.js'
import { p95Winner } from '../workflows/verification-arena.js'
import { StudioExtensions } from '../studio-extensions/extensions.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})
function services(path = ':memory:') {
  const db = openDatabase(path)
  const records = new RuntimeRecordStore(db)
  const signer = new RuntimeSigner(records)
  const knowledge = new KnowledgeBrain(records)
  const leases = new CapabilityLeases(records)
  const apps = new SovereignApps(records)
  const capsules = new BugCapsules(records)
  const close = () => {
    if (db.open) {
      records.close()
      db.close()
    }
  }
  cleanups.push(close)
  return { db, records, signer, knowledge, leases, apps, capsules, close }
}
it('retains the signing key, quantized index, sync policy and leases across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-reopen-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'runtime.sqlite')
  const first = services(file)
  const { knowledge, signer, leases } = first
  const key = signer.sign('one')
  const scope = { repositoryId: 'repo', vaultId: 'one' }
  knowledge.index(scope, {
    id: 'doc',
    kind: 'document',
    title: 'Changes',
    content: 'reconnect preserves a draft',
  })
  knowledge.index(scope, {
    id: 'doc',
    kind: 'document',
    title: 'Changes',
    content: 'handoff preserves a draft',
  })
  const remote = 'git@example.test:org/repo.git'
  expect(canonicalRemote(remote)).toBe(canonicalRemote('https://example.test/org/repo'))
  knowledge.sync(scope, remote, {
    enabled: true,
    includeEpisodicLessons: true,
    includeBotPlaybooks: false,
    includeProjectMemories: true,
  })
  leases.grant(
    { action: 'propose', label: 'Edit', taskId: 'a', pathGlobs: ['src/**'], durationMinutes: 5 },
    'paired',
  )
  first.close()
  const second = services(file)
  expect(second.signer.verify('one', key.signatureBase64)).toBe(true)
  expect(statSync(join(dir, 'local-services', 'runtime.ed25519')).mode & 0o077).toBe(0)
  expect(second.knowledge.search(scope, 'handoff', dir)).toMatchObject([
    { documentId: 'doc', ftsScore: 1 },
  ])
  expect(second.knowledge.search({ ...scope, vaultId: 'two' }, 'handoff', dir)).toEqual([])
  expect(second.knowledge.sync(scope, remote).enabled).toBe(true)
  expect(second.knowledge.sync(scope, 'git@example.test:other/repo.git').enabled).toBe(false)
  const edit = { kind: 'file_edit' as const, path: 'src/a.ts', taskId: 'a' }
  expect(second.leases.evaluate(edit).allowed).toBe(true)
  expect(second.leases.evaluate({ ...edit, taskId: undefined }).allowed).toBe(false)
  expect(second.leases.evaluate({ ...edit, path: 'src/auth/a.ts' }).allowed).toBe(false)
  vi.useFakeTimers()
  vi.advanceTimersByTime(300001)
  expect(second.leases.evaluate(edit).allowed).toBe(false)
})

it('executes reversible migrations in a separate app database and refuses attached databases', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-apps-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const { apps, db } = services(join(dir, 'apps.sqlite'))
  const first = apps.run(
    'repo',
    { action: 'create', slug: 'client', name: 'Client', uiSource: '<p>First</p>' },
    [
      {
        version: 1,
        name: 'notes',
        upSql: 'CREATE TABLE notes(id INTEGER PRIMARY KEY);INSERT INTO notes VALUES(1)',
        downSql: 'DROP TABLE notes',
      },
    ],
    [{ kind: 'sqlite', scope: 'notes', granted: true }],
  ).app!
  const appId = first.id
  const path = join(new RuntimeRecordStore(db).directory, first.databaseFile)
  const upgrade = { action: 'upgrade' as const, appId, uiSource: '<p>Second</p>' }
  const migration = {
    version: 2,
    name: 'content',
    upSql: 'ALTER TABLE notes ADD COLUMN body TEXT',
    downSql: 'ALTER TABLE notes DROP COLUMN body',
  }
  expect(() =>
    apps.run('repo', upgrade, [{ ...migration, upSql: "ATTACH DATABASE ':memory:' AS other" }]),
  ).toThrow('migration rejected')
  expect(apps.run('repo', upgrade, [migration]).app?.activeVersion).toBe(2)
  apps.run('repo', { action: 'set_pin', appId, pinnedDesktop: true, pinnedMobile: true })
  const rolled = apps.run('repo', { action: 'rollback', appId }).app
  expect(rolled).toMatchObject({
    uiSource: first.uiSource,
    activeVersion: 1,
    pinnedDesktop: true,
    pinnedMobile: true,
  })
  expect(() => apps.run('repo', { action: 'rollback', appId })).toThrow(
    'No earlier verified version',
  )
  expect(() => apps.run('other', { action: 'read', appId })).toThrow('App not found')
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name='notes'").get()).toBeUndefined()
  const isolated = new DatabaseSync(path, { readOnly: true })
  try {
    expect(isolated.prepare('SELECT * FROM notes').all()).toEqual([{ id: 1 }])
  } finally {
    isolated.close()
  }
})

it('forwards HTTP over a private Unix socket, injects only on an exact host and rejects denied CONNECT', async () => {
  const { db } = services()
  const proxy = new EgressProxy(new RuntimeRecordStore(db), (ref) =>
    ref === 'LOCAL' ? 'fixture-value' : undefined,
  )
  const target = createServer((req, res) => {
    res.end(req.headers.authorization === 'Bearer fixture-value' ? 'ok' : 'missing')
  })
  target.listen(0, '127.0.0.1')
  await once(target, 'listening')
  try {
    const address = target.address()
    if (!address || typeof address === 'string') throw new Error('No port')
    const scope = { scopeKind: 'repository' as const, scopeId: 'repo' }
    proxy.set(
      scope,
      {
        action: 'set_policy',
        mode: 'strict',
        allowLocalNetwork: true,
        blockedDomains: ['blocked.invalid'],
      },
      [{ id: 'test', hostPattern: '127.0.0.1', headerName: 'Authorization', secretRef: 'LOCAL' }],
    )
    expect(proxy.evaluate(scope, '100.64.10.25', 'http')).toMatchObject({
      decision: 'allowed',
      protocol: 'http',
    })
    expect(proxy.evaluate(scope, 'other.invalid', 'https').decision).toBe('blocked')
    const socketPath = await proxy.listen(scope)
    const result = await new Promise<string>((resolve, reject) => {
      request({ socketPath, path: 'http://127.0.0.1:' + address.port + '/path' }, (res) => {
        let output = ''
        res
          .on('data', (data) => {
            output += data
          })
          .on('end', () => resolve(output))
      })
        .on('error', reject)
        .end()
    })
    expect(result).toBe('ok')
    const tunnel = request({ socketPath, method: 'CONNECT', path: 'blocked.invalid:443' })
    const connected = once(tunnel, 'connect')
    tunnel.end()
    const [response, client] = await connected
    client.destroy()
    expect(response.statusCode).toBe(403)
    expect(JSON.stringify(proxy.audit(scope))).not.toContain('fixture-value')
  } finally {
    proxy.close()
    target.close()
  }
})

it('removes private capture values before storing and computes layout outcomes from measurements', () => {
  const { capsules, db } = services()
  const url = 'http://localhost:3000/auth?token=private-value'
  const capsule = capsules.capture({
    url,
    viewport: { width: 375, height: 812 },
    domSnippet: '<input value="private-value"><script>private-value</script>',
    consoleEntries: [
      { message: 'password=private-value', level: 'warn', timestamp: '2026-12-29T00:00:00.000Z' },
    ],
    networkEntries: [
      {
        method: 'GET',
        url,
        headers: { Cookie: 'private-value', Authorization: 'Bearer private-value' },
        status: 400,
        durationMs: 3,
        failed: true,
      },
    ],
    devServerStderrTail: 'token=private-value',
  })
  expect(capsule.redactedFieldCount).toBe(2)
  expect(JSON.stringify(db.prepare('SELECT * FROM runtime_records').all())).not.toContain(
    'private-value',
  )
  const viewport = {
    name: 'desktop' as const,
    theme: 'dark' as const,
    width: 1440,
    height: 900,
    clippedElementCount: 0,
    overlappingTapTargetCount: 0,
    contrastViolationCount: 0,
    hasHorizontalOverflow: false,
    passed: true,
    findings: [],
  }
  const report = auditLayout(url, [
    viewport,
    { ...viewport, name: 'mobile', width: 390, clippedElementCount: 1 },
  ])
  expect(report.passed).toBe(false)
  expect(report.viewports.map((v) => v.passed)).toEqual([true, false])
})

it('pauses DVR metadata on human takeover and requires single-use paired review codes', async () => {
  const { db } = services()
  const recorder = new BotRecorder(new RuntimeRecordStore(db))
  recorder.enable('bot', true)
  const frame = { mimeType: 'image/png', data: 'dGVzdA==' }
  recorder.record('bot', 'navigate', frame)
  expect(recorder.seek('bot', 1)).toMatchObject(frame)
  recorder.takeover('bot', true)
  recorder.record('bot', 'type', frame)
  expect(() => recorder.seek('bot', 2)).toThrow('unavailable')
  recorder.takeover('bot', false)
  recorder.record('bot', 'cdp_click')
  expect(recorder.read('bot').frames.map((f) => f.actionKind)).toEqual([
    'navigate',
    'takeover_paused',
    'cdp_click',
  ])
  const rooms = new ReviewRooms()
  const room = await rooms.exchange('t', 'owner', { operation: 'create' })
  const join = { operation: 'join', roomId: room.id, pairingCode: room.pairingCode }
  await rooms.exchange('t', 'peer', join)
  await expect(rooms.exchange('t', 'other', join)).rejects.toThrow('Invalid or used room code')
  const waiting = rooms.exchange('t', 'owner', { operation: 'read', roomId: room.id, wait: true })
  await rooms.exchange('t', 'peer', {
    operation: 'send',
    roomId: room.id,
    packet: { kind: 'offer', data: 'dGVzdA==' },
  })
  expect((await waiting).packets).toMatchObject([{ kind: 'offer', seq: 1 }])
  await expect(
    rooms.exchange('t', 'peer', { operation: 'close', roomId: room.id }),
  ).rejects.toThrow('Only the owner')
})

it('orders contracts before callers, reports cycles and excludes incorrect or noisy candidates', () => {
  expect(planDiff(['app.tsx', 'test.test.ts', 'protocol/a.ts']).slices.map((s) => s.title)).toEqual(
    ['contract', 'ui', 'tests'],
  )
  expect(
    migrationWaves([
      { id: 'ui', dependencies: ['core'] },
      { id: 'core', dependencies: [] },
      { id: 'a', dependencies: ['b'] },
      { id: 'b', dependencies: ['a'] },
    ]),
  ).toEqual({ waves: [['core'], ['ui']], blocked: ['a', 'b'] })
  const sample = (id: string, v: number, passed = true) => ({
    id,
    values: Array(20).fill(v),
    passed,
  })
  expect(
    p95Winner([
      sample('base', 100),
      sample('noise', 95),
      sample('wrong', 40, false),
      sample('better', 94),
    ]).winner,
  ).toBe('better')
})

it('dispatches only enabled v2 contributions and never executes a proposed tool', async () => {
  const { db } = services()
  const feedRead = vi.fn<() => never>()
  const extensions = new StudioExtensions(
    db,
    { feedRead, marketplaceSources: vi.fn<() => never>() },
    () => {},
  )
  const authorize = () => {}
  const id = 'v2'
  await extensions.command(
    {
      action: 'stage',
      expectedRevision: 0,
      manifest: {
        id,
        version: 2,
        name: 'Events',
        contributions: [
          {
            id: 'card',
            title: 'Review',
            kind: 'view',
            placement: 'decision-card',
            view: {
              version: 1,
              root: 'main',
              nodes: [{ id: 'main', kind: 'stack', children: [] }],
            },
          },
        ],
        hooks: [
          {
            id: 'review',
            permission: 'propose',
            event: 'approval.requested',
            contributionId: 'card',
          },
        ],
      },
    },
    authorize,
  )
  await extensions.command(
    { action: 'install', id, expectedRevision: 1, componentVersion: 4 },
    authorize,
  )
  expect(extensions.dispatchEvent('approval.requested', 'task')).toMatchObject([
    { permission: 'propose', contributionId: 'card' },
  ])
  await extensions.command({ action: 'disable', id, expectedRevision: 2 }, authorize)
  expect(extensions.dispatchEvent('approval.requested', 'task')).toEqual([])
  expect(feedRead).not.toHaveBeenCalled()
})
