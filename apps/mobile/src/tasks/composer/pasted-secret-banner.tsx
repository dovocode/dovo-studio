import { useMemo } from 'react'
import { View } from 'react-native'
import { detectPastedSecrets, maskSecretValue } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'
import {
  hasUnacknowledgedSecrets,
  redactDetectedSecrets,
  secretFingerprint,
} from './pasted-secret-guard'

export { hasUnacknowledgedSecrets, redactDetectedSecrets, secretFingerprint }

export function PastedSecretBanner({
  text,
  acknowledgedFingerprint,
  sendBlockedNotice,
  onRedact,
  onToggleAllow,
}: {
  text: string
  acknowledgedFingerprint: string | null
  sendBlockedNotice: boolean
  onRedact: (redactedText: string) => void
  onToggleAllow: (fingerprint: string | null) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const detected = useMemo(() => detectPastedSecrets(text), [text])
  const fingerprint = useMemo(() => secretFingerprint(detected.secrets), [detected.secrets])

  if (!detected.secrets.length) return null

  const allowed = acknowledgedFingerprint === fingerprint
  const summary = detected.secrets
    .slice(0, 3)
    .map((item) => `${item.provider} (${item.name}: ${maskSecretValue(item.value)})`)
    .join(', ')
  const extraCount = detected.secrets.length > 3 ? ` +${detected.secrets.length - 3}` : ''

  return (
    <View
      testID="Pasted secret warning banner"
      accessibilityRole="alert"
      style={{
        marginHorizontal: 10,
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: allowed ? colors.border : colors.warning,
        backgroundColor: colors.surface,
        gap: 6,
      }}
    >
      <Text
        style={{ fontSize: 13, fontWeight: '600', color: allowed ? colors.text : colors.warning }}
      >
        {allowed
          ? uiText('Secret guard paused for this message')
          : sendBlockedNotice
            ? uiText('Sending paused: possible secret detected in draft')
            : uiText('Possible secret detected in draft')}
      </Text>
      <Text style={[styles.muted, { fontSize: 12 }]} numberOfLines={2}>
        {`${summary}${extraCount}`}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Action
          compact
          label={uiText('Redact secrets')}
          onPress={() => onRedact(redactDetectedSecrets(text, detected.secrets))}
        />
        <Action
          compact
          variant="outline"
          label={allowed ? uiText('Re-enable guard') : uiText('Send anyway')}
          onPress={() => onToggleAllow(allowed ? null : fingerprint)}
        />
      </View>
    </View>
  )
}
