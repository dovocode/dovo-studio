import { Disclosure } from '@dovo/studio-ui'
import { SearchField } from '@dovo/studio-ui'
import { useApplicationState } from '@dovo/studio-core/state'
import { Effect } from 'effect'
import { useEffect, useState } from 'react'
import { startPolling, formatDateTime, useAppPreferences } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { Button } from '@dovo/studio-ui'
import { readActivityPage, type ActivityPage } from './activity-page'
export function ActivityLog() {
  const { showToolDetails } = useAppPreferences()
  const { request, connected } = useSelectedWorkspace((store) => ({
      request: store.requestEffect,
      connected: store.connected,
    })),
    [query, setQuery] = useApplicationState(''),
    [offset, setOffset] = useApplicationState(0),
    [page, setPage] = useApplicationState<ActivityPage | null>(null),
    [error, setError] = useApplicationState('')
  const [loading, setLoading] = useApplicationState(connected)
  const [attempt, setAttempt] = useState(0)
  // Search as typed, but query the runtime once the user pauses instead of per keystroke.
  const [search, setSearch] = useState(query)
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query), 300)
    return () => clearTimeout(timer)
  }, [query])
  useEffect(() => {
    let stopped = false
    let first = true
    setLoading(connected)
    const load = Effect.gen(function* () {
      if (first) {
        first = false
        yield* Effect.sleep(200)
      }
      if (!connected || document.visibilityState !== 'visible') return
      const value = yield* readActivityPage(request, {
        query: search,
        offset,
        includeDetails: showToolDetails,
      })
      if (!stopped) {
        setPage(value)
        setError('')
        setLoading(false)
      }
    })
    const polling = startPolling(load, {
      interval: 10000,
      onError: (error) => {
        if (!stopped) {
          setError(error.message)
          setLoading(false)
        }
      },
    })
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', polling.refresh)
      void polling.stop()
    }
  }, [request, connected, search, offset, showToolDetails, attempt])

  const events = page?.events ?? []
  // A failed load leaves the previous page on screen, which says nothing about what comes after
  // the page that was asked for.
  const showsRequestedPage = page?.query === query && page.offset === offset
  return (
    <section className="space-y-3" aria-label="Recorded activity">
      <div>
        <h2 className="text-sm font-semibold">Recorded activity</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Recent requests, messages and commands. Expand an entry to see its details.
        </p>
      </div>
      <SearchField
        aria-label="Search activity"
        placeholder="Search messages, threads and commands…"
        value={query}
        onValueChange={(value) => {
          setQuery(value)
          setOffset(0)
        }}
      />
      {error && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <p role="alert" className="min-w-0 break-words text-destructive">
            {error}
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={!connected}
            loading={loading}
            onClick={() => setAttempt((current) => current + 1)}
          >
            Retry
          </Button>
        </div>
      )}
      {!connected && (
        <p role="status" className="text-xs text-muted-foreground">
          Offline · Reconnect this computer to load activity.
        </p>
      )}
      {loading && (
        <p role="status" className="text-xs text-muted-foreground">
          Loading activity…
        </p>
      )}
      {!loading && connected && !error && page && !events.length && (
        <p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">
          {page.query.trim()
            ? 'No activity matches your search.'
            : page.offset
              ? 'No older activity.'
              : 'No activity recorded yet.'}
        </p>
      )}
      <div
        className="rounded-lg border bg-card px-4"
        aria-busy={loading}
        tabIndex={events.length ? 0 : undefined}
        role="region"
        aria-label="Activity entries"
      >
        {events.map((e) => (
          <Disclosure
            key={e.id}
            className="border-b py-2 text-xs"
            title={
              <>
                {formatDateTime(e.time)} · {e.kind} · {e.summary}
              </>
            }
          >
            <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3">
              {e.payload}
            </pre>
          </Disclosure>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={!offset || loading || !connected}
          onClick={() => setOffset((v) => Math.max(0, v - 100))}
        >
          Newer
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!showsRequestedPage || events.length < 100 || loading || !connected}
          onClick={() => setOffset((v) => v + 100)}
        >
          Older
        </Button>
        {page && !!events.length && (
          <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
            Entries {page.offset + 1}–{page.offset + events.length}
            {page.query !== query && (page.query ? ` for “${page.query}”` : ' without a search')}
          </span>
        )}
      </div>
    </section>
  )
}
