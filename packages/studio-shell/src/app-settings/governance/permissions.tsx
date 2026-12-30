import type { CapabilityLease } from '@dovo/protocol'
import {
  listLeases,
  listMissionPrograms,
  revokeLease,
  setMissionPaused,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import { ToolError, ToolRead, ToolSection, useToolAction } from './section'

export const workingLeases = (leases: readonly CapabilityLease[], nowMs: number) =>
  leases.filter((lease) => !lease.revokedAt && Date.parse(lease.expiresAt) > nowMs)

export function PermissionsSection() {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useToolAction()
  const leases = useFleetRead('capability-leases', 'all', (current) => listLeases(current), {
    revision: String(client.snapshot?.revision ?? ''),
  })
  const missions = useFleetRead('mission-programs', 'all', listMissionPrograms)
  const working = workingLeases(leases.data?.leases ?? [], Date.now())
  const disabled = busy || !client.connected
  return (
    <ToolSection label={uiText('Permissions & approvals')} count={working.length}>
      {error && (
        <div>
          <ToolError message={error} />
        </div>
      )}
      <div className="grid gap-2 text-xs" data-setting-label={uiText('Timed permissions')}>
        <h3 className="font-medium">{uiText('Timed permissions')}</h3>
        <ToolRead read={leases}>
          {() =>
            working.length ? (
              <ul className="grid gap-1.5">
                {working.map((lease) => (
                  <li key={lease.id} className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium">{lease.label}</p>
                      <p className="text-muted-foreground">
                        {uiText('Expires')}:{' '}
                        <time dateTime={lease.expiresAt}>
                          {new Date(lease.expiresAt).toLocaleString()}
                        </time>
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={disabled}
                      onClick={() => void run(() => revokeLease(client, lease.id), leases.reload)}
                    >
                      {uiText('Revoke')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">{uiText('No active timed permissions.')}</p>
            )
          }
        </ToolRead>
      </div>
      <div className="grid gap-2 text-xs" data-setting-label={uiText('Mission programs')}>
        <h3 className="font-medium">{uiText('Mission programs')}</h3>
        <ToolRead read={missions}>
          {({ programs }) =>
            programs.length ? (
              <ul className="grid gap-1.5">
                {programs.map((program) => (
                  <li key={program.id} className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium">{program.charter.name}</p>
                      <p className="text-muted-foreground">
                        {program.status} · ${program.charter.dailySpendCapUsd}/day
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={disabled}
                      onClick={() =>
                        void run(
                          () => setMissionPaused(client, program.id, program.status !== 'paused'),
                          missions.reload,
                        )
                      }
                    >
                      {uiText(program.status === 'paused' ? 'Resume' : 'Pause')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">{uiText('No mission programs yet.')}</p>
            )
          }
        </ToolRead>
      </div>
    </ToolSection>
  )
}
