import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import { Linking, Pressable, View } from 'react-native'
import { router } from 'expo-router'
import type { LinkTarget } from '@dovo/studio-core/links'
import { RuntimeRoute } from '../../shell/runtime-route'
import { linkTargetHref } from '../../ui/content/app-link-target'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { Icon } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { WorkItemScreen } from './work-item'

export default function PipelinePreview({
  target,
  onClose,
}: {
  target: LinkTarget
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const sheet = useRef<SheetHandle>(null)
  const [error, setError] = useState('')
  const { colors, styles, highContrast } = useTheme()
  if (target.kind !== 'pipeline') return null
  const close = () => sheet.current?.dismiss()
  const hairline = highContrast ? 1 : 0.5
  const detailsLabel = uiText('Open details')
  const urlLabel = uiText('Open URL')
  return (
    <Sheet
      title={uiText('Pipeline preview')}
      ref={sheet}
      scrollable={false}
      onClose={onClose}
      footer={
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable
              testID={detailsLabel}
              accessibilityRole="button"
              accessibilityLabel={detailsLabel}
              onPress={() => sheet.current?.dismiss(() => router.push(linkTargetHref(target)))}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 42,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                borderRadius: 12,
                borderWidth: hairline,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.selection : colors.elevated,
                paddingHorizontal: 12,
                paddingVertical: 10,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Icon name="steer" size={14} color={colors.text} />
              <Text
                numberOfLines={1}
                style={{ fontSize: 14, lineHeight: 18, fontWeight: '600', color: colors.text }}
              >
                {detailsLabel}
              </Text>
            </Pressable>
            <Pressable
              testID={urlLabel}
              accessibilityRole="button"
              accessibilityLabel={urlLabel}
              onPress={() => {
                void Linking.openURL(target.url).catch((cause: unknown) => setError(String(cause)))
              }}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 42,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                borderRadius: 12,
                borderWidth: hairline,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
                paddingHorizontal: 12,
                paddingVertical: 10,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Icon name="external" size={14} color={colors.accent} />
              <Text
                numberOfLines={1}
                style={{ fontSize: 14, lineHeight: 18, fontWeight: '600', color: colors.accent }}
              >
                {urlLabel}
              </Text>
            </Pressable>
          </View>
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
        </View>
      }
    >
      <View style={{ flex: 1, minHeight: 0 }}>
        <RuntimeRoute
          runtimeId={target.runtimeId}
          repositoryId={target.repositoryId}
          title={uiText('Pipeline')}
          backTo="/pulls"
          onBack={close}
        >
          <WorkItemScreen
            mode="pipelines"
            preview
            repositoryId={target.repositoryId}
            itemId={target.itemId}
            expectedURL={target.url}
            onBack={close}
          />
        </RuntimeRoute>
      </View>
    </Sheet>
  )
}
