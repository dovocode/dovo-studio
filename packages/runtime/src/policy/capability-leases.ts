import { randomUUID } from 'node:crypto'
import {
  capabilityLeaseSchema,
  evaluateCapabilityLeases,
  type CapabilityActionRequest,
  type CapabilityLeaseToolInput,
} from '@dovo/protocol'
import { now, required, type RuntimeRecordStore } from '../storage/runtime-records.js'
import { HttpError } from '../errors.js'

export class CapabilityLeases {
  private records
  constructor(
    private store: RuntimeRecordStore,
    private onChange?: () => void,
  ) {
    this.records = store.collection('lease', capabilityLeaseSchema)
  }
  list(taskId?: string, repositoryId?: string) {
    return this.records
      .list()
      .filter(
        (l) =>
          (!taskId || !l.taskId || l.taskId === taskId) &&
          (!repositoryId || !l.repositoryId || l.repositoryId === repositoryId),
      )
  }
  grant(cmd: CapabilityLeaseToolInput, deviceId: string, toolNames?: string[]) {
    if (!cmd.repositoryId && !cmd.taskId) throw new HttpError(400, 'Choose a task or repository')
    const id = randomUUID()
    const lease = this.records.put(id, {
      id,
      label: required(cmd.label, 'label'),
      taskId: cmd.taskId,
      repositoryId: cmd.repositoryId,
      scope: {
        maxRiskTier: 'medium',
        pathGlobs: cmd.pathGlobs,
        commandPrefixes: cmd.commandPrefixes,
        domains: cmd.domains,
        toolNames,
      },
      grantedByDeviceId: deviceId,
      createdAt: now(),
      expiresAt: new Date(Date.now() + (cmd.durationMinutes ?? 60) * 60000).toISOString(),
      usageCount: 0,
    })
    this.onChange?.()
    return lease
  }
  revoke(id: string) {
    const lease = this.records.require(id)
    if (lease.revokedAt) return lease
    const revoked = this.records.put(id, { ...lease, revokedAt: now() })
    this.onChange?.()
    return revoked
  }
  evaluate(request: CapabilityActionRequest, consume = false) {
    return this.store.db.transaction(() => {
      const scoped = this.records
        .list()
        .filter(
          (l) =>
            (!l.taskId || l.taskId === request.taskId) &&
            (!l.repositoryId || l.repositoryId === request.repositoryId),
        )
      const decision = evaluateCapabilityLeases(scoped, request, Date.now())
      if (!decision.allowed || !decision.leaseId) return decision
      if (
        (request.kind === 'command' && /[;&|$<>`\r\n\\]/.test(request.command ?? '')) ||
        (request.kind === 'file_edit' &&
          /(^[/\\]|(?:^|[/\\])\.\.(?:[/\\]|$))/.test(request.path ?? ''))
      ) {
        return {
          allowed: false,
          riskTier: 'high' as const,
          reason: 'Explicit approval required for compound commands or paths outside this project.',
        }
      }
      if (consume) {
        const lease = this.records.require(decision.leaseId)
        this.records.put(lease.id, { ...lease, usageCount: lease.usageCount + 1 })
      }
      return decision
    })()
  }
}
