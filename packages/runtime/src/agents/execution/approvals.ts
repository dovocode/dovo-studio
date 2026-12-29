import type { Activity } from '../../storage/activity.js'
import { randomUUID } from 'node:crypto'
import { isAbsolute, relative, sep } from 'node:path'
import {
  resolveTaskAgent,
  samePermissionPolicy,
  type PermissionPolicy,
  type Approval,
  type ApprovalDecision,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { WorkspaceStore } from '../../storage/workspace.js'
import type { ApprovalScopes } from './types.js'
import type { RuntimePreferences } from '../../storage/runtime-preferences.js'
// These are command execution inputs and display/context fields, never permission grants.
const commandFields = new Set([
  'command',
  'description',
  'timeout',
  'run_in_background',
  'cwd',
  'threadId',
  'turnId',
  'itemId',
  'approvalId',
  'reason',
  'availableDecisions',
  'commandActions',
  'proposedExecpolicyAmendment',
])
function commandForApproval(detail: string, projectPath: string | undefined) {
  try {
    const value: unknown = JSON.parse(detail)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const fields = value as Record<string, unknown>
    // Unknown fields may carry additional grants. A saved command cannot authorize them.
    if (Object.keys(fields).some((key) => !commandFields.has(key))) return undefined
    if (typeof fields.command !== 'string') return undefined
    if (fields.cwd !== undefined) {
      if (typeof fields.cwd !== 'string' || !isAbsolute(fields.cwd) || !projectPath)
        return undefined
      const path = relative(projectPath, fields.cwd)
      if (path === '..' || path.startsWith('..' + sep) || isAbsolute(path)) return undefined
    }
    return fields.command.trim() || undefined
  } catch {
    return undefined
  }
}
/** How a request left the pending list. Only `decided` records a user or rule decision. */
type ApprovalEnd = 'decided' | 'withdrawn' | 'expired' | 'access-changed' | 'cancelled'
const endedMessages: Record<Exclude<ApprovalEnd, 'decided'>, string> = {
  withdrawn: 'This approval request was withdrawn, or its turn ended.',
  expired: 'This approval expired.',
  'access-changed': 'Access changed. This approval has expired.',
  cancelled: 'This approval was cancelled.',
}
const decisionLabels: Record<ApprovalDecision, string> = {
  approve: 'Allow once',
  session: 'Allow for session',
  always: 'Always allow',
  deny: 'Deny',
}
/** Enough to confirm a lost response after reconnecting. Older outcomes return 404. */
const outcomeLimit = 256
function webUrlForApproval(detail: string): string | undefined {
  try {
    const value: unknown = JSON.parse(detail)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const url = (value as Record<string, unknown>).url
    return typeof url === 'string' && url.trim() ? url.trim() : undefined
  } catch {
    return undefined
  }
}

export class Approvals {
  constructor(
    private activity?: Pick<Activity, 'add'>,
    private store?: WorkspaceStore,
    private preferences?: Pick<RuntimePreferences, 'get'>,
    private onRequested?: (taskId: string, requestId: string) => void,
    private onResolved?: (taskId: string, requestId: string) => void,
  ) {}
  private leaseCheck?: (taskId: string, repositoryId: string, command: string) => boolean
  setLeaseCheck(check: (taskId: string, repositoryId: string, command: string) => boolean) {
    this.leaseCheck = check
  }
  private webFetchSkipChecker?: (url: string) => boolean
  private timeoutPolicyReader?: () => { defaultTimeoutMs: number }
  setWebFetchSkipChecker(check: (url: string) => boolean) {
    this.webFetchSkipChecker = check
  }
  setTimeoutPolicy(read: () => { defaultTimeoutMs: number }) {
    this.timeoutPolicyReader = read
  }
  private requests = new Map<
    string,
    {
      info: Approval
      web: boolean
      editable: boolean
      command?: string
      policy?: PermissionPolicy
      resolve: (decision: ApprovalDecision, end?: ApprovalEnd, recorded?: ApprovalDecision) => void
    }
  >()
  private _revision = 0
  get revision() {
    return this._revision
  }
  private outcomes = new Map<string, { end: ApprovalEnd; decision: ApprovalDecision }>()
  list() {
    return [...this.requests.values()].map((r) => r.info)
  }
  request(
    taskId: string,
    title: string,
    detail: string,
    signal: AbortSignal,
    kind?: 'web' | 'command',
    scopes?: ApprovalScopes,
  ): Promise<ApprovalDecision> {
    return this.requestInternal(taskId, title, detail, signal, kind, scopes, false).then(
      (outcome) => outcome.decision,
    )
  }
  requestWithEdits(
    taskId: string,
    title: string,
    detail: string,
    signal: AbortSignal,
    kind?: 'web' | 'command',
    scopes?: ApprovalScopes,
  ): Promise<{
    decision: ApprovalDecision
    editedArgs?: Record<string, string | boolean | number>
  }> {
    return this.requestInternal(taskId, title, detail, signal, kind, scopes, true)
  }
  private requestInternal(
    taskId: string,
    title: string,
    detail: string,
    signal: AbortSignal,
    kind: 'web' | 'command' | undefined,
    scopes: ApprovalScopes | undefined,
    editable: boolean,
  ): Promise<{
    decision: ApprovalDecision
    editedArgs?: Record<string, string | boolean | number>
  }> {
    if (signal.aborted) return Promise.resolve({ decision: 'deny' as const })
    // Provider adapters classify rule eligibility; tool names and display text are not authority.
    const web = kind === 'web'
    const globalWeb = web && this.preferences?.get().allowWebRequests
    const webUrl = web ? webUrlForApproval(detail) : undefined
    const policySkipWeb = Boolean(web && webUrl && this.webFetchSkipChecker?.(webUrl))
    const task = this.store?.get().tasks.find((item) => item.id === taskId)
    const project = this.store?.get().repositories.find((item) => item.id === task?.repositoryId)
    const command = kind === 'command' ? commandForApproval(detail, project?.path) : undefined
    if (command && task && this.leaseCheck?.(taskId, task.repositoryId, command)) {
      this.activity?.add('approval', taskId, title, {
        command,
        status: 'allowed-by-capability-lease',
      })
      return Promise.resolve({ decision: 'approve' as const })
    }
    if (
      (command && project?.approvedCommands?.includes(command)) ||
      (web && project?.approvedWebRequests) ||
      globalWeb ||
      policySkipWeb
    ) {
      this.activity?.add('approval', taskId, title, {
        command,
        web,
        status: policySkipWeb
          ? 'allowed-by-webfetch-policy'
          : globalWeb
            ? 'allowed-by-runtime-rule'
            : 'allowed-by-project-rule',
      })
      return Promise.resolve({ decision: 'approve' as const })
    }
    const id = randomUUID()
    this.activity?.add('approval', taskId, title, { id, detail, status: 'requested' })
    this.onRequested?.(taskId, id)
    return new Promise((resolve) => {
      const finish = (
        decision: ApprovalDecision,
        end: ApprovalEnd = 'decided',
        recorded: ApprovalDecision = decision,
      ) => {
        if (!this.requests.has(id)) return
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        this.requests.delete(id)
        this._revision++
        this.onResolved?.(taskId, id)
        const editedArgs = decision !== 'deny' && editable ? this.consumeEditedArgs(id) : undefined
        if (decision === 'deny' || !editable) this.consumeEditedArgs(id)
        if (end === 'expired') this.recordTimeout(taskId)
        else if (end === 'decided') this.resetTimeouts(taskId)
        this.outcomes.set(id, { end, decision: recorded })
        if (this.outcomes.size > outcomeLimit)
          this.outcomes.delete(this.outcomes.keys().next().value!)
        // The agent waits on this promise: a failed audit write must not leave it waiting.
        // The audit keeps the user's decision. A saved web rule answers the provider with a
        // single approval, but clients must show "Always allowed".
        try {
          this.activity?.add('approval', taskId, title, {
            id,
            allow: decision !== 'deny',
            decision: recorded,
            status: 'resolved',
            ...(editedArgs ? { editedArgs } : {}),
            ...(end === 'decided' ? {} : { reason: end }),
          })
        } catch (error) {
          console.error('Could not record approval', error)
        }
        resolve({ decision, ...(editedArgs ? { editedArgs } : {}) })
      }
      // The signal aborts when the turn ends or the provider withdraws this request.
      const abort = () => finish('deny', 'withdrawn')
      const timeoutMs = Math.max(
        30_000,
        this.timeoutPolicyReader?.().defaultTimeoutMs ?? 10 * 60 * 1000,
      )
      const createdAtMs = Date.now()
      const timer = setTimeout(() => finish('deny', 'expired'), timeoutMs)
      this.requests.set(id, {
        web,
        editable,
        command,
        policy: task && this.store ? resolveTaskAgent(task, this.store.get().agents) : undefined,
        info: {
          id,
          taskId,
          title,
          detail,
          createdAt: new Date(createdAtMs).toISOString(),
          expiresAt: new Date(createdAtMs + timeoutMs).toISOString(),
          ...(editable ? { editable: true } : {}),
          ...(scopes
            ? {
                scopes: {
                  once: scopes.once ?? true,
                  session: !!scopes.session,
                  always: !!scopes.always,
                },
              }
            : {}),
          rememberRule: project && (command || web) ? (web ? 'web' : 'command') : null,
        },
        resolve: finish,
      })
      this._revision++
      signal.addEventListener('abort', abort, { once: true })
    })
  }
  respond(id: string, allow: boolean, remember = false) {
    return this.decide(id, allow ? (remember ? 'always' : 'approve') : 'deny')
  }
  decide(id: string, decision: ApprovalDecision) {
    const request = this.requests.get(id)
    if (!request) return this.replay(id, decision)
    // Older clients always offer "Allow once". Never widen it to another scope.
    if (decision === 'approve' && request.info.scopes?.once === false)
      throw new HttpError(
        400,
        'This approval does not offer Allow once. Choose one of the scopes it offers.',
      )
    const current = this.store?.get().tasks.find((task) => task.id === request.info.taskId)
    const policy =
      current && this.store ? resolveTaskAgent(current, this.store.get().agents) : undefined
    if (decision !== 'deny' && !samePermissionPolicy(request.policy, policy)) {
      request.resolve('deny', 'access-changed')
      throw new HttpError(409, 'Access changed. This approval has expired.')
    }
    if (decision === 'always') {
      const command = request.command
      const web = request.info.rememberRule === 'web'
      const native = !!request.info.scopes?.always
      const task = this.store?.get().tasks.find((item) => item.id === request.info.taskId)
      if (!native && !command && !web)
        throw new HttpError(400, 'This approval cannot be saved as a project rule.')
      if (native && !command && !web) {
        // The provider persists its own policy amendment; Dovo has no rule to save.
        request.resolve('always')
        return
      }
      if (
        !task?.repositoryId ||
        !this.store ||
        !this.store.get().repositories.some((project) => project.id === task.repositoryId)
      )
        throw new HttpError(400, 'This approval cannot be saved as a project rule.')
      this.store.update((workspace) => ({
        ...workspace,
        repositories: workspace.repositories.map((project) =>
          project.id === task.repositoryId
            ? {
                ...project,
                ...(web ? { approvedWebRequests: true } : {}),
                ...(command && !web
                  ? {
                      approvedCommands: [
                        ...new Set([...(project.approvedCommands ?? []), command]),
                      ],
                    }
                  : {}),
              }
            : project,
        ),
      }))
      // Concurrent searches already waiting for this same project need no second approval.
      if (web) {
        request.resolve('approve', 'decided', 'always')
        this.applyWebRules()
        return
      }
    }
    if (decision === 'session' && !request.info.scopes?.session)
      throw new HttpError(400, 'This approval does not offer a session scope.')
    request.resolve(decision)
  }
  /** A repeated identical decision confirms the original outcome. A conflicting one fails. */
  private replay(id: string, decision: ApprovalDecision) {
    const outcome = this.outcomes.get(id)
    if (!outcome) throw new HttpError(404, 'Approval expired')
    if (outcome.end === 'decided') {
      if (outcome.decision === decision) return
      throw new HttpError(
        409,
        `This approval was already answered: ${decisionLabels[outcome.decision]}.`,
      )
    }
    // Nothing ran without an approval, so a denial matches every other ending.
    if (decision === 'deny') return
    throw new HttpError(409, endedMessages[outcome.end])
  }
  /** Apply saved rules to requests already waiting when a setting is enabled. */
  applyWebRules() {
    const globalWeb = this.preferences?.get().allowWebRequests ?? false
    const workspace = this.store?.get()
    for (const pending of this.requests.values()) {
      if (!pending.web) continue
      const task = workspace?.tasks.find((item) => item.id === pending.info.taskId)
      const policy = task && workspace ? resolveTaskAgent(task, workspace.agents) : undefined
      if (!samePermissionPolicy(pending.policy, policy)) {
        pending.resolve('deny', 'access-changed')
        continue
      }
      const project = workspace?.repositories.find((item) => item.id === task?.repositoryId)
      if (globalWeb || project?.approvedWebRequests) pending.resolve('approve')
    }
  }
  private editedArgsByApproval = new Map<string, Record<string, string | boolean | number>>()
  private consecutiveTimeoutsByTask = new Map<string, number>()

  /** #4: Record user-edited/checked approval arguments alongside approval decision. */
  recordEditedArgs(id: string, editedArgs: Record<string, string | boolean | number>) {
    const request = this.requests.get(id)
    if (!request) throw new HttpError(404, 'Approval expired')
    if (!request.editable) {
      throw new HttpError(400, 'This approval does not support editing arguments.')
    }
    this.editedArgsByApproval.set(id, { ...editedArgs })
  }

  consumeEditedArgs(id: string): Record<string, string | boolean | number> | undefined {
    const value = this.editedArgsByApproval.get(id)
    if (value) this.editedArgsByApproval.delete(id)
    return value
  }

  /** #15: Track consecutive unanswered approval timeouts per task (resets on any human response). */
  getConsecutiveTimeouts(taskId: string): number {
    return this.consecutiveTimeoutsByTask.get(taskId) ?? 0
  }

  recordTimeout(taskId: string): number {
    const next = this.getConsecutiveTimeouts(taskId) + 1
    this.consecutiveTimeoutsByTask.set(taskId, next)
    return next
  }

  resetTimeouts(taskId: string): void {
    this.consecutiveTimeoutsByTask.delete(taskId)
  }

  /** #56: Auto-close pending approvals when an upstream MCP server disconnects or withdraws them. */
  withdrawMatching(predicate: (approval: Approval) => boolean): number {
    let withdrawn = 0
    for (const request of this.requests.values()) {
      if (predicate(request.info)) {
        request.resolve('deny', 'withdrawn')
        withdrawn++
      }
    }
    return withdrawn
  }

  dispose() {
    for (const request of this.requests.values()) request.resolve('deny', 'cancelled')
  }
  cancelTask(taskId: string) {
    for (const request of this.requests.values())
      if (request.info.taskId === taskId) request.resolve('deny', 'cancelled')
  }
}
