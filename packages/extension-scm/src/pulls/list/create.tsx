import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useVerifiedRead } from '../../connections/verified-read'
import { integrationMutationError } from '../../connections/mutation-error'
import { runVerificationCommand } from '../../verify-command'
import { verificationTarget } from './verification-checkout'
import {
  pullPageSchema,
  pullDetailSchema,
  pullHeadBranch,
  type PullDetail,
  type PullSummary,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { ShieldCheck, Sparkles } from 'lucide-react'
import { mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'
import { useEffect, useRef } from 'react'
import {
  pullActionResultSchema,
  pullCreateOptionsSchema,
  readAppPreferences,
  updateAppPreferences,
  useAppPreferences,
  useWorkspace,
  useStudioHost,
} from '@dovo/studio-core'
import {
  Button,
  Checkbox,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Textarea,
} from '@dovo/studio-ui'
const describedSchema = mutableStruct({ title: Schema.String, body: Schema.String })
export function CreatePull({
  initialRepositoryId,
  initialParent,
  onClose,
  onCreated,
}: {
  initialParent?: PullDetail['pull']
  initialRepositoryId: string
  onClose: () => void
  onCreated: (repositoryId: string, number: number) => void
}) {
  const uiText = useInterfaceText()

  const { workspace, request, connected } = useWorkspace()
  const host = useStudioHost()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [created, setCreated] = useApplicationState<number | null>(null)
  const [repositoryId, setRepository] = useApplicationState(
    initialRepositoryId || workspace.repositories[0]?.id || '',
  )
  const readRequest = useVerifiedRead({ repositoryId })
  const [head, setHead] = useApplicationState(
    workspace.repositories.find((repo) => repo.id === repositoryId)?.branch ?? '',
  )
  const [base, setBase] = useApplicationState(
    initialParent ? (pullHeadBranch(initialParent) ?? '') : '',
  )
  const [parent, setParent] = useApplicationState<PullDetail['pull'] | undefined>(initialParent)
  const [parents, setParents] = useApplicationState<PullSummary[]>([])
  const [parentError, setParentError] = useApplicationState('')
  const [parentBusy, setParentBusy] = useApplicationState(false)
  const [title, setTitleState] = useApplicationState('')
  const [body, setBodyState] = useApplicationState('')
  const titleEditRev = useRef(0)
  const bodyEditRev = useRef(0)
  const describeSeq = useRef(0)
  const setTitle = (value: string) => {
    titleEditRev.current += 1
    setTitleState(value)
  }
  const setBody = (value: string) => {
    bodyEditRev.current += 1
    setBodyState(value)
  }
  const [describing, setDescribing] = useApplicationState(false)
  const [sourceTask, setSourceTask] = useApplicationState('')
  const describeContext = useRef({ repositoryId, head, base, sourceTask })
  describeContext.current = { repositoryId, head, base, sourceTask }
  const sourceTasks = workspace.tasks.filter(
    (task) => task.repositoryId === repositoryId && task.workItem && task.checkoutBranch,
  )
  // Settings → General → Create pull requests as drafts.
  const [draft, setDraft] = useApplicationState(() => readAppPreferences().pullDraft)
  const { prePushVerifyEnabled, prePushVerifyCommands } = useAppPreferences()
  const verifyCommand = prePushVerifyCommands[repositoryId] ?? ''
  const [verifyBusy, setVerifyBusy] = useApplicationState(false)
  const [verifyTaskId, setVerifyTaskId] = useApplicationState('')
  const verifyTarget = verificationTarget(
    workspace.tasks,
    workspace.repositories.find((repo) => repo.id === repositoryId),
    head,
    verifyTaskId || sourceTask,
  )
  // A result only describes the project, branch, checkout and command that produced it.
  const verifyScope = JSON.stringify([
    repositoryId,
    head.trim(),
    verifyTarget.checkout?.taskId,
    verifyCommand.trim(),
  ])
  const [verification, setVerification] = useApplicationState<{
    scope: string
    status: string
    output: string
  } | null>(null)
  const shownVerification = verification?.scope === verifyScope ? verification : null
  const runProjectVerify = async (): Promise<boolean> => {
    if (!verifyTarget.checkout) return false
    const command = verifyCommand.trim()
    const scope = verifyScope
    setVerifyBusy(true)
    setVerification({ scope, status: `Running verification: ${command}…`, output: '' })
    const result = await runVerificationCommand(request, {
      taskId: verifyTarget.checkout.taskId,
      command,
      title: 'Pre-PR verify',
    })
    setVerifyBusy(false)
    setVerification({
      scope,
      status: result.passed ? 'Verification passed.' : result.reason,
      output: result.passed ? '' : result.output,
    })
    return result.passed
  }
  const [busy, setBusy] = useApplicationState(false)
  const pending = useRef(false)
  const [error, setError] = useApplicationState('')
  const [options, setOptions] = useApplicationState<Schema.Schema.Type<
    typeof pullCreateOptionsSchema
  > | null>(null)
  const [optionsError, setOptionsError] = useApplicationState('')
  useEffect(() => {
    let stopped = false
    setOptions(null)
    setOptionsError('')
    if (connected && repositoryId)
      void readRequest(
        '/api/scm/pulls/options/read',
        {
          repositoryId,
        },
        pullCreateOptionsSchema,
      )
        .then((value) => {
          if (!stopped) setOptions(value)
        })
        .catch((error: unknown) => {
          if (!stopped) setOptionsError(error instanceof Error ? error.message : String(error))
        })
    return () => {
      stopped = true
    }
  }, [connected, repositoryId, readRequest])
  useEffect(() => {
    if (!connected || !repositoryId) return
    let stopped = false
    setParents([])
    void (async () => {
      const loaded: PullSummary[] = []
      for (let page = 1; page <= 10 && !stopped; page++) {
        const result = await readRequest(
          '/api/scm/pulls/overview',
          { repositoryId, state: 'open', page },
          pullPageSchema,
        )
        if (stopped) return
        loaded.push(...result.pulls.filter((pull) => !!pullHeadBranch(pull)))
        setParents([...loaded])
        if (!result.hasMore || !result.pulls.length) return
      }
      if (!stopped)
        setParentError(
          'Showing the first 10 pages. Open another parent PR and choose Stack a PR to use it.',
        )
    })().catch((error: unknown) => {
      if (!stopped) setParentError(error instanceof Error ? error.message : String(error))
    })
    return () => {
      stopped = true
    }
  }, [repositoryId, connected, readRequest])
  const chooseParent = async (value: string) => {
    setParentError('')
    if (!value) {
      setParent(undefined)
      setBase('')
      return
    }
    setParentBusy(true)
    try {
      const detail = await readRequest(
        '/api/scm/pulls/detail',
        { repositoryId, number: Number(value), refresh: true },
        pullDetailSchema,
      )
      const branch = pullHeadBranch(detail.pull)
      if (!branch || detail.pull.state !== 'open')
        throw new Error('Choose an open PR from this project.')
      setParent(detail.pull)
      setBase(branch)
    } catch (error) {
      setParentError(error instanceof Error ? error.message : String(error))
    } finally {
      setParentBusy(false)
    }
  }
  const submit = async () => {
    if (
      pending.current ||
      created !== null ||
      !connected ||
      !options ||
      parentBusy ||
      !repositoryId ||
      !title.trim() ||
      !head.trim() ||
      !base.trim()
    )
      return
    pending.current = true
    const current = host.taskNavigationGuard?.() ?? (() => true)
    setBusy(true)
    setError('')
    try {
      if (prePushVerifyEnabled && verifyCommand.trim() && !(await runProjectVerify())) {
        setError(
          !verifyTarget.checkout && verifyTarget.options.length
            ? 'The PR was not created because more than one checkout has its branch. Choose where to verify.'
            : 'The PR was not created because verification did not pass. Fix it or turn it off to continue.',
        )
        return
      }
      const result = await request(
        '/api/scm/pulls/create',
        {
          repositoryId,
          title,
          body,
          expectedDestination: parent?.destination ?? options.destination,
          head,
          base,
          draft: !!options.draft && draft,
          ...(parent ? { parentNumber: parent.number, parentHeadSha: parent.headSha } : {}),
        },
        pullActionResultSchema,
      )
      if (!mounted.current) return
      setCreated(result.number)
      if (current()) {
        onCreated(repositoryId, result.number)
        onClose()
      }
    } catch (error) {
      if (mounted.current) setError(integrationMutationError(error))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>Create pull request</DialogTitle>
          <DialogDescription>
            Compare existing remote branches. Push your changes before creating the PR.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto pr-1">
            <FormField label={uiText('Project')}>
              <ChoicePicker
                aria-label="Create PR project"
                value={repositoryId}
                disabled={busy || parentBusy}
                onValueChange={(value) => {
                  setRepository(value)
                  setSourceTask('')
                  setVerifyTaskId('')
                  setParent(undefined)
                  setBase('')
                  setHead(workspace.repositories.find((repo) => repo.id === value)?.branch ?? '')
                }}
              >
                {workspace.repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name}
                  </option>
                ))}
              </ChoicePicker>
            </FormField>
            {sourceTasks.length > 0 && (
              <FormField label="From thread (optional)">
                <ChoicePicker
                  aria-label="PR source thread"
                  value={sourceTask}
                  disabled={busy}
                  onValueChange={(id) => {
                    setSourceTask(id)
                    setVerifyTaskId('')
                    const task = sourceTasks.find((task) => task.id === id)
                    if (!task?.workItem || !task.checkoutBranch) return
                    setTitle(task.workItem.title)
                    setHead(task.checkoutBranch)
                    setBody(`Related ${task.workItem.kind}: ${task.workItem.url}\n\n`)
                  }}
                >
                  <option value="">Choose a linked thread…</option>
                  {sourceTasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.title} · {task.checkoutBranch}
                    </option>
                  ))}
                </ChoicePicker>
                <p className="text-xs text-muted-foreground">
                  Use the thread branch and reference its source. Review the fields before
                  submitting.
                </p>
              </FormField>
            )}
            <FormField label="Stack on a PR (optional)">
              <ChoicePicker
                aria-label="Parent pull request"
                value={String(parent?.number ?? '')}
                disabled={busy || parentBusy}
                onValueChange={(value) => void chooseParent(value)}
              >
                <option value="">Independent PR</option>
                {[
                  ...new Map(
                    [...(parent ? [parent] : []), ...parents].map((pull) => [pull.number, pull]),
                  ).values(),
                ].map((pull) => (
                  <option key={pull.number} value={pull.number}>
                    #{pull.number} · {pull.title}
                  </option>
                ))}
              </ChoicePicker>
              <p className="text-xs text-muted-foreground">
                The next PR targets the parent’s branch, keeping its changes separate.
              </p>
              {parentError && (
                <p role="alert" className="text-xs text-destructive">
                  {parentError}
                </p>
              )}
            </FormField>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <FormField label={uiText('Title')}>
                  <Input
                    aria-label="New PR title"
                    autoFocus
                    value={title}
                    disabled={busy}
                    maxLength={300}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </FormField>
              </div>
              <Button
                type="button"
                variant="outline"
                className="shrink-0 gap-1"
                disabled={busy || describing || !connected || !head.trim() || !base.trim()}
                title="Write the title and description from the branch’s changes and its thread"
                onClick={() => {
                  const seq = ++describeSeq.current
                  const startedContext = { repositoryId, head, base, sourceTask }
                  const startedTitleRev = titleEditRev.current
                  const startedBodyRev = bodyEditRev.current
                  setDescribing(true)
                  setError('')
                  void request(
                    '/api/scm/pulls/describe',
                    { repositoryId, head, base, ...(sourceTask ? { taskId: sourceTask } : {}) },
                    describedSchema,
                  )
                    .then((result) => {
                      if (!mounted.current || describeSeq.current !== seq) return
                      const cur = describeContext.current
                      if (
                        cur.repositoryId !== startedContext.repositoryId ||
                        cur.head !== startedContext.head ||
                        cur.base !== startedContext.base ||
                        cur.sourceTask !== startedContext.sourceTask
                      )
                        return
                      if (titleEditRev.current === startedTitleRev) setTitleState(result.title)
                      if (bodyEditRev.current === startedBodyRev) setBodyState(result.body)
                    })
                    .catch((cause: unknown) => {
                      if (!mounted.current || describeSeq.current !== seq) return
                      setError(cause instanceof Error ? cause.message : String(cause))
                    })
                    .finally(() => {
                      if (mounted.current && describeSeq.current === seq) setDescribing(false)
                    })
                }}
              >
                <Sparkles className="size-3.5" />
                {describing ? 'Writing…' : 'Write'}
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Head branch">
                <Input
                  aria-label="New PR head branch"
                  value={head}
                  disabled={busy}
                  onChange={(e) => setHead(e.target.value)}
                />
              </FormField>
              <FormField label="Base branch">
                <Input
                  aria-label="New PR base branch"
                  placeholder="main"
                  value={base}
                  disabled={busy || parentBusy}
                  onChange={(e) => {
                    setParent(undefined)
                    setBase(e.target.value)
                  }}
                />
              </FormField>
            </div>
            <FormField label={uiText('Description')}>
              <Textarea
                aria-label="New PR description"
                className="min-h-32"
                value={body}
                disabled={busy}
                maxLength={60000}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Markdown supported"
              />
            </FormField>
            {options?.draft && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={draft}
                  disabled={busy}
                  onCheckedChange={(value) => setDraft(value === true)}
                />
                Create as draft
              </label>
            )}
            {repositoryId && (
              <div className="space-y-2 rounded-md border border-border-hairline bg-surface-l2/50 p-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-ink-secondary">
                    <Checkbox
                      aria-label="Run project verification before creating PR"
                      checked={prePushVerifyEnabled}
                      disabled={busy || verifyBusy}
                      onCheckedChange={(value) =>
                        updateAppPreferences({ prePushVerifyEnabled: value === true })
                      }
                    />
                    <ShieldCheck aria-hidden="true" className="size-3.5 text-status-info" />
                    <span>Pre-push / pre-PR verification command</span>
                  </label>
                  {verifyCommand.trim() && verifyTarget.checkout && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={busy || verifyBusy || !connected}
                      onClick={() => void runProjectVerify()}
                    >
                      {verifyBusy ? 'Running…' : 'Run verify'}
                    </Button>
                  )}
                </div>
                <Input
                  aria-label="Project verification command"
                  placeholder="Optional command, e.g. pnpm check:changed"
                  value={verifyCommand}
                  disabled={busy || verifyBusy}
                  onChange={(event) =>
                    updateAppPreferences({
                      prePushVerifyCommands: {
                        ...prePushVerifyCommands,
                        [repositoryId]: event.target.value,
                      },
                    })
                  }
                  className="h-7 font-mono text-xs"
                />
                {verifyTarget.options.length > 1 ? (
                  <FormField label="More than one checkout has this branch">
                    <ChoicePicker
                      aria-label="Verification checkout"
                      value={verifyTarget.checkout?.taskId ?? ''}
                      disabled={busy || verifyBusy}
                      onValueChange={setVerifyTaskId}
                    >
                      <option value="">Choose where to verify…</option>
                      {verifyTarget.options.map((option) => (
                        <option key={option.taskId} value={option.taskId}>
                          {option.label}
                        </option>
                      ))}
                    </ChoicePicker>
                  </FormField>
                ) : (
                  verifyCommand.trim() &&
                  head.trim() && (
                    <p aria-label="Verification target" className="text-micro text-ink-secondary">
                      {verifyTarget.checkout
                        ? `Runs in ${verifyTarget.checkout.label}`
                        : `No thread in this project has ${head.trim()} checked out. Open a thread on that branch, or turn off verification.`}
                    </p>
                  )
                )}
                {shownVerification && (
                  <p role="status" className="text-micro text-ink-secondary">
                    {shownVerification.status}
                  </p>
                )}
                {shownVerification?.output && (
                  <pre
                    aria-label="Verification output"
                    tabIndex={0}
                    className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-border-hairline bg-surface-l1 p-2 font-mono text-micro text-ink-primary"
                  >
                    {shownVerification.output}
                  </pre>
                )}
              </div>
            )}
            {created !== null && (
              <div role="status">
                <p>Pull request #{created} created.</p>
                <Button
                  type="button"
                  onClick={() => {
                    onCreated(repositoryId, created)
                    onClose()
                  }}
                >
                  Open created PR
                </Button>
              </div>
            )}
            {optionsError && (
              <p role="alert" className="text-xs text-destructive">
                {optionsError}
              </p>
            )}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="mt-4 flex shrink-0 flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {uiText('Cancel')}
            </Button>
            <Button
              type="submit"
              disabled={
                busy ||
                created !== null ||
                parentBusy ||
                !options ||
                !connected ||
                !repositoryId ||
                !title.trim() ||
                !head.trim() ||
                !base.trim()
              }
            >
              {busy ? uiText('Creating…') : 'Create PR'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
