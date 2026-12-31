import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { taskSnoozeMenuChoices } from '@dovo/protocol'
import { useAppPreferences } from '@dovo/studio-core'
import { Button, ContextMenu, DropdownMenu, IconButton } from '@dovo/studio-ui'
import { AlarmClock, Check, Pin, PinOff, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { SnoozeDialog } from '../dialogs/snooze-dialog'

export interface WorkspaceResourceMenuProps {
  title: string
  pinned: boolean
  settled: boolean
  snoozedUntil?: string
  disabled?: boolean
  settleDisabled?: boolean
  /** Says where a settled item goes and what keeps running. */
  settleHint?: string
  detachParent?: () => void
  readAction?: { label: string; run: () => void }
  onPin: () => void
  onSettle: () => void
  onSnooze: (until: string | null) => void
}

export const workspaceMenuClass =
  'studio-menu-surface z-50 max-h-[var(--available-height)] min-w-44 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-popover-foreground'
export const workspaceMenuItemClass =
  'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-xs outline-none data-[highlighted]:bg-accent/55 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0'

export function useWorkspaceResourceActions({
  title,
  pinned,
  settled,
  snoozedUntil,
  disabled = false,
  settleDisabled = false,
  settleHint,
  readAction,
  detachParent,
  onPin,
  onSettle,
  onSnooze,
}: WorkspaceResourceMenuProps) {
  const uiText = useInterfaceText()

  const { taskSnoozeMinutes, taskSnoozeSchedule } = useAppPreferences()
  const [choosingSnooze, setChoosingSnooze] = useState(false)
  const dialog = choosingSnooze ? (
    <SnoozeDialog
      name={title}
      until={snoozedUntil ? Date.parse(snoozedUntil) : undefined}
      onClose={() => setChoosingSnooze(false)}
      onSnooze={(until) => {
        if (disabled) throw new Error('This item cannot be snoozed now.')
        onSnooze(new Date(until).toISOString())
      }}
    />
  ) : null
  const options = taskSnoozeMenuChoices(taskSnoozeMinutes, taskSnoozeSchedule)
  const snoozed = !!snoozedUntil && Date.parse(snoozedUntil) > Date.now()
  const inline = (
    <div
      role="group"
      aria-label={`Actions for ${title}`}
      className="studio-thread-actions flex h-5 items-center gap-0.5"
    >
      {detachParent && (
        <Button variant="ghost" size="sm" disabled={disabled} onClick={detachParent}>
          Detach from parent
        </Button>
      )}
      <IconButton
        type="button"
        label={`${pinned ? 'Unpin' : 'Pin'} ${title}`}
        title={`${pinned ? 'Unpin' : 'Pin'} ${title}`}
        className="h-5 w-5 shrink-0"
        disabled={disabled}
        onClick={onPin}
      >
        {pinned ? (
          <PinOff className="size-3" aria-hidden="true" />
        ) : (
          <Pin className="size-3" aria-hidden="true" />
        )}
      </IconButton>
      {!settled && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <IconButton
              type="button"
              label={`Snooze ${title}`}
              title={`Snooze ${title}`}
              className="h-5 w-5 shrink-0"
              disabled={disabled}
            >
              <AlarmClock className="size-3" aria-hidden="true" />
            </IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content className={workspaceMenuClass} sideOffset={4} collisionPadding={8}>
            {options.map(({ id, label, until }) => (
              <DropdownMenu.Item
                key={id}
                disabled={disabled}
                className={workspaceMenuItemClass}
                onSelect={() => onSnooze(until())}
              >
                {label}
              </DropdownMenu.Item>
            ))}
            {snoozed && (
              <DropdownMenu.Item
                disabled={disabled}
                className={workspaceMenuItemClass}
                onSelect={() => onSnooze(null)}
              >
                Unsnooze
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item
              disabled={disabled}
              className={workspaceMenuItemClass}
              onSelect={() => setChoosingSnooze(true)}
            >
              Choose date and time…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      )}
      <IconButton
        type="button"
        label={`${settled ? 'Reopen' : 'Settle'} ${title}`}
        title={settled ? `Reopen ${title}` : (settleHint ?? `Settle ${title}`)}
        className="h-5 w-5 shrink-0"
        disabled={disabled || settleDisabled}
        onClick={onSettle}
      >
        {settled ? (
          <Undo2 className="size-3" aria-hidden="true" />
        ) : (
          <Check className="size-3" aria-hidden="true" />
        )}
      </IconButton>
    </div>
  )
  const context = (
    <>
      {detachParent && (
        <ContextMenu.Item
          className={workspaceMenuItemClass}
          disabled={disabled}
          onSelect={detachParent}
        >
          Detach from parent
        </ContextMenu.Item>
      )}
      {readAction && (
        <ContextMenu.Item
          className={workspaceMenuItemClass}
          disabled={disabled}
          onSelect={readAction.run}
        >
          {readAction.label}
        </ContextMenu.Item>
      )}
      <ContextMenu.Item className={workspaceMenuItemClass} disabled={disabled} onSelect={onPin}>
        {pinned ? <PinOff /> : <Pin />}
        {pinned ? uiText('Unpin') : uiText('Pin')}
      </ContextMenu.Item>
      {!settled && (
        <ContextMenu.Sub>
          <ContextMenu.SubTrigger className={workspaceMenuItemClass} disabled={disabled}>
            <AlarmClock /> Snooze
          </ContextMenu.SubTrigger>
          <ContextMenu.SubContent className={workspaceMenuClass} collisionPadding={8}>
            {options.map(({ id, label, until }) => (
              <ContextMenu.Item
                key={id}
                disabled={disabled}
                className={workspaceMenuItemClass}
                onSelect={() => onSnooze(until())}
              >
                {label}
              </ContextMenu.Item>
            ))}
            {snoozed && (
              <ContextMenu.Item
                className={workspaceMenuItemClass}
                disabled={disabled}
                onSelect={() => onSnooze(null)}
              >
                Unsnooze
              </ContextMenu.Item>
            )}
            <ContextMenu.Item
              className={workspaceMenuItemClass}
              disabled={disabled}
              onSelect={() => setChoosingSnooze(true)}
            >
              Choose date and time…
            </ContextMenu.Item>
          </ContextMenu.SubContent>
        </ContextMenu.Sub>
      )}
      <ContextMenu.Item
        className={workspaceMenuItemClass}
        title={settled ? undefined : settleHint}
        disabled={disabled || settleDisabled}
        onSelect={onSettle}
      >
        {settled ? <Undo2 /> : <Check />}
        {settled ? 'Reopen' : 'Settle'}
      </ContextMenu.Item>
    </>
  )
  return { inline, context, dialog }
}

export function WorkspaceResourceMenu(props: WorkspaceResourceMenuProps) {
  const { inline, dialog } = useWorkspaceResourceActions(props)
  return (
    <>
      {inline}
      {dialog}
    </>
  )
}
