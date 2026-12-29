import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'
import {
  conversationPageSchema,
  conversationPageMessages,
  recentConversationMessages,
  compactConversationPages,
  conversationPagesSize,
  trimConversationPages,
  mergeConversationHistory,
  type ConversationPage,
  type Task,
} from '@dovo/protocol'
import {
  useRuntimeSelector,
  sameRuntimeFields,
  type useRuntime,
} from '../../../runtime/connection/provider'
import {
  DEFAULT_OLDER_HISTORY_DEADLINE_MS,
  OlderHistoryTimeoutError,
  runWithHistoryDeadline,
} from './older-history-recovery'

const selectHistoryConnection = (value: ReturnType<typeof useRuntime>) => ({
  profile: value.profile,
  read: value.read,
  connected: value.connected,
  readCache: value.readCache,
  recentHistorySupported: value.snapshot?.recentHistorySupported,
  savedCheckpointPreviewSupported: value.snapshot?.savedCheckpointPreviewSupported,
})
const emptyPages: ConversationPage[] = []
const recentMessageCount = recentConversationMessages
const historyBudget = 6 * 1024 * 1024
export function useConversationHistory<
  T extends Pick<
    Task,
    'id' | 'messages' | 'turns' | 'historyBefore' | 'historyRevision' | 'historyTotals'
  >,
