import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { ExternalLink, GitPullRequest, Unlink } from 'lucide-react'
import {
  pullDetailSchema,
  responses,
  threadPullLink,
  updateTask,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Input,
} from '@dovo/studio-ui'
import { pullReference, taskPullLinks } from '../detail/task-pull-links'
export function TaskPullLinkDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const uiText = useInterfaceText()

  const { request, connected, setWorkspace, flush } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      request: store.request,
      connected: store.connected,
      setWorkspace: store.setWorkspace,
      flush: store.flush,
    }),
  )
  const [reference, setReference] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const links = taskPullLinks(task)
  const save = async (change: (current: Task) => Task) => {
    setWorkspace((w) => updateTask(w, task.id, change))
    await flush()
  }
  const link = async () => {
    if (busy || !connected) return
    setBusy(true)
    setError('')
    try {
      const urlPull = threadPullLink(reference)
      const input = urlPull ?? pullReference(reference)
      const pull = input.url
        ? urlPull
        : task.repositoryId
          ? (
              await request(
                '/api/scm/pulls/detail',
                { repositoryId: task.repositoryId, number: input.number },
                pullDetailSchema,
              )
            ).pull
          : null
      if (!pull) throw new Error('Use a full PR URL when this thread has no project.')
      if (links.some((entry) => entry.url === pull.url))
        throw new Error('This PR is already linked.')
      await request(
        '/api/scm/pulls/link-thread',
        {
          id: task.id,
          pulls: [
            {
              number: pull.number,
              url: pull.url,
              title: pull.title,
              provider: pull.provider,
              repositoryUrl: pull.repositoryUrl,
            },
          ],
        },
        responses.ok,
      )
      setReference('')
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  const unlink = async (url: string) => {
    setBusy(true)
    setError('')
    try {
      await save((current) => ({
        ...current,
        linkedPullRequests: (current.linkedPullRequests ?? []).filter((pull) => pull.url !== url),
        ignoredPullRequestUrls: [
          ...new Set([...(current.ignoredPullRequestUrls ?? []), url]),
        ].slice(-100),
      }))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className="flex max-w-md flex-col overflow-hidden">
        <DialogTitle className="flex items-center gap-2 text-sm">
          <GitPullRequest size={16} />
          Linked pull requests
        </DialogTitle>
        <DialogDescription className="text-xs">
          Paste a PR URL from any project, or enter a PR number for this thread’s project.
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {links.map((pull) => (
            <div
              key={pull.url}
              className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/40 px-3 py-2"
            >
              <GitPullRequest size={14} className="shrink-0 text-primary" />
              <a
                href={pull.url}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex-1 text-xs hover:underline"
              >
                <span className="block truncate">
                  #{pull.number} · {pull.title}
                </span>
                {task.pullRequest?.url === pull.url && (
                  <span className="text-micro text-muted-foreground">
                    Source PR · used for checkout
                  </span>
                )}
              </a>
              {task.pullRequest?.url === pull.url ? (
                <ExternalLink size={12} className="text-muted-foreground" />
              ) : (
                <IconButton
                  label={`Unlink PR #${pull.number}`}
                  disabled={busy || !connected}
                  className="size-7"
                  onClick={() => void unlink(pull.url)}
                >
                  <Unlink size={13} />
                </IconButton>
              )}
            </div>
          ))}
          {!links.length && (
            <p className="py-2 text-xs text-muted-foreground">No pull requests linked yet.</p>
          )}
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void link()
          }}
          className="flex gap-2"
        >
          <Input
            aria-label="Pull request number or URL"
            placeholder="#123 or pull request URL"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            disabled={busy || !connected}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            size="sm"
            disabled={
              busy ||
              !connected ||
              !reference.trim() ||
              !!task.archivedAt ||
              !!task.archived ||
              (task.linkedPullRequests?.length ?? 0) >= 20
            }
          >
            {busy ? uiText('Saving…') : 'Link PR'}
          </Button>
        </form>
        {!connected && (
          <p className="text-xs text-muted-foreground">
            Connect to the thread’s computer to manage links.
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
