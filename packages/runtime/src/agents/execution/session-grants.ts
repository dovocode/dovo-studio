import { randomUUID } from 'node:crypto'
import {
  allowsPersistentGrant,
  canGrantCoverAction,
  classifyApprovalActionKind,
  formatHumanReadableApproval,
  type ActiveSessionGrant,
  type ApprovalActionKind,
} from '@dovo/protocol'

/** Per-conversation revocable session grants enforcing strict semantic action-kind boundaries:
 * an `ordinary` grant NEVER covers `payment`, `credentials`, `delete`, or `external-send`. */
export class SessionGrantStore {
  private readonly grants = new Map<string, ActiveSessionGrant>()
  private _revision = 0
  private cachedAll?: ActiveSessionGrant[]
  private nextExpiryAt = Infinity

  get revision() {
    return this._revision
  }

  private invalidate() {
    this.cachedAll = undefined
    this.nextExpiryAt = Infinity
    this._revision++
  }

  list(taskId?: string): ActiveSessionGrant[] {
    const now = Date.now()
    if (!taskId && this.cachedAll && now < this.nextExpiryAt) return this.cachedAll
    const active: ActiveSessionGrant[] = []
    let nextExpiry = Infinity
    let expired = false
    for (const [id, grant] of this.grants.entries()) {
      if (grant.expiresAt) {
        const exp = Date.parse(grant.expiresAt)
        if (exp <= now) {
          this.grants.delete(id)
          expired = true
          continue
        }
        if (exp < nextExpiry) nextExpiry = exp
      }
      if (!taskId || grant.taskId === taskId) active.push(grant)
    }
    if (expired) {
      this.cachedAll = undefined
      this._revision++
    }
    if (!taskId) {
      this.cachedAll = active
      this.nextExpiryAt = nextExpiry
    }
    return active
  }

  grantForSession(input: {
    taskId: string
    toolPattern: string
    actionKind: ApprovalActionKind
    label?: string
    ttlMs?: number
  }): { granted: true; grant: ActiveSessionGrant } | { granted: false; reason: string } {
    if (!allowsPersistentGrant(input.actionKind)) {
      return {
        granted: false,
        reason: `Actions classified as "${input.actionKind}" require one-time approval and cannot be granted for the whole session.`,
      }
    }
    const now = Date.now()
    const grant: ActiveSessionGrant = {
      id: randomUUID(),
      taskId: input.taskId,
      toolPattern: input.toolPattern.trim() || '*',
      actionKind: input.actionKind,
      label: (input.label ?? `Allow ${input.toolPattern} for this session`).slice(0, 240),
      grantedAt: new Date(now).toISOString(),
      ...(input.ttlMs && input.ttlMs > 0
        ? { expiresAt: new Date(now + input.ttlMs).toISOString() }
        : {}),
    }
    this.grants.set(grant.id, grant)
    this.invalidate()
    return { granted: true, grant }
  }

  revoke(grantId: string): boolean {
    const removed = this.grants.delete(grantId)
    if (removed) this.invalidate()
    return removed
  }

  revokeTask(taskId: string): number {
    let removed = 0
    for (const [id, grant] of this.grants.entries()) {
      if (grant.taskId === taskId) {
        this.grants.delete(id)
        removed += 1
      }
    }
    if (removed > 0) this.invalidate()
    return removed
  }

  /** Check whether an existing session grant authorizes this concrete tool invocation. */
  matches(input: {
    taskId: string
    toolName: string
    argFieldNames?: readonly string[]
    buttonLabel?: string
    urlPath?: string
    httpMethod?: string
  }): { covered: boolean; actionKind: ApprovalActionKind; grant?: ActiveSessionGrant } {
    const actionKind = classifyApprovalActionKind({
      toolName: input.toolName,
      argFieldNames: input.argFieldNames,
      buttonLabel: input.buttonLabel,
      urlPath: input.urlPath,
      httpMethod: input.httpMethod,
    })
    for (const grant of this.list(input.taskId)) {
      if (!canGrantCoverAction(grant.actionKind, actionKind)) continue
      if (grant.toolPattern === '*' || grant.toolPattern === input.toolName) {
        return { covered: true, actionKind, grant }
      }
    }
    return { covered: false, actionKind }
  }

  describe(
    toolName: string,
    args?: Record<string, unknown>,
    options?: { buttonLabel?: string; urlPath?: string; httpMethod?: string },
  ) {
    return formatHumanReadableApproval(toolName, args, options)
  }
}
