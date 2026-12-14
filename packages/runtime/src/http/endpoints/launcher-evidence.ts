import {
  decode,
  launcherEvidenceRequestSchema,
  launcherEvidenceSchema,
  rankSemanticSpans,
  redactCredentialText,
  type SemanticCandidate,
} from '@dovo/protocol'
import { runSemanticSearchTool } from '../../agent-tools/code-intel-tools.js'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

export async function launcherEvidence(s: Services, raw: unknown) {
  const { taskId, query } = decode(launcherEvidenceRequestSchema, raw)
  const task = s.store
    .get()
    .tasks.find((t) => t.id === taskId && !t.archived && !t.archivedAt && !t.replica)
  const repository = s.store
    .get()
    .repositories.find((r) => r.id === task?.repositoryId && !r.archived && !r.kind)
  if (!task || !repository) throw new HttpError(404, 'Choose a current thread in a Git project.')
  const { hits } = await runSemanticSearchTool(s, taskId, { query, limit: 20 })
  const extra: SemanticCandidate[] = []
  for (const event of s.activity.list('', '', 0, taskId, true, 80).events) {
    if (event.kind === 'reasoning') continue
    extra.push({
      id: 'activity:' + event.id,
      kind: 'thread',
      title: event.kind + ' · ' + event.time,
      text: event.summary,
    })
  }
  for (const item of s.botItems.list(taskId).slice(0, 40)) {
    extra.push({
      id: 'integration:' + item.id,
      kind: 'thread',
      title: item.title,
      text: item.description + '\n' + item.doneMeans,
    })
  }
  const sources = [...hits, ...rankSemanticSpans(query, extra, 12)]
    .sort((a, b) => b.score - a.score)
    .slice(0, 20)
  return decode(launcherEvidenceSchema, {
    hits: sources.map((hit) => ({
      kind: hit.id.startsWith('activity:')
        ? 'activity'
        : hit.id.startsWith('integration:')
          ? 'integration'
          : hit.kind,
      title: redactCredentialText(hit.title).slice(0, 256),
      snippet: redactCredentialText(hit.snippet).slice(0, 600),
    })),
  })
}
