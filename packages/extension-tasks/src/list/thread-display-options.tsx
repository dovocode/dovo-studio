import { useState, type ReactNode } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import type { SectionFilterSuggestions, ThreadSectionFilterField } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { IconButton, Popover } from '@dovo/studio-ui'
import { WorkspaceRowLayoutSettings } from '@dovo/studio-ui/workspace-row-layout'
import { DensitySegmented } from '../unified/density-menu'
import { SectionOrderDialog } from './section-order-dialog'

export function ThreadDisplayOptions({
  sectionsTrigger,
  threadSuggestions,
}: {
  sectionsTrigger?: (closeMenu: () => void) => ReactNode
  threadSuggestions?: SectionFilterSuggestions<ThreadSectionFilterField>
} = {}) {
  const uiText = useInterfaceText()
  const [viewOptionsOpen, setViewOptionsOpen] = useState(false)
  const closeMenu = () => setViewOptionsOpen(false)
  return (
    <Popover.Root open={viewOptionsOpen} onOpenChange={setViewOptionsOpen}>
      <Popover.Trigger asChild>
        <IconButton label={uiText('Display options')} className="size-7.5">
          <SlidersHorizontal size={14} />
        </IconButton>
      </Popover.Trigger>
      <Popover.Content
        keepMounted
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-[var(--z-popover)] max-h-[var(--available-height)] w-64 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] p-1.5 text-ink-primary shadow-[var(--skin-shadow-elevation-4)] outline-none"
      >
        <DensitySegmented label={uiText('Thread density')} />
        <div className="my-1.5 border-t border-border-hairline" />
        <div className="grid gap-0.5">
          {sectionsTrigger ? (
            sectionsTrigger(closeMenu)
          ) : (
            <SectionOrderDialog menuItem onOpen={closeMenu} suggestions={threadSuggestions} />
          )}
          <WorkspaceRowLayoutSettings
            initialKind="thread"
            trigger="menu-item"
            onTriggerClick={closeMenu}
          />
        </div>
      </Popover.Content>
    </Popover.Root>
  )
}
