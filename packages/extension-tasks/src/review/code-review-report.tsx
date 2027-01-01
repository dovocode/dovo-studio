import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { ChevronDown, Ellipsis } from 'lucide-react'
import {
  Button,
  ChoicePicker,
  DropdownMenu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSubContent,
  MenuSubTrigger,
} from '@dovo/studio-ui'
import { Tabs, TabsList, TabsTab } from '@dovo/studio-ui/tabs'
import type { Task, WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  randomUUID,
  compareCodeReviews,
  supportsAccess,
  approvalIsCurrent,
  type CodeFinding,
  type VerificationCommand,
} from '@dovo/protocol'
import type { TaskReviewController } from './use-task-review'
import { summarizeReviewReadiness } from '@dovo/studio-core/review-readiness'
import { CommitProofCard } from './commit-proof-card'
import { PastFixes } from './past-fixes'
import { pastFixSources } from './past-fixes-model'
import { ReviewReadinessBanner } from './review-readiness-banner'
import {
  checksBadge,
  findingsCount,
  reviewFeatures,
  type ChecksBadge,
  type ReviewTab,
} from './review-tabs-model'
export type { ReviewTab }
import { RecordedFailures } from './tools/red-team'
import { ReviewDrawer, reviewTools, type ReviewTool } from './tools/review-tools'
import { ReviewRules } from './tools/review-rules'

/** What the tools of a review need from the open diff. */
export type ReviewToolContext = {
  revision: string
  paths: readonly string[]
  selected: string
  onOpenFile: (path: string) => void
  onReference?: (text: string) => void
}

const smallButton = 'h-7 px-2.5 text-xs'
/** Readiness, checks and proof read as one list. Each row shows its state on a 2px edge. */
const checkList =
  'space-y-px divide-y divide-border-hairline border-b border-border-hairline empty:hidden'

const severities = {
  high: { label: 'High', tone: 'text-status-danger' },
  medium: { label: 'Medium', tone: 'text-status-warning' },
  low: { label: 'Low', tone: 'text-ink-tertiary' },
} satisfies Record<CodeFinding['severity'], { label: string; tone: string }>

const commandTones = {
  passed: { edge: 'border-l-status-success', text: 'text-status-success' },
  failed: { edge: 'border-l-status-danger', text: 'text-status-danger' },
  running: { edge: 'border-l-status-info', text: 'text-status-info' },
  unknown: { edge: 'border-l-border-hairline', text: 'text-ink-tertiary' },
} satisfies Record<VerificationCommand['status'], { edge: string; text: string }>

