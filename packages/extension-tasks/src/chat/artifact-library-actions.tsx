import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState, type ReactNode } from 'react'
import {
  artifactDeleteResponseSchema,
  artifactWriteResponseSchema,
  resolveTaskAgent,
  type ArtifactMetadata,
  type RuntimeProfile,
} from '@dovo/protocol'
import { useStudioHost } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Input,
  DropdownMenu,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@dovo/studio-ui'

const EMPTY_DESTINATION_THREAD = '__empty__'
import { ArrowUpRight, Ellipsis, MessageSquarePlus, Trash2 } from 'lucide-react'

export function ArtifactLibraryActions({
  profile,
  artifact,
  onDeleted,
  onOpenSource,
  buttonClassName,
  renderMenu,
}: {
  profile: RuntimeProfile
  artifact: ArtifactMetadata
  onDeleted: () => void
  onOpenSource?: () => void
  buttonClassName?: string
  renderMenu: (menu: ReactNode) => ReactNode
}) {
  const uiText = useInterfaceText()

  const host = useStudioHost()
  const [action, setAction] = useState<'add' | 'delete'>()
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState('')
  const menuButton = useRef<HTMLButtonElement>(null)
  const {
    readRuntime,
    switchRuntime,
    runtimeConnected,
    runtimeTasks,
    runtimeAgents,
    runtimeRepositories,
  } = useSelectedWorkspace((store) => {
    const entry = store.runtimes.find((item) => item.profile.id === profile.id)
    return {
      readRuntime: store.readRuntime,
      switchRuntime: store.switchRuntime,
      runtimeConnected: entry?.connected === true,
      runtimeTasks: action === 'add' ? entry?.snapshot?.workspace.tasks : undefined,
      runtimeAgents: action === 'add' ? entry?.snapshot?.workspace.agents : undefined,
      runtimeRepositories: action === 'add' ? entry?.snapshot?.workspace.repositories : undefined,
    }
  })
  const tasks = (runtimeTasks ?? []).filter(
    (task) =>
      task.id !== artifact.taskId &&
      !task.archived &&
      !task.archivedAt &&
      resolveTaskAgent(task, runtimeAgents ?? [])?.permission !== 'read-only' &&
      task.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const add = () => {
    setError('')
    setAdded('')
    setQuery('')
    setTarget('')
    setAction('add')
  }
  const remove = () => {
    setError('')
    setAction('delete')
  }
  const run = async () => {
    setBusy(true)
    setError('')
    try {
      if (action === 'delete') {
        await readRuntime(
          profile,
          '/api/artifacts/delete',
          { taskId: artifact.taskId, id: artifact.id, expectedRevision: artifact.revision },
          artifactDeleteResponseSchema,
        )
        onDeleted()
      } else {
        await readRuntime(
          profile,
          '/api/artifacts/attach',
          {
            taskId: artifact.taskId,
            id: artifact.id,
            revision: artifact.revision,
            targetTaskId: target,
          },
          artifactWriteResponseSchema,
        )
        setAdded(target)
      }
      setAction(undefined)
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {renderMenu(
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              ref={menuButton}
              variant="ghost"
              size="icon"
              className={cn('size-7 rounded-[var(--radius-control)]', buttonClassName)}
              aria-label={`Artifact actions ${artifact.title}`}
            >
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            finalFocus={action ? 'none' : 'trigger'}
            className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
          >
            {onOpenSource && (
              <DropdownMenu.Item
                onSelect={onOpenSource}
                className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-control outline-none focus:bg-control-hover"
              >
                <ArrowUpRight className="size-3.5 text-ink-secondary" aria-hidden />{' '}
                {uiText('Open source thread')}
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item
              disabled={!runtimeConnected}
              onSelect={add}
              className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-control outline-none focus:bg-control-hover data-[disabled]:opacity-40"
            >
              <MessageSquarePlus className="size-3.5 text-ink-secondary" /> Add to thread
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border-hairline" />
            <DropdownMenu.Item
              disabled={!runtimeConnected}
              onSelect={remove}
              className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-control text-status-error outline-none focus:bg-status-error/10 data-[disabled]:opacity-40"
            >
              <Trash2 className="size-3.5" /> Delete artifact
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>,
      )}
      {added && (
        <p
          role="status"
          className="w-full shrink-0 border-t border-border-hairline bg-surface-l2/60 px-4 py-2 text-xs text-ink-secondary"
        >
          Added to thread.{' '}
          <button
            className="font-medium text-ink-accent underline-offset-2 hover:underline"
            onClick={() => {
              void switchRuntime(profile.id)
                .then(() => host.navigate({ viewId: 'tasks', entityId: added }))
                .catch((cause: unknown) => setError(String(cause)))
            }}
          >
            Open thread
          </button>
        </p>
      )}
      {!action && error && (
        <p
          role="alert"
          className="w-full shrink-0 border-t border-status-error/20 bg-status-error/[0.06] px-4 py-2 text-xs text-status-error"
        >
          {error}
        </p>
      )}
      <Dialog
        open={!!action}
        onOpenChange={(open) => {
          if (!open && !busy) setAction(undefined)
        }}
      >
        <DialogContent
          className="flex max-h-[85dvh] flex-col overflow-hidden rounded-[var(--radius-overlay)] border-border-hairline bg-surface-l4 shadow-[var(--skin-shadow-elevation-3)]"
          finalFocus={() => menuButton.current}
        >
          <DialogTitle className="shrink-0">
            {action === 'delete' ? 'Delete artifact?' : 'Add artifact to a thread'}
          </DialogTitle>
          <DialogDescription className="shrink-0">
            {action === 'delete'
              ? `“${artifact.title}” and all its saved versions will be permanently deleted. Copies in other threads are kept.`
              : `Copy “${artifact.title}” into a thread on this computer. The original stays here.`}
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            {action === 'add' && (
              <>
                <Input
                  aria-label="Search destination threads"
                  placeholder="Search threads…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <Select
                  value={target || EMPTY_DESTINATION_THREAD}
                  onValueChange={(value) =>
                    setTarget(value === EMPTY_DESTINATION_THREAD ? '' : value)
                  }
                >
                  <SelectTrigger aria-label="Destination thread">
                    <SelectValue placeholder="Choose a thread…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={EMPTY_DESTINATION_THREAD}>Choose a thread…</SelectItem>
                    {tasks.map((task) => (
                      <SelectItem key={task.id} value={task.id}>
                        {task.title} ·{' '}
                        {runtimeRepositories?.find((repo) => repo.id === task.repositoryId)?.name ??
                          'No project'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!!query.trim() && !tasks.length && (
                  <Button variant="outline" size="sm" onClick={() => setQuery('')}>
                    Clear thread search
                  </Button>
                )}
                {!tasks.length && (
                  <p className="text-sm text-muted-foreground">
                    {query.trim()
                      ? 'No threads match this search. Clear the search to see available threads.'
                      : 'No writable threads. Create or reopen a thread on this computer first.'}
                  </p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setAction(undefined)}>
              {uiText('Cancel')}
            </Button>
            <Button
              variant={action === 'delete' ? 'destructive' : 'default'}
              disabled={
                busy ||
                !runtimeConnected ||
                (action === 'add' && !tasks.some((task) => task.id === target))
              }
              onClick={() => void run()}
            >
              {busy ? uiText('Saving…') : action === 'delete' ? 'Delete artifact' : 'Add to thread'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
