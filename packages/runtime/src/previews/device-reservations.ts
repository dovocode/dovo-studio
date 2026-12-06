import { HttpError } from '../errors.js'

export type DeviceReservation = {
  deviceId: string
  ownerTaskId: string
  generation: number
  acquiredAt: string
  expiresAt: string
}

/**
 * Exclusive Device Hub reservation manager with monotonic generation fencing.
 * Ensures a second thread cannot clobber a simulator/phone mid-test, and any delayed
 * command from a displaced controller is deterministically rejected.
 */
export class DeviceReservationStore {
  private readonly generations = new Map<string, number>()
  private readonly active = new Map<string, DeviceReservation>()

  list(now = Date.now()): DeviceReservation[] {
    const result: DeviceReservation[] = []
    for (const [deviceId, res] of this.active.entries()) {
      if (Date.parse(res.expiresAt) <= now) {
        this.active.delete(deviceId)
        continue
      }
      result.push(res)
    }
    return result
  }

  get(deviceId: string, now = Date.now()): DeviceReservation | undefined {
    const res = this.active.get(deviceId)
    if (!res) return undefined
    if (Date.parse(res.expiresAt) <= now) {
      this.active.delete(deviceId)
      return undefined
    }
    return res
  }

  reserve(
    deviceId: string,
    ownerTaskId: string,
    ttlMs = 10 * 60 * 1000,
    now = Date.now(),
  ): DeviceReservation {
    const current = this.get(deviceId, now)
    if (current && current.ownerTaskId !== ownerTaskId) {
      throw new HttpError(
        409,
        `Device ${deviceId} is currently reserved by thread ${current.ownerTaskId} (gen ${current.generation}).`,
      )
    }
    if (current && current.ownerTaskId === ownerTaskId) {
      const renewed: DeviceReservation = {
        ...current,
        expiresAt: new Date(now + ttlMs).toISOString(),
      }
      this.active.set(deviceId, renewed)
      return renewed
    }
    const nextGen = (this.generations.get(deviceId) ?? 0) + 1
    this.generations.set(deviceId, nextGen)
    const reservation: DeviceReservation = {
      deviceId,
      ownerTaskId,
      generation: nextGen,
      acquiredAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
    }
    this.active.set(deviceId, reservation)
    return reservation
  }

  /** Reject any stale or displaced controller before dispatching install/launch/input. */
  assertControl(deviceId: string, ownerTaskId: string, generation: number, now = Date.now()): void {
    const current = this.get(deviceId, now)
    if (!current) {
      throw new HttpError(409, `No active reservation for device ${deviceId}.`)
    }
    if (current.ownerTaskId !== ownerTaskId || current.generation !== generation) {
      throw new HttpError(
        409,
        `Stale controller rejected for ${deviceId}: expected ${current.ownerTaskId}@gen${current.generation}, got ${ownerTaskId}@gen${generation}.`,
      )
    }
  }

  release(deviceId: string, ownerTaskId: string, generation: number, now = Date.now()): boolean {
    const current = this.get(deviceId, now)
    if (!current || current.ownerTaskId !== ownerTaskId || current.generation !== generation) {
      return false
    }
    this.active.delete(deviceId)
    return true
  }
}
