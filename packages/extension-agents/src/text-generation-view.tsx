import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { HostSettingsPage } from '@dovo/studio-ui'
import { TitleSettings } from './title-settings'

export default function TextGenerationView({ entityId }: { entityId?: string }) {
  const uiText = useInterfaceText()

  return (
    <HostSettingsPage
      initialRuntimeId={entityId}
      title={uiText('Titles & dictation')}
      description="The model each computer uses to name new threads and clean up dictation."
    >
      <TitleSettings />
      <TitleSettings selection />
    </HostSettingsPage>
  )
}
