export interface BrowserTakeoverEntry {
  resourceId: string
  deviceId: string
  reason?: string
  takenAt: string
}

/** Tracks per-tab human takeover locks on agent-driven browser tabs.
 * While a human holds control (e.g. completing MFA/passkey sign-in), agent browser mutations
 * pause cleanly with a clear notice until the human hands control back. */
export class BrowserTakeoverRegistry {
  private readonly locks = new Map<string, BrowserTakeoverEntry>()

  takeControl(resourceId: string, deviceId: string, reason?: string): BrowserTakeoverEntry {
    const entry: BrowserTakeoverEntry = {
      resourceId,
      deviceId,
      ...(reason?.trim() ? { reason: reason.trim().slice(0, 200) } : {}),
      takenAt: new Date().toISOString(),
    }
    this.locks.set(resourceId, entry)
    return entry
  }

  handBack(resourceId: string): boolean {
    return this.locks.delete(resourceId)
  }

  get(resourceId: string): BrowserTakeoverEntry | undefined {
    return this.locks.get(resourceId)
  }

  list(): BrowserTakeoverEntry[] {
    return [...this.locks.values()]
  }

  isHumanInControl(resourceId: string): boolean {
    return this.locks.has(resourceId)
  }

  assertAgentAllowed(resourceId: string): void {
    const lock = this.locks.get(resourceId)
    if (!lock) return
    const reason = lock.reason ? ` (${lock.reason})` : ''
    throw new Error(
      `A human has taken control of this browser tab${reason}. Wait until control is handed back before interacting with the page.`,
    )
  }
}
