import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Popover } from '@dovo/studio-ui'
import {
  BotComputerBar,
  BotComputerLog,
  useBotComputer,
} from '@dovo/extension-runtime/bot-computer'
import { useSelectedWorkspace } from '../workspace-selector'

/** Start, stop and restart from the Bot header. Status is read only while this is open. */
export function BotComputerMenu({ botId }: { botId: string }) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(false)
  const supported = useSelectedWorkspace(
    (store) => store.snapshot?.botDesktopLifecycleSupported === true,
  )
  const computer = useBotComputer(botId, open)
  if (!supported) return null
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label={uiText('Bot computer controls')}
        >
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </Button>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 max-h-[var(--available-height)] w-80 max-w-[calc(100vw-24px)] space-y-2 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs"
      >
        <BotComputerBar computer={computer} />
        <BotComputerLog computer={computer} />
      </Popover.Content>
    </Popover.Root>
  )
}
