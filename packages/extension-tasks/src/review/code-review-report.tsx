import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Button, ChoicePicker } from '@dovo/studio-ui'
import { Tabs, TabsList, TabsTab } from '@dovo/studio-ui/tabs'
import { useWorkspace, type Task } from '@dovo/studio-core'
import {
  randomUUID,
  compareCodeReviews,
  supportsAccess,
  approvalIsCurrent,
  type CodeFinding,
} from '@dovo/protocol'
import type { TaskReviewController } from './use-task-review'
export type ReviewTab = 'diff' | 'findings' | 'verification'
export function CodeReviewReport({
  task,
  review,
  tab,
  onTab,
  onOpen,
  onSince,
  presentation = 'full',
  scope = 'working',
}: {
  presentation?: 'full' | 'controls' | 'panel'
  scope?: 'working' | 'branch'
  task: Task
  review: TaskReviewController
  tab: ReviewTab
  onTab: (tab: ReviewTab) => void
  onOpen: (finding: CodeFinding) => void
  onSince: (id: string) => void
}) {
  const uiText = useInterfaceText()

  const { workspace, connected, snapshot } = useWorkspace()
  const [agentId, setAgentId] = useState(''),
    [selectedId, setSelectedId] = useState('')
  if (!snapshot?.codeReviewsEnabled) return null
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
  return (
    <div
      className={
        tab === 'diff' || presentation === 'controls'
          ? 'shrink-0 border-b border-border-hairline bg-surface-l2/30'
          : 'flex min-h-0 flex-1 flex-col border-b border-border-hairline'
      }
    >
      {presentation !== 'panel' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
          <Tabs
            value={tab}
            onValueChange={(value) => {
              if (value === 'diff' || value === 'findings' || value === 'verification') onTab(value)
            }}
          >
            <TabsList
              aria-label="Code review"
              className="inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset/75 p-0.5"
            >
              {(['diff', 'findings', 'verification'] as const).map((value) => {
                const active = tab === value
                return (
                  <TabsTab
                    key={value}
                    value={value}
                    className={`inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-2.5 text-xs font-medium outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-border-focus ${
                      active
                        ? 'bg-surface-l3 text-ink-primary shadow-xs ring-1 ring-inset ring-border-hairline'
                        : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary'
                    }`}
                  >
                    {value === 'diff'
                      ? 'Diff & comments'
                      : value === 'findings'
                        ? `Findings${selected ? ` (${open.length})` : ''}`
                        : 'Verification'}
                  </TabsTab>
                )
              })}
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-1.5">
            <ChoicePicker
              className="h-7 w-auto max-w-44 border-border-hairline bg-surface-l2 text-xs text-ink-secondary"
              aria-label="Reviewer configuration"
              value={agentId}
              disabled={disabled}
              onValueChange={setAgentId}
            >
              <option value="">Thread model · fresh session</option>
              {workspace.agents
                .filter((agent) => supportsAccess(agent.provider, 'read-only'))
                .map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} · {agent.model || agent.provider}
                  </option>
                ))}
            </ChoicePicker>
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-border-hairline bg-surface-l3/80 px-2.5 text-xs font-medium text-ink-primary hover:bg-control-hover"
              disabled={disabled || (scope === 'working' && !task.files.length)}
              onClick={() => {
                onTab('findings')
                void review.run('start', {
                  requestId: randomUUID(),
                  agentId: agentId || undefined,
                  scope,
                })
              }}
            >
              {latest?.status === 'running'
                ? 'Reviewing…'
                : latest
                  ? 'Re-review'
                  : 'Independent review'}
            </Button>
            {latest?.status === 'running' && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-status-danger/35 bg-status-danger-soft/40 px-2.5 text-xs text-status-danger hover:bg-status-danger-soft"
                disabled={review.busy || !connected}
                onClick={() => void review.run('stop', { reviewId: latest.id })}
              >
                Stop review
              </Button>
            )}
            {selected && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-border-hairline bg-surface-l3/60 px-2.5 text-xs text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
                onClick={() => onSince(selected.id)}
              >
                Since {selected === latest ? 'last' : 'this'} review
              </Button>
            )}
            {selected?.status === 'completed' &&
              (approvalIsCurrent(selected) ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 border-status-success/35 bg-status-success-soft/40 px-2.5 text-xs text-status-success hover:bg-status-success-soft"
                  disabled={review.busy || !connected}
                  onClick={() =>
                    void review.run('approve', { reviewId: selected.id, approved: false })
                  }
                >
                  Approved · Undo
                </Button>
              ) : (
                <Button
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={
                    review.busy ||
                    !connected ||
                    !!open.length ||
                    !(selected === latest && review.report?.current)
                  }
                  title={
                    open.length
                      ? 'Resolve or dismiss open findings first'
                      : selected !== latest || !review.report?.current
                        ? 'Review the current changes before approving'
                        : undefined
                  }
                  onClick={() =>
                    void review.run('approve', { reviewId: selected.id, approved: true })
                  }
                >
                  Approve changes
                </Button>
              ))}
          </div>
        </div>
      )}
      {review.error && (
        <p role="alert" className="px-3 pb-2 text-xs text-status-danger">
          {review.error}{' '}
          <button className="underline" onClick={() => void review.refresh()}>
            {uiText('Retry')}
          </button>
        </p>
      )}
      {selected && !review.report?.current && selected === latest && (
        <p role="status" className="px-3 pb-2 text-xs text-status-warning">
          Changes have moved since this review. Run a fresh pass before relying on its findings.
        </p>
      )}
      {selected && selected !== latest && (
        <p className="px-3 pb-2 text-xs text-ink-tertiary">
          Earlier review · File links open the current checkout; line numbers may have moved.
        </p>
      )}
      {tab !== 'diff' && presentation !== 'controls' && (
        <div
          className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 text-xs"
          role="tabpanel"
          aria-label={tab === 'findings' ? 'Code review findings' : 'Code review verification'}
        >
          {reports.length > 1 && (
            <ChoicePicker
              className="h-8 border-border-hairline bg-surface-l2 text-xs"
              aria-label="Review round"
              value={selected?.id ?? ''}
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
          {presentation === 'panel' && selected && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-border-hairline bg-surface-l3/70 px-2.5 text-xs text-ink-secondary hover:text-ink-primary"
              onClick={() => onSince(selected.id)}
            >
              Inspect changes since this review
            </Button>
          )}
          {!selected && (
            <p className="text-ink-secondary">
              Start an independent review to inspect the diff and surrounding callers in a fresh
              read-only session.
            </p>
          )}
          {selected && (
            <div className="space-y-1">
              <p className="font-medium text-ink-primary">
                {selected.reviewer} · {selected.model || 'Default model'} · {selected.status}
              </p>
              {approvalIsCurrent(selected) ? (
                <p role="status" className="text-status-success">
                  Approved {new Date(selected.approval!.approvedAt).toLocaleString()} · Approval is
                  current for this reviewed revision.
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
            </div>
          )}
          {tab === 'findings' && (
            <>
              {selected?.status === 'completed' && !selected.findings.length && (
                <p className="text-ink-secondary">
                  No concrete problems reported. Check Verification for remaining uncertainty.
                </p>
              )}
              {comparison && previous && (
                <p className="text-ink-tertiary">
                  Compared with previous review: {comparison.newFindings.length} new ·{' '}
                  {comparison.persisting.length} still reported ·{' '}
                  {comparison.noLongerReported.length} no longer reported.
                </p>
              )}
              {!!open.length && (
                <Button
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={disabled}
                  onClick={() =>
                    void review.run('fix', {
                      reviewId: selected!.id,
                      findingIds: open.map((finding) => finding.id),
                      messageId: randomUUID(),
                    })
                  }
                >
                  Ask author to fix all
                </Button>
              )}
              {selected?.findings.map((finding) => (
                <article
                  key={finding.id}
                  className="space-y-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/75 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-micro font-semibold tracking-wide ${
                        finding.severity === 'high'
                          ? 'bg-status-danger-soft text-status-danger'
                          : finding.severity === 'medium'
                            ? 'bg-status-warning-soft text-status-warning'
                            : 'bg-surface-l3 text-ink-secondary'
                      }`}
                    >
                      {finding.severity.toUpperCase()}
                    </span>
                    <span className="text-micro text-ink-tertiary">
                      {finding.status === 'addressed'
                        ? 'Fix requested · needs re-review'
                        : finding.status === 'resolved'
                          ? 'Resolved manually'
                          : finding.status}
                    </span>
                  </div>
                  <button
                    className="block rounded-[var(--radius-sm)] font-mono text-xs text-ink-accent underline-offset-4 hover:underline"
                    onClick={() => onOpen(finding)}
                  >
                    {finding.path}:{finding.line}
                  </button>
                  <p className="font-medium text-ink-primary">{finding.title}</p>
                  <details>
                    <summary className="cursor-pointer text-ink-secondary hover:text-ink-primary">
                      Evidence & suggested fix
                    </summary>
                    <div className="mt-2 space-y-1 text-ink-secondary">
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
                  {finding.resolution && <p className="text-ink-secondary">{finding.resolution}</p>}
                  {finding.status === 'addressed' && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 border-border-hairline px-2.5 text-xs"
                      onClick={() => onSince(selected!.id)}
                    >
                      Inspect fix delta
                    </Button>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <Button
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      disabled={
                        disabled || finding.status === 'resolved' || finding.status === 'dismissed'
                      }
                      onClick={() =>
                        void review.run('fix', {
                          reviewId: selected!.id,
                          findingIds: [finding.id],
                          messageId: randomUUID(),
                        })
                      }
                    >
                      Ask author to fix
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 border-border-hairline px-2.5 text-xs"
                      disabled={!connected || review.busy}
                      onClick={() =>
                        void review.run('finding', {
                          reviewId: selected!.id,
                          findingId: finding.id,
                          status: finding.status === 'resolved' ? 'open' : 'resolved',
                        })
                      }
                    >
                      {finding.status === 'resolved' ? 'Reopen' : 'Resolve manually'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                      disabled={!connected || review.busy}
                      onClick={() =>
                        void review.run('finding', {
                          reviewId: selected!.id,
                          findingId: finding.id,
                          status: finding.status === 'dismissed' ? 'open' : 'dismissed',
                        })
                      }
                    >
                      {finding.status === 'dismissed' ? uiText('Restore') : uiText('Dismiss')}
                    </Button>
                  </div>
                </article>
              ))}
              {comparison?.noLongerReported.map((finding) => (
                <details
                  key={finding.id}
                  className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/60 p-2.5"
                >
                  <summary className="cursor-pointer text-ink-primary">
                    {selected?.verifiedFixes?.some((fix) => fix.findingId === finding.id)
                      ? 'Fix verified by reviewer'
                      : 'No longer reported'}{' '}
                    · {finding.path}:{finding.line} — {finding.title}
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
                    className="mt-2 h-7 border-border-hairline px-2.5 text-xs"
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
            </>
          )}
          {tab === 'verification' && (
            <>
              <p className="text-ink-secondary">
                Recorded command results, separate from the reviewer’s conclusions. An older or
                unknown revision does not verify the current diff.
              </p>
              {selected?.notVerified.length ? (
                <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/75 p-3">
                  <h3 className="mb-1.5 font-medium text-ink-primary">
                    Not verified by the reviewer
                  </h3>
                  <ul className="list-disc space-y-1 pl-4 text-ink-secondary">
                    {selected.notVerified.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {!review.report?.commands.length && (
                <p className="text-ink-secondary">
                  No command evidence recorded. Tests and manual behavior remain unverified.
                </p>
              )}
              {review.report?.commands.map((command) => (
                <details
                  key={command.id}
                  className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/75 p-3"
                >
                  <summary className="cursor-pointer break-all">
                    <span
                      className={
                        command.status === 'passed'
                          ? 'font-medium text-status-success'
                          : command.status === 'failed'
                            ? 'font-medium text-status-danger'
                            : 'text-ink-tertiary'
                      }
                    >
                      {command.status === 'unknown' ? 'Exit status unknown' : command.status}
                    </span>{' '}
                    · <code className="font-mono text-ink-primary">{command.command}</code>
                    <span className="mt-1 block text-micro text-ink-tertiary">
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
                  <pre className="mt-2 whitespace-pre-wrap break-all rounded-[var(--radius-sm)] bg-surface-inset/70 p-2.5 text-micro text-ink-secondary">
                    {command.output || 'No output recorded.'}
                  </pre>
                </details>
              ))}
              {review.report?.evidenceLimited && (
                <p className="text-ink-tertiary">Only the most recent command evidence is shown.</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
