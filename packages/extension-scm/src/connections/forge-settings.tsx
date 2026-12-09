import { HostSettingsPage } from '@dovo/studio-ui'
import { ForgeConnections } from './forge-connections'
import { LinearKeySettings } from './linear-key-settings'

export default function ForgeSettings({ entityId }: { entityId?: string }) {
  return (
    <HostSettingsPage
      initialRuntimeId={entityId}
      title="Source control"
      description="Accounts and API keys on the selected computer. Credentials stay on their host."
    >
      <ForgeConnections />
      <LinearKeySettings />
    </HostSettingsPage>
  )
}
