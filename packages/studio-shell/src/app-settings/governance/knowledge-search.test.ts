import { expect, it } from 'vite-plus/test'
import type { KnowledgeSearchHit } from '@dovo/protocol'
import { knowledgeScope, receiveKnowledge, shownKnowledge } from './knowledge-search'

const hits = [{ documentId: 'secret', title: 'Client contract' }] as KnowledgeSearchHit[]
const vault = knowledgeScope('client-vault', 'here')

it('never shows the hits of a client vault in another project or on another computer', () => {
  const answered = receiveKnowledge(
    { scope: vault, requestId: 1 },
    { scope: vault, requestId: 1, hits },
  )
  expect(shownKnowledge(answered, vault)?.hits).toEqual(hits)
  expect(shownKnowledge(answered, knowledgeScope('website', 'here'))).toBeUndefined()
  expect(shownKnowledge(answered, knowledgeScope('client-vault', 'nas'))).toBeUndefined()
})

it('drops an answer that arrives after a newer search or after a project switch', () => {
  const newer = { scope: vault, requestId: 2 }
  expect(receiveKnowledge(newer, { scope: vault, requestId: 1, hits })).toBe(newer)
  expect(receiveKnowledge(undefined, { scope: vault, requestId: 1, hits })).toBeUndefined()
})
