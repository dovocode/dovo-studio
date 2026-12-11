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

  list(taskId?: string): ActiveSessionGrant[] {
    const now = Date.now()
    const active: ActiveSessionGrant[] = []
    for (const [id, grant] of this.grants.entries()) {
      if (grant.expiresAt && Date.parse(grant.expiresAt) <= now) {
        this.grants.delete(id)
        continue
      }
      if (!taskId || grant.taskId === taskId) active.push(grant)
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
    return { granted: true, grant }
  }

  revoke(grantId: string): boolean {
    return this.grants.delete(grantId)
  }

  revokeTask(taskId: string): number {
    let removed = 0
    for (const [id, grant] of this.grants.entries()) {
      if (grant.taskId === taskId) {
        this.grants.delete(id)
        removed += 1
      }
    }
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
