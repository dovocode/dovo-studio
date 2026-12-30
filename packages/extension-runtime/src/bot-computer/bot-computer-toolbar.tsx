import { useConfirmation } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { BotComputerBar, BotComputerLog } from './bot-computer-bar'
import { BotComputerTray } from './bot-computer-tray'
import { useBotComputer } from './use-bot-computer'
import { useSelectedWorkspace } from '../workspace-selector'

/** State, transfers and Ubuntu apps above the Bot screen. */
export function BotComputerToolbar({
  botId,
  hiDpi,
  onHiDpi,
}: {
  botId: string
  hiDpi: boolean
  onHiDpi: (hiDpi: boolean) => void
}) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation()
  const { desktop, appCenter } = useSelectedWorkspace((store) => {
    const bot = store.workspace?.tasks.find((task) => task.id === botId)?.bot
    return {
      desktop: bot?.desktop === true,
      appCenter: !!bot?.desktopApps?.center && store.snapshot?.botDesktopAppsSupported === true,
    }
  })
  const computer = useBotComputer(botId, desktop)
  if (!desktop) return null
  const { busy, connected, phase } = computer
  const applyApps = async () => {
    const confirmed = await confirm({
      title: uiText('Apply Ubuntu app changes?'),
      description: uiText(
        'The viewer disconnects, the desktop image builds with these apps and the Bot computer restarts. No Bot turn runs. Save open work first.',
      ),
      confirmLabel: uiText('Apply and restart'),
    })
    if (!confirmed) return
    await computer.run('apply-apps', () => computer.client.apps('apply'))
    await computer.reload()
  }
  const hiDpiButton = (
    <Button
      type="button"
      size="xs"
      variant={hiDpi ? 'subtle' : 'ghost'}
      aria-pressed={hiDpi}
      title={uiText('Show one Bot pixel per screen pixel. Scroll to see the rest.')}
      onClick={() => onHiDpi(!hiDpi)}
    >
      {uiText('HiDPI')}
    </Button>
  )
  return (
    <div className="space-y-1.5">
      <div className="flex h-7.5 min-w-0 items-center justify-between gap-2 overflow-x-auto rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-2.5 text-xs">
        {computer.supported ? (
          <BotComputerBar
            computer={computer}
            trailing={
              <>
                {appCenter && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={!connected || !!busy || phase === 'building'}
                    onClick={() => void applyApps()}
                  >
                    {uiText(busy === 'apply-apps' ? 'Applying…' : 'Apply Ubuntu app changes')}
                  </Button>
                )}
                <BotComputerTray computer={computer} />
                {hiDpiButton}
              </>
            }
          />
        ) : (
          <div className="ml-auto flex items-center">{hiDpiButton}</div>
        )}
      </div>
      <BotComputerLog computer={computer} />
    </div>
  )
}
