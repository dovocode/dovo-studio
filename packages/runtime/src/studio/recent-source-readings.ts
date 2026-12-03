type Reading = { data: unknown; updatedAt: number }

export class RecentSourceReadings {
  private readonly readings = new Map<string, { owner: string; target: string; result: Reading }>()
  private readonly epochs = new Map<string, number>()
  private readonly ownerEpochs = new Map<string, number>()
  private clock = 0

  epoch(id: string, source: string) {
    return Math.max(
      this.ownerEpochs.get(id) ?? 0,
      this.epochs.get(JSON.stringify([id, source])) ?? 0,
    )
  }

  clear(id: string, source: string) {
    const key = JSON.stringify([id, source])
    this.epochs.set(key, ++this.clock)
    this.readings.delete(key)
  }

  clearOwner(id: string) {
    this.ownerEpochs.set(id, ++this.clock)
    for (const [key, entry] of this.readings) if (entry.owner === id) this.readings.delete(key)
  }

  read(id: string, source: string, target: string, interval: number) {
    const previous = this.readings.get(JSON.stringify([id, source]))
    if (previous?.target !== target) return
    const refreshAfterMs = previous.result.updatedAt + interval - Date.now()
    if (refreshAfterMs <= 0) return
    return { ...previous.result, refreshAfterMs }
  }

  remember(
    id: string,
    source: string,
    target: string,
    interval: number,
    result: Reading,
    capturedEpoch?: number,
  ) {
    const refreshAfterMs = Math.max(0, result.updatedAt + interval - Date.now())
    if (capturedEpoch !== undefined && this.epoch(id, source) !== capturedEpoch)
      return { ...result, refreshAfterMs }
    const key = JSON.stringify([id, source])
    this.readings.delete(key)
    this.readings.set(key, { owner: id, target, result })
    if (this.readings.size > 48) {
      const oldest = this.readings.keys().next().value
      if (oldest !== undefined) this.readings.delete(oldest)
    }
    return { ...result, refreshAfterMs }
  }
}
