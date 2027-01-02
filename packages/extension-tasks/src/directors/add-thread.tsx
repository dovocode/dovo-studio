import { useMemo, useState } from 'react'
import { DIRECTOR_MAX_ATTACHED, directorAttachedRefs, sameDirectorCrewRef } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input, Popover } from '@dovo/studio-ui'
import { Plus } from 'lucide-react'
import {
  canonicalRuntimeIdForSource,
  captainAttachSupported,
  directorTakeoverSupported,
  updateCaptainCrew,
} from '../captains/captain-actions'
import { requestDirectorMove } from './move-request'
import { directorRevision, type DirectorAction } from './use-director-action'
import type { useDirectorCrew } from './use-director-crew'

const MAX_RESULTS = 20

/** Adds a thread from any connected computer, to watch it or to let the Director run it. */
export function AddThread({
  task,
  crew: { sources, snapshot, connected, input, activeRuntimeId },
  action: { busy, run },
}: {
  task: Task
  crew: ReturnType<typeof useDirectorCrew>
  action: DirectorAction
}) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const attached = directorAttachedRefs(task)
  const canMove = directorTakeoverSupported(snapshot)
  const candidates = useMemo(() => {
    if (!open) return []
    const needle = query.trim().toLowerCase()
    return sources
      .filter((source) => source.online)
      .flatMap((source) => {
        const runtimeId = canonicalRuntimeIdForSource(source)
        return source.workspace.tasks.flatMap((item) => {
          const ref = { runtimeId, threadId: item.id }
          const own = runtimeId === input.localRuntimeId && item.id === task.id
          const eligible = !item.bot && !item.replica && !item.archivedAt && !own
          const matches = [item.title, source.name].some((text) =>
            text.toLowerCase().includes(needle),
          )
          return eligible && matches && !attached.some((known) => sameDirectorCrewRef(known, ref))
            ? [{ ref, source, item }]
            : []
        })
      })
      .slice(0, MAX_RESULTS)
  }, [open, query, sources, attached, input.localRuntimeId, task.id])
  if (!captainAttachSupported(snapshot) || attached.length >= DIRECTOR_MAX_ATTACHED) return null
  const close = () => {
    setOpen(false)
    setQuery('')
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 gap-1 px-2 text-micro"
          disabled={!connected}
        >
          <Plus className="size-3" aria-hidden="true" />
          {uiText('Add thread')}
        </Button>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 w-80 max-w-[calc(100vw-2rem)] space-y-2 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2.5 text-xs"
      >
        <Input
          aria-label={uiText('Search threads')}
          placeholder={uiText('Search threads across computers…')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-8 text-xs"
        />
        <ul className="max-h-64 space-y-1 overflow-y-auto overscroll-contain">
          {candidates.map(({ ref, source, item }) => (
            <li
              key={`${ref.runtimeId}:${ref.threadId}`}
              className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-accent/65"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-foreground">{item.title}</span>
                <span className="block truncate text-micro text-muted-foreground">
                  {source.name} · {item.status}
                </span>
              </span>
              {canMove && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-micro"
                  aria-label={uiText('Manage {value0}', { value0: item.title })}
                  onClick={() => {
                    requestDirectorMove({
                      director: { runtimeId: activeRuntimeId, taskId: task.id },
                      threads: [{ runtimeId: source.runtimeId, taskId: item.id }],
                    })
                    close()
                  }}
                >
                  {uiText('Manage')}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 shrink-0 px-2 text-micro"
                aria-label={uiText('Watch {value0}', { value0: item.title })}
                disabled={Boolean(busy)}
                onClick={() =>
                  void run(`attach:${ref.threadId}`, (client) =>
                    updateCaptainCrew(client, { ...directorRevision(task), action: 'attach', ref }),
                  ).then((added) => added && close())
                }
              >
                {uiText('Watch')}
              </Button>
            </li>
          ))}
          {!candidates.length && (
            <li className="py-3 text-center text-micro text-muted-foreground">
              {uiText('No eligible threads found.')}
            </li>
          )}
        </ul>
      </Popover.Content>
    </Popover.Root>
  )
}
