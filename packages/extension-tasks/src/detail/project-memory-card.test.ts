import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ClientVault, KnowledgeSearchHit } from '@dovo/protocol'
import { expect, it, vi } from 'vite-plus/test'
import { KnowledgeHits, ProjectMemoryCard, ProjectVaultSummary } from './project-memory-card'

const fleet = vi.hoisted(() => ({ snapshot: {} as Record<string, boolean> }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (store: typeof fleet) => unknown) => select(fleet),
}))
vi.mock('@dovo/studio-core/use-fleet', () => {
  const fail = () => {
    throw new Error('A closed card must not read')
  }
  return { useFleetClient: fail, useFleetRead: fail }
})

const vault: ClientVault = {
  id: 'vault-1',
  name: 'Acme',
  slug: 'acme',
  repositoryIds: ['repo-1'],
  memoryNamespace: 'acme',
  isolationRoot: '/home/dev/.dovo/vaults/acme',
  botIds: [],
  strictIsolation: true,
  createdAt: '2026-12-29T10:00:00.000Z',
  updatedAt: '2026-12-29T10:00:00.000Z',
}

it('stays hidden on an older computer and reads nothing while it is closed', () => {
  const render = () =>
    renderToStaticMarkup(createElement(ProjectMemoryCard, { repositoryId: 'repo-1' }))
  fleet.snapshot = {}
  expect(render()).toBe('')
  fleet.snapshot = { clientVaultsSupported: true }
  expect(render()).toContain('Project memory &amp; vault')
})

it('shows the isolation and root of the vault', () => {
  const render = (value?: ClientVault) =>
    renderToStaticMarkup(createElement(ProjectVaultSummary, { vault: value }))
  expect(render(vault)).toContain('Isolated')
  expect(render(vault)).toContain('/home/dev/.dovo/vaults/acme')
  expect(render({ ...vault, strictIsolation: false })).toContain('Shared')
  expect(render()).toContain('This project is not in a client vault.')
})

it('marks an outdated record and reports an empty search', () => {
  const hit: KnowledgeSearchHit = {
    documentId: 'doc-1',
    kind: 'episodic_lesson',
    title: 'Retry webhooks',
    snippet: 'Use one idempotency key.',
    score: 1,
    ftsScore: 1,
    vectorScore: 1,
    stale: true,
  }
  const render = (hits: KnowledgeSearchHit[]) =>
    renderToStaticMarkup(createElement(KnowledgeHits, { hits }))
  expect(render([hit])).toContain('Out of date')
  expect(render([])).toContain('No matching records.')
})
