import { useScreenActive } from '../runtime/state/app-active'
import { useEffect, useLayoutEffect, useEffectEvent, useRef, useState } from 'react'
import {
  mergeUsageNotices,
  refreshUsageEntry,
  type RuntimeOverview,
  type Task,
  type UsageHub,
  type UsageHistoryResult,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'

function sameUsageTasks(
  left: readonly Task[] | undefined,
  right: readonly Task[] | undefined,
): boolean {
  if (left === right) return true
  if (!left || !right || left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    const a = left[i]!
    const b = right[i]!
    if (
      a !== b &&
      (a.id !== b.id || a.title !== b.title || a.example !== b.example || a.turns !== b.turns)
    )
      return false
  }
  return true
}

function sameUsageHosts(
  left: readonly RuntimeOverview[],
  right: readonly RuntimeOverview[],
  kind: 'history' | 'limits',
): boolean {
  if (left === right) return true
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    const a = left[i]!
    const b = right[i]!
    if (a === b) continue
    if (a.profile !== b.profile || a.connected !== b.connected) return false
    if (
      Boolean(a.snapshot) !== Boolean(b.snapshot) ||
      a.snapshot?.runtimeHost !== b.snapshot?.runtimeHost
    )
      return false
    if (kind === 'limits') {
      if (a.snapshot?.workspace.planLimits !== b.snapshot?.workspace.planLimits) return false
    } else if (!sameUsageTasks(a.snapshot?.workspace.tasks, b.snapshot?.workspace.tasks)) {
      return false
    }
  }
  return true
}

/** Synchronize only when hosts change or the usage page's five-minute timer fires. */
export function useUsageData(selected: string, kind: 'history' | 'limits') {
  const active = useScreenActive()
  const { hosts, readRuntime, refreshRuntime, cacheForRuntime } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      hosts: runtime.overviews.filter(
        (entry) => selected === 'all' || entry.profile.id === selected,
      ),
      readRuntime: runtime.readRuntime,
      refreshRuntime: runtime.refreshRuntime,
      cacheForRuntime: runtime.cacheForRuntime,
    }),
    (a, b) =>
      a.readRuntime === b.readRuntime &&
      a.refreshRuntime === b.refreshRuntime &&
      a.cacheForRuntime === b.cacheForRuntime &&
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
            cache: cacheForRuntime(entry.profile),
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
    if (!active) return
    automaticRefresh()
    const timer = setInterval(automaticRefresh, 300000)
    return () => clearInterval(timer)
  }, [scope, active])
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
