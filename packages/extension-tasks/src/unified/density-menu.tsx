import { Check, Rows3 } from 'lucide-react'
import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, DropdownMenu } from '@dovo/studio-ui'

const DENSITIES = [
  { id: 'minimal', label: 'Minimal' },
  { id: 'compact', label: 'Compact' },
  { id: 'comfortable', label: 'Comfortable' },
] as const

export function DensityMenu({ label }: { label: string }) {
  const uiText = useInterfaceText()
  const preferences = useAppPreferences()
  const density = preferences.threadDensity ?? 'compact'
  const activeLabel = uiText(DENSITIES.find((item) => item.id === density)?.label ?? 'Compact')

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={label}
          title={`${label}: ${activeLabel}`}
        >
          <Rows3 size={14} aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-50 min-w-36 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {DENSITIES.map((item) => {
            const selected = density === item.id
            return (
              <DropdownMenu.Item
                key={item.id}
                onSelect={() => updateAppPreferences({ threadDensity: item.id })}
                className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-xs outline-none data-[highlighted]:bg-accent"
              >
                <span className="flex size-3.5 items-center justify-center">
                  {selected && <Check size={12} aria-hidden="true" />}
                </span>
                <span>{uiText(item.label)}</span>
              </DropdownMenu.Item>
            )
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
