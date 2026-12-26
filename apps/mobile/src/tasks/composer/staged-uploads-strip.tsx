import { ActivityIndicator, Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import type { StagedAttachment } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { useTheme } from '../../ui/theme'

/** Files that upload while the user keeps writing. A failed file offers a retry in place. */
export function MobileStagedUploadsStrip({
  attachments,
  onRetry,
}: {
  attachments: readonly StagedAttachment[]
  onRetry?: (clientAttachmentId: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  if (attachments.length === 0) return null
  return (
    <View>
      {attachments.map((attachment) => {
        const failed = attachment.state === 'failed'
        const uploading = attachment.state === 'uploading'
        const state = failed ? uiText('Failed') : uploading ? uiText('Loading') : uiText('Ready')
        return (
          <View
            key={attachment.clientAttachmentId}
            accessible={!failed}
            accessibilityLabel={failed ? undefined : `${attachment.name}, ${state}`}
            style={{
              minHeight: designTokens.touchTarget,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <View style={{ width: 20, alignItems: 'center' }}>
              {uploading ? (
                <ActivityIndicator size="small" color={colors.muted} />
              ) : (
                <Icon
                  name={failed ? 'error' : 'file'}
                  size={16}
                  color={failed ? colors.error : colors.muted}
                />
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontSize: 14, lineHeight: 20 }}>
                {attachment.name}
              </Text>
              <Text
                numberOfLines={2}
                style={[
                  styles.muted,
                  { fontSize: 12, lineHeight: 16 },
                  failed && { color: colors.error },
                ]}
              >
                {(failed && attachment.error) || state}
              </Text>
            </View>
            {failed && onRetry && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${uiText('Retry')} ${attachment.name}`}
                onPress={() => onRetry(attachment.clientAttachmentId)}
                style={({ pressed }) => ({
                  minHeight: designTokens.touchTarget,
                  minWidth: designTokens.touchTarget,
                  paddingHorizontal: 10,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: designTokens.radius.control,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '600' }}>
                  {uiText('Retry')}
                </Text>
              </Pressable>
            )}
          </View>
        )
      })}
    </View>
  )
}
