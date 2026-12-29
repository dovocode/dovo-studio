import { randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { z } from 'zod'
import { HttpError } from '../../errors.js'

const packet = z.strictObject({
  kind: z.enum(['offer', 'answer', 'ice', 'encrypted_comment', 'encrypted_review']),
  data: z.base64().min(4).max(64000),
})
const messageSchema = z.strictObject({
  operation: z.enum(['create', 'join', 'send', 'read', 'close']),
  roomId: z.string().optional(),
  pairingCode: z.string().optional(),
  packet: packet.optional(),
  after: z.int().nonnegative().optional(),
  wait: z.boolean().optional(),
})
type Room = {
  id: string
  taskId: string
  owner: string
  peer?: string
  pairingCode: string
  expiresAt: number
  seq: number
  messages: (z.infer<typeof packet> & { seq: number; from: string })[]
  changed: EventEmitter
}

export class ReviewRooms {
  private rooms = new Map<string, Room>()
  async exchange(taskId: string, deviceId: string, details: unknown) {
    const parsed = messageSchema.safeParse(details)
    if (!parsed.success) throw new HttpError(400, 'Invalid signaling request')
    const input = parsed.data
    for (const [id, room] of this.rooms) if (room.expiresAt <= Date.now()) this.rooms.delete(id)
    if (input.operation === 'create') {
      if (this.rooms.size >= 32) throw new HttpError(429, 'Too many active rooms')
      const id = randomUUID(),
        pairingCode = randomBytes(16).toString('base64url'),
        expiresAt = Date.now() + 15 * 60000
      this.rooms.set(id, {
        id,
        taskId,
        owner: deviceId,
        pairingCode,
        expiresAt,
        seq: 0,
        messages: [],
        changed: new EventEmitter(),
      })
      return {
        id,
        taskId,
        pairingCode,
        transport: 'webrtc-e2ee',
        ownerOnlyExecution: true,
        activePeerCount: 0,
        comments: [],
        expiresAt: new Date(expiresAt).toISOString(),
      }
    }
    const room = input.roomId && this.rooms.get(input.roomId)
    if (!room || room.taskId !== taskId) throw new HttpError(404, 'Review room expired')
    if (input.operation === 'join') {
      if (room.peer || room.owner === deviceId || input.pairingCode !== room.pairingCode)
        throw new HttpError(403, 'Invalid or used room code')
      room.peer = deviceId
      room.pairingCode = ''
      room.changed.emit('message')
    }
    if (deviceId !== room.owner && deviceId !== room.peer)
      throw new HttpError(403, 'Join this room first')
    if (input.operation === 'close') {
      if (deviceId !== room.owner) throw new HttpError(403, 'Only the owner can close this room')
      this.rooms.delete(room.id)
      room.changed.emit('message')
      return { closed: true }
    }
    if (input.operation === 'send') {
      if (!input.packet) throw new HttpError(400, 'Missing signaling packet')
      room.messages = [
        ...room.messages,
        { ...input.packet, seq: ++room.seq, from: deviceId },
      ].slice(-64)
      room.changed.emit('message')
    }
    const after = input.after ?? 0
    if (input.operation === 'read' && input.wait && room.seq <= after) {
      await once(room.changed, 'message', {
        signal: AbortSignal.timeout(Math.max(1, Math.min(15000, room.expiresAt - Date.now()))),
      }).catch(() => {})
      if (!this.rooms.has(room.id) || room.expiresAt <= Date.now())
        throw new HttpError(410, 'Room closed')
    }
    return {
      roomId: room.id,
      activePeerCount: room.peer ? 1 : 0,
      cursor: room.seq,
      packets: room.messages
        .filter((m) => m.seq > after && m.from !== deviceId)
        .map(({ seq, kind, data }) => ({ seq, kind, data })),
    }
  }
}
