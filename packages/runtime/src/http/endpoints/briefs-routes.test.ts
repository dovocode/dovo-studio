import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  briefDetailSchema,
  briefGrantCreateResponseSchema,
  briefListResponseSchema,
  briefPrototypeFilesResponseSchema,
  briefSaveResponseSchema,
  decode,
  snapshotSchema,
} from '@dovo/protocol'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'

vi.setConfig({ testTimeout: 60_000 })
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const ownerToken = 'briefs-route-owner-token-at-least-32-chars'
const deviceToken = 'briefs-paired-device-token-at-least-32-chars'

async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'PI_CODING_AGENT_DIR', 'XDG_CONFIG_HOME']) {
    vi.stubEnv(key, join(f.directory, key))
  }
  vi.stubEnv('DOVO_TERMINAL_HOLDER_SUPERVISOR', '')
  cleanups.push(async () => {
    vi.unstubAllEnvs()
  })
  const runtime = await startRuntime({
    databasePath: join(f.directory, 'runtime.sqlite'),
    ownerToken,
    port: 0,
  })
  cleanups.push(runtime.close)
  runtime.services.store.update(() => ({ ...f.workspace, tasks: [] }))
  runtime.services.devices.add('Paired laptop', deviceToken)

  const post = (path: string, input: unknown, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${deviceToken}`,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(input),
    })

  return { runtime, f, post }
}

it('advertises briefsSupported and serves paired HTTP CRUD, prototypes, publish snapshots, and revocable external grants', async () => {
  const { runtime, f, post } = await setup()
  const repoId = f.workspace.repositories[0]?.id

  const snapRes = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
    headers: { Authorization: `Bearer ${deviceToken}` },
  })
  expect(snapRes.status).toBe(200)
  const snapshot = decode(snapshotSchema, await snapRes.json())
  expect(snapshot.briefsSupported).toBe(true)

  // Agent device access is blocked on human Brief endpoints.
  const blockedRes = await post('briefs/list', {}, { 'x-dovo-agent-access': '1' })
  expect(blockedRes.status).toBe(403)

  // Create Brief over plain HTTP with paired device token.
  const createdRes = await post('briefs/save', {
    repositoryId: repoId,
    title: 'Checkout Redesign',
    summary: 'Durable decisions, spec pages, and HTML prototypes.',
  })
  expect(createdRes.status).toBe(200)
  const { brief } = decode(briefSaveResponseSchema, await createdRes.json())

  // Create decision, page, work item, and immutable prototype.
  const decisionRes = await post('briefs/decision/save', {
    briefId: brief.id,
    title: 'Use optimistic revision checks',
    ruling: 'Require expectedRevision on all concurrent mutations.',
    status: 'local-accepted',
  })
  expect(decisionRes.status).toBe(200)

  const pageRes = await post('briefs/page/save', {
    briefId: brief.id,
    title: 'Architecture Notes',
    body: '# Architecture\n\nZero two-way sync.',
  })
  expect(pageRes.status).toBe(200)

  const workRes = await post('briefs/work/save', {
    briefId: brief.id,
    title: 'Add checkout prototype viewer',
    decisionKeys: ['0001'],
  })
  expect(workRes.status).toBe(200)

  const protoRes = await post('briefs/prototype/save', {
    briefId: brief.id,
    title: 'Checkout Flow v1',
    entryPath: 'index.html',
    files: [{ path: 'index.html', mediaType: 'text/html', content: '<h1>Prototype v1</h1>' }],
  })
  expect(protoRes.status).toBe(200)
  const protoJson = (await protoRes.json()) as { prototype: { id: string } }

  const filesRes = await post('briefs/prototype/files', {
    briefId: brief.id,
    prototypeId: protoJson.prototype.id,
  })
  expect(filesRes.status).toBe(200)
  const filesData = decode(briefPrototypeFilesResponseSchema, await filesRes.json())
  expect(filesData.files[0]?.content).toContain('Prototype v1')

  // List & Get Brief detail.
  const listRes = await post('briefs/list', { repositoryId: repoId })
  expect(listRes.status).toBe(200)
  const listData = decode(briefListResponseSchema, await listRes.json())
  expect(listData.briefs).toHaveLength(1)
  expect(listData.briefs[0]?.counts.acceptedDecisions).toBe(1)

  const detailRes = await post('briefs/get', { id: brief.id })
  expect(detailRes.status).toBe(200)
  const detail = decode(briefDetailSchema, await detailRes.json())
  expect(detail.decisions).toHaveLength(1)
  expect(detail.pages).toHaveLength(1)
  expect(detail.workItems).toHaveLength(1)
  expect(detail.prototypes).toHaveLength(1)

  // Publish snapshot for encrypted sharing excludes draft decisions.
  const pubRes = await post('briefs/publish-snapshot', { id: brief.id })
  expect(pubRes.status).toBe(200)
  const pubJson = (await pubRes.json()) as {
    snapshot: { brief: { title: string }; decisions: unknown[] }
  }
  expect(pubJson.snapshot.brief.title).toBe('Checkout Redesign')
  expect(pubJson.snapshot.decisions).toHaveLength(1)

  // Per-Brief external grant authenticates /api/briefs/external/command until revoked.
  const grantRes = await post('briefs/grant/create', { briefId: brief.id, label: 'Cursor' })
  expect(grantRes.status).toBe(200)
  const { grant, token: briefToken } = decode(briefGrantCreateResponseSchema, await grantRes.json())

  const extOk = await fetch(`http://127.0.0.1:${runtime.port}/api/briefs/external/command`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${briefToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ command: { action: 'get_context' } }),
  })
  expect(extOk.status).toBe(200)
  const extBody = (await extOk.json()) as { brief: { id: string } }
  expect(extBody.brief.id).toBe(brief.id)

  // Device token is rejected on external grant route.
  const extDeviceRejected = await post('briefs/external/command', {
    command: { action: 'get_context' },
  })
  expect(extDeviceRejected.status).toBe(401)

  // Revoking grant immediately rejects subsequent external calls.
  const revokeRes = await post('briefs/grant/revoke', { briefId: brief.id, grantId: grant.id })
  expect(revokeRes.status).toBe(200)
  const extAfterRevoke = await fetch(
    `http://127.0.0.1:${runtime.port}/api/briefs/external/command`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${briefToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ command: { action: 'get_context' } }),
    },
  )
  expect(extAfterRevoke.status).toBe(401)
})
