import { useState } from 'react'
import { Schema } from 'effect'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  formatSpendUsd,
  runtimeComputerName,
  unattendedSpendLimitInput,
  type RuntimeProfile,
} from '@dovo/protocol'
import { Button, Input } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'
import { SPEND_LIMIT_PRESETS } from './settings-refinements'

const saved = Schema.Struct({ unattendedSpendLimitUsd: Schema.NullOr(Schema.Number) })

type SpendLimitHost = {
  profile: RuntimeProfile
  connected: boolean
  hasSnapshot: boolean
  name: string
  reported: number | null
  supported: boolean
  scopedSupported: boolean
}

/** Settings → Usage & limits → Limits: the computer-wide limit on unattended spend. */
export function UsageSpendLimit({ computer }: { computer: string }) {
  const uiText = useInterfaceText()

  const hosts = useSelectedWorkspace(
    (store) =>
      store.runtimes
        .filter((entry) => computer === 'all' || entry.profile.id === computer)
        .map((entry): SpendLimitHost => ({
          profile: entry.profile,
          connected: entry.connected,
          hasSnapshot: !!entry.snapshot,
          name: runtimeComputerName(entry),
          reported: entry.snapshot?.unattendedSpendLimitUsd ?? null,
          supported: !!entry.snapshot?.unattendedSpendLimitSupported,
          scopedSupported: !!entry.snapshot?.scopedSpendLimitsSupported,
        })),
    (a, b) =>
      a.length === b.length &&
      a.every(
        (item, index) =>
          item.profile === b[index]!.profile &&
          item.connected === b[index]!.connected &&
          item.hasSnapshot === b[index]!.hasSnapshot &&
          item.name === b[index]!.name &&
          item.reported === b[index]!.reported &&
          item.supported === b[index]!.supported &&
          item.scopedSupported === b[index]!.scopedSupported,
      ),
  )
  if (!hosts.length) return null
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4 text-xs">
      <div>
        <h2 className="text-sm font-medium">
          <InterfaceText>{uiText('Unattended spend limit')}</InterfaceText>
        </h2>
        <p className="mt-1 leading-5 text-muted-foreground">
          <InterfaceText>
            {uiText(
              'Holds new work that runs without your message once its estimated cost reaches the limit. This covers Bot follow-ups, Bot routine steps, scheduled messages and child agents. Each thread or Bot counts with its child agents. A routine without a Bot starts a new count on each run. Set its own limits in Monitoring and limits. Your next message or Continue resets the count. Turns without a price also hold work. A running turn always finishes.',
            )}
          </InterfaceText>
        </p>
      </div>
      {hosts.map((entry) => (
        <SpendLimitRow key={entry.profile.id} entry={entry} />
      ))}
      {hosts.some((entry) => entry.hasSnapshot && entry.supported && !entry.scopedSupported) && (
        <p className="text-micro text-muted-foreground">
          {uiText(
            'Update Dovo on older computers to configure per-project and per-bot spend limits.',
          )}
        </p>
      )}
    </section>
  )
}

function SpendLimitRow({ entry }: { entry: SpendLimitHost }) {
  const uiText = useInterfaceText()
  const { readRuntime, refreshRuntime } = useSelectedWorkspace((store) => ({
    readRuntime: store.readRuntime,
    refreshRuntime: store.refreshRuntime,
  }))
  const reported = entry.reported
  // A saved value shows at once; a newer snapshot from any client replaces it.
  const [local, setLocal] = useState<{ value: number | null; reported: number | null }>()
  const current = local && local.reported === reported ? local.value : reported
  // The field follows the reported limit until the user types, so a late snapshot or a change
  // from another device never leaves a blank or stale value to save.
  const [edited, setEdited] = useState<string>()
  const text = edited ?? current?.toString() ?? ''
  const [busy, setBusy] = useState(false)
  const [confirmTurnOff, setConfirmTurnOff] = useState(false)
  const [message, setMessage] = useState('')
  const name = entry.name
  if (entry.hasSnapshot && !entry.supported)
    return (
      <p className="text-muted-foreground">
        {uiText('{value0}: update Dovo on this computer to set a spend limit.', { value0: name })}
      </p>
    )
  const save = async (value: number | null) => {
    setBusy(true)
    setConfirmTurnOff(false)
    setMessage('')
    try {
      const result = await readRuntime(
        entry.profile,
        '/api/runtime/preferences/save',
        { unattendedSpendLimitUsd: value },
        saved,
        'POST',
      )
      setEdited(undefined)
      setLocal({ value: result.unattendedSpendLimitUsd, reported })
      setMessage(
        result.unattendedSpendLimitUsd === null
          ? uiText('Limit turned off.')
          : uiText('Limit saved.'),
      )
      void refreshRuntime(entry.profile)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const submit = () => {
    const value = unattendedSpendLimitInput(text)
    if (value === undefined) setMessage(uiText('Enter an amount in USD above 0 and up to 10,000.'))
    else void save(value)
  }
  const disabled = busy || !entry.connected || !entry.hasSnapshot
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{name}</span>
        <span className="text-muted-foreground">
          {current === null
            ? uiText('Off')
            : uiText('{value0} per thread family', { value0: formatSpendUsd(current) })}
          {entry.connected ? '' : ` · ${uiText('Offline')}`}
        </span>
      </div>
      <form
        noValidate
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <Input
          aria-label={uiText('Limit in USD for {value0}', { value0: name })}
          className="w-32"
          disabled={disabled}
          type="number"
          min="0.01"
          max="10000"
          step="any"
          inputMode="decimal"
          placeholder={uiText('Off')}
          value={text}
          onChange={(event) => setEdited(event.target.value)}
        />
        <Button type="submit" disabled={disabled}>
          {busy ? uiText('Saving…') : uiText('Save limit')}
        </Button>
        {confirmTurnOff ? (
          <div className="flex flex-wrap items-center gap-1.5 rounded-[var(--radius-control)] border border-destructive/40 bg-destructive/10 px-2 py-1">
            <span className="text-micro text-foreground">Remove unattended cap?</span>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="h-6 px-2 text-micro"
              disabled={disabled}
              onClick={() => void save(null)}
            >
              Confirm turn off
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-micro"
              disabled={busy}
              onClick={() => setConfirmTurnOff(false)}
            >
              {uiText('Cancel')}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || current === null}
            onClick={() => setConfirmTurnOff(true)}
          >
            {uiText('Turn off')}
          </Button>
        )}
      </form>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-micro text-muted-foreground">Quick presets:</span>
        {SPEND_LIMIT_PRESETS.map((amount) => (
          <Button
            key={amount}
            type="button"
            size="sm"
            variant={current === amount ? 'secondary' : 'outline'}
            className="h-6 px-2 text-micro"
            disabled={disabled}
            onClick={() => {
              setEdited(String(amount))
              void save(amount)
            }}
          >
            ${amount}
          </Button>
        ))}
      </div>
      {!!message && <p role="status">{message}</p>}
    </div>
  )
}
