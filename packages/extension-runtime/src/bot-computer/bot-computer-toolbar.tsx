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
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <BotComputerBar computer={computer} />
        {computer.supported && appCenter && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!connected || !!busy || phase === 'building'}
            onClick={() => void applyApps()}
          >
            {uiText(busy === 'apply-apps' ? 'Applying…' : 'Apply Ubuntu app changes')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant={hiDpi ? 'secondary' : 'outline'}
          aria-pressed={hiDpi}
          title={uiText('Show one Bot pixel per screen pixel. Scroll to see the rest.')}
          onClick={() => onHiDpi(!hiDpi)}
        >
          {uiText('HiDPI')}
        </Button>
      </div>
      <BotComputerTray computer={computer} />
      <BotComputerLog computer={computer} />
    </div>
  )
}
