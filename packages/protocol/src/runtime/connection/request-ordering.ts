/** These POST endpoints read saved state and need only their own project/thread prerequisites.
 * Keep unknown endpoints behind the full write barrier until their contract is checked. */
const independentReads = new Set([
  '/api/scm/source/identity',
  '/api/scm/pulls/overview',
  '/api/scm/pulls/detail',
  '/api/scm/pulls/options/read',
  '/api/scm/work/options',
  '/api/scm/work/issues/list',
  '/api/scm/work/issues/detail',
  '/api/scm/work/pipelines/list',
  '/api/scm/work/pipelines/detail',
  '/api/scm/work/pipelines/compare',
  '/api/scm/work/pipelines/definitions',
  '/api/scm/file-preview',
  '/api/scm/jira/projects/read',
  '/api/agents/availability',
  '/api/activity',
  '/api/review/task/read',
  '/api/tasks/history',
  '/api/tasks/file/preview',
  '/api/tasks/commits/file-preview',
  '/api/tasks/side-thread/file-preview',
  '/api/tasks/message-observations',
  '/api/tasks/native-skills',
  '/api/tasks/waiting',
  '/api/tasks/barriers/list',
  '/api/tasks/completion-watch/list',
  '/api/tasks/media',
  '/api/tasks/composer-history',
  '/api/notifications/viewer-presence',
  '/api/workflows/dynamic/list',
  '/api/swarms/list',
  '/api/artifacts/list',
  '/api/artifacts/comments/list',
  '/api/terminals/servers',
  '/api/attachments/read',
  '/api/attachments/ocr',
])

const independentReadActions: Readonly<Record<string, ReadonlySet<string>>> = {
  '/api/tasks/selective-compact': new Set(['list']),
  '/api/agents/mcp/oauth': new Set(['thread-warnings']),
}

function isIndependentRead(path: string, input: unknown, method = 'POST') {
  if (method !== 'POST') return false
  if (independentReads.has(path)) return true
  const actions = independentReadActions[path]
  if (!actions || !input || typeof input !== 'object' || !('action' in input)) return false
  return typeof input.action === 'string' && actions.has(input.action)
}

export function requestNeedsWorkspaceSync(path: string, method = 'POST', input?: unknown) {
  return (
    method !== 'GET' &&
    !(method === 'POST' && (path === '/api/tasks/cancel' || isIndependentRead(path, input, method)))
  )
}

/** A pure read still depends on a project or thread this editor has just changed. */
export function requestReadWorkspaceDependency(path: string, input: unknown, method = 'POST') {
  if (!isIndependentRead(path, input, method) || !input || typeof input !== 'object')
    return undefined
  if (path === '/api/notifications/viewer-presence') return undefined
  return {
    repositoryId:
      'repositoryId' in input && typeof input.repositoryId === 'string'
        ? input.repositoryId
        : undefined,
    taskId:
      path.startsWith('/api/tasks/') && 'id' in input && typeof input.id === 'string'
        ? input.id
        : 'taskId' in input && typeof input.taskId === 'string'
          ? input.taskId
          : undefined,
  }
}

const taskCommands = new Set([
  '/api/tasks/message',
  '/api/tasks/steer',
  '/api/tasks/queue',
  '/api/tasks/lifecycle',
  '/api/tasks/viewed',
  '/api/tasks/compact',
  '/api/tasks/new-session',
  '/api/tasks/continue-harness',
])
export function requestWorkspaceTask(path: string, input: unknown) {
  return taskCommands.has(path) &&
    input !== null &&
    typeof input === 'object' &&
    'id' in input &&
    typeof input.id === 'string'
    ? input.id
    : undefined
}
