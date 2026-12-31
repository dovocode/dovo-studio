import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { integrationMutationError } from '../connections/mutation-error'
import { randomUUID } from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useRef } from 'react'
import {
  useStudioHost,
  useWorkspace,
  workTaskResponseSchema,
  responses,
  type ForgeIssue,
  type ForgePipeline,
} from '@dovo/studio-core'
import {
  Button,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  FormField,
} from '@dovo/studio-ui'
import { ArrowRight, ChevronRight, FolderGit2, Sparkles } from 'lucide-react'
export function WorkTaskLinks({
  repositoryId,
  jiraSourceId,
  source,
  disabled,
}: {
  repositoryId?: string
  jiraSourceId?: string
  source: ForgeIssue | ForgePipeline
  disabled: boolean
}) {
  const uiText = useInterfaceText()

  const {
    workspace,
    request,
    connected,
    refreshRuntimes,
    activeRuntimeId,
    runtimeRegistry,
    switchRuntime,
  } = useWorkspace()
  const host = useStudioHost()
  const kind = 'revision' in source ? 'issue' : 'pipeline'
  const linkedProject = jiraSourceId
    ? workspace.repositories.find(
        (repository) =>
          repository.id ===
          workspace.jiraIssueLinks?.find(
            (link) => link.sourceId === jiraSourceId && link.issueId === source.id,
          )?.repositoryId,
      )
    : undefined
  const related = workspace.tasks.filter(
    (task) =>
      task.workItem?.kind === kind &&
      task.workItem.url === source.url &&
      (jiraSourceId
        ? task.workItem.kind === 'issue' &&
          (!task.workItem.jiraSourceId || task.workItem.jiraSourceId === jiraSourceId)
        : task.repositoryId === repositoryId),
  )
  const requestId = useRef(randomUUID())
  const attemptedRepository = useRef('')
  const pending = useRef(false)
  const linkPending = useRef(false)
  const mounted = useRef(true)
  const failedNavigation = useRef('')
  const handoff = useRef<(() => boolean) | null>(null)
  const [busy, setBusy] = useApplicationState(false)
  const [linking, setLinking] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [linkError, setLinkError] = useApplicationState('')
  const [created, setCreated] = useApplicationState('')
  const [picking, setPicking] = useApplicationState(false)
  const [destination, setDestination] = useApplicationState('')
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const openTask = async (id: string, current = host.taskNavigationGuard?.() ?? (() => true)) => {
    if (!mounted.current || !current()) return
    if (activeRuntimeId && activeRuntimeId !== runtimeRegistry.activeId)
      await switchRuntime(activeRuntimeId)
    if (mounted.current && current()) host.navigate({ viewId: 'tasks', entityId: id })
  }
  useEffect(() => {
    if (
      !created ||
      !handoff.current?.() ||
      failedNavigation.current === created ||
      !workspace.tasks.some((task) => task.id === created)
    )
      return
    setCreated('')
    void openTask(created, handoff.current).catch((cause) => {
      if (mounted.current) {
        failedNavigation.current = created
        setCreated(created)
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    })
  }, [created, workspace.tasks, host, activeRuntimeId, runtimeRegistry.activeId])
  const linkProject = async (selected: string) => {
    if (!jiraSourceId || linkPending.current || disabled || !connected) return
    linkPending.current = true
    setLinking(true)
    setLinkError('')
    try {
      await request(
        '/api/scm/jira/issues/link',
        {
          sourceId: jiraSourceId,
          issueId: source.id,
          expectedDestination: source.destination,
          repositoryId: selected || null,
        },
        responses.ok,
      )
      await refreshRuntimes()
    } catch (error) {
      if (mounted.current) setLinkError(error instanceof Error ? error.message : String(error))
    } finally {
      linkPending.current = false
      if (mounted.current) setLinking(false)
    }
  }
  const start = async (selected?: string) => {
    if (pending.current || linkPending.current || disabled || !connected) return
    const target = attemptedRepository.current || selected || linkedProject?.id || repositoryId
    if (!created && !target) {
      setPicking(true)
      return
    }
    pending.current = true
    handoff.current = host.taskNavigationGuard?.() ?? (() => mounted.current)
    setBusy(true)
    setError('')
    try {
      if (created) {
        if (workspace.tasks.some((task) => task.id === created)) {
          await openTask(created)
          failedNavigation.current = ''
          setCreated('')
        } else await refreshRuntimes()
        return
      }
      if (!target) return
      // Keep the destination and id together when retrying an uncertain response.
      attemptedRepository.current = target
      const result = await request(
        '/api/scm/work/task',
        {
          repositoryId: target,
          ...(jiraSourceId
            ? {
                jiraSourceId,
              }
            : {}),
          requestId: requestId.current,
          id: source.id,
          url: source.url,
          expectedDestination: source.destination,
          ...('revision' in source
            ? {
                kind: 'issue',
                revision: source.revision,
              }
            : {
                kind: 'pipeline',
                sha: source.sha,
              }),
        },
        workTaskResponseSchema,
      )
      if (!mounted.current) return
      setCreated(result.id)
      setPicking(false)
      await refreshRuntimes()
    } catch (error) {
      if (mounted.current) setError(integrationMutationError(error))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return (
    <section aria-label="Linked threads" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            className="h-8 gap-1.5 text-xs"
            disabled={disabled || !connected || busy || linking}
            onClick={() => void start()}
            title="Open a draft with source context. Choose the model and checkout before sending."
          >
            <Sparkles aria-hidden="true" className="size-3.5" />
            {busy
              ? uiText('Preparing…')
              : created
                ? 'Open created thread'
                : error && attemptedRepository.current
                  ? 'Retry thread creation'
                  : kind === 'issue'
                    ? 'Start thread from issue'
                    : 'Investigate run'}
          </Button>
          {jiraSourceId && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs text-ink-tertiary">
                <FolderGit2 aria-hidden="true" className="size-3.5 shrink-0" />
                {uiText('Project')}
              </span>
              <ChoicePicker
                aria-label="Linked Dovo project"
                className="h-8 w-auto max-w-52 bg-surface-l2 text-xs"
                value={linkedProject?.id ?? ''}
                disabled={disabled || !connected || busy || linking}
                onValueChange={(value) => void linkProject(value)}
              >
                <option value="">Not linked</option>
                {workspace.repositories.map((repository) => (
                  <option key={repository.id} value={repository.id}>
                    {repository.name}
                  </option>
                ))}
              </ChoicePicker>
              {linking && <span className="text-xs text-ink-tertiary">{uiText('Saving…')}</span>}
            </div>
          )}
        </div>
        {!related.length && !jiraSourceId && (
          <span className="text-xs text-ink-tertiary">Creates a draft · review before sending</span>
        )}
      </div>
      {linkError && (
        <p role="alert" className="text-xs text-status-error">
          {linkError}
        </p>
      )}
      {error && !picking && (
        <p role="alert" className="text-xs text-status-error">
          {error}
        </p>
      )}
      {related.length > 0 && (
        <details className="group/links text-xs">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-[var(--radius-sm)] py-1 font-medium text-ink-secondary transition-colors hover:text-ink-primary [&::-webkit-details-marker]:hidden">
            <ChevronRight
              aria-hidden="true"
              className="size-3.5 shrink-0 text-ink-tertiary transition-transform group-open/links:rotate-90"
            />
            <span>
              {related.length} linked {related.length === 1 ? 'thread' : 'threads'}
            </span>
          </summary>
          <div className="mt-1.5 grid gap-1.5">
            {related.map((task) => (
              <button
                key={task.id}
                type="button"
                className="group/item flex min-w-0 items-center gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-3 py-2 text-left text-xs transition-colors hover:border-border-default hover:bg-control-hover"
                onClick={() =>
                  void openTask(task.id).catch((cause) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  )
                }
              >
                <span className="min-w-0 flex-1 truncate font-medium text-ink-primary">
                  {task.title}
                </span>
                {jiraSourceId && (
                  <span className="max-w-32 truncate rounded border border-border-hairline bg-surface-l3 px-1.5 py-0.5 text-micro text-ink-secondary">
                    {
                      workspace.repositories.find(
                        (repository) => repository.id === task.repositoryId,
                      )?.name
                    }
                  </span>
                )}
                <span className="rounded-full bg-surface-l3 px-2 py-0.5 text-micro capitalize text-ink-secondary">
                  {task.archived ? 'Settled' : task.status}
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-ink-tertiary transition-transform group-hover/item:translate-x-0.5 group-hover/item:text-ink-primary"
                />
              </button>
            ))}
          </div>
        </details>
      )}
      <Dialog open={picking} onOpenChange={(open) => !busy && setPicking(open)}>
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>Choose a project for this thread</DialogTitle>
            <DialogDescription>
              The project provides the checkout for your agent. Dovo saves the project link for
              future threads; your issue stays in Jira.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex min-h-0 flex-1 flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (destination) void start(destination)
            }}
          >
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
              {workspace.repositories.length ? (
                <FormField label="Thread project">
                  <ChoicePicker
                    aria-label="Thread project"
                    value={destination}
                    disabled={busy || !!attemptedRepository.current}
                    onValueChange={setDestination}
                  >
                    <option value="">Choose a project…</option>
                    {workspace.repositories.map((repository) => (
                      <option key={repository.id} value={repository.id}>
                        {repository.name}
                      </option>
                    ))}
                  </ChoicePicker>
                </FormField>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Add a project from Threads to run an agent. You can keep working with this issue
                  here.
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setPicking(false)}
              >
                {uiText('Cancel')}
              </Button>
              <Button type="submit" disabled={!destination || busy || disabled || !connected}>
                {busy
                  ? uiText('Preparing…')
                  : error
                    ? 'Retry thread creation'
                    : 'Create thread draft'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}
