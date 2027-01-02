import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { DecisionDeckItem } from '@dovo/protocol'
import { subscribeClock } from '@dovo/studio-core/clock'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import { listDecisions, type FleetClient } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { TaskSource } from '../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import type { DeckSource } from './deck-model'

export const deckRuntimeId = (source: Pick<TaskSource, 'runtimeId'>) => source.runtimeId ?? 'local'

/** One client per computer, so a decision always goes to the computer that asked for it. */
export function useFleetClients(sources: readonly TaskSource[]) {
  const store = useTaskActionStore()
  const uiText = useInterfaceText()
  return useMemo(
    () =>
      new Map(
        sources.map((source): [string, FleetClient & { refresh: () => Promise<unknown> }] => {
          const { request, refresh } = taskActionClient(store, source)
          return [deckRuntimeId(source), { request, refresh, snapshot: source.snapshot, uiText }]
        }),
      ),
    [sources, store, uiText],
  )
}

type DeckList = { items?: DecisionDeckItem[]; error?: string }

export function useFleetDecks(
  sources: readonly TaskSource[],
  clients: ReturnType<typeof useFleetClients>,
) {
  const uiText = useInterfaceText()
  const [lists, setLists] = useState<Record<string, DeckList>>({})
  const [version, setVersion] = useState(0)
  const generation = useRef(new Map<string, number>())

  const load = useEffectEvent(async (runtimeId: string) => {
    const client = clients.get(runtimeId)
    if (!client) return
    const current = (generation.current.get(runtimeId) ?? 0) + 1
    generation.current.set(runtimeId, current)
    const apply = (next: (previous: DeckList | undefined) => DeckList) => {
      if (generation.current.get(runtimeId) !== current) return
      setLists((previous) => ({ ...previous, [runtimeId]: next(previous[runtimeId]) }))
    }
    try {
      const result = await listDecisions(client)
      apply(() => (result.status === 'ready' ? { items: result.data.items } : {}))
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause)
      apply((previous) => ({ ...previous, error }))
    }
  })
  const readable = sources.filter(
    (source) =>
      source.online && fleetFeatureAccess(source.snapshot, 'decision-deck', uiText).available,
  )
  /** Approvals and questions reach the snapshot first, so a change there asks for a new list. */
  const signal = JSON.stringify(
    readable.map(({ runtimeId, snapshot }) => [
      runtimeId,
      snapshot?.pendingDecisionCount,
      snapshot?.approvals?.map(({ id }) => id),
      snapshot?.questions?.map(({ id }) => id),
    ]),
  )
  const loadAll = useEffectEvent(() => {
    for (const source of readable) void load(deckRuntimeId(source))
  })
  useEffect(() => {
    loadAll()
    return subscribeClock(30_000, () => loadAll())
  }, [signal, version])
  const reload = useCallback(() => setVersion((current) => current + 1), [])

  const deckSources = useMemo(
    () =>
      sources.map((source): DeckSource => ({
        runtimeId: deckRuntimeId(source),
        runtimeName: source.name,
        online: source.online,
        snapshot: source.snapshot,
        items: lists[deckRuntimeId(source)]?.items,
      })),
    [sources, lists],
  )
  const notices = sources.flatMap((source) => {
    const access = fleetFeatureAccess(source.snapshot, 'decision-deck', uiText)
    const text = !source.online
      ? uiText('Offline. Decisions stay here until this computer reconnects.')
      : access.available
        ? lists[deckRuntimeId(source)]?.error
        : access.message
    return text ? [{ runtimeId: deckRuntimeId(source), name: source.name, text }] : []
  })
  return { deckSources, notices, reload }
}
