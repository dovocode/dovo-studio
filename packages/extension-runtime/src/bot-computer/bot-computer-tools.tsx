import { useState } from 'react'
import { ChevronDown, Download, RefreshCw, X } from 'lucide-react'
import { useConfirmation } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import {
  addUbuntuPackages,
  base64ToBytes,
  botComputerResolutions,
  formatBytes,
  MAX_UBUNTU_PACKAGES,
  resolutionLabel,
  samePackages,
} from './model'
import type { BotComputer } from './use-bot-computer'

const row = 'flex flex-wrap items-center justify-between gap-2 text-xs'

/** Resolution, image refresh and maintenance. Shown in Bot settings. */
export function BotComputerTools({ computer, title }: { computer: BotComputer; title: string }) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation()
  const [notice, setNotice] = useState('')
  const { status, busy, connected, phase } = computer
  if (!computer.supported) return null
  const blocked = !connected || !!busy || phase === 'building'
  const choose = async (resolution: string) => {
    const next = botComputerResolutions.find((entry) => entry === resolution)
    if (!next || next === status?.resolution) return
    const confirmed = await confirm({
      title: uiText('Change resolution to {value0}?', { value0: resolutionLabel(next) }),
      description: uiText(
        'The Bot computer restarts. Open apps close and unsaved work in them is lost. Files and the Chrome profile stay.',
      ),
      confirmLabel: uiText('Change and restart'),
    })
    if (confirmed) await computer.control('restart', { resolution: next })
  }
  const refreshImage = async () => {
    const confirmed = await confirm({
      title: uiText('Rebuild the desktop image?'),
      description: uiText(
        'Docker downloads current Ubuntu and Chrome packages, then the Bot computer restarts. This can take several minutes. Files and the Chrome profile stay.',
      ),
      confirmLabel: uiText('Rebuild image'),
    })
    if (confirmed) await computer.control('refresh-image')
  }
  const resetChrome = async () => {
    const confirmed = await confirm({
      title: uiText('Reset the Chrome profile of {value0}?', { value0: title }),
      description: uiText(
        'This signs the Bot out of every website and removes its cookies, history and extensions. Other files stay. You cannot undo this.',
      ),
      confirmLabel: uiText('Reset Chrome profile'),
      destructive: true,
    })
    if (confirmed && (await computer.control('reset-chrome')))
      setNotice(uiText('Chrome starts with a new profile next time.'))
  }
  const exportHome = () =>
    computer.run('export', async () => {
      setNotice('')
      const archive = await computer.client.exportHome()
      const url = URL.createObjectURL(
        new Blob([base64ToBytes(archive.dataBase64)], { type: 'application/gzip' }),
      )
      const link = document.createElement('a')
      link.href = url
      link.download = archive.filename
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice(
        uiText('Downloaded {value0} ({value1}).', {
          value0: archive.filename,
          value1: formatBytes(archive.sizeBytes),
        }),
      )
    })
  return (
    <div className="space-y-2 border-t border-border-hairline pt-2">
      <div className={row}>
        <span>{uiText('Resolution')}</span>
        <Select
          disabled={blocked}
          value={status?.resolution ?? ''}
          onValueChange={(value) => void choose(value)}
        >
          <SelectTrigger aria-label={uiText('Bot computer resolution')} className="w-36 shrink-0">
            <SelectValue placeholder={uiText('Loading…')} />
          </SelectTrigger>
          <SelectContent>
            {botComputerResolutions.map((resolution) => (
              <SelectItem key={resolution} value={resolution}>
                {resolutionLabel(resolution)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={row}>
        <span className="min-w-0 flex-1 text-muted-foreground">
          {uiText('Rebuild the image to get current Ubuntu and Chrome security updates.')}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={blocked}
          onClick={() => void refreshImage()}
        >
          <RefreshCw aria-hidden="true" className="size-3.5" />
          {uiText(busy === 'refresh-image' ? 'Rebuilding…' : 'Refresh desktop image')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {uiText('Bot files download as one archive of up to 32 MB.')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={blocked}
          onClick={() => void exportHome()}
        >
          <Download aria-hidden="true" className="size-3.5" />
          {uiText(busy === 'export' ? 'Preparing…' : 'Download Bot files (.tar.gz)')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="text-muted-foreground hover:text-destructive"
          disabled={blocked}
          onClick={() => void resetChrome()}
        >
          {uiText('Reset Chrome profile')}
        </Button>
      </div>
      {notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      )}
    </div>
  )
}

/** Ubuntu apps chosen in the Bot's App Center. Reading them starts a small container, so the
 * list loads when the person opens it. */
export function BotUbuntuApps({
  computer,
  enabled,
}: {
  computer: BotComputer
  /** App Center must be allowed for this Bot. */
  enabled: boolean
}) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation()
  const [saved, setSaved] = useState<readonly string[]>()
  const [draft, setDraft] = useState<readonly string[]>()
  const [entry, setEntry] = useState('')
  const [issue, setIssue] = useState('')
  const [notice, setNotice] = useState('')
  const { busy, connected, client, phase } = computer
  if (!computer.supported) return null
  const blocked = !connected || !!busy || phase === 'building'
  const selected = draft ?? saved ?? []
  const changed = !!saved && !samePackages(saved, selected)
  const load = () =>
    computer.run('load-apps', async () => {
      const result = await client.apps('list')
      setSaved(result.selectedApps)
    })
  const add = () => {
    const next = addUbuntuPackages(selected, entry)
    if (!next.ok) return setIssue(uiText(next.reason))
    setDraft(next.packages)
    setEntry('')
    setIssue('')
  }
  const apply = async () => {
    const clearing = selected.length === 0
    const confirmed = await confirm({
      title: uiText(clearing ? 'Clear all Ubuntu apps?' : 'Apply Ubuntu app changes?'),
      description: uiText(
        'The viewer disconnects, the desktop image builds with these apps and the Bot computer restarts. No Bot turn runs. Save open work first.',
      ),
      details: selected.length ? selected.join(', ') : undefined,
      confirmLabel: uiText(clearing ? 'Clear and restart' : 'Apply and restart'),
    })
    if (!confirmed) return
    setNotice('')
    const result = await computer.run('apply-apps', () =>
      clearing ? client.apps('clear') : client.apps('apply', selected),
    )
    if (!result) return
    setSaved(clearing ? [] : selected)
    setDraft(undefined)
    setNotice(uiText('Ubuntu apps saved.'))
    await computer.reload()
  }
  return (
    <details
      className="studio-disclosure border-t border-border-hairline pt-2"
      onToggle={(event) => {
        if (event.currentTarget.open && !saved && !busy && enabled) void load()
      }}
    >
      <summary className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDown aria-hidden="true" />
        <span>
          {uiText('Selected Ubuntu apps')}
          {saved ? ` (${selected.length} / ${MAX_UBUNTU_PACKAGES})` : ''}
        </span>
      </summary>
      <div className="space-y-2">
        {!enabled ? (
          <p className="text-xs text-muted-foreground">
            {uiText('Turn on App Center under App presets to choose Ubuntu apps.')}
          </p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {uiText('Apps chosen here or in App Center on the Bot computer.')}
            </p>
            {!saved && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={blocked}
                onClick={() => void load()}
              >
                {uiText(busy === 'load-apps' ? 'Reading apps…' : 'Read selected apps')}
              </Button>
            )}
            {saved && (
              <>
                <ul aria-label={uiText('Selected Ubuntu apps')} className="flex flex-wrap gap-1.5">
                  {selected.map((name) => (
                    <li
                      key={name}
                      className="inline-flex items-center gap-1 rounded-full bg-secondary py-0.5 pl-2 pr-1 text-micro text-secondary-foreground"
                    >
                      {name}
                      <button
                        type="button"
                        aria-label={uiText('Remove {value0}', { value0: name })}
                        disabled={blocked}
                        className="rounded-full p-0.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                        onClick={() => setDraft(selected.filter((entry) => entry !== name))}
                      >
                        <X aria-hidden="true" className="size-3" />
                      </button>
                    </li>
                  ))}
                  {!selected.length && (
                    <li className="text-xs text-muted-foreground">{uiText('No apps selected.')}</li>
                  )}
                </ul>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={uiText('Ubuntu package name')}
                    placeholder={uiText('Package name, such as gimp')}
                    value={entry}
                    className="h-8 min-w-40 flex-1 text-xs"
                    onChange={(event) => {
                      setEntry(event.target.value)
                      setIssue('')
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                      // The surrounding settings form must not save on this Enter.
                      event.preventDefault()
                      add()
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!entry.trim()}
                    onClick={add}
                  >
                    {uiText('Add')}
                  </Button>
                  {selected.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={blocked}
                      onClick={() => setDraft([])}
                    >
                      {uiText('Remove all')}
                    </Button>
                  )}
                </div>
                {issue && (
                  <p role="alert" className="text-xs text-destructive">
                    {issue}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={blocked || (!changed && !selected.length)}
                    onClick={() => void apply()}
                  >
                    {uiText(busy === 'apply-apps' ? 'Applying…' : 'Apply Ubuntu app changes')}
                  </Button>
                  {changed && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!!busy}
                      onClick={() => setDraft(undefined)}
                    >
                      {uiText('Undo changes')}
                    </Button>
                  )}
                </div>
              </>
            )}
            {notice && (
              <p role="status" className="text-xs text-muted-foreground">
                {notice}
              </p>
            )}
          </>
        )}
      </div>
    </details>
  )
}
