import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  decode,
  pullArtifactDetailResponseSchema,
  pullArtifactMutationResponseSchema,
  pullArtifactsListResponseSchema,
} from '@dovo/protocol'
import { startRuntime } from '../index'
import { GithubTransport } from '../scm/git/github-transport'

const cleanup: Array<() => Promise<unknown>> = []

afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
  vi.restoreAllMocks()
})

it('serves GitHub pull request artifact list, detail, upsert, update, delete and advertises snapshot capability', async () => {
  const token = 'pull-artifacts-owner-token-at-least-32-characters'
  const headSha = '969d614991210b9c6120bee0fe6ddd47afd1f1c6'
  const artifacts = new Map<
    number,
    {
      id: number
      number: number
      type: 'generic' | 'embedded_html'
      name: string
      body: string
      commit_oid: string | null
      creator: { id: number; login: string }
      updated_by_actor: { id: number; login: string }
      created_at: string
      updated_at: string
    }
  >([
    [
      4,
      {
        id: 299977,
        number: 4,
        type: 'generic',
        name: 'Assessment',
        body: '# PR Assessment\n\nAll checks passed.',
        commit_oid: headSha,
        creator: { id: 1, login: 'viewer' },
        updated_by_actor: { id: 1, login: 'viewer' },
        created_at: '2026-12-14T19:42:00Z',
        updated_at: '2026-12-14T19:42:00Z',
      },
    ],
  ])

  vi.spyOn(GithubTransport.prototype, 'send').mockImplementation(async (request) => {
    if (request.path === 'user') return JSON.stringify({ id: 1, login: 'viewer' })
    if (request.method === 'GET' && request.path.includes('/pulls/1/artifacts?')) {
      return JSON.stringify([...artifacts.values()])
    }
    if (request.method === 'GET' && request.path.includes('/pulls/1/artifacts/4?')) {
      const current = artifacts.get(4)!
      return JSON.stringify({
        artifact: current,
        versions: [
          {
            version: 2,
            name: current.name,
            body: current.body,
            commit_oid: current.commit_oid,
            actor: current.updated_by_actor,
            created_at: current.updated_at,
          },
          {
            version: 1,
            name: current.name,
            body: '# Earlier assessment',
            commit_oid: null,
            actor: current.creator,
            created_at: current.created_at,
          },
        ],
        has_next_page: false,
      })
    }
    if (request.method === 'PUT' && request.path.endsWith('/pulls/1/artifacts/Visual%20Diff')) {
      const payload = JSON.parse(request.body ?? '{}') as {
        type?: 'generic' | 'embedded_html'
        body: string
        commit_oid?: string
      }
      const created = {
        id: 299988,
        number: 5,
        type: payload.type ?? 'generic',
        name: 'Visual Diff',
        body: payload.body,
        commit_oid: payload.commit_oid ?? null,
        creator: { id: 1, login: 'viewer' },
        updated_by_actor: { id: 1, login: 'viewer' },
        created_at: '2026-12-15T12:00:00Z',
        updated_at: '2026-12-15T12:00:00Z',
      }
      artifacts.set(5, created)
      return JSON.stringify(created)
    }
    if (request.method === 'PATCH' && request.path.endsWith('/pulls/1/artifacts/5')) {
      const payload = JSON.parse(request.body ?? '{}') as { body?: string; commit_oid?: string }
      const existing = artifacts.get(5)!
      const updated = {
        ...existing,
        body: payload.body ?? existing.body,
        commit_oid: payload.commit_oid ?? existing.commit_oid,
        updated_at: '2026-12-15T12:05:00Z',
      }
      artifacts.set(5, updated)
      return JSON.stringify(updated)
    }
    if (request.method === 'DELETE' && request.path.endsWith('/pulls/1/artifacts/5')) {
      artifacts.delete(5)
      return ''
    }
    throw new Error(`Unexpected GitHub request: ${request.method} ${request.path}`)
  })

  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanup.push(() => runtime.close())

  const connection = runtime.services.forges.save({
    provider: 'github',
    name: 'GitHub',
    baseUrl: 'https://github.com',
    credential: 'token',
    token: 'ghp_test_token_for_pull_artifacts',
  })

  const snapshotRes = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(snapshotRes.status).toBe(200)
  expect(await snapshotRes.json()).toMatchObject({ githubPullArtifactsSupported: true })

  const pullUrl = 'https://github.com/github/pr-artifacts-getting-started/pull/1'
  const call = (subpath: string, body: Record<string, unknown>) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/scm/pulls/artifacts/${subpath}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repositoryId: pullUrl,
        connectionId: connection.id,
        number: 1,
        ...body,
      }),
    })

  // List
  const listRes = await call('list', { commitScope: 'current' })
  expect(listRes.status).toBe(200)
  const listed = decode(pullArtifactsListResponseSchema, await listRes.json())
  expect(listed.items).toHaveLength(1)
  expect(listed.items[0]).toMatchObject({
    number: 4,
    name: 'Assessment',
    type: 'generic',
    commitOid: headSha,
    url: `${pullUrl}/artifacts/4`,
  })

  // Detail with versions
  const detailRes = await call('detail', {
    artifactNumber: 4,
    expectedDestination: listed.destination,
    expectedReaderIdentity: listed.readerIdentity,
  })
  expect(detailRes.status).toBe(200)
  const detailed = decode(pullArtifactDetailResponseSchema, await detailRes.json())
  expect(detailed.versions).toHaveLength(2)

  // Upsert HTML artifact
  const upsertRes = await call('upsert', {
    name: 'Visual Diff',
    type: 'embedded_html',
    body: '<!doctype html><html><body><h1>Before/After</h1></body></html>',
    commitOid: headSha,
    expectedDestination: listed.destination,
    expectedReaderIdentity: listed.readerIdentity,
  })
  expect(upsertRes.status).toBe(200)
  const upserted = decode(pullArtifactMutationResponseSchema, await upsertRes.json())
  expect(upserted.artifact).toMatchObject({ number: 5, name: 'Visual Diff', type: 'embedded_html' })

  // Reject invalid digits-only name
  const invalidName = await call('upsert', {
    name: '12345',
    type: 'generic',
    body: 'bad',
  })
  expect(invalidName.status).toBe(400)

  // Update HTML artifact
  const updateRes = await call('update', {
    artifactNumber: 5,
    body: '<!doctype html><html><body><h1>Updated</h1></body></html>',
    expectedDestination: listed.destination,
    expectedReaderIdentity: listed.readerIdentity,
  })
  expect(updateRes.status).toBe(200)
  expect(
    decode(pullArtifactMutationResponseSchema, await updateRes.json()).artifact.body,
  ).toContain('Updated')

  // Delete HTML artifact
  const deleteRes = await call('delete', {
    artifactNumber: 5,
    expectedDestination: listed.destination,
    expectedReaderIdentity: listed.readerIdentity,
  })
  expect(deleteRes.status).toBe(200)
  expect(await deleteRes.json()).toEqual({ ok: true })
  expect(artifacts.has(5)).toBe(false)
})
