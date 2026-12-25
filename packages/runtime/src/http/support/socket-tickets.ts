import { newSecret, hashSecret } from '../../auth/devices.js'
import { HttpError } from '../../errors.js'
import type { SyncTicketRequest } from '@dovo/protocol'
export class SocketTickets {
  private tickets = new Map<
    string,
    {
      token: string
      resourceId: string
      expires: number
      taskId?: string
      syncTasks?: string[]
      pagedHistory?: boolean
      settledLimit?: number
      checkpointMetadata?: boolean
      initialSync?: SyncTicketRequest
      progress?: boolean
      deflateFrames?: boolean
      threadDeltas?: boolean
    }
  >()
  issue(
    token: string,
    resourceId: string,
    taskId?: string,
    syncTasks?: string[],
    pagedHistory = false,
    settledLimit?: number,
    checkpointMetadata = false,
    initialSync?: SyncTicketRequest,
    progress = false,
    deflateFrames = false,
    threadDeltas = false,
  ) {
    const now = Date.now()
    for (const [key, value] of this.tickets) {
      if (value.expires >= now) break
      this.tickets.delete(key)
    }
    while (this.tickets.size >= 4096) {
      const oldest = this.tickets.keys().next().value
      if (oldest === undefined) break
      this.tickets.delete(oldest)
    }
    const ticket = newSecret()
    this.tickets.set(hashSecret(ticket), {
      token,
      resourceId,
      taskId,
      syncTasks,
      pagedHistory,
      settledLimit,
      checkpointMetadata,
      initialSync,
      progress,
      deflateFrames,
      threadDeltas,
      expires: now + 30000,
    })
    return ticket
  }
  consume(ticket: string) {
    const key = hashSecret(ticket),
      value = this.tickets.get(key)
    this.tickets.delete(key)
    if (!value || value.expires < Date.now()) throw new HttpError(401, 'Socket ticket expired')
    return value
  }
}
