import { useId, useState } from 'react'
import { Copy, X } from 'lucide-react'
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
import { Badge, Button, Input, SegmentedControl, Textarea, Toggle } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { ReadStatus } from '../review/tools/read-status'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  allowDomain,
  domainLimit,
  domainRule,
  evaluateEgressDryRun,
  latestByHost,
  mayBeUnsaved,
  savedRules,
  type SavedRules,
} from './bot-egress-model'
import {
  EGRESS_DOMAIN_PRESETS,
  mergeDomainListWithLimit,
  parseBulkDomainRules,
  wildcardParentDomain,
} from './bot-refinements'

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
  const [dryRunInput, setDryRunInput] = useState('')
  const [auditQuery, setAuditQuery] = useState('')
  const [auditDecisionFilter, setAuditDecisionFilter] = useState<'all' | 'allowed' | 'blocked'>(
    'all',
  )
  const [showAllAudit, setShowAllAudit] = useState(false)
  const dryRun = dryRunInput.trim() ? evaluateEgressDryRun(policy, dryRunInput) : undefined
  const uniqueAudit = latestByHost(audit)
  const filteredAudit = uniqueAudit.filter((entry) => {
    if (auditDecisionFilter !== 'all' && entry.decision !== auditDecisionFilter) return false
    const needle = auditQuery.trim().toLowerCase()
    if (!needle) return true
    return entry.host.toLowerCase().includes(needle)
  })
  const requests = showAllAudit ? filteredAudit.slice(0, 50) : filteredAudit.slice(0, 8)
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
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-micro text-muted-foreground">{uiText('Add preset')}:</span>
          {EGRESS_DOMAIN_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled || policy.allowedDomains.length >= domainLimit}
              onClick={() =>
                onChange((current) => ({
                  allowedDomains: mergeDomainListWithLimit(
                    current.allowedDomains,
                    preset.domains,
                    domainLimit,
                  ),
                }))
              }
            >
              + {preset.label}
            </Button>
          ))}
        </div>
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
      <div className="grid gap-1.5 border-t border-border/60 pt-2.5">
        <label htmlFor="egress-dry-run" className="font-medium">
          {uiText('Test URL or host against current rules')}
        </label>
        <Input
          id="egress-dry-run"
          className="h-8 text-xs font-mono"
          placeholder="https://api.github.com/repos"
          autoCapitalize="none"
          spellCheck={false}
          value={dryRunInput}
          onChange={(event) => setDryRunInput(event.target.value)}
        />
        {dryRun && (
          <div role="status" className="flex flex-wrap items-center gap-2 text-xs">
            {dryRun.valid ? (
              <>
                <Badge variant={dryRun.decision === 'allowed' ? 'success' : 'danger'}>
                  {dryRun.decision === 'allowed' ? uiText('Allowed') : uiText('Blocked')}
                </Badge>
                <span className="font-mono text-foreground">{dryRun.host}</span>
                {dryRun.matchedRule && (
                  <span className="text-muted-foreground">
                    rule: <code>{dryRun.matchedRule}</code>
                  </span>
                )}
                <span className="text-muted-foreground">{dryRun.reason}</span>
              </>
            ) : (
              <span className="text-muted-foreground">{dryRun.reason}</span>
            )}
          </div>
        )}
      </div>
      {uniqueAudit.length > 0 && (
        <div className="grid gap-2 border-t border-border/60 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">
              {uiText('Recent requests')} ({filteredAudit.length}/{uniqueAudit.length})
            </h3>
            <div className="flex items-center gap-1">
              {(['all', 'allowed', 'blocked'] as const).map((filter) => (
                <button
                  key={filter}
                  type="button"
                  aria-pressed={auditDecisionFilter === filter}
                  onClick={() => setAuditDecisionFilter(filter)}
                  className={`rounded-full border px-2 py-0.5 text-micro ${
                    auditDecisionFilter === filter
                      ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {filter === 'all'
                    ? uiText('All')
                    : filter === 'allowed'
                      ? uiText('Allowed')
                      : uiText('Blocked')}
                </button>
              ))}
            </div>
          </div>
          <Input
            type="search"
            aria-label={uiText('Search recent requests')}
            placeholder={uiText('Filter hosts…')}
            className="h-7.5 text-xs"
            value={auditQuery}
            onChange={(event) => setAuditQuery(event.target.value)}
          />
          {requests.length === 0 ? (
            <p className="text-muted-foreground">{uiText('No requests match this filter.')}</p>
          ) : (
            <ul className="grid gap-1.5">
              {requests.map((entry) => {
                const next = allowDomain(policy, entry.host)
                const wildcard = wildcardParentDomain(entry.host)
                const nextWildcard = wildcard ? allowDomain(policy, wildcard) : null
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
                    {wildcard && nextWildcard?.kind === 'change' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={disabled || nextWildcard.allowedDomains.length > domainLimit}
                        onClick={() =>
                          onChange((current) => {
                            const change = allowDomain(current, wildcard)
                            if (change.kind !== 'change') return {}
                            const { allowedDomains, blockedDomains } = change
                            return { allowedDomains, blockedDomains }
                          })
                        }
                      >
                        Allow {wildcard}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {filteredAudit.length > 8 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-self-start px-2 text-xs"
              onClick={() => setShowAllAudit((prev) => !prev)}
            >
              {showAllAudit
                ? uiText('Show fewer')
                : uiText('Show more ({count})', { count: Math.min(filteredAudit.length, 50) })}
            </Button>
          )}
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
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [bulkNotice, setBulkNotice] = useState('')
  const [copied, setCopied] = useState(false)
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium">
          {title}
        </label>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={disabled || full}
            onClick={() => setBulkOpen((prev) => !prev)}
          >
            {bulkOpen ? uiText('Close bulk paste') : uiText('Bulk paste')}
          </Button>
          {domains.length > 0 && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                void copyTextToClipboard(domains.join('\n'))
                  .then(() => {
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1600)
                  })
                  .catch(() => {})
              }}
            >
              <Copy aria-hidden="true" className="mr-1 size-3" />
              {copied ? uiText('Copied') : uiText('Copy list')}
            </Button>
          )}
        </div>
      </div>
      {bulkOpen && (
        <div className="grid gap-1.5 rounded-md border border-border-hairline bg-background/60 p-2">
          <Textarea
            rows={3}
            aria-label={`${title} bulk paste`}
            placeholder="Paste domains or URLs, one per line or comma-separated"
            className="font-mono text-xs"
            value={bulkText}
            onChange={(event) => {
              setBulkText(event.target.value)
              setBulkNotice('')
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-micro text-muted-foreground">{bulkNotice}</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled || !bulkText.trim()}
              onClick={() => {
                const { valid, invalid } = parseBulkDomainRules(bulkText)
                if (valid.length > 0) {
                  onChange((current) => mergeDomainListWithLimit(current, valid, domainLimit))
                }
                setBulkNotice(
                  invalid.length > 0
                    ? `Added ${valid.length}; skipped ${invalid.length} invalid.`
                    : `Added ${valid.length} domain${valid.length === 1 ? '' : 's'}.`,
                )
                if (invalid.length === 0) setBulkText('')
              }}
            >
              {uiText('Add all')}
            </Button>
          </div>
        </div>
      )}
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
