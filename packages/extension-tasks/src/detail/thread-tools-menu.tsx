import { useState, type ReactNode } from 'react'
import { PanelRightClose, PanelRightOpen, PanelsTopLeft } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, IconButton, Popover, cn } from '@dovo/studio-ui'
import { CompletionWatches } from './completion-watches'
import {
  hasActiveThreadState,
  threadToolActions,
  type ConversationActions,
  type ThreadToolAction,
} from './thread-workspace-actions'

export const threadToolItemClass = 'studio-tool-row h-8 w-full justify-start gap-2 px-2 text-xs'

export function ThreadToolsPopover({
  label,
  active,
  attention,
  open,
  onOpenChange,
  children,
}: {
  label: string
  /** Marks the button while a tool, a watch or side-by-side view is on. */
  active: boolean
  /** What a side chat waits for, such as an approval. */
  attention?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <IconButton
          label={label}
          className="relative size-7 shrink-0"
          title={label}
          aria-description={attention}
        >
          <PanelsTopLeft size={15} aria-hidden="true" />
          {(active || attention) && (
            <span
              data-thread-tools-active={active || undefined}
              data-thread-tools-attention={attention ? true : undefined}
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute right-1 top-1 size-1.5 rounded-full',
                attention ? 'bg-status-warning' : 'bg-primary',
              )}
            />
          )}
        </IconButton>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 max-h-[var(--available-height)] w-56 overflow-auto overscroll-contain rounded-xl border bg-popover p-1"
      >
        {children}
      </Popover.Content>
    </Popover.Root>
  )
}

/** The first row of the tools menu. It teaches the shortcut that does the same. */
export function ToolsPaneToggle({
  expanded,
  shortcut,
  onToggle,
}: {
  expanded: boolean
  shortcut?: string
  onToggle: () => void
}) {
  const label = expanded ? 'Hide tools pane' : 'Show tools pane'
  const Icon = expanded ? PanelRightClose : PanelRightOpen
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      className={threadToolItemClass}
      onClick={onToggle}
    >
      <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {shortcut && (
        <span aria-hidden="true" className="shrink-0 text-micro text-muted-foreground">
          {shortcut}
        </span>
      )}
    </Button>
  )
}

export function ThreadToolsSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-col gap-0.5 border-t border-border/70 pt-1 first:border-t-0 first:pt-0"
    >
      <span
        aria-hidden="true"
        className="px-2 pb-0.5 pt-1 text-micro font-medium text-muted-foreground"
      >
        {label}
      </span>
      {children}
    </div>
  )
}

export function ThreadToolActionItems({
  actions,
  onRun,
}: {
  actions: readonly ThreadToolAction[]
  onRun: () => void
}) {
  return actions.map(({ id, label, Icon, pressed, run }) => (
    <Button
      key={id}
      variant="ghost"
      size="icon"
      aria-pressed={pressed}
      className={cn(threadToolItemClass, pressed && 'is-active')}
      onClick={() => {
        onRun()
        run()
      }}
    >
      <Icon size={18} strokeWidth={1.7} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </Button>
  ))
}

/** Tools for a conversation that shows no thread header, such as the side-by-side pane. */
export function ConversationToolsMenu({
  title,
  actions,
}: {
  title: string
  actions: ConversationActions | null
}) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(false)
  if (!actions) return null
  const tools = threadToolActions(actions, uiText)
  if (!tools.length && !actions.activeWatches.length) return null
  const sections = [
    { label: uiText('Workspace'), tools: tools.filter(({ group }) => group === 'workspace') },
    { label: uiText('Review & checks'), tools: tools.filter(({ group }) => group === 'review') },
  ].filter((section) => section.tools.length > 0)
  return (
    <ThreadToolsPopover
      label={uiText('Tools for {value0}', { value0: title })}
      active={hasActiveThreadState(actions)}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="flex flex-col gap-1">
        {sections.map((section) => (
          <ThreadToolsSection key={section.label} label={section.label}>
            <ThreadToolActionItems actions={section.tools} onRun={() => setOpen(false)} />
          </ThreadToolsSection>
        ))}
        <CompletionWatches
          watches={actions.activeWatches}
          onCancel={actions.onCancelWatch}
          className="border-t border-border/70 px-2 pt-1.5 first:border-t-0"
        />
      </div>
    </ThreadToolsPopover>
  )
}
