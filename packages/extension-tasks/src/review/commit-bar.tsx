import { useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  History,
  RotateCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import {
  containerSandboxEnabled,
  detectMergeConflictFiles,
  mutableStruct,
  randomUUID,
  responses,
  taskContainerSandbox,
} from '@dovo/protocol'
import {
  shortcutMac,
  updateAppPreferences,
  useAppPreferences,
  type ChangedFile,
  type Task,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Checkbox,
  DropdownMenu,
  Input,
  MenuContent,
  MenuItem,
  Textarea,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useSelectedWorkspace } from '../workspace-selector'
import { useReviewDraftText } from './review-drafts'
import { ReviewDrawer } from './tools/review-tools'

const messageSchema = mutableStruct({ message: Schema.String })
const commitSchema = mutableStruct({
  commit: Schema.String,
  pushError: Schema.optional(Schema.String),
})
const verifyRunResultSchema = mutableStruct({
  id: Schema.optional(Schema.String),
  exitCode: Schema.optional(Schema.NullOr(Schema.Number)),
  status: Schema.optional(Schema.String),
  output: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
})

export const CONVENTIONAL_COMMIT_PREFIXES = [
  'feat:',
  'fix:',
  'refactor:',
  'chore:',
  'test:',
] as const

const COMMIT_HISTORY_MAX = 10

export function commitSubjectMetrics(message: string): {
  length: number
  status: 'ok' | 'warn' | 'danger'
} {
  const firstLine = (message.split(/\r?\n/, 1)[0] ?? '').trimEnd()
  const length = firstLine.length
  if (length > 72) return { length, status: 'danger' }
  if (length > 50) return { length, status: 'warn' }
  return { length, status: 'ok' }
}

export function applyConventionalPrefix(message: string, prefix: string): string {
  const normalizedPrefix = prefix.endsWith(':') ? prefix : `${prefix}:`
  const lines = message.split(/\r?\n/)
  const first = lines[0] ?? ''
  const stripped = first.replace(/^[a-z]+(?:\([^)]*\))?!?:\s*/i, '')
  lines[0] = stripped ? `${normalizedPrefix} ${stripped}` : `${normalizedPrefix} `
  return lines.join('\n')
}

function commitHistoryStorageKey(repositoryId: string): string {
  return `dovo.commitHistory:${repositoryId}`
}

export function readCommitHistory(repositoryId: string): string[] {
  if (!repositoryId || typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(commitHistoryStorageKey(repositoryId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, COMMIT_HISTORY_MAX)
  } catch {
    return []
  }
}

export function pushCommitHistory(repositoryId: string, message: string): string[] {
  const trimmed = message.trim()
  if (!repositoryId || !trimmed) return readCommitHistory(repositoryId)
  const existing = readCommitHistory(repositoryId)
  const next = [trimmed, ...existing.filter((entry) => entry !== trimmed)].slice(
    0,
    COMMIT_HISTORY_MAX,
  )
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(commitHistoryStorageKey(repositoryId), JSON.stringify(next))
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }
  return next
}

function summarizeFileDiffStats(files: readonly ChangedFile[]) {
  let additions = 0
  let deletions = 0
  for (const file of files) {
    const beforeLines = file.before ? file.before.split('\n') : []
    const afterLines = file.after ? file.after.split('\n') : []
    const beforeSet = new Map<string, number>()
    for (const line of beforeLines) beforeSet.set(line, (beforeSet.get(line) ?? 0) + 1)
    let matched = 0
    for (const line of afterLines) {
      const remaining = beforeSet.get(line) ?? 0
      if (remaining > 0) {
        matched += 1
        beforeSet.set(line, remaining - 1)
      }
    }
    additions += Math.max(0, afterLines.length - matched)
    deletions += Math.max(0, beforeLines.length - matched)
  }
  return { fileCount: files.length, additions, deletions }
}

/** Commit everything in the task's checkout from Changes, with a message the title model can
 * write from the conversation and the diff. */
