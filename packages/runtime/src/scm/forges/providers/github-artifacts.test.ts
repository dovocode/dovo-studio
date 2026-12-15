import { describe, expect, it, vi } from 'vite-plus/test'
import { HttpError } from '../../../errors.js'
import {
  deleteGithubPullArtifact,
  getGithubPullArtifact,
  listGithubPullArtifacts,
  updateGithubPullArtifact,
  upsertGithubPullArtifact,
  type GithubRunner,
} from './github-artifacts.js'

const repo = {
  nameWithOwner: 'github/pr-artifacts-getting-started',
  url: 'https://github.com/github/pr-artifacts-getting-started',
  host: 'github.com',
  repository: 'github.com/github/pr-artifacts-getting-started',
  path: 'repos/github/pr-artifacts-getting-started',
}

const rawArtifact = {
  id: 299988,
  number: 5,
  type: 'embedded_html' as const,
  name: 'Visual Diff',
  body: '<!doctype html><html><body>Diff</body></html>',
  commit_oid: '969d614991210b9c6120bee0fe6ddd47afd1f1c6',
  creator: { id: 41898282, login: 'github-actions[bot]' },
  updated_by_actor: { id: 41898282, login: 'github-actions[bot]' },
  created_at: '2026-12-14T21:34:17Z',
  updated_at: '2026-12-14T21:34:17Z',
}

describe('github pull request artifacts provider', () => {
  it('lists pull request artifacts with commit scope and maps fields', async () => {
    const run = vi.fn<GithubRunner>(async () => JSON.stringify([rawArtifact]))
    const result = await listGithubPullArtifacts(run, repo, {
      number: 1,
      commitScope: 'all',
      page: 2,
      perPage: 10,
    })
    expect(run).toHaveBeenCalledWith([
      'api',
      '--hostname',
      'github.com',
      'repos/github/pr-artifacts-getting-started/pulls/1/artifacts?commit_oid=all&page=2&per_page=10',
    ])
    expect(result).toEqual({
      commitScope: 'all',
      hasNextPage: false,
      items: [
        {
          id: 299988,
          number: 5,
          type: 'embedded_html',
          name: 'Visual Diff',
          body: '<!doctype html><html><body>Diff</body></html>',
          commitOid: '969d614991210b9c6120bee0fe6ddd47afd1f1c6',
          creator: { id: 41898282, login: 'github-actions[bot]' },
          updatedBy: { id: 41898282, login: 'github-actions[bot]' },
          createdAt: '2026-12-14T21:34:17Z',
          updatedAt: '2026-12-14T21:34:17Z',
          url: 'https://github.com/github/pr-artifacts-getting-started/pull/1/artifacts/5',
        },
      ],
    })
  })

  it('fetches artifact detail with version history', async () => {
    const run = vi.fn<GithubRunner>(async () =>
      JSON.stringify({
        artifact: rawArtifact,
        versions: [
          {
            version: 2,
            name: 'Visual Diff',
            body: '<!doctype html><html><body>V2</body></html>',
            commit_oid: '969d614991210b9c6120bee0fe6ddd47afd1f1c6',
            actor: { id: 1, login: 'monalisa' },
            created_at: '2026-12-15T10:00:00Z',
          },
        ],
        has_next_page: false,
      }),
    )
    const result = await getGithubPullArtifact(run, repo, { number: 1, artifactNumber: 5 })
    expect(run).toHaveBeenCalledWith([
      'api',
      '--hostname',
      'github.com',
      'repos/github/pr-artifacts-getting-started/pulls/1/artifacts/5?page=1&per_page=30',
    ])
    expect(result.artifact.number).toBe(5)
    expect(result.versions).toEqual([
      {
        version: 2,
        name: 'Visual Diff',
        body: '<!doctype html><html><body>V2</body></html>',
        commitOid: '969d614991210b9c6120bee0fe6ddd47afd1f1c6',
        actor: { id: 1, login: 'monalisa' },
        createdAt: '2026-12-15T10:00:00Z',
      },
    ])
  })

  it('upserts, updates, and deletes pull request artifacts over stdin JSON', async () => {
    const run = vi.fn<GithubRunner>(async () => JSON.stringify(rawArtifact))
    const upserted = await upsertGithubPullArtifact(run, repo, {
      number: 1,
      name: 'Visual Diff',
      type: 'embedded_html',
      body: rawArtifact.body,
      commitOid: rawArtifact.commit_oid,
    })
    expect(run).toHaveBeenCalledWith(
      [
        'api',
        '--hostname',
        'github.com',
        '--method',
        'PUT',
        'repos/github/pr-artifacts-getting-started/pulls/1/artifacts/Visual%20Diff',
        '--input',
        '-',
      ],
      JSON.stringify({
        type: 'embedded_html',
        body: rawArtifact.body,
        commit_oid: rawArtifact.commit_oid,
      }),
    )
    expect(upserted.artifact.number).toBe(5)

    run.mockClear()
    await updateGithubPullArtifact(run, repo, {
      number: 1,
      artifactNumber: 5,
      body: '<!doctype html><html><body>Updated</body></html>',
    })
    expect(run).toHaveBeenCalledWith(
      [
        'api',
        '--hostname',
        'github.com',
        '--method',
        'PATCH',
        'repos/github/pr-artifacts-getting-started/pulls/1/artifacts/5',
        '--input',
        '-',
      ],
      JSON.stringify({ body: '<!doctype html><html><body>Updated</body></html>' }),
    )

    run.mockClear()
    run.mockResolvedValueOnce('')
    expect(await deleteGithubPullArtifact(run, repo, { number: 1, artifactNumber: 5 })).toEqual({
      ok: true,
    })
    expect(run).toHaveBeenCalledWith([
      'api',
      '--hostname',
      'github.com',
      '--method',
      'DELETE',
      'repos/github/pr-artifacts-getting-started/pulls/1/artifacts/5',
    ])
  })

  it('translates 404 preview-disabled and 409 conflict responses clearly', async () => {
    const notFound = vi.fn<GithubRunner>(async () => {
      throw new HttpError(404, 'Not Found')
    })
    await expect(listGithubPullArtifacts(notFound, repo, { number: 1 })).rejects.toThrow(
      /Feature Preview/i,
    )

    const conflict = vi.fn<GithubRunner>(async () => {
      throw new HttpError(409, 'Conflict')
    })
    await expect(
      upsertGithubPullArtifact(conflict, repo, {
        number: 1,
        name: 'Visual Diff',
        type: 'generic',
        body: '# Markdown',
      }),
    ).rejects.toThrow(/type cannot be changed/i)
  })
})
