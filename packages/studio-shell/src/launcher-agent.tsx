import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  FolderGit2,
  GitBranch,
  HelpCircle,
  ListChecks,
  Pause,
  Play,
  RotateCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Users,
} from 'lucide-react'
import {
  AgentAvatar,
  Badge,
  Button,
  ChangeSummary,
  FileChangeCounts,
  FileTypeIcon,
  Kbd,
  ProjectIcon,
  PullRequestIcon,
  StatusDot,
  pullRequestIconTone,
} from '@dovo/studio-ui'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  approvalActions,
  createRuntimeClient,
  pullFileKind,
  randomUUID,
  resolveRuntimeTarget,
  resolveTaskAgent,
  responses,
  snapshotSchema,
  taskPullLinks,
  taskPullStatusFor,
  type ChangeTypeFile,
  type FileKind,
  type LauncherEntry,
  type LauncherEntryTone,
  type RuntimeProfile,
  type RuntimeSnapshot,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import {
  LAUNCHER_FOOTER_BAR,
  LAUNCHER_HEADER_BAR,
  LAUNCHER_MODULE_CARD,
  THREAD_TONE_STYLES,
  formatThreadAge,
} from './launcher-thread-style'

export function LauncherAgent({
  entry,
  profile,
  bridge,
  back,
  delegate,
  ask,
}: {
  entry: LauncherEntry
  profile: RuntimeProfile
  bridge: TaskLauncherBridge
  back: () => void
  delegate: (text: string) => void
  ask: (context: string) => void
}) {
  const uiText = useInterfaceText()

  const [snapshot, set] = useState<RuntimeSnapshot>()
  const [error, fail] = useState('')
  const [steer, edit] = useState({ text: '', messageId: randomUUID() })
  const [busy, lock] = useState(false)
  const [confirm, review] = useState('')
  const [reload, refresh] = useState(0)
  const [filesExpanded, setFilesExpanded] = useState(true)
  const [fileKind, setFileKind] = useState<FileKind | undefined>()

  useEffect(() => {
    const controller = new AbortController()
    set(undefined)
    void createRuntimeClient(profile.connection)
      .request('/api/snapshot?scope=overview', undefined, snapshotSchema, {
        method: 'GET',
        signal: controller.signal,
      })
      .then(
        (result) => {
          if (!controller.signal.aborted) set(result)
        },
        (e) => {
          if (!controller.signal.aborted) fail(String(e))
        },
      )
    return () => controller.abort()
  }, [profile, reload])

  const task = snapshot?.workspace.tasks.find((t) => t.id === entry.taskId)
  const project = snapshot?.workspace.repositories.find((repo) => repo.id === task?.repositoryId)
  const resolvedAgent =
    task && snapshot ? resolveTaskAgent(task, snapshot.workspace.agents) : undefined
  const approvals = useMemo(
    () => (snapshot && task ? snapshot.approvals.filter((a) => a.taskId === task.id) : []),
    [snapshot, task],
  )
  const questions = useMemo(
    () => (snapshot && task ? snapshot.questions.filter((q) => q.taskId === task.id) : []),
    [snapshot, task],
  )
  const linkedPulls = useMemo(() => (task ? taskPullLinks(task) : []), [task])
  const breakdownFiles = useMemo<ChangeTypeFile[]>(
    () =>
      (task?.files ?? []).map((file) => ({
        path: file.path,
        additions: file.preview?.savedCheckpoint?.additions ?? null,
        deletions: file.preview?.savedCheckpoint?.deletions ?? null,
      })),
    [task?.files],
  )
  const filteredFiles = useMemo(
    () =>
      fileKind
        ? (task?.files ?? []).filter((file) => pullFileKind({ path: file.path }) === fileKind)
        : (task?.files ?? []),
    [task?.files, fileKind],
  )

  const statusMeta = useMemo<{ label: string; tone: LauncherEntryTone }>(() => {
    if (!task)
      return { label: entry.reason ?? entry.status ?? 'Loading', tone: entry.tone ?? 'neutral' }
    if (approvals.length > 0 || questions.length > 0)
      return { label: 'Needs input', tone: 'attention' }
    if (task.status === 'failed') return { label: 'Failed', tone: 'danger' }
    if (task.queuePaused) return { label: 'Queue paused', tone: 'attention' }
    if (task.status === 'running') return { label: 'Working', tone: 'active' }
    if (task.waitingForFeedback) return { label: 'Ready for feedback', tone: 'success' }
    if (task.status === 'review' || task.status === 'done')
      return { label: 'Done', tone: 'success' }
    if (task.status === 'cancelled') return { label: 'Stopped', tone: 'neutral' }
    if (task.status === 'draft') return { label: 'Draft', tone: 'neutral' }
    return { label: task.status, tone: 'neutral' }
  }, [task, approvals.length, questions.length, entry.reason, entry.status, entry.tone])

  const toneStyle = THREAD_TONE_STYLES[statusMeta.tone]
  const branch = task?.checkoutBranch || project?.branch || entry.branch
  const agentLabel = resolvedAgent?.name || task?.agentName || entry.agentName
  const updatedAge = formatThreadAge(task?.updatedAt || task?.createdAt || entry.updatedAt)

  const controls = (
    label: string,
    action: () => Promise<unknown>,
    key = label,
    className?: string,
    icon?: React.ReactNode,
  ) => (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      className={className}
      onClick={async () => {
        if (confirm !== key) {
          review(key)
          return
        }
        review('')
        lock(true)
        fail('')
        try {
          if (!resolveRuntimeTarget((await bridge.current()).profiles, profile))
            throw new Error('Computer changed. Reopen the launcher.')
          await action()
        } catch (e) {
          fail(String(e))
        } finally {
          lock(false)
          refresh((v) => v + 1)
        }
      }}
    >
      {icon}
      {confirm === key ? 'Confirm ' + label : label}
    </Button>
  )

  const client = createRuntimeClient(profile.connection)

  return (
    <section
      className="flex h-full flex-col text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') back()
      }}
    >
      <header className={LAUNCHER_HEADER_BAR}>
        <Button autoFocus size="icon-sm" variant="ghost" aria-label={uiText('Back')} onClick={back}>
          <ArrowLeft size={15} />
        </Button>
        {project && (
          <ProjectIcon repository={project} className="size-6 rounded-[var(--radius-sm)]" />
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-control font-semibold leading-[18px] tracking-[-0.01em] text-ink-primary">
            {task?.title || entry.title}
          </h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro text-ink-secondary">
            <span className="inline-flex items-center gap-1">
              <RuntimeIcon icon={snapshot?.runtimeIcon} className="size-3 shrink-0" />
              <span className="truncate">{profile.name}</span>
            </span>
            {project && (
              <span className="inline-flex min-w-0 max-w-36 items-center gap-1 truncate">
                <FolderGit2 size={11} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
                <span className="truncate">{project.name}</span>
              </span>
            )}
            {branch && (
              <span className="inline-flex min-w-0 max-w-36 items-center gap-1 truncate font-mono text-micro text-ink-tertiary">
                <GitBranch size={10} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{branch}</span>
              </span>
            )}
            {agentLabel && (
              <span className="inline-flex items-center gap-1 text-ink-tertiary">
                {resolvedAgent?.provider ? (
                  <AgentAvatar
                    provider={resolvedAgent.provider}
                    harness={resolvedAgent}
                    className="size-3 shrink-0"
                  />
                ) : (
                  <Bot size={11} className="shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{agentLabel}</span>
              </span>
            )}
          </div>
        </div>
        <Badge variant={toneStyle.badgeVariant} className="shrink-0 gap-1.5 px-2 py-0.5 text-micro">
          <StatusDot tone={toneStyle.dotTone} size="sm" pulse={statusMeta.tone === 'active'} />
          <span>{statusMeta.label}</span>
        </Badge>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={uiText('Refresh')}
          onClick={() => {
            fail('')
            review('')
            refresh((v) => v + 1)
          }}
        >
          <RotateCw size={14} />
        </Button>
      </header>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-auto bg-surface-l0/35 p-3.5">
        {error && (
          <div
            role="alert"
            className="rounded-[var(--radius-control)] border border-status-danger-border bg-status-danger-soft px-3 py-2 text-xs text-status-danger"
          >
            {error}
          </div>
        )}
        {!snapshot && !error && (
          <div className={`p-4 text-xs text-ink-tertiary ${LAUNCHER_MODULE_CARD}`}>
            Loading thread overview…
          </div>
        )}
        {snapshot && !task && (
          <div className={`p-4 text-xs text-ink-secondary ${LAUNCHER_MODULE_CARD}`}>
            Thread no longer available.
          </div>
        )}
        {snapshot && task && (
          <>
            <div className={`space-y-2.5 p-3 ${LAUNCHER_MODULE_CARD}`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  className="h-7 gap-1 px-2.5 text-xs"
                  onClick={() => void bridge.studio?.run(entry.id).catch((e) => fail(String(e)))}
                >
                  <ArrowUpRight size={13} />
                  {uiText('Open thread')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2.5 text-xs"
                  onClick={() =>
                    ask(
                      [
                        'Thread: ' + task.title,
                        'Status: ' + task.status,
                        project && 'Project: ' + project.name,
                        (task.checkoutBranch || project?.branch) &&
                          'Branch: ' + (task.checkoutBranch || project?.branch),
                        task.files.length > 0 && 'Changed files:',
                        ...task.files.slice(0, 40).map((file) => file.path),
                        task.files.length > 40 && '(additional files omitted)',
                      ]
                        .filter(Boolean)
                        .join('\n'),
                    )
                  }
                >
                  <Sparkles size={12} />
                  Ask about this thread
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2.5 text-xs"
                  onClick={() =>
                    delegate(
                      'Investigate this thread on ' +
                        profile.name +
                        ': ' +
                        task.title +
                        ' (' +
                        task.id +
                        '). Reproduce the issue and verify a fix. Do not publish changes.',
                    )
                  }
                >
                  <Users size={12} />
                  Delegate investigation
                </Button>
                {task.status === 'running' &&
                  task.activeRunId &&
                  controls(
                    'Stop turn',
                    () =>
                      client.request(
                        '/api/tasks/cancel',
                        { id: task.id, runId: task.activeRunId },
                        responses.ok,
                      ),
                    task.activeRunId,
                    'h-7 gap-1 border-status-danger-border bg-status-danger-soft px-2.5 text-xs text-status-danger hover:bg-status-danger-soft',
                    <Square size={11} />,
                  )}
                {!!task.queue?.length &&
                  controls(
                    task.queuePaused ? 'Resume queue' : 'Pause queue',
                    () =>
                      client.request(
                        '/api/tasks/queue',
                        { id: task.id, action: task.queuePaused ? 'resume' : 'pause' },
                        responses.queueAction,
                      ),
                    undefined,
                    'h-7 gap-1 px-2.5 text-xs',
                    task.queuePaused ? <Play size={11} /> : <Pause size={11} />,
                  )}
              </div>

              {(linkedPulls.length > 0 || (task.queue?.length ?? 0) > 0 || updatedAge) && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border-hairline pt-2 text-micro text-ink-tertiary">
                  {linkedPulls.map((pull) => {
                    const pullState = taskPullStatusFor(task, pull.url)
                    return (
                      <span
                        key={pull.url}
                        className={`inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-border-hairline bg-surface-l2 px-2 py-0.5 font-mono text-micro ${pullRequestIconTone(
                          pullState?.state,
                          pullState?.draft,
                        )}`}
                      >
                        <PullRequestIcon
                          size={12}
                          state={pullState?.state}
                          draft={pullState?.draft}
                        />
                        <span>#{pull.number}</span>
                        {pullState?.checks && (
                          <span
                            className={
                              pullState.checks === 'failed'
                                ? 'text-status-danger'
                                : pullState.checks === 'passed'
                                  ? 'text-status-success'
                                  : 'text-ink-tertiary'
                            }
                          >
                            · {pullState.checks}
                          </span>
                        )}
                      </span>
                    )
                  })}
                  {!!task.queue?.length && (
                    <span className="inline-flex items-center gap-1 tabular-nums text-ink-secondary">
                      <ListChecks size={12} className="text-ink-tertiary" aria-hidden="true" />
                      {task.queue.length} queued{task.queuePaused ? ' (paused)' : ''}
                    </span>
                  )}
                  {updatedAge && (
                    <span className="ml-auto tabular-nums text-ink-tertiary">
                      {uiText('Updated')} {updatedAge}
                    </span>
                  )}
                </div>
              )}
            </div>

            {questions.length > 0 && (
              <div className={`border-status-warning-border/60 p-3 ${LAUNCHER_MODULE_CARD}`}>
                <div className="flex items-start gap-2.5">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-status-warning-border bg-status-warning-soft text-status-warning">
                    <HelpCircle size={14} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-ink-primary">
                        {questions.length === 1
                          ? 'Waiting on your answer'
                          : `${questions.length} pending questions`}
                      </h3>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-micro"
                        onClick={() =>
                          void bridge.studio?.run(entry.id).catch((e) => fail(String(e)))
                        }
                      >
                        Answer in thread
                      </Button>
                    </div>
                    <p className="line-clamp-2 text-xs text-ink-secondary">
                      {questions[0]?.prompt.questions[0]?.question ||
                        questions[0]?.prompt.title ||
                        'Open the thread to respond.'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {approvals.map((a) => (
              <div
                key={a.id}
                className={`space-y-2 border-status-warning-border/60 p-3 ${LAUNCHER_MODULE_CARD}`}
              >
                <div className="flex items-center gap-2">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-status-warning-border bg-status-warning-soft text-status-warning">
                    <ShieldAlert size={13} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Badge variant="warning" className="px-1.5 py-0 text-micro">
                        {uiText('Approval')}
                      </Badge>
                      <h3 className="truncate text-xs font-semibold text-ink-primary">{a.title}</h3>
                    </div>
                  </div>
                </div>
                {a.detail && (
                  <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-inner)] border border-border-hairline bg-surface-inset px-2.5 py-2 font-mono text-micro leading-relaxed text-ink-secondary">
                    {a.detail}
                  </pre>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  {approvalActions(a).some((action) => action.decision === 'approve') &&
                    controls(
                      'Allow once',
                      () =>
                        client.request(
                          '/api/approvals',
                          { id: a.id, allow: true, decision: 'approve' },
                          responses.ok,
                        ),
                      'once' + a.id,
                      'h-7 border-status-success-border bg-status-success-soft px-2.5 text-xs text-status-success hover:bg-status-success-soft',
                    )}
                  {controls(
                    'Deny',
                    () =>
                      client.request(
                        '/api/approvals',
                        { id: a.id, allow: false, decision: 'deny' },
                        responses.ok,
                      ),
                    'deny' + a.id,
                    'h-7 border-status-danger-border bg-status-danger-soft px-2.5 text-xs text-status-danger hover:bg-status-danger-soft',
                  )}
                </div>
              </div>
            ))}

            {!!task.files.length && (
              <ChangeSummary
                files={breakdownFiles}
                expanded={filesExpanded}
                onExpandedChange={setFilesExpanded}
                value={fileKind}
                onChange={setFileKind}
                title={uiText('Changed files')}
              >
                <div className="studio-change-file-tree divide-y divide-border-hairline/60">
                  {filteredFiles.map((f) => (
                    <div
                      key={f.path}
                      className="flex items-center gap-2 px-2.5 py-1.5 text-xs transition-colors hover:bg-control-hover/60"
                    >
                      <FileTypeIcon path={f.path} />
                      <span className="min-w-0 flex-1 truncate font-mono text-micro text-ink-primary">
                        {f.path}
                      </span>
                      <FileChangeCounts
                        additions={f.preview?.savedCheckpoint?.additions}
                        deletions={f.preview?.savedCheckpoint?.deletions}
                      />
                    </div>
                  ))}
                </div>
              </ChangeSummary>
            )}

            {task.status === 'running' && task.activeRunId && (
              <div
                className={`overflow-hidden transition-colors focus-within:border-border-focus ${LAUNCHER_MODULE_CARD}`}
              >
                <div className="flex items-center justify-between border-b border-border-hairline bg-surface-l1/60 px-3 py-1.5 text-micro font-medium text-ink-secondary">
                  <span>Steer running agent</span>
                  <span className="text-ink-tertiary">Sends instructions into the active turn</span>
                </div>
                <div className="space-y-2 p-2.5">
                  <textarea
                    className="w-full resize-none rounded-[var(--radius-inner)] border border-border-hairline bg-surface-inset p-2 text-xs leading-relaxed text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-focus focus-visible:outline-none"
                    rows={2}
                    aria-label="Redirect agent"
                    placeholder="Give the running agent new instructions…"
                    readOnly={busy}
                    value={steer.text}
                    onChange={(e) => {
                      review('')
                      edit({ text: e.target.value, messageId: randomUUID() })
                    }}
                  />
                  {steer.text.trim() && (
                    <div className="flex justify-end">
                      {controls(
                        'Redirect agent',
                        async () => {
                          await client.request(
                            '/api/tasks/steer',
                            { ...steer, id: task.id, attachmentIds: [], runId: task.activeRunId },
                            responses.ok,
                          )
                          edit({ text: '', messageId: randomUUID() })
                        },
                        steer.messageId + task.activeRunId,
                        'h-7 gap-1 px-2.5 text-xs',
                        <Send size={12} />,
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <footer className={LAUNCHER_FOOTER_BAR}>
        <span className="inline-flex items-center gap-1.5 truncate">
          <Kbd>Esc</Kbd>
          <span>{uiText('Back')}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-ink-secondary">
          {task && (
            <span className="tabular-nums">
              {task.files.length} {task.files.length === 1 ? 'file' : 'files'}
            </span>
          )}
        </span>
      </footer>
    </section>
  )
}
