import { Suspense, useContext, useState } from 'react'
import {
  configurePeerSync,
  readPeerSyncStatus,
  triggerPeerSyncNow,
  type PeerSyncStatusData,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import { EmbeddedViewsContext } from '../../rail'
import { SettingRow, Toggle } from '../layout'
import { SettingsSelect } from '../settings-select'
import { ToolError, ToolRead, ToolSection, useToolAction } from './section'

export function PeerSharingSection() {
  const uiText = useInterfaceText()
  const sync = useFleetRead('peer-sync', 'status', readPeerSyncStatus)
  const PeerSharing = useContext(EmbeddedViewsContext).get('peer-sharing')
  const [opened, setOpened] = useState(false)
  return (
    <ToolSection
      label={uiText('Peer sharing & shared fixes')}
      count={sync.data?.config.meshwareSubscriptions.length}
      onOpen={() => setOpened(true)}
    >
      {sync.data ? (
        <BackgroundSync status={sync.data} onChanged={sync.reload} />
      ) : (
        <div>
          <ToolRead read={sync}>{() => null}</ToolRead>
        </div>
      )}
      {opened && PeerSharing && (
        <div>
          <Suspense
            fallback={
              <p role="status" className="text-xs text-muted-foreground">
                {uiText('Loading…')}
              </p>
            }
          >
            <PeerSharing />
          </Suspense>
        </div>
      )}
    </ToolSection>
  )
}

function BackgroundSync({
  status: { config, discoveredPeers, totalRuns },
  onChanged,
}: {
  status: PeerSyncStatusData
  onChanged: () => void
}) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useToolAction()
  const [notice, setNotice] = useState('')
  const disabled = busy || !client.connected
  const save = (patch: Parameters<typeof configurePeerSync>[1]) =>
    void run(() => configurePeerSync(client, patch), onChanged)
  const syncNow = () => {
    setNotice('')
    void run(
      () => triggerPeerSyncNow(client),
      ({ run: result }) => {
        setNotice(
          uiText('Synced {channels} channels and the fixes of {peers} peers.', {
            channels: result.syncedChannels,
            peers: result.syncedTacticPeers,
          }),
        )
        onChanged()
      },
    )
  }
  return (
    <>
      {error && (
        <div>
          <ToolError message={error} />
        </div>
      )}
      <SettingRow
        label={uiText('Enable periodic peer sync')}
        description={uiText(
          'Sync shared channels and signed fixes with paired peers over LAN, Tailscale, or HTTPS.',
        )}
      >
        <Toggle
          label={uiText('Enable periodic peer sync')}
          checked={config.enabled}
          disabled={disabled}
          onChange={(enabled) => save({ enabled })}
        />
      </SettingRow>
      <SettingRow
        label={uiText('Sync interval')}
        description={uiText('How often this computer syncs with paired peers.')}
      >
        <SettingsSelect
          label={uiText('Sync interval')}
          value={String(config.intervalSeconds)}
          disabled={disabled}
          options={intervalOptions(config.intervalSeconds).map((seconds) => [
            String(seconds),
            seconds in intervalLabels
              ? uiText(intervalLabels[seconds as keyof typeof intervalLabels])
              : uiText('Every {count} seconds', { count: seconds }),
          ])}
          onChange={(value) => save({ intervalSeconds: Number(value) })}
        />
      </SettingRow>
      <SettingRow
        label={uiText('Auto-discover paired LAN & Tailscale peers')}
        description={uiText(
          'Discover paired computers from your local network and VPN peer registry.',
        )}
      >
        <Toggle
          label={uiText('Auto-discover paired LAN & Tailscale peers')}
          checked={config.autoDiscoverPairedPeers}
          disabled={disabled}
          onChange={(autoDiscoverPairedPeers) => save({ autoDiscoverPairedPeers })}
        />
      </SettingRow>
      <SettingRow
        label={uiText('Sync fixes from trusted peers')}
        description={uiText('Import only signed fixes from peers that you trust.')}
      >
        <Toggle
          label={uiText('Sync fixes from trusted peers')}
          checked={config.syncTactics}
          disabled={disabled}
          onChange={(syncTactics) => save({ syncTactics })}
        />
      </SettingRow>
      <SettingRow
        label={uiText('Manual sync')}
        description={
          notice ||
          uiText('{value0} discovered peers · {value1} channel subscriptions · {value2} runs', {
            value0: String(discoveredPeers.length),
            value1: String(config.meshwareSubscriptions.length),
            value2: String(totalRuns),
          })
        }
      >
        <Button variant="outline" size="sm" disabled={disabled} onClick={syncNow}>
          {uiText('Sync now')}
        </Button>
      </SettingRow>
    </>
  )
}

const intervalLabels = {
  30: 'Every 30 seconds',
  60: 'Every minute',
  120: 'Every 2 minutes',
  300: 'Every 5 minutes',
  900: 'Every 15 minutes',
} as const

/** An agent or an older app can save another interval. Keep that value visible. */
export const intervalOptions = (current: number) =>
  [...new Set([...Object.keys(intervalLabels).map(Number), current])].sort(
    (left, right) => left - right,
  )