>(live: T, prefetchRecent = true, liveLoaded = true) {
  const {
    profile,
    read: request,
    connected,
    readCache,
    recentHistorySupported,
    savedCheckpointPreviewSupported,
  } = useRuntimeSelector(selectHistoryConnection, sameRuntimeFields)
  const revision = live.historyRevision ?? 0
  const scope = JSON.stringify([profile?.connection.address, profile?.connection.token, live.id])
  const [loaded, setLoaded] = useState<{
    scope: string
    revision: number
    pages: ConversationPage[]
  }>({
    scope,
    revision,
    pages: [],
  })
  const [delivery, setDelivery] = useState<{
    scope: string
    busy: boolean
    error: string
    timedOut?: boolean
    lastConfirmedCursor?: string
  }>({
    scope,
    busy: false,
    error: '',
    timedOut: false,
    lastConfirmedCursor: undefined,
  })
  const active = useRef(scope)
  const generation = useRef(0)
  const pending = useRef<{ scope: string; generation: number; controller: AbortController } | null>(
    null,
  )
  const [hydrated, setHydrated] = useState<string | null>(null)
  const [restoreFinished, setRestoreFinished] = useState<string | null>(null)
  const [cacheError, setCacheError] = useState({ scope, error: '' })
  const previous = useRef({ scope, live })
  const latest = useRef(live)
  latest.current = live
  // Initial opening needs at most one extra page; larger refills only restore a
  // previously loaded window after a rewind, revision change or gap.
  const refill = useRef(0)

  useEffect(() => {
    generation.current++
    setDelivery({ scope, busy: false, error: '' })
    setHydrated(null)
    setRestoreFinished(null)
    setCacheError({ scope, error: '' })
    return () => {
      generation.current++
      pending.current?.controller.abort()
      pending.current = null
    }
  }, [scope])
  useEffect(() => {
    active.current = scope
    const before = previous.current
    if (before.scope !== scope) refill.current = 0
    previous.current = { scope, live }
    const beforeIds = new Set(before.live.messages.map((message) => message.id))
    const gap =
      !!before.live.messages.length &&
      !!live.historyBefore &&
      !live.messages.some((message) => beforeIds.has(message.id))
    if (before.scope === scope && ((before.live.historyRevision ?? 0) !== revision || gap)) {
      refill.current = loaded.pages.length
        ? new Set(
            [...loaded.pages.flatMap((page) => page.messages), ...before.live.messages].map(
              (message) => message.id,
            ),
          ).size
        : 0
      generation.current++
      pending.current?.controller.abort()
      pending.current = null
      setLoaded({ scope, revision, pages: [] })
      setDelivery({ scope, busy: false, error: '' })
      return
    }
    // Only retain a live window when it rolls out of a conversation the reader expanded.
    if (before.scope === scope && before.live.messages[0]?.id !== live.messages[0]?.id)
      setLoaded((value) =>
        value.scope === scope && (value.pages.length || pending.current?.scope === scope)
          ? {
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
  }, [scope, live])
  const pages = loaded.scope === scope && loaded.revision === revision ? loaded.pages : emptyPages
  const authoritative = connected || live.messages.length > 0
  const { messages, turns, historyBefore, historyRevision, historyTotals } = live
  const projection = useMemo(
    () =>
      mergeConversationHistory(
        { messages, turns, historyBefore, historyRevision, historyTotals },
        pages,
        authoritative,
      ),
    [messages, turns, historyBefore, historyRevision, historyTotals, pages, authoritative],
  )
  const task = useMemo(() => ({ ...live, ...projection }), [live, projection])
  // Keep only IDs for discovered bookmarks when their message bodies are evicted. Revision
  // changes invalidate the index; loaded authoritative messages can also remove a bookmark.
  const bookmarkIndex = useRef({ scope, revision, ids: new Set<string>() })
  const bookmarks = useMemo(() => {
    const previous = bookmarkIndex.current
    const ids =
      previous.scope === scope && previous.revision === revision
        ? new Set(previous.ids)
        : new Set<string>()
    // Trimming removes only an older prefix. Unloaded IDs precede this contiguous window;
    // reinsert loaded bookmarks in message order as older pages are discovered.
    for (const message of task.messages) ids.delete(message.id)
    for (const message of task.messages)
      if (message.role === 'assistant' && message.bookmarked) ids.add(message.id)
    bookmarkIndex.current = { scope, revision, ids }
    return [...ids]
  }, [scope, revision, task.messages])
  const cursor =
    authoritative && !live.historyBefore
      ? undefined
      : pages.length
        ? pages[0]?.before
        : live.historyBefore
  const complete = connected && !live.historyBefore
  useEffect(() => {
    // Until it is hydrated, nothing is saved over the cached conversation.
    if (!liveLoaded) return
    // A complete live window has no earlier messages to recover from storage.
    if (complete) {
      setHydrated(scope)
      setRestoreFinished(scope)
      return
    }
    let stopped = false
    setHydrated(null)
    setRestoreFinished(null)
    const restore = async () => {
      let restored = false
      try {
        const cached = await readCache?.read(`conversation:${live.id}`, conversationPageSchema)
        restored = true
        if (!stopped && cached && (latest.current.historyRevision ?? 0) === revision) {
          const current = latest.current
          if (
            connected
              ? (cached.value.historyRevision ?? 0) !== revision
              : (cached.value.historyRevision ?? 0) < revision
          ) {
            setLoaded({ scope, revision, pages: [] })
            return
          }
          // Refill from the host if its current window no longer overlaps the
          // saved window, rather than presenting a gap as complete history.
          if (connected) {
            const boundary = current.historyBefore
              ? cached.value.messages.findIndex((message) => message.id === current.historyBefore)
              : -1
            // The live window is authoritative, including rewinds and removals.
            // Keep only cached messages strictly older than its first message.
            const messages = boundary < 0 ? [] : cached.value.messages.slice(0, boundary)
            const ids = new Set(messages.map((message) => message.id))
            setLoaded((value) =>
              value.scope === scope &&
              value.revision === revision &&
              value.pages.some((page) =>
                page.messages.some((message) => message.id === current.messages[0]?.id),
              )
                ? value
                : {
                    scope,
                    revision,
                    pages: messages.length
                      ? [
                          {
                            messages,
                            historyRevision: revision,
                            turns: cached.value.turns.filter((turn) => ids.has(turn.assistantId)),
                            before: cached.value.before,
                          },
                        ]
                      : [],
                  },
            )
          } else
            setLoaded((value) =>
              value.scope === scope && value.pages.length
                ? value
                : { scope, revision, pages: [cached.value] },
            )
        }
      } catch (cause) {
        if (!stopped)
          setCacheError({ scope, error: `Could not restore conversation: ${String(cause)}` })
      } finally {
        if (!stopped) {
          if (restored) setHydrated(scope)
          setRestoreFinished(scope)
        }
      }
    }
    void restore()
    return () => {
      stopped = true
    }
  }, [scope, readCache, live.id, connected, revision, complete, liveLoaded])
  const currentHistory = useRef(new Map([[scope, { task, cursor, hydrated }]]))
  const schedulePersistRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    currentHistory.current.set(scope, { task, cursor, hydrated })
    if (hydrated === scope) schedulePersistRef.current?.()
  }, [scope, task, cursor, hydrated, readCache])
  useEffect(() => {
    if (!readCache) return
    let savedMessages: typeof task.messages | undefined
    let savedTurns: typeof task.turns | undefined
    let savedRevision: number | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const isDirty = () => {
      const current = currentHistory.current.get(scope)
      if (!current || current.hydrated !== scope) return false
      return !(
        savedMessages === current.task.messages &&
        savedTurns === current.task.turns &&
        savedRevision === current.task.historyRevision
      )
    }
    const persist = async () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      const current = currentHistory.current.get(scope)
      if (!current || current.hydrated !== scope) return
      if (
        savedMessages === current.task.messages &&
        savedTurns === current.task.turns &&
        savedRevision === current.task.historyRevision
      )
        return
      // Persist a bounded recent window without rewriting large JSON on each token.
      const messages = current.task.messages.slice(-recentMessageCount)
      const ids = new Set(messages.map((message) => message.id))
      const page: ConversationPage = {
        messages,
        historyRevision: current.task.historyRevision,
        turns: current.task.turns?.filter((turn) => ids.has(turn.assistantId)) ?? [],
        before: current.task.messages.length > messages.length ? messages[0]?.id : current.cursor,
      }
      try {
        await readCache.write(`conversation:${live.id}`, page)
        savedMessages = current.task.messages
        savedTurns = current.task.turns
        savedRevision = current.task.historyRevision
        if (active.current === scope) setCacheError({ scope, error: '' })
      } catch (cause) {
        if (active.current === scope)
          setCacheError({ scope, error: `Could not save conversation: ${String(cause)}` })
      }
    }
    const schedulePersist = () => {
      if (timer !== undefined || AppState.currentState !== 'active' || !isDirty()) return
      timer = setTimeout(() => {
        timer = undefined
        void persist()
      }, 15_000)
    }
    schedulePersistRef.current = schedulePersist
    schedulePersist()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        void persist()
      } else if (state === 'active') {
        schedulePersist()
      }
    })
    return () => {
      if (schedulePersistRef.current === schedulePersist) schedulePersistRef.current = null
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      subscription.remove()
      void persist()
      currentHistory.current.delete(scope)
    }
  }, [scope, readCache, live.id])
  const load = useCallback(
    async (targetMessages?: number) => {
      if (
        !cursor ||
        !connected ||
        (pending.current?.scope === scope && pending.current.generation === generation.current)
      )
        return
      const confirmedCursor = cursor
      const operation = { scope, generation: generation.current, controller: new AbortController() }
      pending.current = operation
      setDelivery({
        scope,
        busy: true,
        error: '',
        timedOut: false,
        lastConfirmedCursor: confirmedCursor,
      })
      try {
        const page = await runWithHistoryDeadline(
          (deadlineSignal) =>
            request(
              '/api/tasks/history',
              {
                id: live.id,
                before: confirmedCursor,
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
              { signal: deadlineSignal },
            ),
          DEFAULT_OLDER_HISTORY_DEADLINE_MS,
          operation.controller.signal,
        )
        if (
          (page.historyRevision ?? 0) !== (latest.current.historyRevision ?? 0) &&
          operation.generation === generation.current
        )
          throw new Error(
            'Conversation changed. Wait for the latest snapshot, then reload history.',
          )
        if (page.before === confirmedCursor || (!page.messages.length && page.before))
          throw new Error('History did not advance. Reload the conversation before trying again.')
        if (
          active.current === scope &&
          operation.generation === generation.current &&
          (page.historyRevision ?? 0) === (latest.current.historyRevision ?? 0)
        ) {
          setLoaded((value) => ({
            scope,
            revision,
            pages: compactConversationPages([
              page,
              ...(value.scope === scope ? value.pages : []),
              { messages: live.messages, turns: live.turns ?? [], historyRevision: revision },
            ]),
          }))
          setDelivery({
            scope,
            busy: false,
            error: '',
            timedOut: false,
            lastConfirmedCursor: page.before,
          })
        }
      } catch (cause) {
        if (active.current === scope && operation.generation === generation.current)
          setDelivery({
            scope,
            busy: false,
            error: cause instanceof Error ? cause.message : String(cause),
            timedOut: cause instanceof OlderHistoryTimeoutError,
            lastConfirmedCursor: confirmedCursor,
          })
      } finally {
        if (pending.current === operation) pending.current = null
        if (operation.generation === generation.current)
          setDelivery((value) => (value.scope === scope ? { ...value, busy: false } : value))
      }
    },
    [
      cursor,
      connected,
      scope,
      request,
      live,
      revision,
      recentHistorySupported,
      savedCheckpointPreviewSupported,
    ],
  )
  useEffect(() => {
    // Cached history already supplies context. Otherwise fetch at most one extra
    // bounded page after layout; scrolling and saved-position restoration load more.
    if (
      !prefetchRecent ||
      restoreFinished !== scope ||
      !cursor ||
      !connected ||
      task.messages.length >= (refill.current || conversationPageMessages) ||
      (!refill.current && pages.length > 0) ||
      (delivery.scope === scope && (delivery.busy || delivery.error))
    )
      return
    void load(refill.current ? refill.current - task.messages.length : undefined)
  }, [
    scope,
    cursor,
    connected,
    load,
    restoreFinished,
    task.messages.length,
    pages.length,
    delivery,
    prefetchRecent,
  ])
  // Whole messages and the reader's visible range stay intact; evicted pages remain reloadable.
  const trim = useCallback(
    (protectFrom: string | undefined) => {
      if (pending.current?.scope === scope) return
      setLoaded((value) => {
        if (value.scope !== scope || conversationPagesSize(value.pages) <= historyBudget)
          return value
        const pages = trimConversationPages(value.pages, { budget: historyBudget, protectFrom })
        if (pages === value.pages) return value
        refill.current = 0
        return { ...value, pages }
      })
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
    bookmarks,
    trim,
    setBookmark,
    task,
    load,
    retryOlderPage: load,
    lastConfirmedCursor:
      delivery.scope === scope ? (delivery.lastConfirmedCursor ?? cursor) : cursor,
    olderPageTimedOut: delivery.scope === scope && Boolean(delivery.timedOut),
    hasMore: !!cursor,
    busy: delivery.scope === scope && delivery.busy,
    error: delivery.scope === scope ? delivery.error : '',
    cacheError: cacheError.scope === scope ? cacheError.error : '',
  }
}
