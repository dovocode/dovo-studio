import { memo, type ReactNode } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { type MessageSource as Source } from '@dovo/protocol'
import { Alert, Pressable, type StyleProp, type ViewStyle } from 'react-native'
import { router } from 'expo-router'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { sameRuntimeFields, useRuntimeSelector } from '../../../runtime/connection/provider'
import { taskHref } from '../../../shell/task-route'
import { automationHref } from '../../../shell/source-route'
import { openAppLink } from '../../../ui/content/open-link'
import { useLinkOrigin } from '../../../ui/content/link-origin'
import { useSheetNavigation } from '../../../ui/layout/sheet'
import {
  compactMessageSenderLine,
  resolveForwardedSourceNavigation,
} from './message-source-provenance'
import { userErrorMessage } from '../../../runtime/diagnostics/error-message'

export const MessageSource = memo(function MessageSource({
  source,
  taskId,
  children,
  style,
}: {
  source: Source
  taskId: string
  children?: ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const { activeId, profiles, overviews } = useRuntimeSelector(
    (runtime) => ({
      activeId: runtime.activeId,
      profiles: runtime.profiles,
      overviews: runtime.overviews,
    }),
    sameRuntimeFields,
  )
  const origin = useLinkOrigin(taskId)
  const navigateAfterSheet = useSheetNavigation()
  const label = compactMessageSenderLine(source)
  const linked = source.kind !== 'user' && source.kind !== 'system'
  const open = () => {
    if (source.kind === 'pipeline' || source.kind === 'pull-request') {
      navigateAfterSheet(() => {
        void openAppLink(source.url, false, origin).catch((error: unknown) =>
          Alert.alert(uiText('Could not open source'), userErrorMessage(error, uiText)),
        )
      })
    } else if (source.kind === 'thread') {
      const target = resolveForwardedSourceNavigation(source, {
        activeId,
        profiles,
        overviews,
      })
      if (!target.allowed) {
        return Alert.alert(uiText('Computer unavailable'), target.message)
      }
      navigateAfterSheet(() =>
        router.push(
          taskHref(
            target.ownerRuntimeId,
            target.threadId,
            undefined,
            undefined,
            target.runtimeIdentity,
            undefined,
            undefined,
            target.messageId,
          ),
        ),
      )
    } else if (source.kind === 'automation' && activeId) {
      navigateAfterSheet(() => router.push(automationHref(activeId, source.automationId)))
    }
  }
  if (!linked) return <Text style={[styles.muted, { fontSize: 12 }]}>{label}</Text>
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={uiText('Open source: {value0}', { value0: label })}
      onPress={open}
      style={
        children
          ? ({ pressed }) => [
              { borderRadius: 8, backgroundColor: pressed ? colors.selection : 'transparent' },
              style,
            ]
          : { minHeight: 44, justifyContent: 'center', minWidth: 0 }
      }
    >
      {children ?? (
        <Text numberOfLines={1} style={{ color: colors.accent, fontSize: 12 }}>
          {label}
        </Text>
      )}
    </Pressable>
  )
})
