import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Effect } from 'effect'
import { startPolling } from '@dovo/client-runtime'
import {
  useAppPreferences,
  useStudioHost,
  useWorkspaceSelector,
  type useWorkspace,
} from '@dovo/studio-core'
import {
  decode,
  mutableArray,
  normalizeWorkspaceRowLayout,
  threadWindowTargetSchema,
} from '@dovo/protocol'
import type { BrowserCommand, BrowserMediaRequest, BrowserCapture } from '@dovo/protocol'
import {
  Button,
  Checkbox,
  Input,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'
import {
  capShareableThreadGroups,
  collectShareableThreads,
  defaultShareableThreadPreferences,
  groupShareableThreads,
  ShareableThreadSectionList,
  type ShareableThread,
  type ShareableThreadPreferences,
} from './browser-media-threads'

type Snapshot = {
  requests: BrowserMediaRequest[]
  captures: BrowserCapture[]
}
const sourceTypes = [
  { id: 'tab', label: 'Tabs' },
  { id: 'thread', label: 'Threads' },
  { id: 'window', label: 'Windows' },
  { id: 'screen', label: 'Screens' },
] as const
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

const selectRuntimes = (value: ReturnType<typeof useWorkspace>) => value.runtimes

const threadPreferenceKeys = [
  'taskSort',
  'taskGrouping',
  'workingSection',
  'projectGrouping',
  'threadSectionOrder',
  'collapsedThreadSections',
  'threadDensity',
  'workspaceRowLayouts',
] as const

/** Outside the Browser view: sharing remains visible when the user switches to a thread. */
export function BrowserMediaControls({
  onIndicatorChange,
}: {
  onIndicatorChange?: (indicator: 'unread' | 'attention' | undefined) => void
}) {
  const { browser, onBrowserMediaChange } = useStudioHost()
  const runtimes = useWorkspaceSelector(selectRuntimes)
  const appPreferences = useAppPreferences(threadPreferenceKeys)
  const [now, setNow] = useState(() => Date.now())
  const threadPreferences = useMemo<ShareableThreadPreferences>(
    () => ({
      taskSort: appPreferences?.taskSort ?? defaultShareableThreadPreferences.taskSort,
      taskGrouping: appPreferences?.taskGrouping ?? defaultShareableThreadPreferences.taskGrouping,
      workingSection:
        appPreferences?.workingSection ?? defaultShareableThreadPreferences.workingSection,
      projectGrouping:
        appPreferences?.projectGrouping ?? defaultShareableThreadPreferences.projectGrouping,
      threadSectionOrder:
        appPreferences?.threadSectionOrder ?? defaultShareableThreadPreferences.threadSectionOrder,
      collapsedThreadSections:
        appPreferences?.collapsedThreadSections ??
        defaultShareableThreadPreferences.collapsedThreadSections,
      threadDensity:
        appPreferences?.threadDensity ?? defaultShareableThreadPreferences.threadDensity,
    }),
    [appPreferences],
  )
  const threadRowLayout = useMemo(() => {
    const saved = appPreferences?.workspaceRowLayouts?.thread
    return saved ? normalizeWorkspaceRowLayout('thread', saved) : undefined
  }, [appPreferences?.workspaceRowLayouts?.thread])
  const threads = useMemo(() => collectShareableThreads(runtimes, now), [runtimes, now])
  const [snapshot, setSnapshot] = useState<Snapshot>({ requests: [], captures: [] })
  const [pollError, setPollError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const signature = useRef('')
  const refreshSequence = useRef(0)
  const refresh = useCallback(async () => {
    if (!browser) return
    const sequence = ++refreshSequence.current
    const result = await browser({ action: 'media-status', key: 'studio-media' })
    if (sequence !== refreshSequence.current) return
    onIndicatorChange?.(result?.browserIndicator)
    const next = {
      requests: result?.mediaRequests ?? [],
      captures: result?.captures ?? [],
    }
    const nextSignature = JSON.stringify(next)
    if (signature.current !== nextSignature) {
      signature.current = nextSignature
      setSnapshot(next)
    }
    setPollError('')
  }, [browser, onIndicatorChange])
  useEffect(() => {
    if (!browser) return
    const polling = startPolling(Effect.tryPromise({ try: refresh, catch: message }), {
      interval: 1000,
      onError: (cause) => setPollError(`Browser sharing status unavailable: ${cause}`),
    })
    return () => {
      refreshSequence.current++
      void polling.stop()
    }
  }, [browser, refresh])
  useEffect(() => {
    let alive = true
    const stop = onBrowserMediaChange?.(() => {
      void refresh().catch((cause: unknown) => {
        if (alive) setPollError(`Browser sharing status unavailable: ${message(cause)}`)
      })
    })
    return () => {
      alive = false
      stop?.()
    }
  }, [onBrowserMediaChange, refresh])
  const act = async (command: BrowserCommand, prepare?: () => Promise<unknown>) => {
    if (!browser || locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      await prepare?.()
      await browser(command)
      await refresh()
    } catch (cause) {
      setError(message(cause))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const request = snapshot.requests[0]
  useEffect(() => {
    if (!request || request.kind !== 'display') return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [request?.id, request?.kind])
  useEffect(() => setError(''), [request?.id])
  if (!browser) return null
  return (
    <>
      {snapshot.captures.length > 0 && (
        <aside aria-label="Browser tab sharing" className="studio-media-sharing-banner">
          {snapshot.captures.map((capture) => (
            <div
              key={capture.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full bg-destructive"
                  />
                  <p role="status" className="min-w-0">
                    {capture.unresponsive
                      ? 'Still sharing with '
                      : capture.state === 'starting'
                        ? 'Preparing to share with '
                        : capture.state === 'stopping'
                          ? 'Stopping sharing with '
                          : 'Sharing with '}
                    <span className="break-all font-medium">{capture.origin}</span>
                    {capture.audio ? ' · tab audio included' : ''}
                  </p>
                  {(capture.sourceTitle || capture.sourceUrl) && (
                    <>
                      <span aria-hidden="true" className="text-muted-foreground/60">
                        ·
                      </span>
                      <span
                        className="min-w-0 truncate text-muted-foreground"
                        title={capture.sourceUrl}
                      >
                        {capture.sourceTitle || capture.sourceUrl}
                      </span>
                    </>
                  )}
                </div>
                {capture.unresponsive && (
                  <p role="alert" className="pl-4 text-destructive">
                    Sharing is still active. Try stopping again, or close the sharing website’s tab.
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="destructive"
                className="shrink-0"
                disabled={busy || (capture.state === 'stopping' && !capture.unresponsive)}
                onClick={() =>
                  void act({ action: 'stop-capture', key: capture.key, captureId: capture.id })
                }
              >
                Stop sharing
              </Button>
            </div>
          ))}
        </aside>
      )}
      {(pollError || (error && !request)) && (
        <p role="alert" className="studio-media-sharing-banner text-xs text-destructive">
          {pollError || error}
        </p>
      )}
      {request && (
        <MediaPermission
          key={request.id}
          request={request}
          threads={threads}
          now={now}
          preferences={threadPreferences}
          threadRowLayout={threadRowLayout}
          showComputer
          busy={busy}
          error={error}
          onAnswer={(decision, source, audio, remember) => {
            const target = threads.find((thread) => source === thread.key)
            void act(
              {
                action: 'media',
                key: request.key,
                requestId: request.id,
                decision,
                source,
                audio,
                remember,
              },
              decision === 'allow' && target
                ? () =>
                    browser({
                      action: 'thread-media-sources',
                      key: 'studio-media',
                      sources: decode(mutableArray(threadWindowTargetSchema), [
                        {
                          runtimeId: target.runtimeId,
                          taskId: target.taskId,
                          title: target.title,
                          computerName: target.computerName,
                        },
                      ]),
                    })
                : undefined,
            )
          }}
        />
      )}
    </>
  )
}

function MediaPermission({
  request,
  threads,
  now,
  preferences,
  threadRowLayout,
  showComputer,
  busy,
  error,
  onAnswer,
}: {
  request: BrowserMediaRequest
  threads: readonly ShareableThread[]
  now: number
  preferences: ShareableThreadPreferences
  threadRowLayout?: ReturnType<typeof normalizeWorkspaceRowLayout>
  showComputer: boolean
  busy: boolean
  error: string
  onAnswer: (
    decision: 'allow' | 'deny',
    source?: string,
    audio?: boolean,
    remember?: boolean,
  ) => void
}) {
  const uiText = useInterfaceText()

  const [source, setSource] = useState('')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<(typeof sourceTypes)[number]['id']>('tab')
  const [sectionOverrides, setSectionOverrides] = useState<Record<string, boolean>>({})
  const nonThreadSources = useMemo(
    () => (request.sources ?? []).filter((item) => item.kind !== 'thread'),
    [request.sources],
  )
  const nonThreadMatches = useMemo(
    () =>
      nonThreadSources.filter(
        (item) =>
          (kind === 'tab'
            ? !item.kind || item.kind === 'tab' || item.kind === 'remote'
            : item.kind === kind) &&
          `${item.title} ${item.url} ${'profileId' in item ? item.profileId : ''} ${item.key}`
            .toLocaleLowerCase()
            .includes(query.toLocaleLowerCase()),
      ),
    [nonThreadSources, kind, query],
  )
  const threadGroups = useMemo(
    () =>
      kind === 'thread'
        ? groupShareableThreads(threads, {
            query,
            now,
            preferences,
            sectionOverrides,
            selectedKey: source,
          })
        : [],
    [kind, threads, query, now, preferences, sectionOverrides, source],
  )
  const cappedThreadGroups = useMemo(
    () => capShareableThreadGroups(threadGroups, 200),
    [threadGroups],
  )

  const [audio, setAudio] = useState(false)
  const group = useId()
  const display = request.kind === 'display'
  const notifications = request.kind === 'notifications'
  const selectedThread = threads.find((thread) => thread.key === source)
  const selectedNonThread = nonThreadSources.find((item) => item.key === source)
  const selected = selectedThread || selectedNonThread
  const audioSupported = selectedThread
    ? false
    : selectedNonThread
      ? selectedNonThread.audioSupported !== false
      : kind === 'tab' && nonThreadMatches.some((item) => item.audioSupported !== false)
  const totalThreadMatches = threadGroups.reduce((sum, section) => sum + section.total, 0)
  const hasMatches = kind === 'thread' ? totalThreadMatches > 0 : nonThreadMatches.length > 0
  const truncatedCount =
    kind === 'thread'
      ? cappedThreadGroups.truncated
        ? cappedThreadGroups.totalOpen
        : 0
      : nonThreadMatches.length > 200
        ? nonThreadMatches.length
        : 0
  const devices = [request.video ? 'camera' : '', request.audio ? 'microphone' : '']
    .filter(Boolean)
    .join(' and ')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onAnswer('deny')
      }}
    >
      <DialogContent className="flex max-w-lg min-w-0 flex-col gap-0 overflow-hidden p-0">
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden p-6 [&>*]:min-w-0">
          <DialogTitle>
            {display
              ? 'Choose what to share'
              : notifications
                ? 'Allow desktop notifications?'
                : `Allow ${devices}?`}
          </DialogTitle>
          <DialogDescription>
            <span className="break-all font-medium">{request.origin}</span>
            {display
              ? ' wants to share your screen. Choose what this website can see.'
              : notifications
                ? ' wants to send desktop notifications. Your choice is saved for this website in this browser profile.'
                : ` wants to use your ${devices} while this page is open.`}
          </DialogDescription>
          {request.kind === 'user-media' && (
            <p className="text-sm text-muted-foreground">
              Always allow remembers these devices for this website in this browser profile. Allow
              this time lasts until this page is closed or reloaded. Deny only rejects this request.
            </p>
          )}
          {display && (
            <>
              <Input
                aria-label="Search sharing sources"
                placeholder="Search tabs, threads, computers…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div
                role="tablist"
                aria-label="Sharing source type"
                className="flex min-w-0 gap-1 overflow-x-auto border-b"
              >
                {sourceTypes.map((type, index) => (
                  <button
                    key={type.id}
                    type="button"
                    role="tab"
                    id={`${group}-tab-${type.id}`}
                    aria-controls={`${group}-sources`}
                    aria-selected={kind === type.id}
                    tabIndex={kind === type.id ? 0 : -1}
                    disabled={busy}
                    className={`shrink-0 border-b-2 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring ${kind === type.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                    onClick={() => {
                      if (kind === type.id) return
                      setKind(type.id)
                      setSource('')
                      setAudio(false)
                    }}
                    onKeyDown={(event) => {
                      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                      event.preventDefault()
                      const next =
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? sourceTypes.length - 1
                            : (index + (event.key === 'ArrowRight' ? 1 : -1) + sourceTypes.length) %
                              sourceTypes.length
                      const target =
                        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                          '[role="tab"]',
                        )[next]
                      target?.click()
                      target?.focus({ preventScroll: true })
                      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                    }}
                  >
                    {type.label}
                  </button>
                ))}
              </div>
              <div
                role="tabpanel"
                id={`${group}-sources`}
                aria-labelledby={`${group}-tab-${kind}`}
                className="min-w-0"
              >
                <fieldset
                  disabled={busy}
                  className={
                    kind === 'thread'
                      ? 'min-w-0 max-w-full max-h-[44vh] overflow-y-auto overflow-x-hidden pr-0.5'
                      : 'min-w-0 max-w-full max-h-[40vh] space-y-2 overflow-y-auto overflow-x-hidden'
                  }
                >
                  <legend className="sr-only">Choose a sharing source</legend>
                  {kind === 'thread' ? (
                    <ShareableThreadSectionList
                      groups={cappedThreadGroups.groups}
                      groupName={group}
                      selectedKey={source}
                      density={preferences.threadDensity}
                      layout={threadRowLayout}
                      showComputer={showComputer}
                      onSelect={(nextKey) => {
                        setSource(nextKey)
                        setAudio(false)
                      }}
                      onToggleSection={(sectionId, nextOpen) =>
                        setSectionOverrides((current) => ({ ...current, [sectionId]: nextOpen }))
                      }
                    />
                  ) : (
                    nonThreadMatches.slice(0, 200).map((tab) => (
                      <label
                        key={tab.key}
                        className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-accent"
                      >
                        <input
                          type="radio"
                          name={group}
                          value={tab.key}
                          checked={source === tab.key}
                          onChange={() => {
                            setSource(tab.key)
                            setAudio(false)
                          }}
                          className="mt-1 shrink-0 accent-primary"
                        />
                        {'thumbnail' in tab && tab.thumbnail && (
                          <img
                            src={tab.thumbnail}
                            alt=""
                            className="h-12 w-20 shrink-0 rounded object-contain"
                          />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {tab.title || tab.url}
                            {tab.requester ? ' (this tab)' : ''}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[
                              tab.kind === 'remote'
                                ? 'Remote tab'
                                : tab.kind === 'screen'
                                  ? 'Screen'
                                  : tab.kind === 'window'
                                    ? 'Window'
                                    : 'Tab',
                              'profileId' in tab ? tab.profileId : undefined,
                              tab.url,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                      </label>
                    ))
                  )}
                </fieldset>
                {!hasMatches && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {query
                      ? 'No matching sources.'
                      : `No ${sourceTypes.find((type) => type.id === kind)?.label.toLowerCase()} available.`}
                  </p>
                )}
                {truncatedCount > 0 && (
                  <p role="status" className="pt-2 text-sm text-muted-foreground">
                    Showing 200 of {truncatedCount} matches. Refine your search to find another
                    source.
                  </p>
                )}
              </div>
              {request.audio && audioSupported && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={audio}
                    disabled={busy}
                    onCheckedChange={(value) => setAudio(value === true)}
                  />
                  Share tab audio
                </label>
              )}
            </>
          )}
          {request.sourceError && (
            <p role="alert" className="break-words text-sm text-destructive">
              Windows and screens unavailable: {request.sourceError}
            </p>
          )}
          {error && (
            <p role="alert" className="break-words text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/60 px-6 py-4">
          <Button variant="outline" disabled={busy} onClick={() => onAnswer('deny')}>
            {request.kind === 'user-media' ? uiText('Deny') : uiText('Cancel')}
          </Button>
          {request.kind === 'user-media' && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => onAnswer('allow', undefined, undefined, false)}
            >
              Allow this time
            </Button>
          )}
          <Button
            disabled={busy || (display && !selected)}
            onClick={() =>
              onAnswer(
                'allow',
                display ? source : undefined,
                display && request.audio && audioSupported && audio,
                request.kind === 'user-media' ? true : undefined,
              )
            }
          >
            {display
              ? uiText('Share')
              : request.kind === 'user-media'
                ? uiText('Always allow')
                : 'Allow'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
