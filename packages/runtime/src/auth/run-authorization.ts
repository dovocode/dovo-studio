import { readBrowserActions } from '../previews/agent-browser.js'
import { requireStudioPart, studioReadAction } from '../studio/tools.js'
import { matchesTargetedChild } from '../studio/subagent-target.js'
import { decode, permissionPolicyWithinCeiling } from '@dovo/protocol'
import { activeTurnAgent } from '../agent-tools/code-access.js'
import { Schema } from 'effect'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { isRunToken } from './run-credentials.js'
import { agentDashboardAction, agentDashboardReadActions } from '../dashboards/agent-command.js'

const allowed = new Set([
  '/api/studio/tools',
  '/api/linked-projects',
  '/api/agent/question',
  '/api/agent/a2ui',
  '/api/agent/mcp-events',
  '/api/agent/code-tools',
  '/api/agent/vision',
  '/api/agent/help',
  '/api/agent/conversation',
  '/api/agent/pipeline',
  '/api/agent/todos',
  '/api/agent/workflow',
  '/api/agent/dashboards',
  '/api/agent/studio-extensions',
  '/api/agent/secure-input',
  '/api/agent/skill',
  '/api/agent/skill-proposal',
  '/api/agent/bot-wakeup',
  '/api/agent/bot-mcp',
  '/api/agent/bot-item',
  '/api/agent/bot-suggest',
  '/api/agent/task-checkpoint',
  '/api/agent/model-race',
  '/api/agent/diff-hunks',
  '/api/agent/second-model-review',
  '/api/agent/recall-context',
  '/api/agent/checkpoint-rewind',
  '/api/agent/live-preview',
  '/api/agent/check-file-collisions',
  '/api/agent/analyze-blast-radius',
  '/api/agent/daily-digest',
  '/api/agent/export-session-brief',
  '/api/agent/linked-pr-plan',
  '/api/agent/propose-project-rule',
  '/api/agent/env-doctor',
  '/api/agent/visual-diff',
  '/api/agent/thread-prepare',
  '/api/subagents/spawn',
  '/api/subagents/list',
  '/api/subagents/send',
  '/api/subagents/answer',
  '/api/subagents/read',
  '/api/subagents/wait',
  '/api/subagents/cancel',
  '/api/subagents/detach',
  '/api/memory/agent/list',
  '/api/memory/agent/history',
  '/api/memory/agent/read',
  '/api/memory/agent/write',
  '/api/memory/agent/delete',
  '/api/artifacts/list',
  '/api/artifacts/read',
  '/api/artifacts/create',
  '/api/artifacts/update',
  '/api/pipeline-watch',
  '/api/pull-request-watch',
  '/api/previews/browser/agent',
  '/api/previews/devices',
  '/api/previews/action',
  '/api/previews/simulator/open',
  '/api/previews/simulator/input',
  '/api/device-hosts/install',
  '/api/device-hosts/deploy',
  '/api/device-hosts/forward',
  '/api/device-hosts/forward/stop',
  '/api/terminals/run',
  '/api/terminals/summary',
  '/api/terminals/send',
  '/api/terminals/screen',
  '/api/terminals/close',
  '/api/terminals/update',
  '/api/terminals/ticket',
])
const denied = () => {
  throw new HttpError(403, 'Operation is outside this agent run’s scope')
}
const record = (value: unknown) => decode(Schema.Record(Schema.String, Schema.Unknown), value)

export function authorizeRunEndpoint(
  s: Services,
  token: string,
  method: string | undefined,
  path: string,
) {
  const grant = s.runCredentials.authenticate(token)
  if (method !== 'POST' || !allowed.has(path)) denied()
  return grant
}

