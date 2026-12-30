import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { KnowledgeSearchHit, RuntimeSnapshot, TacticCapsule } from '@dovo/protocol'
import type { FleetClient } from '@dovo/studio-core/fleet-client'
import { PastFixList } from './past-fixes'
import { findPastFixes, pastFixSources } from './past-fixes-model'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))

const command = { command: 'pnpm test', output: "TypeError: Cannot read 'token' of undefined" }
const hit: KnowledgeSearchHit = {
  documentId: 'note-1',
  kind: 'episodic_lesson',
  title: 'Session token',
  snippet: 'Load the session before you read its token.',
  score: 1,
  ftsScore: 1,
  vectorScore: 1,
}
const capsule = (id: string, changes: Partial<TacticCapsule> = {}): TacticCapsule => ({
  id,
  contentHash: 'a'.repeat(64),
  language: 'typescript',
  errorClass: 'TypeError',
  preconditionKind: 'null_guard',
  astPattern: 'session.token',
  astRewrite: 'session?.token',
  typedHoles: [],
  byteSize: 64,
  verifiedRedOnBase: true,
  verifiedGreenCount: 2,
  privateSuitePassed: true,
  createdAt: '2026-12-29T10:00:00.000Z',
  ...changes,
})
const snapshot = (changes: Partial<RuntimeSnapshot> = {}) =>
  ({
    knowledgeBrainSupported: true,
    tacticCommonsSupported: true,
    workspace: { repositories: [{ id: 'repo' }, { id: 'none', kind: 'scratch' }] },
    ...changes,
  }) as RuntimeSnapshot

function computer(changes: Partial<RuntimeSnapshot> = {}, failing?: string) {
  const requests: { path: string; body: unknown }[] = []
  const client: FleetClient = {
    request: (async (path: string, body: unknown) => {
      requests.push({ path, body })
      if (path === failing) throw new Error('Index is locked')
      return path === '/api/knowledge-brain'
        ? { hits: [hit] }
        : { capsules: [capsule('fix'), capsule('imported', { verifiedGreenCount: 0 })] }
    }) as unknown as FleetClient['request'],
    snapshot: snapshot(changes),
    uiText: (text) => text,
  }
  return { client, requests }
}

describe('past fixes for a failed check', () => {
  it('searches project notes and shared fixes with the error of the check', async () => {
    const { client, requests } = computer()
    expect(await findPastFixes(client, 'repo', command)).toEqual({
      fixes: [
        { kind: 'tactic', capsule: capsule('fix') },
        { kind: 'knowledge', hit },
      ],
      error: '',
    })
    expect(requests.find(({ path }) => path === '/api/knowledge-brain')?.body).toEqual({
      repositoryId: 'repo',
      command: {
        action: 'search',
        query: "TypeError: Cannot read 'token' of undefined pnpm test",
        limit: 3,
      },
    })
  })

  it('asks an older computer only for what it supports', async () => {
    const notesOnly = computer({ tacticCommonsSupported: undefined })
    await findPastFixes(notesOnly.client, 'repo', command)
    expect(notesOnly.requests.map(({ path }) => path)).toEqual(['/api/knowledge-brain'])
    expect(
      pastFixSources(
        snapshot({ knowledgeBrainSupported: undefined, tacticCommonsSupported: undefined }),
        'repo',
      ),
    ).toEqual({ notes: false, sharedFixes: false })
    expect(pastFixSources(null, 'repo')).toEqual({ notes: false, sharedFixes: false })
  })

  it('does not search notes for a thread without a project', async () => {
    for (const repositoryId of ['none', 'deleted', '']) {
      const { client, requests } = computer()
      const { fixes } = await findPastFixes(client, repositoryId, command)
      expect(fixes.map(({ kind }) => kind)).toEqual(['tactic'])
      expect(requests.map(({ path }) => path)).toEqual(['/api/tactic-commons'])
    }
  })

  it('keeps the matches of one source when the other one fails', async () => {
    const { client } = computer({}, '/api/knowledge-brain')
    expect(await findPastFixes(client, 'repo', command)).toEqual({
      fixes: [{ kind: 'tactic', capsule: capsule('fix') }],
      error: 'Index is locked',
    })
  })
})

describe('list of past fixes', () => {
  const render = (props: Partial<Parameters<typeof PastFixList>[0]>) =>
    renderToStaticMarkup(createElement(PastFixList, { fixes: [], command, ...props }))

  it('names the source of each match, and offers it only where a message can be written', () => {
    const fixes = [
      { kind: 'tactic' as const, capsule: capsule('fix') },
      { kind: 'knowledge' as const, hit: { ...hit, stale: true } },
    ]
    const html = render({ fixes, onReference: () => {} })
    expect(html).toContain('TypeError · null guard (typescript)')
    expect(html).toContain('Shared fix')
    expect(html).toContain('session?.token')
    expect(html).toContain('Project note · Out of date')
    expect(html.match(/>Add to message</g)).toHaveLength(2)
    expect(render({ fixes })).not.toContain('Add to message')
  })

  it('says so when nothing matches', () => {
    expect(render({})).toContain('No past fix matches this failure.')
  })
})
