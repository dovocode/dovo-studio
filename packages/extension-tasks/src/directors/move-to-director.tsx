import { useEffect, useMemo } from 'react'
import { useToast } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, ContextMenu, DropdownMenu } from '@dovo/studio-ui'
import { ChevronRight, Compass } from 'lucide-react'
import { useFleetSources } from '../bots/orchestrator/use-orchestrator'
import { useCommittedCallback } from '../detail/use-committed-callback'
import type { TaskSource } from '../list/task-collection'
import {
  activeDirectors,
  threadGroupEntries,
  useDirectorMove,
  type DirectorTarget,
  type MoveEntry,
} from './director-takeover-actions'
import { DIRECTOR_MOVE_EVENT, requestDirectorMove, type DirectorMoveRequest } from './move-request'

const sameThread = (a: MoveEntry, b: MoveEntry) =>
  a.task.id === b.task.id && a.source.runtimeId === b.source.runtimeId

/** Directors that can take these threads over. Older computers offer "Watch in Director" only. */
const moveTargets = (sources: readonly TaskSource[], entries: readonly MoveEntry[]) =>
  activeDirectors(sources).filter(
    (director) => director.canMove && !entries.every((entry) => sameThread(entry, director)),
  )

function request(director: DirectorTarget, entries: readonly MoveEntry[]) {
  requestDirectorMove({
    director: { runtimeId: director.source.runtimeId, taskId: director.task.id },
    threads: entries.map(({ task, source }) => ({ runtimeId: source.runtimeId, taskId: task.id })),
  })
}

function DirectorName({ director, named }: { director: DirectorTarget; named: boolean }) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate">{director.task.title}</span>
      {named && <span className="text-micro text-muted-foreground">{director.source.name}</span>}
    </>
  )
}

/** `read` runs when the menu opens, so a shared menu does not follow every streamed update. */
export function MoveToDirectorMenu({
  read,
  dropdown = false,
  label,
  itemClass,
  menuClass,
  disabled = false,
}: {
  read: () => { entries: readonly MoveEntry[]; sources: readonly TaskSource[] }
  dropdown?: boolean
  label?: string
  itemClass: string
  menuClass: string
  disabled?: boolean
}) {
  const uiText = useInterfaceText()
  const Menu = dropdown ? DropdownMenu : ContextMenu
  const { entries, sources } = read()
  const directors = moveTargets(sources, entries)
  if (!entries.length || !directors.length) return null
  return (
    <Menu.Sub>
      <Menu.SubTrigger className={itemClass} disabled={disabled}>
        <Compass />
        {label ?? uiText('Move to Director')}
        <ChevronRight className="ml-auto" />
      </Menu.SubTrigger>
      <Menu.SubContent className={menuClass} collisionPadding={8}>
        {directors.map((director) => (
          <Menu.Item
            key={director.key}
            className={itemClass}
            onSelect={() => request(director, entries)}
          >
            <DirectorName director={director} named={sources.length > 1} />
          </Menu.Item>
        ))}
      </Menu.SubContent>
    </Menu.Sub>
  )
}

export function MoveToDirectorButton({
  entries,
  sources,
  disabled,
  className,
}: {
  entries: readonly MoveEntry[]
  sources: readonly TaskSource[]
  disabled: boolean
  className?: string
}) {
  const uiText = useInterfaceText()
  const directors = useMemo(() => moveTargets(sources, entries), [sources, entries])
  if (!entries.length || !directors.length) return null
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={disabled} className={className}>
          <Compass className="size-3" aria-hidden="true" />
          {uiText('Move to Director')}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align="start"
        side="top"
        className="max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain"
      >
        {directors.map((director) => (
          <DropdownMenu.Item key={director.key} onSelect={() => request(director, entries)}>
            <DirectorName director={director} named={sources.length > 1} />
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}

/** Menus close before a move ends. This host stays mounted for its questions, result, and Undo. */
export function DirectorMoveHost() {
  const uiText = useInterfaceText()
  const toast = useToast()
  const { sources } = useFleetSources()
  const { move } = useDirectorMove(sources, (message) => {
    if (message) toast.notify({ title: uiText('Move to Director'), description: message })
  })
  const run = useCommittedCallback(({ director, threads }: DirectorMoveRequest) => {
    const target = activeDirectors(sources).find(
      (item) => item.source.runtimeId === director.runtimeId && item.task.id === director.taskId,
    )
    const entries = threads.flatMap(({ runtimeId, taskId }): MoveEntry[] => {
      const source = sources.find((item) => item.runtimeId === runtimeId)
      const task = source?.workspace.tasks.find((item) => item.id === taskId)
      return source && task ? [{ task, source }] : []
    })
    if (!target || !entries.length) {
      toast.notify({
        title: uiText('Could not move the thread'),
        description: uiText('The Director or the thread is no longer available.'),
      })
      return
    }
    void move(target, entries, entries.length === 1 ? threadGroupEntries(sources, entries[0]!) : [])
  })
  useEffect(() => {
    const onMove = (event: Event) => {
      if (event instanceof CustomEvent) run(event.detail as DirectorMoveRequest)
    }
    window.addEventListener(DIRECTOR_MOVE_EVENT, onMove)
    return () => window.removeEventListener(DIRECTOR_MOVE_EVENT, onMove)
  }, [run])
  return null
}
