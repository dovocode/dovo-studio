import { ReconnectTraceTracker, type ReconnectRouteKind } from '../connection/reconnect-metrics'

type Milestone = 'composer-ready' | 'history-ready' | 'fresh-snapshot' | 'visible-live-reply'
let resume: { startedAt: number; pending: Set<Milestone>; route?: ReconnectRouteKind } | undefined

export const mobileReconnectTrace = new ReconnectTraceTracker()

export function beginMobileResumeTiming(route?: ReconnectRouteKind, generation = 1) {
  const now = performance.now()
  resume = {
    startedAt: now,
    route,
    pending: new Set(['composer-ready', 'history-ready', 'fresh-snapshot', 'visible-live-reply']),
  }
  mobileReconnectTrace.begin(route ?? 'unknown', generation)
}

export function cancelMobileResumeTiming() {
  mobileReconnectTrace.cancel()
  resume = undefined
}

export function markMobileResume(milestone: Milestone, transport?: 'http' | 'websocket') {
  if (!resume || !resume.pending.has(milestone)) return
  if (milestone === 'visible-live-reply' && !mobileReconnectTrace.markFirstVisibleReply()) return
  resume.pending.delete(milestone)
  const durationMs = Math.round(performance.now() - resume.startedAt)
  if (durationMs <= 60_000)
    console.log('[dovo mobile resume]', {
      milestone,
      ...(resume.route && { route: resume.route }),
      durationMs,
      ...(transport && { transport }),
    })
  if (!resume.pending.size || durationMs > 60_000) resume = undefined
}
