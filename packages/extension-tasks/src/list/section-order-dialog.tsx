import { ArrowDown, ArrowUp, ArrowUpDown, LockKeyhole } from 'lucide-react'
import { useState } from 'react'
import { defaultThreadSectionOrder, moveThreadSection, threadSections } from '@dovo/protocol'
import { updateAppPreferences, useAppPreferences, useStudioHost } from '@dovo/studio-core'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'

export function SectionOrderDialog({
  menuItem = false,
  onOpen,
}: {
  menuItem?: boolean
  onOpen?: () => void
} = {}) {
  const [open, setOpen] = useState(false)
  const preferences = useAppPreferences()
  const host = useStudioHost()
  const order = [
    'pinned' as const,
    ...(preferences.threadSectionOrder ?? defaultThreadSectionOrder).filter(
      (id) => id !== 'pinned',
    ),
  ]
  const isDefaultOrder = order.every((id, index) => id === defaultThreadSectionOrder[index])
  const openDialog = () => {
    onOpen?.()
    setOpen(true)
  }
  return (
    <>
      {menuItem ? (
        <button
          type="button"
          aria-label="Organize sections"
          className="flex h-8 w-full cursor-default select-none items-center gap-2 rounded-[var(--radius-inner)] px-2.5 text-left text-xs text-ink-primary outline-none transition-colors duration-[var(--motion-instant)] hover:bg-control-active/65 focus-visible:bg-control-active/65"
          onClick={openDialog}
        >
          <ArrowUpDown size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Organize sections</span>
        </button>
      ) : (
        <Button
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          aria-label="Organize sections"
          title="Organize sections"
          onClick={openDialog}
        >
          <ArrowUpDown size={15} />
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] max-w-sm flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Organize sections</DialogTitle>
          <DialogDescription className="shrink-0">
            Pinned stays first. Needs input appears automatically below it and cannot be moved.
            Reorder the other categories. Empty sections stay hidden. Project and ungrouped threads
            use Open’s position.
          </DialogDescription>
          <ol
            className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain pr-1"
            aria-label="Thread section order"
          >
            {order.map((id, index) => (
              <li key={id} className="flex items-center gap-2 rounded-md border px-3 py-1">
                <span className="flex-1 text-sm">
                  {threadSections.find((section) => section.id === id)?.name}
                </span>
                {id === 'pinned' ? (
                  <span className="flex h-8 items-center gap-1.5 text-xs text-muted-foreground">
                    <LockKeyhole size={13} aria-hidden="true" />
                    Fixed first
                  </span>
                ) : (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      aria-label={`Move ${id === 'active' ? 'open' : id} up`}
                      disabled={index <= 1}
                      onClick={() =>
                        updateAppPreferences({
                          threadSectionOrder: moveThreadSection(order, id, -1),
                        })
                      }
                    >
                      <ArrowUp size={14} />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      aria-label={`Move ${id === 'active' ? 'open' : id} down`}
                      disabled={index === order.length - 1}
                      onClick={() =>
                        updateAppPreferences({
                          threadSectionOrder: moveThreadSection(order, id, 1),
                        })
                      }
                    >
                      <ArrowDown size={14} />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ol>
          <div className="flex shrink-0 flex-col gap-2">
            <Button
              variant="outline"
              disabled={isDefaultOrder}
              onClick={() =>
                updateAppPreferences({ threadSectionOrder: [...defaultThreadSectionOrder] })
              }
            >
              Reset section order
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false)
                host.navigate({ viewId: 'task-list-settings' })
              }}
            >
              Grouping and sorting…
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
