import { useId, useState } from 'react'
import { X } from 'lucide-react'
import type { EgressPolicy } from '@dovo/protocol'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import {
  readEgressOverview,
  saveEgressPolicy,
  type EgressOverviewData,
  type EgressScope,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Badge, Button, Input, SegmentedControl, Toggle } from '@dovo/studio-ui'
import { ReadStatus } from '../review/tools/read-status'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  allowDomain,
  domainLimit,
  domainRule,
  latestByHost,
  mayBeUnsaved,
  savedRules,
  type SavedRules,
} from './bot-egress-model'

type Rules = Pick<EgressPolicy, 'mode' | 'allowedDomains' | 'blockedDomains' | 'allowLocalNetwork'>
type ChangeRules = (update: (policy: EgressPolicy) => Partial<Rules>) => void

/** Network rules for one Bot computer. Older computers keep the settings page without them. */
export function BotEgressSection(props: { botId: string; disabled: boolean }) {
  const uiText = useInterfaceText()
  const { snapshot } = useSelectedWorkspace((store) => ({ snapshot: store.snapshot }))
  if (!fleetFeatureAccess(snapshot, 'egress-proxy', uiText).available) return null
  return <BotNetworkRules {...props} />
}

function BotNetworkRules({ botId, disabled }: { botId: string; disabled: boolean }) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<SavedRules>()
  const scope: EgressScope = { scopeKind: 'bot', scopeId: botId }
  const overview = useFleetRead(
    'egress-proxy',
    botId,
    (current) => readEgressOverview(current, scope),
    { revision: String(client.snapshot?.pendingDecisionCount) },
  )

  const change: ChangeRules = async (update) => {
    setBusy(true)
    setError('')
    try {
      // A Decision deck approval can add a domain after this page loaded.
      const current = await readEgressOverview(client, scope)
      if (current.status === 'unavailable') throw new Error(current.message)
      const { policy, audit } = current.data
      const result = await saveEgressPolicy(client, { ...policy, ...update(policy), ...scope })
      if (result.status === 'unavailable') throw new Error(result.message)
      setSaved((previous) => savedRules({ previous, policy, audit, snapshot: client.snapshot }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
      overview.reload()
    }
  }
  return (
    <section
      aria-label={uiText('Network rules')}
      className="grid gap-3 rounded-lg border border-border bg-muted/15 p-3 text-xs"
    >
      <div>
        <h2 className="font-medium text-foreground">{uiText('Network rules')}</h2>
        <p className="text-muted-foreground">
          {uiText('Choose which sites this Bot computer can reach. Changes save immediately.')}
        </p>
      </div>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      <ReadStatus state={overview}>
        {(data) => (
          <BotEgressRules
            data={data}
            saved={saved}
            disabled={disabled || busy || !client.connected}
            onChange={change}
          />
        )}
      </ReadStatus>
    </section>
  )
}

export function BotEgressRules({
  data: { policy, audit },
  saved,
  disabled,
  onChange,
}: {
  data: EgressOverviewData
  saved?: SavedRules
  disabled: boolean
  onChange: ChangeRules
}) {
  const uiText = useInterfaceText()
  const requests = latestByHost(audit).slice(0, 8)
  const modeText = {
    off: uiText('Every site connects, except blocked domains.'),
    allowlisted: uiText(
      'Only allowed domains connect. A new domain appears below, and you can allow it there.',
    ),
    strict: policy.allowedDomains.length
      ? uiText('Allowed domains still connect. Remove them to go fully offline.')
      : uiText('No internet site connects.'),
  } satisfies Record<EgressPolicy['mode'], string>
  return (
    <>
      <div className="grid gap-1.5">
        <SegmentedControl
          label={uiText('Network access')}
          size="sm"
          className="max-w-full justify-self-start overflow-x-auto"
          value={policy.mode}
          onValueChange={(mode) => {
            if (mode !== policy.mode) onChange(() => ({ mode }))
          }}
          options={[
            { value: 'off', label: uiText('Allow all'), disabled },
            { value: 'allowlisted', label: uiText('Allowlisted domains'), disabled },
            { value: 'strict', label: uiText('Strict allowlist'), disabled },
          ]}
        />
        <p className="text-muted-foreground">{modeText[policy.mode]}</p>
      </div>
      {saved ? (
        <p role="status" className="text-muted-foreground">
          {saved === 'applied'
            ? uiText('Rules saved and applied.')
            : uiText('Rules saved. Restart the Bot computer if it is running.')}
        </p>
      ) : (
        mayBeUnsaved(policy, audit) && (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span className="min-w-0 flex-1 basis-56">
              {uiText('Network rules apply after you save them for the first time.')}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => onChange(() => ({}))}
            >
              {uiText('Save these rules')}
            </Button>
          </div>
        )
      )}
      <div className="flex items-center justify-between gap-3">
        <span>{uiText('Allow local LAN & VPN')}</span>
        <Toggle
          label={uiText('Allow local LAN & VPN')}
          checked={policy.allowLocalNetwork}
          disabled={disabled}
          onChange={(allowLocalNetwork) => onChange(() => ({ allowLocalNetwork }))}
        />
      </div>
      <DomainList
        title={uiText('Allowed domains')}
        domains={policy.allowedDomains}
        disabled={disabled}
        onChange={(update) =>
          onChange((current) => ({ allowedDomains: update(current.allowedDomains) }))
        }
      />
      <DomainList
        title={uiText('Blocked domains')}
        domains={policy.blockedDomains}
        disabled={disabled}
        onChange={(update) =>
          onChange((current) => ({ blockedDomains: update(current.blockedDomains) }))
        }
      />
      {requests.length > 0 && (
        <div className="grid gap-1.5">
          <h3 className="font-medium">{uiText('Recent requests')}</h3>
          <ul className="grid gap-1.5">
            {requests.map((entry) => {
              const next = allowDomain(policy, entry.host)
              return (
                <li key={entry.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 break-all font-mono">{entry.host}</span>
                  <Badge variant={entry.decision === 'allowed' ? 'success' : 'danger'}>
                    {entry.decision === 'allowed' ? uiText('Allowed') : uiText('Blocked')}
                  </Badge>
                  {next.kind === 'blocked-by' && (
                    <span className="text-muted-foreground">
                      {uiText('Blocked by {rule}. Remove that rule first.', { rule: next.rule })}
                    </span>
                  )}
                  {next.kind === 'change' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled || next.allowedDomains.length > domainLimit}
                      onClick={() =>
                        onChange((current) => {
                          const change = allowDomain(current, entry.host)
                          if (change.kind !== 'change') return {}
                          const { allowedDomains, blockedDomains } = change
                          return { allowedDomains, blockedDomains }
                        })
                      }
                    >
                      {uiText('Allow domain')}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </>
  )
}

function DomainList({
  title,
  domains,
  disabled,
  onChange,
}: {
  title: string
  domains: readonly string[]
  disabled: boolean
  onChange: (update: (domains: readonly string[]) => string[]) => void
}) {
  const uiText = useInterfaceText()
  const id = useId()
  const [draft, setDraft] = useState('')
  const rule = domainRule(draft)
  const full = domains.length >= domainLimit
  return (
    <form
      className="grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        if (disabled || !rule || full) return
        onChange((current) => [...new Set([...current, rule])])
        setDraft('')
      }}
    >
      <label htmlFor={id} className="font-medium">
        {title}
      </label>
      {domains.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {domains.map((domain) => (
            <li
              key={domain}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border pl-2.5 font-mono"
            >
              <span className="min-w-0 break-all">{domain}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6 rounded-full"
                aria-label={uiText('Remove {domain}', { domain })}
                disabled={disabled}
                onClick={() =>
                  onChange((current) => current.filter((candidate) => candidate !== domain))
                }
              >
                <X aria-hidden="true" size={12} />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          id={id}
          className="h-8 min-w-0 flex-1 text-xs"
          placeholder="example.com"
          autoCapitalize="none"
          spellCheck={false}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={disabled || !rule || full}>
          {uiText('Add')}
        </Button>
      </div>
      {full ? (
        <p className="text-muted-foreground">
          {uiText('Use at most {value0} hosts.', { value0: domainLimit })}
        </p>
      ) : (
        draft.trim() &&
        !rule && (
          <p className="text-destructive">
            {uiText('Enter a domain, such as example.com or *.example.com.')}
          </p>
        )
      )}
    </form>
  )
}
