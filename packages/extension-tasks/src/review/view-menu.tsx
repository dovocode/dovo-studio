import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  DropdownMenu,
  MenuCheckboxItem,
  MenuContent,
  MenuLabel,
  MenuSeparator,
} from '@dovo/studio-ui'

export type ViewOption = {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

/** How the diff looks. Every option turns off again in the same place. */
export function ViewMenu({
  options,
  fileOptions,
}: {
  options: readonly ViewOption[]
  /** Options that act on the open file only. */
  fileOptions: readonly ViewOption[]
}) {
  const uiText = useInterfaceText()
  const items = (list: readonly ViewOption[]): ReactNode =>
    list.map(({ label, checked, onChange }) => (
      <MenuCheckboxItem key={label} checked={checked} onCheckedChange={onChange}>
        {label}
      </MenuCheckboxItem>
    ))
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs text-ink-secondary hover:text-ink-primary"
        >
          {uiText('View')}
          <ChevronDown aria-hidden="true" className="size-3.5 text-ink-tertiary" />
        </Button>
      </DropdownMenu.Trigger>
      <MenuContent align="end" className="min-w-52">
        {items(options)}
        {fileOptions.length > 0 && (
          <>
            <MenuSeparator />
            <MenuLabel>{uiText('This file')}</MenuLabel>
            {items(fileOptions)}
          </>
        )}
      </MenuContent>
    </DropdownMenu.Root>
  )
}
