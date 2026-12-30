import type { EgressAuditEntry, EgressPolicy } from '@dovo/protocol'
import { useStudioHost } from '@dovo/studio-core'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import {
  listClientVaults,
  readEgressOverview,
  readEgressPolicy,
  saveEgressPolicy,
  type EgressScope,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Badge, Button, Disclosure } from '@dovo/studio-ui'
import { SettingRow, Toggle } from '../layout'
import { SettingsSelect } from '../settings-select'
import { allowHost, latestChecks } from './network-checks'
import { ToolError, ToolRead, ToolSection, useToolAction } from './section'

type PolicyChange = Partial<
  Pick<EgressPolicy, 'mode' | 'allowLocalNetwork' | 'allowedDomains' | 'blockedDomains'>
>

const defaultScope: EgressScope = { scopeKind: 'sandbox', scopeId: 'default' }

export function NetworkSection() {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const client = useFleetClient()
  const { busy, error, run } = useToolAction()
  const egress = useFleetRead('egress-proxy', 'default', (current) =>
    readEgressOverview(current, defaultScope),
  )
  const vaults = useFleetRead('client-vaults', 'all', listClientVaults)
  const canProbe = fleetFeatureAccess(client.snapshot, 'peer-sync', uiText).available
  const disabled = busy || !client.connected
  const save = (change: (policy: EgressPolicy) => PolicyChange) =>
    void run(async () => {
      // A Decision deck approval can add a domain after this page loaded.
      const current = await readEgressPolicy(client, defaultScope)
      if (current.status !== 'ready') return current
      const { policy } = current.data
      return saveEgressPolicy(client, { ...policy, ...change(policy) })
    }, egress.reload)
  return (
    <ToolSection label={uiText('Network & vaults')} count={vaults.data?.vaults.length}>
      {error && (
        <div>
          <ToolError message={error} />
        </div>
      )}
      {egress.data ? (
        <>
          <SettingRow
            label={uiText('Default network mode')}
            description={uiText('Each Bot has its own network rules in Bot settings.')}
          >
            <SettingsSelect
              label={uiText('Default network mode')}
              value={egress.data.policy.mode}
              disabled={disabled}
              options={[
                ['off', uiText('Allow all')],
                ['allowlisted', uiText('Allowlisted domains')],
                ['strict', uiText('Strict allowlist')],
              ]}
              onChange={(mode) => save(() => ({ mode }))}
            />
          </SettingRow>
          <SettingRow
            label={uiText('Allow local LAN & VPN addresses')}
            description={uiText('Keep plain HTTP loopback, LAN, and Tailscale services reachable.')}
          >
            <Toggle
              label={uiText('Allow local LAN & VPN addresses')}
              checked={egress.data.policy.allowLocalNetwork}
              disabled={disabled}
              onChange={(allowLocalNetwork) => save(() => ({ allowLocalNetwork }))}
            />
          </SettingRow>
          {egress.data.audit.length > 0 && (
            <NetworkChecks
              policy={egress.data.policy}
              checks={latestChecks(egress.data.audit)}
              disabled={disabled}
              onAllow={(blockedHost) =>
                save((policy) => {
                  const next = allowHost(policy, blockedHost)
                  if (next.kind !== 'change') return {}
                  const { allowedDomains, blockedDomains } = next
                  return { allowedDomains, blockedDomains }
                })
              }
            />
          )}
        </>
      ) : (
        <div>
          <ToolRead read={egress}>{() => null}</ToolRead>
        </div>
      )}
      <div className="grid gap-2 text-xs" data-setting-label={uiText('Client vaults')}>
        <h3 className="font-medium">{uiText('Client vaults')}</h3>
        <ToolRead read={vaults}>
          {(data) =>
            data.vaults.length ? (
              <ul className="grid gap-1.5">
                {data.vaults.map((vault) => (
                  <li key={vault.id} className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium">{vault.name}</p>
                      {vault.isolationRoot && (
                        <p className="break-all font-mono text-micro text-muted-foreground">
                          {vault.isolationRoot}
                        </p>
                      )}
                    </div>
                    <Badge variant="outline">
                      {uiText(vault.strictIsolation ? 'Isolated' : 'Shared')}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">{uiText('No client vaults yet.')}</p>
            )
          }
        </ToolRead>
      </div>
      {canProbe && (
        <SettingRow
          label={uiText('Probe a site from Browser')}
          description={uiText(
            'Open a site in Browser, then choose API & protocol capture in the toolbar.',
          )}
        >
          {!host.settingsWindow && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => host.navigate({ viewId: 'browser' })}
            >
              {uiText('Open Browser')}
            </Button>
          )}
        </SettingRow>
      )}
    </ToolSection>
  )
}

function NetworkChecks({
  policy,
  checks,
  disabled,
  onAllow,
}: {
  policy: EgressPolicy
  checks: readonly EgressAuditEntry[]
  disabled: boolean
  onAllow: (host: string) => void
}) {
  const uiText = useInterfaceText()
  return (
    <Disclosure title={`${uiText('Recent network checks')} (${checks.length})`}>
      <ul className="grid gap-1.5 text-xs">
        {checks.map((check) => {
          const passed = check.decision === 'allowed'
          const next = passed ? undefined : allowHost(policy, check.host)
          return (
            <li key={check.id} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 basis-40 break-all font-mono">{check.host}</span>
              <time dateTime={check.timestamp} className="text-muted-foreground">
                {new Date(check.timestamp).toLocaleString()}
              </time>
              <Badge variant={passed ? 'success' : 'danger'}>
                {uiText(passed ? 'Allowed' : 'Blocked')}
              </Badge>
              {next?.kind === 'blocked-by' && (
                <span className="text-muted-foreground">
                  {uiText('Blocked by {rule}. Remove that rule first.', { rule: next.rule })}
                </span>
              )}
              {next?.kind === 'change' && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={uiText('Allow {host}', { host: check.host })}
                  disabled={disabled}
                  onClick={() => onAllow(check.host)}
                >
                  {uiText('Allow')}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </Disclosure>
  )
}