export function authorizeRunRoute(
  s: Services,
  token: string,
  method: string | undefined,
  path: string,
  value: unknown,
) {
  const grant = authorizeRunEndpoint(s, token, method, path)
  const input = record(value)
  if (path === '/api/terminals/update') {
    authorizeRunTerminal(s, token, typeof input.id === 'string' ? input.id : '')
    // Naming does not grant access to pin, settle, snooze, or restore a terminal.
    if (
      !Object.hasOwn(input, 'title') ||
      Object.keys(input).some((key) => key !== 'id' && key !== 'title')
    )
      denied()
    return grant
  }
  if (
    [
      '/api/terminals/ticket',
      '/api/terminals/close',
      '/api/terminals/summary',
      '/api/terminals/send',
      '/api/terminals/screen',
    ].includes(path)
  ) {
    authorizeRunTerminal(s, token, typeof input.id === 'string' ? input.id : '')
    return grant
  }
  if (input.taskId !== grant.taskId) denied()
  const ownsRun =
    input.parentRunId === grant.runId ||
    (grant.bindingId !== undefined && input.parentRunId === grant.bindingId)
  if (input.parentRunId !== undefined && !ownsRun) denied()
  // Endpoints that admit child work or durable mutations must name this exact run.
  if (
    (path.startsWith('/api/subagents/') ||
      path.endsWith('-watch') ||
      path.startsWith('/api/agent/') ||
      ['/api/artifacts/create', '/api/artifacts/update', '/api/linked-projects'].includes(path)) &&
    !ownsRun
  )
    denied()
  // Conversation questions and progress are allowed in read-only runs. They never
  // grant filesystem access or change another thread's configuration.
  if (
    path === '/api/agent/secure-input' &&
    (grant.readOnly || (grant.sandboxMode && grant.sandboxMode !== 'danger-full-access'))
  )
    denied()
  if (
    path === '/api/agent/dashboards' &&
    grant.readOnly &&
    !agentDashboardReadActions.includes(agentDashboardAction(input.command))
  )
    denied()
  if (
    path === '/api/agent/bot-mcp' &&
    (!grant.memoryScopes.includes('bot') ||
      (grant.readOnly && record(input.command).action !== 'list'))
  )
    denied()
  if (
    path === '/api/agent/bot-wakeup' &&
    (!grant.memoryScopes.includes('bot') ||
      (grant.readOnly && record(input.command).action !== 'list'))
  )
    denied()
  if (
    path === '/api/agent/bot-item' &&
    (!grant.memoryScopes.includes('bot') ||
      (grant.readOnly && !['list', 'show'].includes(String(record(input.command).action ?? ''))))
  )
    denied()
  if (
    path === '/api/agent/bot-suggest' &&
    !(grant.botSuggestEnabled || grant.memoryScopes.includes('bot'))
  )
    denied()
  if (
    path === '/api/agent/model-race' &&
    grant.readOnly &&
    record(input.command).action !== 'status'
  )
    denied()
  if (path === '/api/agent/diff-hunks' && grant.readOnly && record(input.command).action !== 'list')
    denied()
  if (
    path === '/api/agent/second-model-review' &&
    grant.readOnly &&
    record(input.command).action !== 'read'
  )
    denied()
  if (
    path === '/api/agent/checkpoint-rewind' &&
    grant.readOnly &&
    record(input.command).action !== 'list'
  )
    denied()
  if (path.startsWith('/api/agent/')) return grant
  if (path === '/api/studio/tools') {
    if (!ownsRun) denied()
    const part = typeof input.part === 'string' ? input.part : ''
    requireStudioPart(s, part, grant)
    const command = record(input.command)
    if (grant.readOnly && !studioReadAction(part, command.action, command)) denied()
    return grant
  }
  if (path === '/api/linked-projects') {
    const command = record(input.command)
    if (grant.readOnly && command.action === 'add') denied()
    return grant
  }
  if (path.startsWith('/api/subagents/')) {
    if (path === '/api/subagents/spawn') {
      const parent = activeTurnAgent(s.store, grant.taskId)
      if (!parent || !permissionPolicyWithinCeiling(grant.permissions, parent)) denied()
    }
    if (
      [
        '/api/subagents/read',
        '/api/subagents/wait',
        '/api/subagents/cancel',
        '/api/subagents/detach',
        '/api/subagents/send',
        '/api/subagents/answer',
      ].includes(path)
    ) {
      const targetIds =
        path === '/api/subagents/wait' && Array.isArray(input.ids) ? input.ids : [input.id]
      if (!targetIds.length) denied()
      const tasks = s.store.get().tasks
      const watches = s.threadWatch.list(grant.taskId)
      const parentSummary = s.store.taskSummary(grant.taskId)
      for (const targetId of targetIds) {
        if (typeof targetId !== 'string' || !targetId) denied()
        const child = tasks.find((task) => task.id === targetId)
        const targeted = watches.some(
          (watch) => watch.delegated && matchesTargetedChild(s.runtimeId, watch, targetId),
        )
        const native =
          path !== '/api/subagents/send' &&
          parentSummary.subagents?.some(
            (agent) => agent.source !== 'dovo' && agent.completionId === targetId,
          )
        const savedNative =
          path !== '/api/subagents/send' &&
          targetId.startsWith('native-result:') &&
          parentSummary.subagentInbox?.some((message) => message.subagentResultId === targetId)
        if (
          child?.delegation?.parentTaskId !== grant.taskId &&
          !targeted &&
          !native &&
          !savedNative
        )
          denied()
      }
    }
    // Child access narrowing is enforced by Tasks.subagentSpawn, including read-only parents.
    return grant
  }
  if (path.startsWith('/api/memory/')) {
    if (path === '/api/memory/agent/history') {
      if (!grant.memoryScopes.includes('bot')) denied()
      return grant
    }
    if (!grant.memoryScopes.some((scope) => scope === input.scope)) denied()
    if (grant.readOnly && !['/api/memory/agent/list', '/api/memory/agent/read'].includes(path))
      denied()
  } else if (path.startsWith('/api/artifacts/')) {
    if (!grant.artifacts) denied()
    if (grant.readOnly && !['/api/artifacts/list', '/api/artifacts/read'].includes(path)) denied()
    // Artifacts resolves IDs and attached revisions against taskId itself.
  } else if (path === '/api/pipeline-watch' || path === '/api/pull-request-watch') {
    if (
      grant.readOnly ||
      !(path === '/api/pipeline-watch' ? grant.pipelineWatching : grant.pullRequestWatching)
    )
      denied()
  } else if (path === '/api/previews/browser/agent') {
    const command = record(input.command)
    const isReadOnlyBrowser =
      command.action === 'batch'
        ? Array.isArray(command.steps) &&
          command.steps.length > 0 &&
          command.steps.every(
            (step) =>
              step &&
              typeof step === 'object' &&
              'action' in step &&
              readBrowserActions.some((action) => action === (step as { action?: unknown }).action),
          )
        : readBrowserActions.some((action) => action === command.action)
    if (grant.readOnly && !isReadOnlyBrowser) denied()
  } else if (path === '/api/terminals/run') {
    if (
      grant.readOnly ||
      (grant.sandboxMode && grant.sandboxMode !== 'danger-full-access') ||
      input.newTerminal !== true
    )
      denied()
  } else {
    if (!grant.deviceHub) denied()
    // The task tool promises loopback-only forwarding; exposing the SSH host to
    // its network is a separate human-client operation.
    if (path === '/api/device-hosts/forward' && input.exposeToNetwork === true) denied()
    if (
      grant.readOnly &&
      path !== '/api/previews/devices' &&
      !(
        path === '/api/previews/action' &&
        ['screenshot', 'apps', 'capabilities', 'readiness', 'ui_snapshot', 'ui_wait'].some(
          (action) => input.action === action,
        )
      )
    )
      denied()
    if (
      path === '/api/previews/simulator/input' &&
      s.simulators.taskId(typeof input.id === 'string' ? input.id : '') !== grant.taskId
    )
      denied()
  }
  return grant
}

export function authorizeRunTerminal(s: Services, token: string, id: string) {
  const grant = s.runCredentials.authenticate(token)
  if (
    grant.readOnly ||
    (grant.sandboxMode && grant.sandboxMode !== 'danger-full-access') ||
    !grant.terminals.has(id) ||
    s.terminals.get(id).info.taskId !== grant.taskId
  )
    denied()
  return grant
}

/** Revalidate delayed operations without admitting run credentials to device/admin authentication. */
export function authenticateRuntimeOperation(s: Services, token: string) {
  if (isRunToken(token)) return s.runCredentials.authenticate(token)
  return s.devices.authenticate(token)
}
