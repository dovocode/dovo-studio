import { selectConversationConnection } from './workspace-selection'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  conversationPageSchema,
  compactConversationPages,
  mergeConversationHistory,
  type ConversationPage,
  type Task,
} from '@dovo/protocol'
import { useWorkspaceSelector, sameWorkspaceFields, type useWorkspace } from '@dovo/studio-core'
import { useCommittedCallback } from '../../detail/use-committed-callback'
import {
  conversationHistoryBudget,
  conversationPagesSize,
  holdConversationPages,
  mergeConversationBridgePage,
  recentMessageCount,
  rememberConversationPages,
  restoreConversationPages,
  trimConversationPages,
} from './history-retention'

const emptyPages: ConversationPage[] = []
type PendingHistoryLoad = {
  scope: string
  generation: number
  controller: AbortController
  awaitingCommit: boolean
}
const selectHistoryConnection = (value: ReturnType<typeof useWorkspace>) => ({
  ...selectConversationConnection(value),
  recentHistorySupported: value.snapshot?.recentHistorySupported,
  savedCheckpointPreviewSupported: value.snapshot?.savedCheckpointPreviewSupported,
})
export function useConversationHistory<
  T extends Pick<
    Task,
    'id' | 'messages' | 'turns' | 'historyBefore' | 'historyRevision' | 'historyTotals'
  >,
