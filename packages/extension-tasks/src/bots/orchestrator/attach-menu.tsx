import { ChevronRight, Network } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ContextMenu, DropdownMenu, Button } from '@dovo/studio-ui'
import type { TaskOwner } from '../../list/task-collection'
import { useAttachTarget, useFleetSources } from './use-orchestrator'
import { attachTargets, type AttachTarget } from './workers'

function useAttachTargets(task: Task, runtimeId: string | null) {
  const { sources } = useFleetSources()
  return useMemo(() => {
    const source = sources.find((entry) => entry.runtimeId === runtimeId)
    return source ? attachTargets({ task, source, sources }) : []
  }, [task, sources, runtimeId])
}

/** Attach or detach from a thread's menu. Hidden when no Bot runs as an Orchestrator. */
export function AttachToOrchestratorMenu({
  task,
  owner,
  dropdown,
  itemClass,
  menuClass,
  disabled,
  run,
}: {
  task: Task
  owner: Pick<TaskOwner, 'runtimeId'>
  dropdown: boolean
  itemClass: string
  menuClass: string
  disabled: boolean
  run: (action: () => Promise<void>) => void
}) {
  const uiText = useInterfaceText()
  const Menu = dropdown ? DropdownMenu : ContextMenu
  const targets = useAttachTargets(task, owner.runtimeId)
  const toggle = useAttachTarget()
  if (!targets.length) return null
  const blocked = (target: AttachTarget) =>
    disabled || target.bot.status === 'running' || (!target.attached && target.full)
  return (
    <Menu.Sub>
      <Menu.SubTrigger className={itemClass} disabled={disabled}>
        <Network />
        {uiText('Attach to Orchestrator')}
        <ChevronRight className="ml-auto" />
      </Menu.SubTrigger>
      <Menu.SubContent className={menuClass} collisionPadding={8}>
        {targets.map((target) => (
          <Menu.Item
            key={JSON.stringify([target.source.runtimeId, target.bot.id])}
            className={itemClass}
            disabled={blocked(target)}
            title={
              target.bot.status === 'running'
                ? uiText('Wait until this Bot finishes its turn.')
                : undefined
            }
            onSelect={() => run(() => toggle(target))}
          >
            {target.attached
              ? uiText('Detach from {value0}', { value0: target.bot.title })
              : uiText('Attach to {value0}', { value0: target.bot.title })}
          </Menu.Item>
        ))}
      </Menu.SubContent>
    </Menu.Sub>
  )
}

/** Names the Orchestrators that follow this thread, each with its own Detach button. */
export function OrchestratorBadges({ task, runtimeId }: { task: Task; runtimeId: string | null }) {
  const uiText = useInterfaceText()
  const targets = useAttachTargets(task, runtimeId)
  const toggle = useAttachTarget()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const attached = targets.filter((target) => target.attached)
  if (!attached.length) return null
  return (
    <>
      {attached.map((target) => (
        <span
          key={JSON.stringify([target.source.runtimeId, target.bot.id])}
          className="inline-flex h-6 max-w-56 shrink-0 items-center gap-1 rounded-full border pl-2 text-micro text-muted-foreground"
          title={uiText('Followed by {value0}', { value0: target.bot.title })}
        >
          <Network aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{target.bot.title}</span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 rounded-full px-2 text-micro"
            disabled={busy || target.bot.status === 'running'}
            aria-label={uiText('Detach from {value0}', { value0: target.bot.title })}
            onClick={async () => {
              setBusy(true)
              setError('')
              try {
                await toggle(target)
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause))
              } finally {
                setBusy(false)
              }
            }}
          >
            {uiText('Detach')}
          </Button>
        </span>
      ))}
      {error && (
        <span role="alert" className="text-micro text-destructive">
          {error}
        </span>
      )}
    </>
  )
}