export function CodeReviewReport({
  task,
  review,
  tab,
  onTab,
  onOpen,
  onSince,
  presentation = 'full',
  scope = 'working',
  tools,
  reviewer,
}: {
  presentation?: 'full' | 'controls' | 'panel'
  scope?: 'working' | 'branch'
  task: Task
  review: TaskReviewController
  tab: ReviewTab
  onTab: (tab: ReviewTab) => void
  onOpen: (finding: CodeFinding) => void
  onSince: (id: string) => void
  /** Absent where no diff is open, such as in the design system. */
  tools?: ReviewToolContext
  /** Shares the chosen reviewer where the controls and the panel render apart. */
  reviewer?: { agentId: string; onAgent: (id: string) => void }
}) {
  const uiText = useInterfaceText()

  const { workspace, connected, snapshot } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      workspace: store.workspace,
      connected: store.connected,
      snapshot: store.snapshot,
    }),
  )
  const [ownAgentId, setOwnAgentId] = useState(''),
    [selectedId, setSelectedId] = useState('')
  const { agentId, onAgent } = reviewer ?? { agentId: ownAgentId, onAgent: setOwnAgentId }
  const [tool, setTool] = useState<ReviewTool>()
  const features = reviewFeatures(snapshot)
  if (features.tabs.length < 2) return null
  const reports = review.report?.reviews ?? [],
    latest = reports[0],
    selected = reports.find((report) => report.id === selectedId) ?? latest
  const previous = selected
    ? reports.slice(reports.indexOf(selected) + 1).find((report) => report.status === 'completed')
    : undefined
  const comparison =
    selected?.status === 'completed' ? compareCodeReviews(selected, previous) : null
  const open =
    selected?.findings.filter(
      (finding) => finding.status === 'open' || finding.status === 'addressed',
    ) ?? []
  const disabled =
    !connected || review.busy || task.status === 'running' || latest?.status === 'running'
  const changedFiles = scope === 'branch' ? (tools?.paths.length ?? 0) : task.files.length
  const runDisabled = disabled || (scope === 'working' && !changedFiles)
  const runReview = () => {
    onTab('findings')
    void review.run('start', {
      requestId: randomUUID(),
      agentId: agentId || undefined,
      scope,
    })
  }
  const readiness = summarizeReviewReadiness({
    report: review.report,
    taskStatus: task.status,
    fileCount: changedFiles,
    reviewsSupported: features.reviews,
    proofSupported:
      features.proof && !!tools && snapshot?.proofIdentityResolutionSupported === true,
    uiText,
  })
  const pastFixes = pastFixSources(snapshot, task.repositoryId)
  const unrequestedFixes = latest?.findings.filter(({ status }) => status === 'open') ?? []
  return (
    // As controls, the tabs and the review action join the header of the pane.
    <div
      className={
        presentation === 'controls'
          ? 'contents'
          : tab === 'diff'
            ? 'shrink-0'
            : 'flex min-h-0 flex-1 flex-col'
      }
    >
      {presentation !== 'panel' && (
        <div
          className={
            presentation === 'controls'
              ? 'contents'
              : 'flex flex-wrap items-center justify-between gap-1.5 border-b border-border-hairline px-3 py-1.5'
          }
        >
          <Tabs
            value={tab}
            onValueChange={(value) => {
              const next = features.tabs.find((entry) => entry === value)
              if (next) onTab(next)
            }}
          >
            <TabsList
              aria-label={uiText('Code review')}
              className="inline-flex items-center gap-0.5"
            >
              {features.tabs.map((value) => (
                <TabsTab
                  key={value}
                  value={value}
                  data-active={tab === value || undefined}
                  className="studio-pane-tab inline-flex h-7.5 cursor-pointer items-center gap-1.5 px-2.5 text-xs text-ink-secondary outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-border-focus data-[active]:text-ink-primary"
                >
                  {value === 'diff' ? (
                    uiText('Diff')
                  ) : value === 'findings' ? (
                    <>
                      {uiText('Findings')}
                      <OpenCount count={findingsCount(review.report)} />
                    </>
                  ) : (
                    <>
                      {uiText('Checks')}
                      <ChecksStatus badge={checksBadge(review.report)} />
                    </>
                  )}
                </TabsTab>
              ))}
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-1">
            {features.reviews && selected?.status === 'completed' && (
              <ApproveButton
                approved={approvalIsCurrent(selected)}
                busy={review.busy || !connected}
                blocked={
                  open.length
                    ? uiText('Resolve or dismiss open findings first')
                    : selected !== latest || !review.report?.current
                      ? uiText('Review the current changes before approving')
                      : ''
                }
                onApprove={(approved) =>
                  void review.run('approve', { reviewId: selected.id, approved })
                }
              />
            )}
            <RunReview
              agents={workspace.agents.filter((agent) =>
                supportsAccess(agent.provider, 'read-only'),
              )}
              agentId={agentId}
              onAgent={onAgent}
              canReview={features.reviews}
              canCompare={features.rules && !!tools}
              canInvite={features.failures && !!tools}
              disabled={runDisabled}
              onRun={runReview}
              stop={
                latest?.status === 'running'
                  ? {
                      disabled: review.busy || !connected,
                      run: () => void review.run('stop', { reviewId: latest.id }),
                    }
                  : undefined
              }
              onTool={setTool}
            />
            {tools && (
              <ReviewDrawer
                tool={tool}
                taskId={task.id}
                revision={tools.revision}
                selected={tools.selected}
                onReference={tools.onReference}
                onClose={() => setTool(undefined)}
              />
            )}
          </div>
        </div>
      )}
      {review.error && presentation !== 'panel' && (
        <p
          role="alert"
          className={`text-xs text-status-danger ${presentation === 'controls' ? 'basis-full' : 'px-3 pt-2'}`}
        >
          {review.error}{' '}
          <button className="underline" onClick={() => void review.refresh()}>
            {uiText('Retry')}
          </button>
        </p>
      )}
      {presentation !== 'controls' &&
        tab !== 'verification' &&
        selected &&
        selected === latest &&
        !review.report?.current && (
          <p role="status" className="px-3 pt-2 text-xs text-status-warning">
            Changes have moved since this review. Run a fresh pass before relying on its findings.
          </p>
        )}
      {presentation !== 'controls' && selected && selected !== latest && (
        <p className="px-3 pt-2 text-xs text-ink-tertiary">
          Earlier review · File links open the current checkout; line numbers may have moved.
        </p>
      )}
      {tab !== 'diff' && presentation !== 'controls' && (
        <div
          className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 text-xs"
          role="tabpanel"
          aria-label={tab === 'findings' ? 'Code review findings' : 'Code review checks'}
        >
          <div className="space-y-1 py-2 empty:hidden">
            {!selected && features.reviews && tab === 'findings' && (
              <p className="text-ink-secondary">
                {uiText(
                  'Run a review to inspect the diff and its callers in a fresh read-only session.',
                )}
              </p>
            )}
            {selected && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <p className="font-medium text-ink-primary">
                    {selected.reviewer} · {selected.model || 'Default model'} · {selected.status}
                  </p>
                  {reports.length > 1 && (
                    <ChoicePicker
                      className="h-7.5 text-xs"
                      aria-label="Review round"
                      value={selected.id}
                      onValueChange={setSelectedId}
                    >
                      {reports.map((report, index) => (
                        <option key={report.id} value={report.id}>
                          {index === 0 ? 'Latest' : `Previous ${index}`} ·{' '}
                          {new Date(report.createdAt).toLocaleString()} · {report.status}
                        </option>
                      ))}
                    </ChoicePicker>
                  )}
                </div>
                {approvalIsCurrent(selected) ? (
                  <p role="status" className="text-status-success">
                    Approved {new Date(selected.approval!.approvedAt).toLocaleString()} · Approval
                    is current for this reviewed revision.
                  </p>
                ) : selected.approval ? (
                  <p role="status" className="text-status-warning">
                    Approved revision moved or was superseded. Review approval is no longer current.
                  </p>
                ) : null}
                {selected.summary && <p className="text-ink-secondary">{selected.summary}</p>}
                {selected.error && (
                  <p role="alert" className="text-status-danger">
                    {selected.error}
                  </p>
                )}
                {selected.status === 'running' && (
                  <p role="status" className="text-ink-secondary">
                    The reviewer is inspecting your checkout. Results are saved here without waking
                    the author.
                  </p>
                )}
                {tab === 'findings' &&
                  selected.status === 'completed' &&
                  !selected.findings.length && (
                    <p className="text-ink-secondary">
                      {uiText(
                        'No concrete problems reported. Open Checks to see what is not verified.',
                      )}
                    </p>
                  )}
                {tab === 'findings' && comparison && previous && (
                  <p className="tabular-nums text-ink-tertiary">
                    Compared with previous review: {comparison.newFindings.length} new ·{' '}
                    {comparison.persisting.length} still reported ·{' '}
                    {comparison.noLongerReported.length} no longer reported.
                  </p>
                )}
                <div className="flex flex-wrap gap-1 pt-0.5 empty:hidden">
                  {tab === 'findings' && !!open.length && (
                    <Button
                      size="sm"
                      variant="outline"
                      className={smallButton}
                      disabled={disabled}
                      onClick={() =>
                        void review.run('fix', {
                          reviewId: selected.id,
                          findingIds: open.map((finding) => finding.id),
                          messageId: randomUUID(),
                        })
                      }
                    >
                      Ask author to fix all
                    </Button>
                  )}
                  {presentation === 'panel' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                      onClick={() => onSince(selected.id)}
                    >
                      Inspect changes since this review
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
          {tab === 'findings' && (
            <div className="divide-y divide-border-hairline">
              {selected?.findings.map((finding) => {
                const severity = severities[finding.severity]
                const setStatus = (status: 'open' | 'resolved' | 'dismissed') =>
                  void review.run('finding', {
                    reviewId: selected.id,
                    findingId: finding.id,
                    status,
                  })
                const blocked = !connected || review.busy
                const fix = {
                  label: 'Ask author to fix',
                  disabled,
                  run: () =>
                    void review.run('fix', {
                      reviewId: selected.id,
                      findingIds: [finding.id],
                      messageId: randomUUID(),
                    }),
                }
                const resolve = {
                  label: 'Resolve manually',
                  disabled: blocked,
                  run: () => setStatus('resolved'),
                }
                const dismiss = {
                  label: uiText('Dismiss'),
                  disabled: blocked,
                  run: () => setStatus('dismissed'),
                }
                const actions = {
                  open: [fix, resolve, dismiss],
                  addressed: [
                    {
                      label: 'Inspect fix delta',
                      disabled: false,
                      run: () => onSince(selected.id),
                    },
                    fix,
                    resolve,
                    dismiss,
                  ],
                  resolved: [
                    { label: 'Reopen', disabled: blocked, run: () => setStatus('open') },
                    dismiss,
                  ],
                  dismissed: [
                    { label: uiText('Restore'), disabled: blocked, run: () => setStatus('open') },
                    resolve,
                  ],
                }[finding.status]
                return (
                  <article key={finding.id} className="space-y-1 py-2.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={`font-medium ${severity.tone}`}>
                        {uiText(severity.label)}
                      </span>
                      <button
                        className="min-w-0 break-all rounded-[var(--radius-sm)] text-left font-mono text-xs text-ink-secondary underline-offset-4 hover:text-ink-primary hover:underline"
                        onClick={() => onOpen(finding)}
                      >
                        {finding.path}:{finding.line}
                      </button>
                      <span className="text-ink-tertiary">
                        {finding.status === 'addressed'
                          ? 'Fix requested · needs re-review'
                          : finding.status === 'resolved'
                            ? 'Resolved manually'
                            : finding.status}
                      </span>
                      <FindingActions title={finding.title} actions={actions} />
                    </div>
                    <p className="font-medium text-ink-primary">{finding.title}</p>
                    <details>
                      <summary className="cursor-pointer text-ink-secondary hover:text-ink-primary">
                        Evidence & suggested fix
                      </summary>
                      <div className="mt-1 space-y-1 text-ink-secondary">
                        <p>
                          <strong className="font-medium text-ink-primary">Trigger:</strong>{' '}
                          {finding.trigger}
                        </p>
                        <p>
                          <strong className="font-medium text-ink-primary">Impact:</strong>{' '}
                          {finding.impact}
                        </p>
                        <p>
                          <strong className="font-medium text-ink-primary">Suggested fix:</strong>{' '}
                          {finding.suggestion}
                        </p>
                      </div>
                    </details>
                    {finding.resolution && (
                      <p className="text-ink-secondary">{finding.resolution}</p>
                    )}
                  </article>
                )
              })}
              {comparison?.noLongerReported.map((finding) => (
                <details key={finding.id} className="py-2.5">
                  <summary className="cursor-pointer text-ink-primary">
                    {selected?.verifiedFixes?.some((fix) => fix.findingId === finding.id)
                      ? 'Fix verified by reviewer'
                      : 'No longer reported'}{' '}
                    · {finding.path}:{finding.line} · {finding.title}
                  </summary>
                  <p className="pt-2 text-ink-secondary">
                    {selected?.verifiedFixes?.find((fix) => fix.findingId === finding.id)
                      ?.evidence ??
                      'Absent from this pass; inspect the change before marking the original finding resolved.'}
                  </p>
                  {selected?.verifiedFixes?.find((fix) => fix.findingId === finding.id) && (
                    <p className="pt-2 font-mono text-ink-secondary">
                      {selected.verifiedFixes.find((fix) => fix.findingId === finding.id)?.command}{' '}
                      ·{' '}
                      {review.report?.current && selected === latest
                        ? 'passed on reviewed revision'
                        : 'older evidence · rerun checks'}
                    </p>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className={`mt-2 ${smallButton}`}
                    disabled={review.busy || !connected}
                    onClick={() =>
                      void review.run('finding', {
                        reviewId: previous!.id,
                        findingId: finding.id,
                        status: 'resolved',
                        resolution: 'Manually resolved after inspecting the follow-up review',
                      })
                    }
                  >
                    Mark original resolved
                  </Button>
                </details>
              ))}
              {features.failures && tools && (
                <RecordedFailures
                  taskId={task.id}
                  count={review.report?.summary?.recordedFailuresCount ?? 0}
                  revision={tools.revision}
                  paths={tools.paths}
                  onOpenFile={tools.onOpenFile}
                  onReference={tools.onReference}
                />
              )}
            </div>
          )}
          {tab === 'verification' && features.reviews && (
            <div className={checkList}>
              {/* Without a report, nothing is known about this thread yet. */}
              {review.report && (
                <ReviewReadinessBanner
                  taskId={task.id}
                  readiness={readiness}
                  onSigned={() => void review.refresh()}
                  steps={{
                    viewFindings: { run: () => onTab('findings') },
                    runReview: { disabled: runDisabled, run: runReview },
                    approve: {
                      disabled: review.busy || !connected,
                      run: () =>
                        void review.run('approve', { reviewId: latest!.id, approved: true }),
                    },
                    fixFindings: {
                      disabled,
                      run: () =>
                        void review.run('fix', {
                          reviewId: latest!.id,
                          findingIds: unrequestedFixes.map(({ id }) => id),
                          messageId: randomUUID(),
                        }),
                    },
                    fixChecks:
                      tools?.onReference && readiness.failedCommands.length
                        ? {
                            run: () =>
                              tools.onReference?.(failedChecksPrompt(readiness.failedCommands)),
                          }
                        : undefined,
                  }}
                />
              )}
              {selected?.notVerified.length ? (
                <div className="border-l-2 border-l-status-warning py-2 pl-3">
                  <h3 className="font-medium text-ink-primary">Not verified by the reviewer</h3>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-secondary">
                    {selected.notVerified.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {review.report?.commands.map((command) => (
                <div
                  key={command.id}
                  className={`border-l-2 py-2 pl-3 ${commandTones[command.status].edge}`}
                >
                  <details>
                    <summary className="cursor-pointer break-all">
                      <span className={`font-medium ${commandTones[command.status].text}`}>
                        {command.status === 'unknown' ? 'Exit status unknown' : command.status}
                      </span>{' '}
                      · <code className="font-mono text-ink-primary">{command.command}</code>
                      <span className="mt-0.5 block text-micro tabular-nums text-ink-tertiary">
                        {command.source} · {new Date(command.time).toLocaleString()} ·{' '}
                        {command.revision && command.revision === selected?.baseline
                          ? command.source === 'reviewer'
                            ? review.report?.current && selected === latest
                              ? 'Current reviewed snapshot · read-only session'
                              : 'Older reviewed snapshot · rerun checks'
                            : 'Turn producing reviewed snapshot (check timing unknown)'
                          : command.revision
                            ? 'Earlier revision'
                            : 'Revision not recorded'}
                        {command.exitCode !== undefined ? ` · exit ${command.exitCode}` : ''}
                      </span>
                    </summary>
                    <pre className="mt-1.5 whitespace-pre-wrap break-all text-micro text-ink-secondary">
                      {command.output || 'No output recorded.'}
                    </pre>
                  </details>
                  {command.status === 'failed' && (pastFixes.notes || pastFixes.sharedFixes) && (
                    <PastFixes
                      repositoryId={task.repositoryId}
                      command={command}
                      onReference={tools?.onReference}
                    />
                  )}
                </div>
              ))}
              {review.report?.evidenceLimited && (
                <p className="py-2 text-ink-tertiary">
                  Only the most recent command evidence is shown.
                </p>
              )}
            </div>
          )}
          {tab === 'verification' && features.proof && tools && (
            <div className={checkList}>
              <CommitProofCard
                key={JSON.stringify([task.id, review.report?.summary])}
                taskId={task.id}
                summary={review.report?.summary}
                onRefresh={() => void review.refresh()}
              />
            </div>
          )}
          {tab === 'verification' && features.rules && tools && (
            <div className="py-2">
              <ReviewRules
                taskId={task.id}
                revision={tools.revision}
                activeCount={review.report?.summary?.activeRulesCount}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function failedChecksPrompt(commands: readonly VerificationCommand[]) {
  return [
    'Fix the cause of each failed check, then run it again:',
    ...commands.map(({ command }) => `- \`${command}\``),
  ].join('\n')
}

const count = 'text-micro tabular-nums'

function OpenCount({ count: open }: { count: number }) {
  return open > 0 ? <span className={`${count} text-status-warning`}>{open}</span> : null
}

function ChecksStatus({ badge }: { badge?: ChecksBadge }) {
  const uiText = useInterfaceText()
  if (!badge) return null
  if (badge.kind === 'count')
    return <span className={`${count} text-ink-tertiary`}>{badge.count}</span>
  if (badge.kind === 'proof' && badge.status === 'verified')
    return <span className={`${count} text-status-success`}>{uiText('Verified')}</span>
  if (badge.kind === 'proof' && badge.status === 'stale')
    return <span className={`${count} text-status-warning`}>{uiText('Stale')}</span>
  return (
    <span className={`${count} text-status-danger`}>
      {badge.kind === 'failed'
        ? uiText('{count} failed', { count: badge.count })
        : uiText('Failed')}
    </span>
  )
}

/** The next step of a finding stays visible. The other choices share one menu. */
function FindingActions({
  title,
  actions: [primary, ...more],
}: {
  title: string
  actions: readonly { label: string; disabled: boolean; run: () => void }[]
}) {
  const uiText = useInterfaceText()
  return (
    <div className="ml-auto flex items-center gap-1">
      {primary && (
        <Button
          size="sm"
          variant="outline"
          className={smallButton}
          disabled={primary.disabled}
          onClick={primary.run}
        >
          {primary.label}
        </Button>
      )}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 text-ink-secondary hover:text-ink-primary"
            aria-label={uiText('More actions for {title}', { title })}
          >
            <Ellipsis aria-hidden="true" className="size-3.5" />
          </Button>
        </DropdownMenu.Trigger>
        <MenuContent align="end">
          {more.map((action) => (
            <MenuItem key={action.label} disabled={action.disabled} onSelect={action.run}>
              {action.label}
            </MenuItem>
          ))}
        </MenuContent>
      </DropdownMenu.Root>
    </div>
  )
}

function ApproveButton({
  approved,
  busy,
  blocked,
  onApprove,
}: {
  approved: boolean
  busy: boolean
  /** Why this review cannot be approved now. */
  blocked: string
  onApprove: (approved: boolean) => void
}) {
  const uiText = useInterfaceText()
  return approved ? (
    <Button
      size="sm"
      variant="outline"
      className={`${smallButton} text-status-success`}
      disabled={busy}
      onClick={() => onApprove(false)}
    >
      {uiText('Approved · Undo')}
    </Button>
  ) : (
    <Button
      size="sm"
      variant="outline"
      className={smallButton}
      disabled={busy || !!blocked}
      title={blocked || undefined}
      onClick={() => onApprove(true)}
    >
      {uiText('Approve')}
    </Button>
  )
}

/** One action, with the choices that people change now and then behind the arrow. */
function RunReview({
  agents,
  agentId,
  onAgent,
  canReview,
  canCompare,
  canInvite,
  disabled,
  onRun,
  stop,
  onTool,
}: {
  agents: readonly { id: string; name: string; model?: string; provider: string }[]
  agentId: string
  onAgent: (id: string) => void
  canReview: boolean
  canCompare: boolean
  canInvite: boolean
  disabled: boolean
  onRun: () => void
  /** Present while a review runs. */
  stop?: { disabled: boolean; run: () => void }
  onTool: (tool: ReviewTool) => void
}) {
  const uiText = useInterfaceText()
  if (!canReview && !canCompare && !canInvite) return null
  const reviewer = agents.find(({ id }) => id === agentId)
  return (
    <div className="inline-flex items-center">
      {canReview &&
        (stop ? (
          <Button
            key="stop"
            size="sm"
            variant="outline"
            className={`${smallButton} rounded-r-none text-status-danger`}
            disabled={stop.disabled}
            onClick={stop.run}
          >
            {uiText('Stop review')}
          </Button>
        ) : (
          <Button
            key="run"
            size="sm"
            variant="outline"
            className={`${smallButton} rounded-r-none`}
            disabled={disabled}
            title={reviewer && uiText('Reviewer: {name}', { name: reviewer.name })}
            onClick={onRun}
          >
            {uiText('Run review')}
          </Button>
        ))}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            size="sm"
            variant="outline"
            className={
              canReview ? 'h-7 w-6 rounded-l-none border-l-0 px-0' : `${smallButton} gap-1`
            }
            aria-label={canReview ? uiText('Review options') : undefined}
          >
            {!canReview && uiText('Review')}
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </Button>
        </DropdownMenu.Trigger>
        <MenuContent align="end" className="min-w-52">
          {canReview && (
            <DropdownMenu.Sub>
              <MenuSubTrigger disabled={disabled}>
                {uiText('Reviewer: {name}', { name: reviewer?.name ?? uiText('Thread model') })}
              </MenuSubTrigger>
              <MenuSubContent className="max-h-[min(18rem,var(--available-height))] overflow-y-auto overscroll-contain">
                <MenuCheckboxItem checked={!reviewer} onCheckedChange={() => onAgent('')}>
                  {uiText('Thread model · fresh session')}
                </MenuCheckboxItem>
                {agents.map((agent) => (
                  <MenuCheckboxItem
                    key={agent.id}
                    checked={agent.id === agentId}
                    onCheckedChange={() => onAgent(agent.id)}
                  >
                    {agent.name} · {agent.model || agent.provider}
                  </MenuCheckboxItem>
                ))}
              </MenuSubContent>
            </DropdownMenu.Sub>
          )}
          {canCompare && (
            <MenuItem onSelect={() => onTool('compare')}>
              {uiText(reviewTools.compare.title)}
            </MenuItem>
          )}
          {canInvite && (
            <MenuItem onSelect={() => onTool('invite')}>
              {uiText(reviewTools.invite.title)}
            </MenuItem>
          )}
        </MenuContent>
      </DropdownMenu.Root>
    </div>
  )
}
