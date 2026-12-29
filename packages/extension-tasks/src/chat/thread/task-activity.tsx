import { mcpAppReferences, artifactReferences, hasToolImages } from '@dovo/protocol'
import { ToolResultImages } from './tool-result-images'
import { ToolSoundClips } from './sound-clip-players'
import { soundClips, withSoundClips } from './sound-clips'
import { useSoundClips } from './use-sound-clips'
import { lazy, Suspense } from 'react'
const McpAppView = lazy(() =>
  import('../mcp-app').then((module) => ({ default: module.McpAppView })),
)
const ArtifactCard = lazy(() =>
  import('../artifacts').then((module) => ({ default: module.ArtifactCard })),
)
import {
  conversationActivityEvents,
  computeLongTurnWindow,
  runtimeSyncOnline,
  watchRuntimeActivity,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { Effect, Schema } from 'effect'
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  activitySchema,
  startPolling,
  clientScopeKey,
  recentTools,
  createRecentTools,
  retainActivityEvents,
  activitySummary,
  toolPresentation,
  useWorkspaceSelector,
  sameWorkspaceFields,
  type TaskTurn,
  formatDateTime,
  useAppPreferences,
} from '@dovo/studio-core'
import { MessageResponse } from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useTurnDisclosure } from './turn-window'
import {
  BrainCircuit,
  ChevronRight,
  FileCode2,
  Globe,
  Monitor,
  Search,
  Terminal,
  Wrench,
} from 'lucide-react'
import { TurnLabel } from './turn-label'
import { questionSummary } from './question-summary'
import {
  activityCommandLabel,
  taskActivityState,
  taskActivityOutcome,
  type ActivityState,
} from './task-activity-state'
import { selectActivityConnection } from './workspace-selection'
export function useTaskActivity(
  taskId: string,
  running: boolean,
  archivedAt?: string,
  mayHaveSound = false,
) {
  const {
    requestEffect: request,
    connected,
    connection,
    activeRuntimeId,
  } = useWorkspaceSelector(selectActivityConnection, sameWorkspaceFields)
  const projectTools = useMemo(createRecentTools, [])
  const { showToolDetails } = useAppPreferences()
  const identity = JSON.stringify([
    activeRuntimeId,
    clientScopeKey(connection),
    taskId,
    showToolDetails,
    archivedAt,
  ])
  const [snapshot, setSnapshot] = useApplicationState<{
    identity: string
    events: Schema.Schema.Type<typeof activitySchema>['events']
    error: string
  }>(() => ({
    identity,
    events: [],
    error: '',
  }))
  useEffect(() => {
    let stopped = false
    setSnapshot((previous) =>
      previous.identity === identity ? previous : { identity, events: [], error: '' },
    )
    const unwatch = connection
      ? watchRuntimeActivity(
          connection,
          taskId,
          (events) => {
            if (!stopped)
              setSnapshot((previous) => ({
                identity,
                events: retainActivityEvents(
                  previous.identity === identity ? previous.events : [],
                  conversationActivityEvents(events, archivedAt),
                ),
                error: '',
              }))
          },
          showToolDetails,
        )
      : () => {}
    const load = Effect.gen(function* () {
      if (runtimeSyncOnline(connection, taskId)) return
      if (!connected || document.visibilityState !== 'visible') return
      const result = yield* request(
        '/api/activity',
        { scope: taskId, kind: 'task-activity', includeDetails: showToolDetails },
        activitySchema,
      )
      if (!stopped && !runtimeSyncOnline(connection, taskId)) {
        const incoming = conversationActivityEvents(result.events, archivedAt)
        setSnapshot((previous) => {
          const events =
            previous.identity === identity
              ? retainActivityEvents(previous.events, incoming)
              : incoming
          return previous.identity === identity && !previous.error && events === previous.events
            ? previous
            : { identity, events, error: '' }
        })
      }
    })
    const polling = startPolling(load, {
      interval: running ? 2000 : 10000,
      onError: (error) => {
        if (!stopped && !runtimeSyncOnline(connection, taskId))
          setSnapshot((previous) =>
            previous.identity === identity ? { ...previous, error: error.message } : previous,
          )
      },
    })
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      stopped = true
      unwatch()
      document.removeEventListener('visibilitychange', polling.refresh)
      void polling.stop()
    }
  }, [request, connected, taskId, identity, running, showToolDetails, archivedAt])

  // Full records already hold the clips.
  const clips = useSoundClips(taskId, running, mayHaveSound && !showToolDetails)
  const tools = useMemo(
    () => projectTools(snapshot.identity === identity ? snapshot.events : []),
    [snapshot.identity, snapshot.events, identity, projectTools],
  )
  return {
    tools: useMemo(() => withSoundClips(tools, clips), [tools, clips]),
    error: snapshot.identity === identity ? snapshot.error : '',
  }
}
type ActivityTool = ReturnType<typeof recentTools>[number]
type Presentation = ReturnType<typeof toolPresentation>
const icons = {
  command: Terminal,
  computer: Monitor,
  web: Globe,
  search: Search,
  file: FileCode2,
  tool: Wrench,
  reasoning: BrainCircuit,
}
function activeTitle(presentation: Presentation) {
  if (presentation.kind === 'command')
    return `Running ${activityCommandLabel(presentation.input || presentation.title)}`
  if (presentation.kind === 'reasoning') return 'Reasoning…'
  if (presentation.kind === 'web') return 'Searching the web'
  if (presentation.kind === 'computer')
    return presentation.title === 'Computer Use' ? 'Using Computer Use' : presentation.title
  return presentation.title
}
/** Focusable, so Space and Shift+Space page through a long output. */
function ScrollText({
  label,
  className,
  children,
}: {
  label: string
  className: string
  children: string
}) {
  return (
    <pre
      role="region"
      aria-label={label}
      tabIndex={0}
      className={`overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset/75 px-3 py-2 font-mono text-micro leading-relaxed focus-visible:outline-2 focus-visible:outline-primary ${className}`}
    >
      {children}
    </pre>
  )
}
function DiffText({ text }: { text: string }) {
  return (
    <pre
      role="region"
      aria-label="Tool diff"
      tabIndex={0}
      className="max-h-72 overflow-auto whitespace-pre rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset/75 px-3 py-2 font-mono text-micro leading-relaxed text-foreground/90"
    >
      {text.split('\n').map((line, index) => (
        <span
          key={index}
          className={
            line.startsWith('+') && !line.startsWith('+++')
              ? 'block text-status-success'
              : line.startsWith('-') && !line.startsWith('---')
                ? 'block text-status-error'
                : 'block'
          }
          {...(line.startsWith('+') && !line.startsWith('+++')
            ? { 'data-diff': 'added' }
            : line.startsWith('-') && !line.startsWith('---')
              ? { 'data-diff': 'removed' }
              : {})}
        >
          {line || ' '}
        </span>
      ))}
    </pre>
  )
}

