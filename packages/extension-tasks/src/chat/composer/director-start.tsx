import { useState } from 'react'
import {
  DIRECTOR_MAX_INSTRUCTIONS_CHARS,
  DIRECTOR_MAX_RULES_CHARS,
  isDirector,
  type Task,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Checkbox, Popover, Textarea, cn } from '@dovo/studio-ui'
import { Compass } from 'lucide-react'
import { setCaptainMode, type CaptainRequestClient } from '../../captains/captain-actions'
import { clearCaptainDraft, setCaptainDraft, useCaptainDraft } from '../../captains/captain-draft'

const triggerClass =
  'h-7 min-w-0 gap-1.5 rounded-full border border-transparent px-2 text-xs font-normal transition-colors'

/** Starts a new thread as a Director. Sits with the model and the permissions of that thread. */
export function DirectorStart({
  task,
  v2,
  request,
  disabled,
  onError,
}: {
  task: Task
  /** Older computers accept only Crew rules and the wake setting. */
  v2: boolean
  request: CaptainRequestClient['request']
  disabled: boolean
  onError: (message: string) => void
}) {
  const uiText = useInterfaceText()
  const draft = useCaptainDraft(task.id)
  const started = isDirector(task)
  const on = started || draft.enabled
  const toggle = () => {
    if (!started) return setCaptainDraft(task.id, { enabled: !draft.enabled })
    void setCaptainMode(
      { request },
      { taskId: task.id, enabled: false, expectedRevision: task.captain?.revision },
    )
      .then(() => clearCaptainDraft(task.id))
      .catch((cause) => onError(cause instanceof Error ? cause.message : String(cause)))
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        data-composer-director=""
        aria-pressed={on}
        title={
          on
            ? uiText('Director mode is on: this thread runs its crew and watches threads')
            : uiText('Start this thread as a Director that runs crew and watches threads')
        }
        className={cn(
          triggerClass,
          on
            ? 'bg-primary/15 text-primary hover:bg-primary/20'
            : 'bg-transparent text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
        )}
        disabled={disabled}
        onClick={toggle}
      >
        <Compass className="size-3.5 shrink-0 opacity-85" aria-hidden="true" />
        {uiText('Director')}
      </Button>
      {draft.enabled && !started && <DirectorSetup task={task} v2={v2} disabled={disabled} />}
    </>
  )
}

function DirectorSetup({ task, v2, disabled }: { task: Task; v2: boolean; disabled: boolean }) {
  const uiText = useInterfaceText()
  const draft = useCaptainDraft(task.id)
  const [open, setOpen] = useState(false)
  const added = !!(draft.rules.trim() || draft.instructions.trim())
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={cn(
            triggerClass,
            'bg-transparent text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
          )}
          disabled={disabled}
        >
          {added ? uiText('Setup added') : uiText('Setup')}
        </Button>
      </Popover.Trigger>
      <Popover.Content
        side="top"
        align="end"
        sideOffset={8}
        className="studio-menu-surface z-50 max-h-[min(75dvh,var(--available-height))] w-80 max-w-[calc(100vw-24px)] space-y-2.5 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs"
      >
        {v2 && (
          <>
            <SetupText
              label={uiText('Director instructions')}
              placeholder={uiText('How the Director should plan, delegate, and report back.')}
              value={draft.instructions}
              limit={DIRECTOR_MAX_INSTRUCTIONS_CHARS}
              onChange={(instructions) => setCaptainDraft(task.id, { instructions })}
            />
            <SetupCheck
              label={uiText('Coordinates only')}
              checked={draft.executionMode === 'coordinator'}
              onChange={(checked) =>
                setCaptainDraft(task.id, { executionMode: checked ? 'coordinator' : 'hybrid' })
              }
            />
          </>
        )}
        <SetupText
          label={uiText('Crew rules')}
          placeholder={uiText('Keep diffs small, run tests before reporting back.')}
          value={draft.rules}
          limit={DIRECTOR_MAX_RULES_CHARS}
          onChange={(rules) => setCaptainDraft(task.id, { rules })}
        />
        <SetupCheck
          label={uiText('Wake automatically when watched threads finish')}
          checked={draft.wake === 'on-finish'}
          onChange={(checked) =>
            setCaptainDraft(task.id, { wake: checked ? 'on-finish' : 'manual' })
          }
        />
      </Popover.Content>
    </Popover.Root>
  )
}

function SetupText({
  label,
  placeholder,
  value,
  limit,
  onChange,
}: {
  label: string
  placeholder: string
  value: string
  limit: number
  onChange: (value: string) => void
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-micro tabular-nums text-muted-foreground">
          {value.length}/{limit}
        </span>
      </div>
      <Textarea
        aria-label={label}
        rows={3}
        maxLength={limit}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="text-xs"
      />
    </div>
  )
}

function SetupCheck({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-center justify-between gap-2 text-micro text-muted-foreground">
      <span>{label}</span>
      <Checkbox
        aria-label={label}
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
      />
    </label>
  )
}