export function CommitBar({
  task,
  revision = '',
  onReference,
}: {
  task: Task
  /** Changes when the working tree changes, so the plan for stacked PRs stays current. */
  revision?: string
  onReference?: (text: string) => void
}) {
  const {
    request,
    connected,
    repositories,
    defaults,
    canStageOnly,
    canCancelPush,
    canAmend,
    frontierWorkflowsSupported,
  } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    repositories: store.workspace.repositories,
    defaults: store.snapshot?.defaults,
    canStageOnly: store.snapshot?.hunkStagingSupported === true,
    canCancelPush: store.snapshot?.gitPushCancelSupported === true,
    canAmend: store.snapshot?.commitAmendSupported === true,
    frontierWorkflowsSupported: store.snapshot?.frontierWorkflowsSupported === true,
  }))
  const uiText = useInterfaceText()
  const { prePushVerifyEnabled, prePushVerifyCommands } = useAppPreferences()
  const repoVerifyCommand = prePushVerifyCommands?.[task.repositoryId] ?? ''
  const sandboxed = containerSandboxEnabled(
    taskContainerSandbox(
      task,
      defaults,
      repositories.find((repo) => repo.id === task.repositoryId),
    ),
  )
  const [message, setMessage, readDraft] = useReviewDraftText(task, 'commit')
  const [busy, setBusy] = useState<'' | 'write' | 'verify' | 'commit' | 'commit-push' | 'push'>('')
  const [cancelingPush, setCancelingPush] = useState(false)
  const [status, setStatus] = useState('')
  const [suggestion, setSuggestion] = useState('')
  const [pushPending, setPushPending] = useState(false)
  const [stagedOnly, setStagedOnly] = useState(false)
  const [amend, setAmend] = useState(false)
  const [resolvingConflicts, setResolvingConflicts] = useState(false)
  const [stackOpen, setStackOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [recentCommits, setRecentCommits] = useState<string[]>(() =>
    readCommitHistory(task.repositoryId),
  )
  useEffect(() => {
    setRecentCommits(readCommitHistory(task.repositoryId))
  }, [task.repositoryId])
  const [verifyFailure, setVerifyFailure] = useState<{
    command: string
    exitCode: number | null
    output: string
  } | null>(null)
  const [verifyFailureExpanded, setVerifyFailureExpanded] = useState(true)
  const [copiedVerifyError, setCopiedVerifyError] = useState(false)
  const [sendingVerifyFix, setSendingVerifyFix] = useState(false)
  const subjectMetrics = useMemo(() => commitSubjectMetrics(message), [message])
  const diffStats = useMemo(() => summarizeFileDiffStats(task.files), [task.files])
  const modLabel = shortcutMac() ? '⌘' : 'Ctrl+'
  const conflictedFiles = detectMergeConflictFiles(task.files)
  const hasMergeConflicts = conflictedFiles.length > 0
  const resolveConflicts = () => {
    if (!connected || resolvingConflicts || !hasMergeConflicts) return
    setResolvingConflicts(true)
    setStatus('')
    const fileList = conflictedFiles.slice(0, 12).join(', ')
    void request(
      '/api/tasks/message',
      {
        id: task.id,
        messageId: randomUUID(),
        text: `Resolve the Git merge conflicts in ${fileList}, keep the intended behavior from both sides, and verify with tests.`,
        attachmentIds: [],
      },
      responses.ok,
    )
      .then(() => setStatus('Asked the agent to resolve the merge conflicts.'))
      .catch((cause: unknown) => setStatus(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setResolvingConflicts(false))
  }
  const canStack = frontierWorkflowsSupported && !task.example && task.files.length >= 2
  const hasVerifyCommand = repoVerifyCommand.trim().length > 0
  const prePushActive = prePushVerifyEnabled && hasVerifyCommand
  // Staged-only or amend choices change the commit result, so keep commit options visible.
  const showTools = toolsOpen || stagedOnly || (canAmend && amend) || prePushActive
  const pushing = busy === 'push' || busy === 'commit-push'
  const cancelPush = () => {
    if (!pushing || cancelingPush || !connected) return
    setCancelingPush(true)
    void request(
      '/api/scm/push/cancel',
      { repositoryId: task.repositoryId, taskId: task.id },
      responses.ok,
    )
      .catch(() => {})
      .finally(() => setCancelingPush(false))
  }
  if (!task.files.length && !status && !(canAmend && amend)) return null
  const idle = connected && !busy && task.status !== 'running'
  const runPrePushVerify = async (): Promise<boolean> => {
    const command = repoVerifyCommand.trim()
    if (!prePushVerifyEnabled || !command || task.example) return true
    setBusy('verify')
    setVerifyFailure(null)
    setStatus(`Running pre-push verification: ${command}…`)
    try {
      const result = await request(
        '/api/terminals/run',
        {
          taskId: task.id,
          command,
          newTerminal: true,
          check: true,
          waitMs: 60000,
          title: 'Pre-push verify',
        },
        verifyRunResultSchema,
      )
      if (typeof result.exitCode === 'number' && result.exitCode !== 0) {
        const failureOutput = (result.output || result.summary || '').trim()
        setVerifyFailure({
          command,
          exitCode: result.exitCode,
          output: failureOutput || `Command exited with status ${result.exitCode}.`,
        })
        setVerifyFailureExpanded(true)
        setStatus(
          `Pre-push verification failed (exit ${result.exitCode}). Push canceled. Fix or disable pre-push verify to continue.`,
        )
        return false
      }
      setStatus('Pre-push verification passed.')
      return true
    } catch (cause) {
      const errorText = cause instanceof Error ? cause.message : String(cause)
      setVerifyFailure({
        command,
        exitCode: null,
        output: errorText,
      })
      setVerifyFailureExpanded(true)
      setStatus(`Pre-push verification failed: ${errorText}`)
      return false
    }
  }
  const askAgentToFixVerify = () => {
    if (!verifyFailure || sendingVerifyFix) return
    const prompt = [
      `Pre-push verification failed when running \`${verifyFailure.command}\`${verifyFailure.exitCode !== null ? ` (exit ${verifyFailure.exitCode})` : ''}.`,
      'Please fix the failure and re-run the verification command.',
      '',
      '```',
      verifyFailure.output.slice(-6000),
      '```',
    ].join('\n')
    if (onReference) {
      onReference(prompt)
      return
    }
    if (!connected) return
    setSendingVerifyFix(true)
    void request(
      '/api/tasks/message',
      {
        id: task.id,
        messageId: randomUUID(),
        text: prompt,
        attachmentIds: [],
      },
      responses.ok,
    )
      .then(() => setStatus('Asked the agent to fix the pre-push verification failure.'))
      .catch((cause: unknown) => setStatus(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setSendingVerifyFix(false))
  }
  const write = () => {
    if (!idle) return
    setSuggestion('')
    setBusy('write')
    setStatus('')
    void request('/api/tasks/commit-message', { id: task.id }, messageSchema)
      .then((result) => {
        setMessage((current) => {
          if (!current.trim()) return result.message
          setSuggestion(result.message)
          return current
        })
      })
      .catch((cause: unknown) => setStatus(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(''))
  }
  const commit = (pushAfter: boolean) => {
    if (!idle || !message.trim()) return
    const submitted = readDraft()
    void (async () => {
      if (pushAfter && prePushActive) {
        const verified = await runPrePushVerify()
        if (!verified) {
          setBusy('')
          return
        }
      }
      setBusy(pushAfter ? 'commit-push' : 'commit')
      setStatus('')
      try {
        const result = await request(
          '/api/tasks/commit',
          {
            id: task.id,
            message,
            push: pushAfter,
            ...(canStageOnly && stagedOnly ? { stagedOnly: true } : {}),
            ...(canAmend && amend ? { amend: true } : {}),
          },
          commitSchema,
        )
        setRecentCommits(pushCommitHistory(task.repositoryId, message))
        setMessage((current) => (readDraft() === submitted ? '' : current))
        setSuggestion('')
        if (amend) setAmend(false)
        setPushPending(!!result.pushError)
        setStatus(
          result.pushError
            ? `Committed ${result.commit.slice(0, 8)}, but push failed: ${result.pushError}`
            : `${canAmend && amend ? 'Amended' : 'Committed'} ${result.commit.slice(0, 8)}${pushAfter ? ' and pushed' : ''}.`,
        )
      } catch (cause) {
        setStatus(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy('')
      }
    })()
  }
  const push = () => {
    if (!idle) return
    void (async () => {
      if (prePushActive) {
        const verified = await runPrePushVerify()
        if (!verified) {
          setBusy('')
          return
        }
      }
      setBusy('push')
      try {
        await request(
          '/api/scm/push',
          { repositoryId: task.repositoryId, taskId: task.id },
          responses.ok,
        )
        setPushPending(false)
        setStatus('Branch pushed.')
      } catch (cause) {
        setStatus(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy('')
      }
    })()
  }
  return (
    <section aria-label="Commit" className="shrink-0 space-y-1.5 px-3 py-2 text-xs">
      {hasMergeConflicts && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-l-status-danger pl-3 text-status-danger"
        >
          <span>
            Merge conflicts detected in {conflictedFiles.length}{' '}
            {conflictedFiles.length === 1 ? 'file' : 'files'}:{' '}
            {conflictedFiles.slice(0, 3).join(', ')}
            {conflictedFiles.length > 3 ? ` (+${conflictedFiles.length - 3} more)` : ''}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            disabled={!connected || resolvingConflicts || task.status === 'running'}
            onClick={resolveConflicts}
          >
            {resolvingConflicts ? uiText('Sending…') : 'Ask agent to resolve'}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-ink-tertiary">
        <span className="tabular-nums">
          {diffStats.fileCount} {diffStats.fileCount === 1 ? 'changed file' : 'changed files'}
          {canStageOnly && stagedOnly ? ' · staged only' : ''}
          {canAmend && amend ? ' · amending HEAD' : ''}
        </span>
        <span className="inline-flex items-center gap-2 font-mono tabular-nums">
          {subjectMetrics.length > 0 && (
            <span
              className={
                subjectMetrics.status === 'danger'
                  ? 'text-status-danger'
                  : subjectMetrics.status === 'warn'
                    ? 'text-status-warning'
                    : 'text-ink-tertiary'
              }
              title={
                subjectMetrics.status === 'danger'
                  ? 'Commit subject exceeds 72 characters'
                  : subjectMetrics.status === 'warn'
                    ? 'Commit subject exceeds recommended 50 characters'
                    : 'Commit subject length'
              }
            >
              {subjectMetrics.length}/50
            </span>
          )}
          <span className="text-status-success">+{diffStats.additions}</span>
          <span className="text-status-error">−{diffStats.deletions}</span>
          {prePushActive && (
            <span
              className="inline-flex items-center gap-1 font-sans text-status-info"
              title={`Pre-push check: ${repoVerifyCommand}`}
            >
              <ShieldCheck aria-hidden="true" className="size-3" />
              Pre-push verify
            </span>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1" aria-label="Commit message helpers">
        {CONVENTIONAL_COMMIT_PREFIXES.map((prefix) => (
          <button
            key={prefix}
            type="button"
            disabled={!!busy}
            className="rounded border border-border-hairline bg-surface-l2/60 px-1.5 py-0.5 font-mono text-micro text-ink-secondary transition-colors hover:border-border-default hover:text-ink-primary disabled:opacity-50"
            onClick={() => setMessage((current) => applyConventionalPrefix(current, prefix))}
          >
            {prefix}
          </button>
        ))}
        {recentCommits.length > 0 && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                disabled={!!busy}
                className="ml-auto inline-flex items-center gap-1 rounded border border-border-hairline bg-surface-l2/60 px-1.5 py-0.5 text-micro text-ink-secondary transition-colors hover:border-border-default hover:text-ink-primary disabled:opacity-50"
                aria-label="Recent commit messages"
              >
                <History aria-hidden="true" className="size-3" />
                Recent
              </button>
            </DropdownMenu.Trigger>
            <MenuContent align="end" className="max-w-xs">
              {recentCommits.map((entry, idx) => (
                <MenuItem
                  key={`${idx}:${entry}`}
                  className="max-w-xs truncate font-mono text-xs"
                  onSelect={() => setMessage(entry)}
                >
                  {entry.split(/\r?\n/, 1)[0]}
                </MenuItem>
              ))}
            </MenuContent>
          </DropdownMenu.Root>
        )}
      </div>
      <div className="flex flex-wrap items-start gap-1">
        <div className="relative min-w-48 flex-1">
          <Textarea
            aria-label="Commit message"
            placeholder="Commit message"
            rows={1}
            value={message}
            maxLength={4000}
            readOnly={
              busy === 'verify' || busy === 'commit' || busy === 'commit-push' || busy === 'push'
            }
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (
                (event.metaKey || event.ctrlKey) &&
                event.key === 'Enter' &&
                message.trim() &&
                idle
              ) {
                event.preventDefault()
                commit(event.shiftKey)
              }
            }}
            className="field-sizing-content max-h-32 min-h-7.5 resize-none py-1.5 pl-2.5 pr-8 text-xs"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Write the commit message"
            title="Write the message from the conversation and changes"
            className="absolute right-0.5 top-0.5 size-6.5 text-ink-tertiary hover:text-ink-primary"
            disabled={!idle || !task.files.length}
            onClick={write}
          >
            <Sparkles
              className={busy === 'write' ? 'size-3.5 motion-safe:animate-pulse' : 'size-3.5'}
            />
          </Button>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7.5 px-2.5 text-xs"
          disabled={
            !idle ||
            !message.trim() ||
            (!task.files.length && !(canAmend && amend)) ||
            hasMergeConflicts
          }
          title={
            canAmend && amend
              ? `Amends the latest unpushed commit (${modLabel}Enter)`
              : canStageOnly && stagedOnly
                ? `Commits only currently staged files and hunks (${modLabel}Enter)`
                : `Stages every change in this checkout, then commits (${modLabel}Enter)`
          }
          onClick={() => commit(false)}
        >
          {canAmend && amend
            ? 'Amend commit'
            : canStageOnly && stagedOnly
              ? 'Commit staged'
              : 'Commit all'}
        </Button>
        <Button
          size="sm"
          className="h-7.5 px-2.5 text-xs"
          disabled={
            !idle ||
            !message.trim() ||
            (!task.files.length && !(canAmend && amend)) ||
            hasMergeConflicts
          }
          title={`Stages every change, commits, and pushes (${modLabel}Shift+Enter)`}
          onClick={() => commit(true)}
        >
          {busy === 'verify' ? 'Verifying…' : canAmend && amend ? 'Amend & push' : 'Commit & push'}
        </Button>
        {pushPending && !pushing && (
          <Button size="sm" className="h-7.5 px-2.5 text-xs" disabled={!idle} onClick={push}>
            Retry push
          </Button>
        )}
        {pushing && canCancelPush && (
          <Button
            size="sm"
            variant="outline"
            className="h-7.5 px-2.5 text-xs"
            disabled={cancelingPush || !connected}
            onClick={cancelPush}
          >
            {cancelingPush ? 'Canceling…' : 'Cancel push'}
          </Button>
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7.5 text-ink-secondary hover:text-ink-primary"
          aria-label={uiText('More commit options')}
          aria-expanded={showTools}
          onClick={() => setToolsOpen(!showTools)}
        >
          <Ellipsis aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
      {showTools && (
        <div className="space-y-2 rounded-md border border-border-hairline bg-surface-l2/50 p-2">
          <div className="flex flex-wrap items-center gap-3">
            {canStageOnly && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink-secondary">
                <Checkbox
                  aria-label="Commit staged hunks only"
                  checked={stagedOnly}
                  onCheckedChange={(checked) => setStagedOnly(Boolean(checked))}
                />
                <span>Staged only</span>
              </label>
            )}
            {canAmend && (
              <label
                className="inline-flex cursor-pointer items-center gap-1.5 text-ink-secondary"
                title="Amend the latest unpushed local commit (blocked if already pushed)"
              >
                <Checkbox
                  aria-label="Amend last commit"
                  checked={amend}
                  onCheckedChange={(checked) => setAmend(Boolean(checked))}
                />
                <span>Amend last commit</span>
              </label>
            )}
            {canStack && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                onClick={() => setStackOpen(true)}
              >
                {uiText('Split into stacked PRs')}
              </Button>
            )}
          </div>
          {!task.example && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border-hairline pt-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink-secondary">
                <Checkbox
                  aria-label="Run pre-push verification command"
                  checked={prePushVerifyEnabled}
                  onCheckedChange={(checked) =>
                    updateAppPreferences({ prePushVerifyEnabled: Boolean(checked) })
                  }
                />
                <span>Pre-push verify</span>
              </label>
              <Input
                aria-label="Pre-push verification command"
                placeholder="e.g. pnpm test"
                value={repoVerifyCommand}
                onChange={(event) =>
                  updateAppPreferences({
                    prePushVerifyCommands: {
                      ...prePushVerifyCommands,
                      [task.repositoryId]: event.target.value,
                    },
                  })
                }
                className="h-7 min-w-40 flex-1 font-mono text-xs"
              />
              {hasVerifyCommand && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  disabled={!idle}
                  onClick={() => {
                    void runPrePushVerify().finally(() => setBusy(''))
                  }}
                >
                  Run now
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {canStack && (
        <ReviewDrawer
          tool={stackOpen ? 'stack' : undefined}
          taskId={task.id}
          revision={revision}
          onClose={() => setStackOpen(false)}
          onReference={onReference}
        />
      )}
      {suggestion && (
        <div className="space-y-1.5 border-l-2 border-l-status-info pl-3">
          <p className="text-ink-tertiary">Generated message</p>
          <pre className="whitespace-pre-wrap break-words font-sans">{suggestion}</pre>
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={!!busy}
              onClick={() => {
                setMessage(suggestion)
                setSuggestion('')
              }}
            >
              Use generated message
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
              onClick={() => setSuggestion('')}
            >
              Keep my message
            </Button>
          </div>
        </div>
      )}
      {sandboxed && (
        <p className="text-micro text-ink-tertiary">
          {uiText(
            'Git hooks do not run for commits in a sandboxed thread. The agent can change files that hooks run.',
          )}
        </p>
      )}
      {verifyFailure && (
        <div
          role="alert"
          className="space-y-1.5 rounded-md border border-status-danger/40 bg-status-danger/5 p-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="inline-flex min-w-0 flex-1 items-center gap-1 text-left font-medium text-status-danger"
              aria-expanded={verifyFailureExpanded}
              onClick={() => setVerifyFailureExpanded((open) => !open)}
            >
              {verifyFailureExpanded ? (
                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate font-mono">
                {verifyFailure.command}
                {verifyFailure.exitCode !== null ? ` (exit ${verifyFailure.exitCode})` : ''}
              </span>
            </button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-micro"
              onClick={() => {
                void copyTextToClipboard(verifyFailure.output).then(() => {
                  setCopiedVerifyError(true)
                  setTimeout(() => setCopiedVerifyError(false), 1500)
                })
              }}
            >
              {copiedVerifyError ? (
                <Check className="size-3" aria-hidden="true" />
              ) : (
                <Copy className="size-3" aria-hidden="true" />
              )}
              {copiedVerifyError ? 'Copied' : 'Copy error'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 text-micro"
              disabled={
                sendingVerifyFix || (!onReference && (!connected || task.status === 'running'))
              }
              onClick={askAgentToFixVerify}
            >
              {sendingVerifyFix ? uiText('Sending…') : 'Ask agent to fix'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-2 text-micro"
              disabled={!idle}
              onClick={() => {
                void runPrePushVerify().finally(() => setBusy(''))
              }}
            >
              <RotateCw className="size-3" aria-hidden="true" />
              Re-run verify
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Dismiss verification failure"
              className="size-6 text-ink-secondary hover:text-ink-primary"
              onClick={() => setVerifyFailure(null)}
            >
              <X className="size-3" aria-hidden="true" />
            </Button>
          </div>
          {verifyFailureExpanded && (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-border-hairline bg-surface-l1 p-2 font-mono text-micro text-ink-primary">
              {verifyFailure.output}
            </pre>
          )}
        </div>
      )}
      {status && (
        <p role="status" className="whitespace-pre-wrap break-words text-micro text-ink-secondary">
          {status}
        </p>
      )}
    </section>
  )
}
