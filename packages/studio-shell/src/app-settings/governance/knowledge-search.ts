import type { KnowledgeSearchHit } from '@dovo/protocol'

/** One search belongs to one project on one computer. A client vault can forbid any other use. */
export type KnowledgeSearch = {
  scope: string
  requestId: number
  hits?: readonly KnowledgeSearchHit[]
  error?: string
}

export const knowledgeScope = (repositoryId: string, runtimeId: string | null) =>
  JSON.stringify([repositoryId, runtimeId])

/** Keep an answer only while its own request is still the newest one. */
export const receiveKnowledge = (
  current: KnowledgeSearch | undefined,
  answer: KnowledgeSearch,
): KnowledgeSearch | undefined =>
  current?.requestId === answer.requestId && current.scope === answer.scope ? answer : current

export const shownKnowledge = (search: KnowledgeSearch | undefined, scope: string) =>
  search?.scope === scope ? search : undefined
