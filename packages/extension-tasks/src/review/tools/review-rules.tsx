import { useState } from 'react'
import type { CompiledBelief } from '@dovo/protocol'
import {
  listSovereigntyState,
  removeCompiledBelief,
  toggleCompiledBelief,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button, Disclosure } from '@dovo/studio-ui'
import { ReadStatus } from './read-status'
import { useFleetAction } from './use-fleet-action'

/** The deny and ask rules of a thread. They open by themselves while a rule is active. */
export function ReviewRules({
  taskId,
  revision,
  activeCount = 0,
}: {
  taskId: string
  revision: string
  activeCount?: number
}) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useFleetAction()
  const [toggled, setToggled] = useState<boolean>()
  const open = toggled ?? activeCount > 0
  const state = useFleetRead(
    'counterfactual-sovereignty',
    taskId,
    (fleet) => listSovereigntyState(fleet, { taskId }),
    { active: open, revision },
  )
  const count = state.data?.beliefs.filter(({ active }) => active).length ?? activeCount
  return (
    <Disclosure
      open={open}
      onToggle={(event) => {
        if (event.currentTarget.open !== open) setToggled(event.currentTarget.open)
      }}
      title={count ? uiText('Rules ({count})', { count }) : uiText('Rules')}
    >
      <div className="grid gap-2 pt-2 text-xs">
        {error && (
          <p role="alert" className="break-words text-destructive">
            {error}
          </p>
        )}
        <ReadStatus state={state}>
          {({ beliefs }) => (
            <RuleList
              rules={beliefs}
              disabled={busy || !client.connected}
              onToggle={(rule) =>
                void run(() => toggleCompiledBelief(client, rule.id, !rule.active), state.reload)
              }
              onRemove={(rule) =>
                void run(() => removeCompiledBelief(client, rule.id), state.reload)
              }
            />
          )}
        </ReadStatus>
      </div>
    </Disclosure>
  )
}

export function RuleList({
  rules,
  disabled,
  onToggle,
  onRemove,
}: {
  rules: readonly CompiledBelief[]
  disabled: boolean
  onToggle: (rule: CompiledBelief) => void
  onRemove: (rule: CompiledBelief) => void
}) {
  const uiText = useInterfaceText()
  if (!rules.length)
    return (
      <p className="text-muted-foreground">
        {uiText('No deny or ask rules saved yet. Rules never auto-approve actions.')}
      </p>
    )
  return (
    <ul className="grid gap-2">
      {[...rules]
        .sort((left, right) => Number(right.active) - Number(left.active))
        .map((rule) => (
          <li
            key={rule.id}
            className="flex flex-wrap items-center gap-2 rounded-md border border-border-hairline p-2.5"
          >
            <div className="min-w-0 flex-1 break-words">
              <p className="font-medium text-ink-primary">
                {rule.label} ({rule.effect})
                {!rule.active && (
                  <span className="font-normal text-muted-foreground"> · {uiText('Paused')}</span>
                )}
              </p>
              <p className="text-muted-foreground">
                {rule.matcherKind}: {rule.pattern}
              </p>
            </div>
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => onToggle(rule)}>
              {uiText(rule.active ? 'Pause' : 'Resume')}
            </Button>
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onRemove(rule)}>
              {uiText('Remove')}
            </Button>
          </li>
        ))}
    </ul>
  )
}
