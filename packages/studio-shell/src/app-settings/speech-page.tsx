import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { SettingsPage } from './layout'
import { SpeechSettings } from './speech'

export default function SpeechSettingsPage() {
  const uiText = useInterfaceText()
  return (
    <SettingsPage
      local
      title={uiText('Speech & dictation')}
      description="Choose your default dictation device, speech model, language, and voice call behavior on this device."
    >
      <SpeechSettings />
    </SettingsPage>
  )
}
