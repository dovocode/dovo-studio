import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { useTheme } from '../ui/theme'
import {
  canRemoveLocalProfile,
  localProfileCopy,
  type LocalBrowserProfileCapability,
} from './browser-profiles-support'
import { openAndroidWebViewUpgrade } from './browser-webview-upgrade'

export function BrowserLocalProfileSection({
  activeProfileId,
  profileItems,
  capability,
  newProfileId,
  onNewProfileIdChange,
  disabled,
  onSelectProfile,
  onCreateProfile,
  onRemoveProfile,
}: {
  activeProfileId: string
  profileItems: Array<{ id: string; name: string }>
  capability: LocalBrowserProfileCapability
  newProfileId: string
  onNewProfileIdChange: (value: string) => void
  disabled: boolean
  onSelectProfile: (id: string) => void
  onCreateProfile: (id: string) => void
  onRemoveProfile?: (id: string) => void
}) {
  const [confirm, setConfirm] = useState(false)
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const trimmedNewId = newProfileId.trim()

  if (capability.supportsSeparateProfiles) {
    return (
      <>
        <Choice
          label={uiText('Local profile for this tab')}
          value={activeProfileId}
          items={profileItems}
          disabled={disabled}
          onChange={onSelectProfile}
        />
        <Field
          label={uiText('New local profile ID')}
          value={newProfileId}
          onChangeText={onNewProfileIdChange}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Action
          label={uiText('Use new local profile')}
          disabled={disabled || !trimmedNewId}
          onPress={() => onCreateProfile(trimmedNewId)}
        />
        {onRemoveProfile &&
          canRemoveLocalProfile(activeProfileId) &&
          (confirm ? (
            <>
              <Text style={styles.muted}>
                {uiText(
                  'Close this profile’s tabs and remove its local sign-ins, site data, history and bookmarks? This cannot be undone. Copies on paired computers stay there.',
                )}
              </Text>
              <Action
                destructive
                label={uiText('Delete local profile data')}
                disabled={disabled}
                onPress={() => {
                  setConfirm(false)
                  onRemoveProfile(activeProfileId)
                }}
              />
              <Action
                secondary
                label={uiText('Cancel')}
                disabled={disabled}
                onPress={() => setConfirm(false)}
              />
            </>
          ) : (
            <Action
              destructive
              secondary
              label={localProfileCopy.removeLocalProfile(activeProfileId)}
              disabled={disabled}
              onPress={() => setConfirm(true)}
            />
          ))}
        <Text style={styles.muted}>{capability.engineSummary}</Text>
        {capability.privateUnavailableNote ? (
          <Text style={styles.muted}>{capability.privateUnavailableNote}</Text>
        ) : null}
      </>
    )
  }

  return (
    <>
      {activeProfileId !== 'device' && (
        <Text style={styles.muted}>{capability.blockedProfileMessage(activeProfileId)}</Text>
      )}
      <Text style={styles.muted}>{capability.fallbackSummary}</Text>
      {capability.upgradeWebViewGuidance ? (
        <Text style={styles.muted}>{capability.upgradeWebViewGuidance}</Text>
      ) : null}
      {capability.upgradeWebViewUrl ? (
        <Action
          secondary
          label={localProfileCopy.upgradeAndroidWebViewAction}
          disabled={disabled}
          onPress={() => void openAndroidWebViewUpgrade()}
        />
      ) : null}
    </>
  )
}
