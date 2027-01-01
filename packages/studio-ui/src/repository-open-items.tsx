import { useEffect } from 'react'
import { ChevronRight, FolderOpen } from 'lucide-react'
import * as DropdownMenu from './components/ui/dropdown-menu'
import {
  jetbrainsOpenTargets,
  repositoryOpenTargets,
  isRepositoryOpenTarget,
  type RepositoryOpenTarget,
  sshRepositoryOpenTargets,
} from '@dovo/protocol'
import { useStudioHost } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { useSelectedWorkspace } from './workspace-selector'

/** Detect only applications on the desktop client that will launch the editor. */
export function RepositoryOpenItems({
  disabled = false,
  itemClass,
  onSelect,
}: {
  disabled?: boolean
  itemClass: string
  onSelect: (target: RepositoryOpenTarget, name: string) => void
}) {
  const { connected, runtimeId } = useSelectedWorkspace((store) => ({
    connected: store.connected,
    runtimeId: store.snapshot?.runtimeId,
  }))
  const { repositoryOpener } = useStudioHost()
  const [revision, setRevision] = useApplicationState(0)
  const [state, setState] = useApplicationState<{
    targets: RepositoryOpenTarget[] | null
    error: string
  }>({ targets: null, error: '' })
  useEffect(() => {
    if (!connected || !repositoryOpener) return
    let cancelled = false
    setState({ targets: null, error: '' })
    void repositoryOpener.list().then(
      ({ targets, localRuntimeId }) => {
        if (!cancelled)
          setState({
            targets: targets
              .filter(isRepositoryOpenTarget)
              .filter(
                (target) =>
                  runtimeId === localRuntimeId || sshRepositoryOpenTargets.includes(target),
              ),
            error: '',
          })
      },
      (error: unknown) => {
        if (!cancelled)
          setState({ targets: null, error: error instanceof Error ? error.message : String(error) })
      },
    )
    return () => {
      cancelled = true
    }
  }, [connected, repositoryOpener, runtimeId, revision, setState])
  if (!repositoryOpener)
    return (
      <p className="max-w-64 px-2 py-2 text-xs text-muted-foreground">
        Use the Dovo Studio desktop app to open editors on your computer.
      </p>
    )
  if (!connected)
    return (
      <p className="px-2 py-2 text-xs text-muted-foreground">
        Connect to the runtime to open applications.
      </p>
    )
  if (state.error)
    return (
      <>
        <p role="status" className="max-w-64 px-2 py-2 text-xs text-muted-foreground">
          Could not detect applications: {state.error}
        </p>
        <DropdownMenu.Item
          className={itemClass}
          onSelect={(event) => {
            event.preventDefault()
            setRevision((value) => value + 1)
          }}
        >
          Retry detection
        </DropdownMenu.Item>
      </>
    )
  if (!state.targets)
    return (
      <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
        Checking installed applications…
      </p>
    )
  const folder = state.targets.includes('explorer')
    ? 'explorer'
    : state.targets.includes('file-manager')
      ? 'file-manager'
      : 'finder'
  const choices = repositoryOpenTargets(folder).filter(([target]) =>
    state.targets?.includes(target),
  )
  const jetbrains = choices.filter(([target]) => jetbrainsOpenTargets.some(([id]) => id === target))
  const other = choices.filter((choice) => !jetbrains.includes(choice))
  const item = ([target, name]: (typeof choices)[number]) => (
    <DropdownMenu.Item
      key={target}
      className={itemClass}
      disabled={disabled}
      onSelect={() => onSelect(target, name)}
    >
      <FolderOpen className="size-3.5 shrink-0" /> Open in {name}
    </DropdownMenu.Item>
  )
  if (!choices.length)
    return (
      <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
        No supported editors found on your computer.
      </p>
    )
  return (
    <>
      {other.map(item)}
      {!!jetbrains.length && (
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger className={itemClass} disabled={disabled}>
            <FolderOpen className="size-3.5 shrink-0" /> JetBrains{' '}
            <ChevronRight className="ms-auto size-3.5 rtl:rotate-180" />
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent
            sideOffset={4}
            collisionPadding={8}
            className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-popover-foreground"
          >
            {jetbrains.map(item)}
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
      )}
    </>
  )
}