export function TaskActivity({
  taskId,
  connected = false,
  request,
  tools,
  error = '',
  turn,
  status,
  artifactsOnly = false,
  showReasoning = true,
  working = false,
}: {
  taskId?: string
  connected?: boolean
  request?: (
    path: string,
    input: unknown,
    schema: typeof activitySchema,
  ) => Promise<Schema.Schema.Type<typeof activitySchema>>
  tools: ReturnType<typeof recentTools>
  error?: string
  turn?: TaskTurn
  status?: TaskTurn['status']
  artifactsOnly?: boolean
  showReasoning?: boolean
  /** Fallback while the running task has no current assistant message. */
  working?: boolean
}) {
  // Settings → General → Conversation → Tool activity; Ctrl+O switches it from the task.
  const detailsId = useId()
  const uiText = useInterfaceText()
  const { toolActivity, showToolDetails } = useAppPreferences()
  // Changing the preference resets every group, including ones outside the render window.
  const [choice, setChoice] = useTurnDisclosure(
    tools[0] ? `activity:${toolActivity}:${tools[0].id}` : undefined,
  )
  const [longTurnExpanded, setLongTurnExpanded] = useApplicationState(false)
  const expanded = choice ?? toolActivity === 'expanded'
  const entries = useMemo(
    () =>
      tools
        .map((tool) => ({
          tool,
          presentation: toolPresentation(tool.payload, tool.summary, tool.inputPayload),
          state: taskActivityState(tool.status, turn?.status ?? status),
        }))
        .sort((a, b) =>
          (a.tool.startedAt ?? a.tool.time).localeCompare(b.tool.startedAt ?? b.tool.time),
        ),
    [tools, turn?.status, status],
  )
  const apps = useMemo(() => tools.flatMap((tool) => mcpAppReferences(tool.payload)), [tools])
  const artifacts = useMemo(
    () => tools.flatMap((tool) => artifactReferences(tool.payload)),
    [tools],
  )
  const images = useMemo(() => tools.filter((tool) => hasToolImages(tool.payload)), [tools])
  const sounds = useMemo(() => tools.filter((tool) => soundClips(tool.payload).length > 0), [tools])
  const cards = artifacts.map((reference) => (
    <Suspense key={`${reference.id}:${reference.revision}`} fallback={<p>Loading artifact…</p>}>
      <ArtifactCard reference={reference} />
    </Suspense>
  ))
  const toolEntries: typeof entries = []
  const reasoningGroups: (typeof entries)[] = []
  let group: typeof entries | undefined
  let current: (typeof entries)[number] | undefined
  for (const entry of entries) {
    if (entry.presentation.kind !== 'reasoning') {
      toolEntries.push(entry)
      group = undefined
      if (entry.state === 'running') current = entry
    } else if (entry.presentation.output.trim()) {
      if (!group) {
        group = []
        reasoningGroups.push(group)
      }
      group.push(entry)
    }
  }
  const reasoning = showReasoning
    ? reasoningGroups.map((group) => (
        <div
          key={group[0]?.tool.id}
          className="space-y-1.5 rounded-[var(--radius-control)] bg-surface-inset/50 px-3 py-2 text-muted-foreground"
        >
          <p className="flex items-center gap-1.5 text-micro font-medium text-muted-foreground">
            <BrainCircuit aria-hidden className="size-3.5 shrink-0" />
            {uiText('Reasoning summary')}
          </p>
          {group.map(({ tool, presentation, state }) => (
            <MessageResponse key={tool.id} isStreaming={state === 'running'}>
              {presentation.output}
            </MessageResponse>
          ))}
        </div>
      ))
    : []
  if (artifactsOnly)
    return (
      <>
        {cards}
        <ToolResultImages tools={images} />
        <ToolSoundClips tools={sounds} />
      </>
    )
  // Replies only: keep failures, stops and unresolved work visible.
  const hidden =
    toolActivity === 'hidden' &&
    !error &&
    !apps.length &&
    !artifacts.length &&
    !images.length &&
    !sounds.length &&
    !entries.some((entry) => ['failed', 'stopped', 'interrupted'].includes(entry.state))
  const workingIndicator =
    working && !reasoning.length && (hidden || !current) ? (
      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <span aria-hidden className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" />
        Working
      </p>
    ) : null
  if (!toolEntries.length && !reasoning.length && !error && !turn) return workingIndicator
  if (hidden)
    return (
      <>
        {reasoning}
        {workingIndicator}
      </>
    )
  const outcome = taskActivityOutcome(toolEntries.map((entry) => entry.state))
  const headline =
    !expanded && current
      ? [activeTitle(current.presentation), outcome].filter(Boolean).join(' · ')
      : [activitySummary(toolEntries.map((entry) => entry.tool)), outcome]
          .filter(Boolean)
          .join(' · ')
  const summaryKind = (['computer', 'command', 'file', 'web', 'search', 'tool'] as const).find(
    (kind) => toolEntries.some((entry) => entry.presentation.kind === kind),
  )
  const Icon =
    !expanded && current ? icons[current.presentation.kind] : icons[summaryKind ?? 'tool']
  const longTurnWindow = computeLongTurnWindow({
    itemCount: toolEntries.length,
    expanded: longTurnExpanded,
  })
  const headEntries =
    longTurnWindow.mode === 'head-tail'
      ? toolEntries.slice(0, longTurnWindow.visibleHeadEnd)
      : toolEntries
  const tailEntries =
    longTurnWindow.mode === 'head-tail' ? toolEntries.slice(longTurnWindow.visibleTailStart) : []
  return (
    <section
      className="min-w-0 space-y-1 border-l border-border-hairline pl-3 text-xs"
      aria-label="Thread tool activity"
    >
      {reasoning}
      {toolEntries.length ? (
        <div className="min-w-0">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={expanded ? detailsId : undefined}
            onClick={() => setChoice(!expanded)}
            className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-1.5 py-1.5 text-left text-muted-foreground transition-colors hover:bg-control-hover/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icon
              aria-hidden
              className={`size-3.5 shrink-0 ${current ? 'animate-pulse motion-reduce:animate-none' : ''}`}
            />
            <span className="min-w-0 flex-1 truncate" title={headline}>
              <span className="mr-2 font-medium text-foreground/90">Activity</span>
              {headline}
            </span>
            {turn && turn.status !== 'running' && (
              <span className="hidden shrink-0 sm:inline">
                <TurnLabel turn={turn} />
              </span>
            )}
            <ChevronRight
              aria-hidden
              className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${expanded ? 'rotate-90' : ''}`}
            />
          </button>
          {expanded && (
            <div id={detailsId} className="space-y-0.5 pb-2 pt-0.5">
              {headEntries.map(({ tool, presentation, state }) => (
                <ActivityEntry
                  key={tool.id}
                  taskId={taskId}
                  connected={connected}
                  request={request}
                  tool={tool}
                  presentation={presentation}
                  state={state}
                  showDetails={showToolDetails}
                />
              ))}
              {longTurnWindow.mode === 'head-tail' && (
                <button
                  type="button"
                  onClick={() => setLongTurnExpanded(true)}
                  className="my-1 ml-1.5 rounded-full bg-control-bg/75 px-2.5 py-0.5 text-micro font-medium text-muted-foreground transition-colors hover:bg-control-hover hover:text-foreground"
                >
                  Show {longTurnWindow.hiddenCount} middle steps
                </button>
              )}
              {longTurnWindow.mode === 'full' && longTurnExpanded && toolEntries.length > 40 && (
                <button
                  type="button"
                  onClick={() => setLongTurnExpanded(false)}
                  className="my-1 ml-1.5 rounded-full bg-control-bg/75 px-2.5 py-0.5 text-micro font-medium text-muted-foreground transition-colors hover:bg-control-hover hover:text-foreground"
                >
                  Collapse middle steps
                </button>
              )}
              {tailEntries.map(({ tool, presentation, state }) => (
                <ActivityEntry
                  key={tool.id}
                  taskId={taskId}
                  connected={connected}
                  request={request}
                  tool={tool}
                  presentation={presentation}
                  state={state}
                  showDetails={showToolDetails}
                />
              ))}
              {showToolDetails && turn && (
                <details className="px-1.5 pt-1 text-micro text-muted-foreground">
                  <summary className="w-fit cursor-pointer rounded-[var(--radius-sm)] px-1 py-0.5 transition-colors hover:bg-control-hover/65 hover:text-foreground">
                    Run details
                  </summary>
                  <p className="px-1 py-1">
                    {[
                      turn.provider,
                      turn.model || 'Default model',
                      turn.branch,
                      turn.reasoning,
                      turn.status,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </details>
              )}
            </div>
          )}
        </div>
      ) : (
        turn &&
        turn.status !== 'running' && (
          <div className="py-1.5">
            <TurnLabel turn={turn} />
          </div>
        )
      )}
      {apps.map((reference) => (
        <Suspense key={reference.id} fallback={<p>Loading app…</p>}>
          <McpAppView reference={reference} />
        </Suspense>
      ))}
      {cards}
      <ToolResultImages tools={images} />
      <ToolSoundClips tools={sounds} />
      {error && (
        <p role="alert" className="py-2 text-destructive">
          Activity could not be loaded. {error}
        </p>
      )}
      {workingIndicator}
    </section>
  )
}
const ActivityEntry = memo(function ActivityEntry({
  taskId,
  connected = false,
  request,
  tool,
  presentation,
  state,
  showDetails,
}: {
  taskId?: string
  connected?: boolean
  request?: (
    path: string,
    input: unknown,
    schema: typeof activitySchema,
  ) => Promise<Schema.Schema.Type<typeof activitySchema>>
  tool: ActivityTool
  presentation: Presentation
  state: ActivityState
  showDetails: boolean
}) {
  const [loadedTool, setLoadedTool] = useState<ActivityTool | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailError, setDetailError] = useState('')
  const fetchedRef = useRef(false)

  const resolvedTool = loadedTool ?? tool
  const resolvedPresentation = useMemo(
    () =>
      loadedTool
        ? toolPresentation(loadedTool.payload, loadedTool.summary, loadedTool.inputPayload)
        : presentation,
    [loadedTool, presentation],
  )
  const isFailure = state === 'failed' || state === 'stopped' || state === 'interrupted'
  const showFailureDetails = showDetails || isFailure
  const Icon = icons[resolvedPresentation.kind]
  const question = useMemo(() => questionSummary(resolvedTool), [resolvedTool])
  const title = question
    ? question.questions.join(' · ')
    : state === 'running'
      ? activeTitle(resolvedPresentation)
      : resolvedPresentation.title
  const status =
    state === 'failed'
      ? 'Failed'
      : state === 'stopped'
        ? 'Stopped'
        : state === 'interrupted'
          ? 'Interrupted'
          : ''
  const expandable =
    showDetails ||
    isFailure ||
    (resolvedPresentation.kind === 'command' && !!resolvedPresentation.input) ||
    !!resolvedPresentation.diff ||
    (resolvedPresentation.kind === 'file' && !!resolvedPresentation.input)
  const loadFailureDetail = () => {
    if (
      !isFailure ||
      showDetails ||
      !taskId ||
      !connected ||
      !request ||
      fetchedRef.current ||
      Boolean(resolvedPresentation.output)
    ) {
      return
    }
    fetchedRef.current = true
    setLoadingDetail(true)
    setDetailError('')
    void request(
      '/api/activity',
      { scope: taskId, kind: 'task-activity', includeDetails: true },
      activitySchema,
    )
      .then((result) => {
        const match = recentTools(result.events).find((item) => item.id === tool.id)
        if (match) setLoadedTool(match)
      })
      .catch((cause) => {
        fetchedRef.current = false
        setDetailError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        setLoadingDetail(false)
      })
  }
  const Container = expandable ? 'details' : 'div'
  const Header = expandable ? 'summary' : 'div'
  return (
    <Container
      className="group/action min-w-0"
      onToggle={
        expandable
          ? (event) => {
              if ((event.currentTarget as HTMLDetailsElement).open) loadFailureDetail()
            }
          : undefined
      }
    >
      <Header
        className={`flex min-w-0 list-none items-center gap-2 rounded-[var(--radius-sm)] px-1.5 py-1.5 text-muted-foreground ${question?.answer ? 'flex-wrap gap-y-0.5' : ''} ${expandable ? 'cursor-pointer transition-colors hover:bg-control-hover/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary' : ''}`}
      >
        <Icon
          aria-hidden
          className={`size-3.5 shrink-0 ${state === 'running' ? 'animate-pulse motion-reduce:animate-none' : ''}`}
        />
        <span
          className="flex min-w-0 flex-1 items-baseline gap-2 truncate"
          title={resolvedPresentation.detail ? `${title} · ${resolvedPresentation.detail}` : title}
        >
          <span className="min-w-0 truncate">{title}</span>
          {resolvedPresentation.detail && (
            <span className="min-w-0 flex-1 truncate text-micro text-muted-foreground">
              {resolvedPresentation.detail}
            </span>
          )}
        </span>
        {question?.answer && (
          <span
            data-question-answer
            title={question.answer}
            className="order-last basis-full truncate pl-5.5 text-foreground/90"
          >
            {question.answer}
          </span>
        )}
        {status && (
          <span className={`shrink-0 text-micro ${state === 'failed' ? 'text-destructive' : ''}`}>
            {status}
          </span>
        )}
        {expandable && (
          <ChevronRight
            aria-hidden
            className="size-3 shrink-0 transition-transform group-open/action:rotate-90 motion-reduce:transition-none"
          />
        )}
      </Header>
      {expandable && (
        <div className="mb-2.5 mt-1 space-y-2.5 pl-6 text-micro leading-relaxed text-muted-foreground">
          {loadingDetail && <p role="status">Loading failure details…</p>}
          {detailError && (
            <p role="alert" className="text-destructive">
              Could not load step output: {detailError}
            </p>
          )}
          {!!resolvedPresentation.input &&
            (showFailureDetails ||
              resolvedPresentation.kind === 'command' ||
              resolvedPresentation.kind === 'file') && (
              <div className="space-y-1">
                <p className="text-micro font-medium text-muted-foreground">
                  {resolvedPresentation.kind === 'command' ? 'Command' : 'Input'}
                </p>
                <ScrollText
                  label={resolvedPresentation.kind === 'command' ? 'Command' : 'Input'}
                  className="max-h-64 text-foreground/90"
                >
                  {resolvedPresentation.input}
                </ScrollText>
              </div>
            )}
          {!!resolvedPresentation.diff && (
            <div className="space-y-1">
              <p className="text-micro font-medium text-muted-foreground">Diff</p>
              <DiffText text={resolvedPresentation.diff} />
            </div>
          )}
          {showFailureDetails && !!resolvedPresentation.output && (
            <div className="space-y-1">
              <p className="text-micro font-medium text-muted-foreground">Output</p>
              <ScrollText label="Output" className="max-h-72 text-foreground/90">
                {resolvedPresentation.output}
              </ScrollText>
            </div>
          )}
          {showFailureDetails &&
            !loadingDetail &&
            !detailError &&
            !resolvedPresentation.input &&
            !resolvedPresentation.output &&
            !resolvedPresentation.diff && (
              <p>{state === 'running' ? 'Waiting for output…' : 'No text output recorded.'}</p>
            )}
          {showDetails && (
            <details className="text-micro text-muted-foreground">
              <summary className="w-fit cursor-pointer rounded-[var(--radius-sm)] px-1 py-0.5 transition-colors hover:bg-control-hover/65 hover:text-foreground">
                Raw event ·{' '}
                <time dateTime={resolvedTool.time}>
                  {formatDateTime(resolvedTool.time, { timeStyle: 'medium' })}
                </time>
              </summary>
              <ScrollText label="Raw event" className="mt-1 max-h-48">
                {resolvedTool.payload.slice(0, 24000)}
              </ScrollText>
              {resolvedTool.payload.length > 24000 && (
                <p>Raw preview limited to 24,000 characters.</p>
              )}
            </details>
          )}
        </div>
      )}
    </Container>
  )
})
