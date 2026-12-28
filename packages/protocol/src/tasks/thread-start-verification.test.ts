import { readFileSync } from 'node:fs'
import { Schema } from 'effect'
import { expect, it } from 'vite-plus/test'
import { confirmedThreadStart } from '../runtime/connection/mutations.js'
import { decode } from '../shared/schema.js'
import { taskSchema } from '../workspace.js'

const ids = Schema.Array(Schema.String)
const scenario = Schema.Struct({
  snapshot: Schema.Struct({ thread: Schema.String, messages: ids, queued: ids, consumed: ids }),
  confirmed: Schema.Boolean,
})
const cases = readFileSync(
  new URL('../../../../verification/thread-start-cases.jsonl', import.meta.url),
  'utf8',
)
  .trim()
  .split('\n')
  .map((line) => decode(scenario, JSON.parse(line)))

it.each(cases)('matches Lean first-send confirmation for %j', ({ snapshot, confirmed }) => {
  const createdAt = '2026-12-15T09:00:00Z'
  const draft = decode(taskSchema, {
    id: 'draft',
    title: 'New thread',
    agentId: '',
    repositoryId: 'repo',
    status: 'draft',
    messages: [],
    files: [],
    example: false,
    draft: '',
    createdAt,
  })
  const message = (id: string) => ({ id, role: 'user' as const, text: 'Hello', createdAt })
  const live = decode(taskSchema, {
    ...draft,
    id: snapshot.thread,
    messages: snapshot.messages.map(message),
    queue: snapshot.queued.map(message),
    consumedMessageIds: snapshot.consumed,
  })
  expect(confirmedThreadStart(live, new Map([['first', draft]]))).toBe(
    confirmed ? draft : undefined,
  )
})
