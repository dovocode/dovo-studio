import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { HostSettingsPage } from '@dovo/studio-ui'
import { ForgeConnections } from './forge-connections'
import { LinearKeySettings } from './linear-key-settings'

export default function ForgeSettings({ entityId }: { entityId?: string }) {
  const uiText = useInterfaceText()

  return (
    <HostSettingsPage
      initialRuntimeId={entityId}
      title={uiText('Source control')}
      description="Accounts and API keys on the selected computer. Credentials stay on their host."
    >
      <ForgeConnections />
      <LinearKeySettings />
    </HostSettingsPage>
  )
}
