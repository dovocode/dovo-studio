import { useEffect, useLayoutEffect, useEffectEvent, useRef, useState } from 'react'
import {
  mergeUsageNotices,
  refreshUsageEntry,
  type RuntimeOverview,
  type UsageHub,
  type UsageHistoryResult,
} from '@dovo/protocol'
import { useSelectedWorkspace } from '../workspace-selector'

function sameUsageHosts(
  a: readonly RuntimeOverview[],
  b: readonly RuntimeOverview[],
  kind: 'history' | 'limits',
): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!
    const right = b[i]!
    if (left === right) continue
    if (left.profile !== right.profile || left.connected !== right.connected) return false
    if (kind === 'limits') {
      if (
        left.snapshot?.runtimeHost !== right.snapshot?.runtimeHost ||
        left.snapshot?.workspace.planLimits !== right.snapshot?.workspace.planLimits
      )
        return false
    } else if (left.snapshot !== right.snapshot) {
      return false
    }
  }
  return true
}

/** Synchronize only when hosts change or the usage page's five-minute timer fires. */
export function useUsageData(selected: string, kind: 'history' | 'limits') {
  const { hosts, readRuntime, refreshRuntime, runtimeReadCache } = useSelectedWorkspace(
    (store) => ({
      hosts: store.runtimes.filter((entry) => selected === 'all' || entry.profile.id === selected),
      readRuntime: store.readRuntime,
      refreshRuntime: store.refreshRuntime,
      runtimeReadCache: store.runtimeReadCache,
    }),
    (a, b) =>
      a.readRuntime === b.readRuntime &&
      a.refreshRuntime === b.refreshRuntime &&
      a.runtimeReadCache === b.runtimeReadCache &&
      sameUsageHosts(a.hosts, b.hosts, kind),
  )
  const [saved, setSaved] = useState<
    Record<string, { connection: string; history: UsageHistoryResult }>
  >({})
  const [savedHubs, setSavedHubs] = useState<
    Record<string, { connection: string; hubs: UsageHub[] }>
  >({})
  const [rawNotices, setNotices] = useState<Record<string, string[]>>({})
  const [busy, setBusy] = useState(false)
  const pending = useRef(new Set<string>())
  const requested = useRef(new Set<string>())
  const mounted = useRef(true)
  const scope = JSON.stringify([
    kind,
    hosts.map((entry) => [entry.profile.id, entry.profile.connection, entry.connected]),
  ])
  const currentScope = useRef(scope)
  useLayoutEffect(() => {
    currentScope.current = scope
  }, [scope])
  const refresh = async (force = false) => {
    if (pending.current.has(scope)) {
      if (force) requested.current.add(scope)
      return
    }
    pending.current.add(scope)
    setBusy(true)
    try {
      const results = await Promise.allSettled(
        hosts.map(async (entry) => {
          const messages = await refreshUsageEntry({
            profile: entry.profile,
            connected: entry.connected,
            force,
            kind,
            read: readRuntime,
            cache: runtimeReadCache(entry.profile),
            refresh: () => refreshRuntime(entry.profile),
            publishHubs: (hubs) => {
              if (mounted.current && currentScope.current === scope)
                setSavedHubs((previous) => ({
                  ...previous,
                  [entry.profile.id]: {
                    connection: JSON.stringify(entry.profile.connection),
                    hubs,
                  },
                }))
            },
            publish: (history) => {
              if (mounted.current && currentScope.current === scope)
                setSaved((previous) => ({
                  ...previous,
                  [entry.profile.id]: {
                    connection: JSON.stringify(entry.profile.connection),
                    history,
                  },
                }))
            },
          })
          if (mounted.current && currentScope.current === scope)
            setNotices((previous) => ({ ...previous, [entry.profile.id]: messages }))
        }),
      )
      if (mounted.current && currentScope.current === scope)
        for (const [index, result] of results.entries())
          if (result.status === 'rejected')
            setNotices((previous) => ({
              ...previous,
              [hosts[index].profile.id]: [
                result.reason instanceof Error ? result.reason.message : String(result.reason),
              ],
            }))
    } finally {
      pending.current.delete(scope)
      if (mounted.current && currentScope.current === scope) {
        setBusy(false)
        if (requested.current.delete(scope)) void refresh(true)
      }
    }
  }
  const automaticRefresh = useEffectEvent(() => void refresh())
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    automaticRefresh()
    const timer = setInterval(automaticRefresh, 300000)
    return () => clearInterval(timer)
  }, [scope])
  const hubs: Record<string, UsageHub[]> = {}
  const histories: Record<string, UsageHistoryResult> = {}
  for (const host of hosts) {
    const hub = savedHubs[host.profile.id]
    if (hub?.connection === JSON.stringify(host.profile.connection))
      hubs[host.profile.id] = hub.hubs
    const value = saved[host.profile.id]
    if (value?.connection === JSON.stringify(host.profile.connection))
      histories[host.profile.id] = value.history
  }
  const notices = mergeUsageNotices(
    hosts.map(({ profile }) => ({
      id: profile.id,
      notices: rawNotices[profile.id] ?? [],
      sources: kind === 'history' ? histories[profile.id]?.transcriptNoticeSources : undefined,
    })),
  )
  return { hosts, histories, hubs, notices, busy, refresh: () => void refresh(true) }
}
