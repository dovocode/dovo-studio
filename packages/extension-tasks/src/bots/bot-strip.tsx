import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useAppPreferences, useStudioHost } from '@dovo/studio-core'
import { useState, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { Bot, CircleAlert, CirclePause, Moon, Pin, Plus } from 'lucide-react'
import { compareBotActivity, hasUnreadTaskActivity } from '@dovo/protocol'
import { BotAvatar, Button, ContextMenu } from '@dovo/studio-ui'
import type { TaskEntry } from '../list/task-collection'
import { BotCreateDialog } from './bot-create-dialog'
import { requestBotComputer } from './computer-request'
import { useBotActions } from './use-bot-actions'
import { useNow } from './use-now'
import { botWakeupState } from './wakeup-state'

const menuItemClass =
  'cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-50'

export function BotStrip({
  entries,
  onOpen,
  onPin,
  busy = false,
  emptyMount,
}: {
  entries: readonly TaskEntry[]
  onOpen: (entry: TaskEntry) => void
  onPin: (entry: TaskEntry) => void
  busy?: boolean
  /** Omit for the full tile. Pass null while search hides the empty state. */
  emptyMount?: HTMLElement | null
}) {
  const uiText = useInterfaceText()

  const { botLayout, botsInThreads } = useAppPreferences()
  const rows = botLayout === 'rows'
  const horizontal = botLayout === 'horizontal'
  const tileClass = rows
    ? 'group flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring'
    : horizontal
      ? 'group flex w-[54px] shrink-0 flex-col items-center gap-1.5 rounded-lg px-0.5 py-1.5 text-xs transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring'
      : 'group flex w-full min-w-0 flex-col items-center gap-1.5 rounded-lg px-1 py-1.5 text-xs transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring'
  const [creating, setCreating] = useState(false)
  const host = useStudioHost()
  const actions = useBotActions()
  const now = useNow(60_000)
  if (botsInThreads === false) return null
  const strip = (
    <section aria-label={uiText('Bots')} className={'mb-2 shrink-0 pt-1 pb-2.5'}>
      <div
        data-bot-layout={botLayout}
        className={`px-1.5 py-1.5 ${horizontal ? 'flex items-start gap-3 overflow-x-auto pr-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)]' : rows ? 'flex flex-col gap-1' : `grid gap-1 ${botLayout === 'grid-2' ? 'grid-cols-2' : botLayout === 'grid-4' ? 'grid-cols-4' : 'grid-cols-3'}`}`}
      >
        {[...entries]
          .sort((a, b) => compareBotActivity(a.task, b.task) || a.key.localeCompare(b.key))
          .map((entry) => {
            const unread = hasUnreadTaskActivity(entry.task)
            const { snapshot } = entry.source
            const wakeups = botWakeupState(entry.task.bot, now)
            const wakeupNote =
              wakeups.state === 'paused'
                ? 'Wakeups paused'
                : wakeups.state === 'quiet'
                  ? 'Quiet hours'
                  : undefined
            const WakeupIcon = wakeups.state === 'paused' ? CirclePause : Moon
            const disabled = busy || !!actions.busyKey || !entry.source.online
            const attention = entry.needsInput
              ? 'Needs input'
              : entry.task.status === 'failed'
                ? 'Failed'
                : undefined
            const attentionColor = entry.needsInput ? 'text-status-warning' : 'text-status-error'
            return (
              <ContextMenu.Root key={entry.key}>
                <ContextMenu.Trigger asChild>
                  <button
                    type="button"
                    aria-label={`${uiText('Open Bot {value0} on {value1}{value2}{value3}{value4}', {
                      value0: entry.task.title,
                      value1: entry.source.name,
                      value2: unread ? ', new messages' : '',
                      value3: '',
                      value4: entry.source.online ? '' : ', offline',
                    })}${attention ? ` · ${uiText(attention)}` : ''}${wakeupNote ? ` · ${uiText(wakeupNote)}` : ''}`}
                    title={`${entry.task.title} · ${entry.source.name}${attention ? ` · ${uiText(attention)}` : ''}${wakeupNote ? ` · ${uiText(wakeupNote)}` : ''}`}
                    onClick={() => onOpen(entry)}
                    data-bot-attention={attention}
                    className={`${tileClass} ${attention ? (entry.needsInput ? 'bg-status-warning/10 hover:bg-status-warning/15' : 'bg-status-error/10 hover:bg-status-error/15') : ''} ${horizontal && attention ? 'w-[70px]' : ''}`}
                  >
                    <span
                      className={
                        horizontal
                          ? `relative inline-flex size-9 shrink-0 items-center justify-center rounded-full p-[2px] transition-transform duration-150 group-hover:scale-[1.03] ${attention ? (entry.needsInput ? 'ring-2 ring-status-warning' : 'ring-2 ring-status-error') : ''}`
                          : `relative rounded-full ring-offset-1 ring-offset-background ${attention ? (entry.needsInput ? 'ring-2 ring-status-warning' : 'ring-2 ring-status-error') : 'ring-1 ring-border-hairline'}`
                      }
                    >
                      {entry.task.pinned && (
                        <span
                          aria-label="Pinned Bot"
                          className={`absolute z-10 rounded-full border border-border/70 bg-background p-0.5 text-muted-foreground ${horizontal ? '-bottom-0.5 -left-0.5' : '-bottom-1 -left-1'}`}
                        >
                          <Pin size={horizontal ? 9 : 10} />
                        </span>
                      )}
                      <BotAvatar
                        avatar={entry.task.bot?.avatar}
                        name={entry.task.title}
                        className={`rounded-full border-0 transition-opacity ${attention || unread ? '' : 'dark:opacity-85 dark:group-hover:opacity-100'} ${horizontal ? 'size-full [&>svg]:size-3.5' : rows ? 'size-9 [&>svg]:size-4' : ''}`}
                      />
                      {wakeupNote && (
                        <span
                          aria-hidden="true"
                          data-bot-wakeups={wakeups.state}
                          className={`absolute z-10 rounded-full bg-background p-px text-muted-foreground ${horizontal ? '-bottom-0.5 -right-0.5' : '-bottom-1 -right-1'}`}
                        >
                          <WakeupIcon size={horizontal ? 10 : 12} />
                        </span>
                      )}
                      {horizontal && !entry.source.online && (
                        <span
                          aria-hidden="true"
                          className="absolute -bottom-0.5 -right-0.5 z-10 size-2 rounded-full border-2 border-background bg-muted-foreground/60"
                        />
                      )}
                      {attention && (
                        <span
                          aria-hidden="true"
                          className={`absolute ${horizontal ? '-right-1 -top-1' : '-right-1.5 -top-1.5'} z-10 rounded-full border-2 border-background bg-background ${attentionColor}`}
                        >
                          <CircleAlert size={horizontal ? 12 : 15} />
                        </span>
                      )}
                      {unread && (
                        <span
                          aria-hidden="true"
                          data-bot-unread="true"
                          className={`absolute z-10 rounded-full border-2 border-background bg-primary ${
                            horizontal
                              ? attention
                                ? '-left-0.5 -top-0.5 size-2.5'
                                : '-right-0.5 -top-0.5 size-2.5'
                              : attention
                                ? '-bottom-1 -right-1 size-3'
                                : '-right-1 -top-1 size-3'
                          }`}
                        />
                      )}
                    </span>
                    <span className={`min-w-0 ${rows ? 'flex-1 text-left' : 'w-full text-center'}`}>
                      <span
                        className={`block truncate leading-4 ${horizontal ? 'text-micro tracking-[-0.01em]' : ''} ${attention || unread ? 'font-semibold text-foreground' : horizontal ? 'font-medium text-muted-foreground group-hover:text-foreground' : 'font-medium text-foreground/85 group-hover:text-foreground'}`}
                      >
                        {entry.task.title}
                      </span>
                      {attention && (
                        <span
                          className={
                            horizontal
                              ? `mt-0.5 block truncate text-micro font-semibold leading-3 ${attentionColor}`
                              : `mt-0.5 block text-micro font-medium leading-4 ${attentionColor}`
                          }
                        >
                          {uiText(attention)}
                        </span>
                      )}
                    </span>
                  </button>
                </ContextMenu.Trigger>
                <ContextMenu.Content className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-40 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
                  <ContextMenu.Item
                    disabled={disabled}
                    onSelect={() => onPin(entry)}
                    className={menuItemClass}
                  >
                    {uiText(entry.task.pinned ? 'Unpin Bot' : 'Pin Bot')}
                  </ContextMenu.Item>
                  {snapshot?.botWakeupControlsSupported &&
                    (wakeups.pausable.length > 0 || wakeups.resumable.length > 0) && (
                      <ContextMenu.Item
                        disabled={disabled}
                        onSelect={() =>
                          void actions.setWakeupsPaused(entry, wakeups.pausable.length > 0)
                        }
                        className={menuItemClass}
                      >
                        {uiText(wakeups.pausable.length > 0 ? 'Pause wakeups' : 'Resume wakeups')}
                      </ContextMenu.Item>
                    )}
                  {snapshot?.botDesktopSupported && entry.task.bot?.desktop && (
                    <ContextMenu.Item
                      disabled={disabled}
                      onSelect={() => {
                        requestBotComputer(entry.task.id)
                        onOpen(entry)
                      }}
                      className={menuItemClass}
                    >
                      {uiText('Open Bot computer')}
                    </ContextMenu.Item>
                  )}
                  <ContextMenu.Item
                    onSelect={() => host.navigate({ viewId: 'bots' })}
                    className={menuItemClass}
                  >
                    {uiText('Open Bot Fleet')}
                  </ContextMenu.Item>
                </ContextMenu.Content>
              </ContextMenu.Root>
            )
          })}
        <button
          type="button"
          aria-label={uiText('New Bot')}
          title={uiText('New Bot')}
          onClick={() => setCreating(true)}
          className={tileClass}
        >
          <span
            className={`flex ${horizontal ? 'size-9' : rows ? 'size-9' : 'size-12'} shrink-0 items-center justify-center rounded-full border border-dashed border-foreground/20 bg-foreground/[0.03] text-muted-foreground transition-colors group-hover:border-primary/60 group-hover:bg-primary/[0.06] group-hover:text-primary`}
          >
            <Plus size={horizontal ? 14 : 18} />
          </span>
          {!!entries.length && (
            <span
              className={`block w-full truncate text-center leading-4 text-muted-foreground group-hover:text-foreground ${horizontal ? 'text-micro' : ''}`}
            >
              {uiText('New Bot')}
            </span>
          )}
        </button>
      </div>
      {actions.error && (
        <p role="alert" className="px-3 text-micro text-destructive">
          {actions.error}
        </p>
      )}
    </section>
  )
  return (
    <>
      {entries.length || emptyMount === undefined
        ? strip
        : emptyMount && (
            <EmptyBotButton
              mount={emptyMount}
              sectionLabel={uiText('Bots')}
              buttonLabel={uiText('New Bot')}
              setCreating={setCreating}
            />
          )}
      {creating && <BotCreateDialog onClose={() => setCreating(false)} />}
    </>
  )
}

function EmptyBotButton({
  mount,
  sectionLabel,
  buttonLabel,
  setCreating,
}: {
  mount: HTMLElement
  sectionLabel: string
  buttonLabel: string
  setCreating: Dispatch<SetStateAction<boolean>>
}) {
  return createPortal(
    <section aria-label={sectionLabel}>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={buttonLabel}
        title={buttonLabel}
        className="size-[26px] text-muted-foreground"
        onClick={() => setCreating(true)}
      >
        <Bot className="size-4" aria-hidden="true" />
      </Button>
    </section>,
    mount,
  )
}
