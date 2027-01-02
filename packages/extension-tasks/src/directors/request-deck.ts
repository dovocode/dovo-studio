import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  carryDirectorRequests,
  emptyDeck,
  reduceDeck,
  type DeckAction,
  type DeckState,
  type DirectorRequest,
  type DirectorRequestFacts,
} from '@dovo/studio-core/directors'

type DeckMemory = {
  readonly deck: DeckState
  readonly requests: readonly DirectorRequest[]
  /** Answered or dismissed here, so a late snapshot cannot bring it back as expired. */
  readonly settled: ReadonlySet<string>
  /** The user took this question while the Director was still holding it. */
  readonly taken: ReadonlySet<string>
}

const empty: DeckMemory = {
  deck: emptyDeck,
  requests: [],
  settled: new Set(),
  taken: new Set(),
}

// Kept outside React, so the page and expired requests survive opening another thread.
const memories = new Map<string, DeckMemory>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function save(key: string, next: DeckMemory) {
  memories.set(key, next)
  for (const listener of listeners) listener()
}

/** Two panes can show one Director. Comparing identity would make them overwrite each other. */
const sameRequests = (a: readonly DirectorRequest[], b: readonly DirectorRequest[]) =>
  a.length === b.length &&
  a.every((request, index) => {
    const other = b[index]!
    return (
      request.key === other.key && request.kind === other.kind && request.online === other.online
    )
  })

export function useRequestDeck(
  key: string,
  live: readonly DirectorRequest[],
  { online, stopped }: Pick<DirectorRequestFacts, 'online' | 'stopped'>,
) {
  const memory = useSyncExternalStore(subscribe, () => memories.get(key) ?? empty)
  const requests = useMemo(
    () =>
      carryDirectorRequests(memory.requests, live, { online, stopped, settled: memory.settled }),
    [memory.requests, memory.settled, live, online, stopped],
  )
  const deck = reduceDeck(memory.deck, { type: 'sync', keys: requests.map((item) => item.key) })
  useEffect(() => {
    if (deck !== memory.deck || !sameRequests(requests, memory.requests))
      save(key, { ...memory, deck, requests })
  })
  const change = (update: (current: DeckMemory) => DeckMemory) =>
    save(key, update({ ...(memories.get(key) ?? empty), deck, requests }))
  return {
    requests,
    deck,
    taken: memory.taken,
    dispatch: (action: DeckAction) =>
      change((current) => ({ ...current, deck: reduceDeck(current.deck, action) })),
    take: (request: DirectorRequest) =>
      change((current) => ({ ...current, taken: new Set([...current.taken, request.key]) })),
    settle: (request: DirectorRequest) =>
      change((current) => ({ ...current, settled: new Set([...current.settled, request.key]) })),
  }
}