>(live: T, prefetchRecent = true) {
  const {
    connection,
    request,
    connected,
    recentHistorySupported,
    savedCheckpointPreviewSupported,
  } = useWorkspaceSelector(selectHistoryConnection, sameWorkspaceFields)
  const revision = live.historyRevision ?? 0
  const scope = JSON.stringify([connection?.address, connection?.token, live.id])
  const [loaded, setLoaded] = useState<{
    scope: string
    revision: number
    pages: ConversationPage[]
    settled?: PendingHistoryLoad
  }>(() => ({
    scope,
    revision,
    pages: restoreConversationPages(scope, revision, live),
  }))
  const [delivery, setDelivery] = useState<{ scope: string; busy: boolean; error: string }>({
    scope,
    busy: false,
    error: '',
  })
  const active = useRef(scope)
  const generation = useRef(0)
  const pending = useRef<PendingHistoryLoad | null>(null)
  const previous = useRef({ scope, live })
  const latest = useRef(live)
  latest.current = live
  const refill = useRef(recentMessageCount)
  const prefetchEnabled = useRef(prefetchRecent)
  prefetchEnabled.current = prefetchRecent
  const bridge = useRef<{ scope: string; revision: number; pages: ConversationPage[] } | null>(null)
  const retaining = useRef<{ live: T; loaded: typeof loaded } | null>(null)
  const shown = useRef({ live, loaded })

  useEffect(() => {
    generation.current++
    pending.current = null
    bridge.current = null
    setDelivery({ scope, busy: false, error: '' })
    // Returning to a conversation reuses its remembered pages instead of refetching them.
    if (loaded.scope !== scope) {
      const current = latest.current
      const currentRevision = current.historyRevision ?? 0
      const pages = restoreConversationPages(scope, currentRevision, current)
      setLoaded((value) =>
        value.scope === scope ? value : { scope, revision: currentRevision, pages },
      )
    }
    const release = holdConversationPages(scope)
    return () => {
      generation.current++
      pending.current?.controller.abort()
      pending.current = null
      bridge.current = null
      release(shown.current.live)
    }
  }, [scope])
  useEffect(() => {
    shown.current = { live, loaded }
    if (loaded.scope === scope) rememberConversationPages(scope, loaded.revision, loaded.pages)
  }, [scope, live, loaded])

  useLayoutEffect(() => {
    active.current = scope
    const before = previous.current
    if (before.scope !== scope) {
      refill.current = recentMessageCount
      bridge.current = null
    }
    previous.current = { scope, live }
    const beforeIds = new Set(before.live.messages.map((message) => message.id))
    const gap =
      !!before.live.messages.length &&
      !!live.historyBefore &&
      !live.messages.some((message) => beforeIds.has(message.id))
    const revisionChanged = (before.live.historyRevision ?? 0) !== revision
    if (before.scope === scope && (revisionChanged || gap)) {
      if (revisionChanged) {
        bridge.current = null
      } else {
        // Keep same-revision pages off-screen until a bridge page proves continuity.
        const retained = compactConversationPages([
          ...(bridge.current?.scope === scope && bridge.current.revision === revision
            ? bridge.current.pages
            : []),
          ...(loaded.scope === scope && loaded.revision === revision ? loaded.pages : []),
          {
            messages: before.live.messages,
            turns: before.live.turns ?? [],
            historyRevision: revision,
            before: before.live.historyBefore,
          },
        ])
        bridge.current = retained.length ? { scope, revision, pages: retained } : null
      }
      refill.current = Math.max(
        recentMessageCount,
        new Set(
          [
            ...(loaded.scope === scope ? loaded.pages.flatMap((page) => page.messages) : []),
            ...before.live.messages,
          ].map((message) => message.id),
        ).size,
      )
      generation.current++
      pending.current?.controller.abort()
      pending.current = null
      setLoaded({ scope, revision, pages: [] })
      setDelivery({ scope, busy: false, error: '' })
      return
    }
    // Retain a live window when it rolls out of an expanded or prefetched conversation
    // instead of dropping visible turns only to refetch them from history.
    if (
      before.scope === scope &&
      !!before.live.messages.length &&
      !!live.historyBefore &&
      before.live.messages[0]?.id !== live.messages[0]?.id
    ) {
      const shouldRetain =
        loaded.scope === scope &&
        (loaded.pages.length > 0 ||
          pending.current?.scope === scope ||
          (prefetchEnabled.current && refill.current > live.messages.length))
      if (shouldRetain) retaining.current = { live, loaded }
      setLoaded((value) =>
        value.scope === scope &&
        (value.pages.length ||
          pending.current?.scope === scope ||
          (prefetchEnabled.current && refill.current > live.messages.length))
          ? {
              ...value,
              scope,
              revision,
              pages: compactConversationPages([
                ...value.pages,
                {
                  messages: before.live.messages,
                  turns: before.live.turns ?? [],
                  historyRevision: revision,
                  before: before.live.historyBefore,
                },
              ]),
            }
          : value,
      )
    }
  }, [scope, live])
  const pages = loaded.scope === scope && loaded.revision === revision ? loaded.pages : emptyPages
  const { messages, turns, historyBefore, historyRevision, historyTotals } = live
  const projection = useMemo(
    () =>
      mergeConversationHistory(
        { messages, turns, historyBefore, historyRevision, historyTotals },
        pages,
      ),
    [messages, turns, historyBefore, historyRevision, historyTotals, pages],
  )
  const task = useMemo(() => ({ ...live, ...projection }), [live, projection])
  const cursor = !live.historyBefore
    ? undefined
    : pages.length
      ? pages[0]?.before
      : live.historyBefore
  const load = useCommittedCallback(async (targetMessages?: number) => {
    if (!cursor || !connected || pending.current?.scope === scope) return
    const operation = {
      scope,
      generation: generation.current,
      controller: new AbortController(),
      awaitingCommit: false,
    }
    pending.current = operation
    setDelivery({ scope, busy: true, error: '' })
    try {
      const page = await request(
        '/api/tasks/history',
        {
          id: live.id,
          before: cursor,
          ...(recentHistorySupported && targetMessages
            ? {
                recent: {
                  targetMessages: Math.min(recentMessageCount, targetMessages),
                  historyRevision: revision,
                },
              }
            : {}),
          ...(savedCheckpointPreviewSupported ? { checkpoints: 'metadata' as const } : {}),
        },
        conversationPageSchema,
        'POST',
        { signal: operation.controller.signal },
      )
      if (active.current !== scope || operation.generation !== generation.current) return
      if (page.before === cursor || (!page.messages.length && page.before))
        throw new Error('History did not advance. Reload the conversation before trying again.')
      if (
        (page.historyRevision ?? 0) !== revision &&
        (latest.current.historyRevision ?? 0) === revision
      )
        throw new Error('Conversation changed. Wait for the latest snapshot, then reload history.')
      if (
        active.current === scope &&
        (latest.current.historyRevision ?? 0) === revision &&
        (page.historyRevision ?? 0) === revision
      ) {
        const bridged =
          bridge.current?.scope === scope && bridge.current.revision === revision
            ? bridge.current
            : null
        const pageIds = bridged ? new Set(page.messages.map((message) => message.id)) : null
        const joinsBridge =
          !!pageIds &&
          !!bridged?.pages.some((entry) =>
            entry.messages.some((message) => pageIds.has(message.id)),
          )
        if (joinsBridge || !page.before) bridge.current = null
        const livePage = {
          messages: live.messages,
          turns: live.turns ?? [],
          historyRevision: revision,
        }
        operation.awaitingCommit = true
        setLoaded((value) => {
          const existing = value.scope === scope ? value.pages : []
          return {
            scope,
            revision,
            settled: operation,
            pages: bridged
              ? mergeConversationBridgePage(bridged.pages, page, existing, livePage).pages
              : compactConversationPages([page, ...existing, livePage]),
          }
        })
      }
    } catch (cause) {
      if (
        active.current === scope &&
        operation.generation === generation.current &&
        (latest.current.historyRevision ?? 0) === revision
      )
        setDelivery({
          scope,
          busy: false,
          error: cause instanceof Error ? cause.message : String(cause),
        })
    } finally {
      if (pending.current === operation && !operation.awaitingCommit) pending.current = null
      if (operation.generation === generation.current)
        setDelivery((value) => (value.scope === scope ? { ...value, busy: false } : value))
    }
  })
  // Release a settled fetch only after the new cursor commits so scroll events cannot re-fetch the old cursor.
  useLayoutEffect(() => {
    if (pending.current && loaded.settled === pending.current) pending.current = null
  }, [loaded])
  useEffect(() => {
    if (retaining.current?.live === live && retaining.current.loaded === loaded) return
    if (
      prefetchRecent &&
      loaded.scope === scope &&
      refill.current > task.messages.length &&
      cursor &&
      connected &&
      !delivery.busy &&
      !delivery.error
    )
      void load(refill.current - task.messages.length)
    // Each successful page advances the cursor while the loader retains its identity.
  }, [
    live,
    task.messages.length,
    cursor,
    connected,
    delivery,
    revision,
    prefetchRecent,
    recentHistorySupported,
    load,
    loaded,
    scope,
  ])
  /** Release loaded pages older than the reader's position once they exceed the budget. */
  const trim = useCallback(
    (protectFrom: string | undefined) => {
      const value = shown.current.loaded
      if (value.scope !== scope || pending.current?.scope === scope) return
      if (conversationPagesSize(value.pages) <= conversationHistoryBudget) return
      const pages = trimConversationPages(value.pages, {
        budget: conversationHistoryBudget,
        protectFrom,
      })
      if (pages === value.pages) return
      refill.current = recentMessageCount
      setLoaded((current) => (current === value ? { ...value, pages } : current))
    },
    [scope],
  )
  const setBookmark = useCallback(
    (messageId: string, bookmarked: boolean) =>
      setLoaded((value) =>
        value.scope === scope
          ? {
              ...value,
              pages: value.pages.map((page) => ({
                ...page,
                messages: page.messages.map((message) =>
                  message.id === messageId ? { ...message, bookmarked } : message,
                ),
              })),
            }
          : value,
      ),
    [scope],
  )
  return {
    setBookmark,
    task,
    load,
    trim,
    hasMore: !!cursor,
    busy: delivery.scope === scope && delivery.busy,
    error: delivery.scope === scope ? delivery.error : '',
  }
}
