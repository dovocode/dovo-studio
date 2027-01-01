import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { BotDvrFrame } from '@dovo/protocol'
import { useState } from 'react'
import { KeyboardAvoidingView, Pressable, TextInput, View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { touchTarget } from '../ui/touch-target'
import { useTheme } from '../ui/theme'
import {
  prepareAutoFillPassThrough,
  selectDvrFrameAtIndex,
  summarizeDvrPrivacy,
  type LensViewport,
  type RemoteInputMode,
  type RemoteTransportSelection,
} from './remote-desktop-controls'

export function RemoteDesktopControlStrip({
  inputMode,
  onToggleInputMode,
  lens,
  onToggleCaptchaLens,
  transport,
  preferHttpFallback,
  onTogglePreferHttpFallback,
  onSendAutoFill,
}: {
  inputMode: RemoteInputMode
  onToggleInputMode: (next: RemoteInputMode) => void
  lens: LensViewport
  onToggleCaptchaLens: () => void
  transport: RemoteTransportSelection
  preferHttpFallback: boolean
  onTogglePreferHttpFallback: (next: boolean) => void
  onSendAutoFill: (keystrokes: string[]) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const [autoFillOpen, setAutoFillOpen] = useState(false)
  const [ephemeralSecret, setEphemeralSecret] = useState('')
  const [lastAuditCount, setLastAuditCount] = useState<number | null>(null)

  const submitAutoFill = () => {
    const prepared = prepareAutoFillPassThrough(ephemeralSecret)
    setEphemeralSecret('')
    if (!prepared) return
    onSendAutoFill(prepared.keystrokes)
    setLastAuditCount(prepared.characterCount)
    setAutoFillOpen(false)
  }

  return (
    <KeyboardAvoidingView behavior="position">
      <View
        style={{
          paddingHorizontal: 12,
          paddingVertical: 8,
          gap: 8,
          borderBottomWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.elevated,
        }}
      >
        <ScrollView horizontal persistentScrollbar={false}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Pressable
              onPress={() =>
                onToggleInputMode(inputMode === 'trackpad' ? 'direct-tap' : 'trackpad')
              }
              accessibilityRole="button"
              accessibilityLabel={uiText('Switch touch input mode')}
              style={({ pressed }) => ({
                minHeight: touchTarget,
                justifyContent: 'center',
                paddingHorizontal: 12,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: inputMode === 'trackpad' ? colors.accent : colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
              })}
            >
              <Text style={styles.text}>
                {inputMode === 'trackpad' ? uiText('Trackpad mode') : uiText('Direct tap mode')}
              </Text>
            </Pressable>

            <Pressable
              onPress={onToggleCaptchaLens}
              accessibilityRole="button"
              accessibilityLabel={uiText('Toggle zoom lens')}
              style={({ pressed }) => ({
                minHeight: touchTarget,
                justifyContent: 'center',
                paddingHorizontal: 12,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: lens.active ? colors.accent : colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
              })}
            >
              <Text style={styles.text}>
                {lens.active
                  ? uiText('Zoom lens {value0}x', { value0: String(lens.scale) })
                  : uiText('Zoom lens')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setAutoFillOpen((open) => !open)}
              accessibilityRole="button"
              accessibilityLabel={uiText('Open AutoFill pass-through')}
              style={({ pressed }) => ({
                minHeight: touchTarget,
                justifyContent: 'center',
                paddingHorizontal: 12,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: autoFillOpen ? colors.accent : colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
              })}
            >
              <Text style={styles.text}>{uiText('AutoFill bar')}</Text>
            </Pressable>

            <Pressable
              onPress={() => onTogglePreferHttpFallback(!preferHttpFallback)}
              accessibilityRole="button"
              accessibilityLabel={uiText('Switch stream transport')}
              style={({ pressed }) => ({
                minHeight: touchTarget,
                justifyContent: 'center',
                paddingHorizontal: 12,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
              })}
            >
              <Text style={styles.muted}>
                {transport.transport === 'webrtc'
                  ? uiText('WebRTC {value0} fps', { value0: String(transport.targetFps) })
                  : uiText('HTTP fallback')}
              </Text>
            </Pressable>
          </View>
        </ScrollView>

        {autoFillOpen && (
          <View
            style={{
              gap: 8,
              padding: 10,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
            }}
          >
            <Text style={styles.muted}>
              {uiText(
                'Pass-through sends keystrokes directly and clears immediately without saving.',
              )}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <TextInput
                value={ephemeralSecret}
                accessibilityLabel={uiText('Paste OTP or use AutoFill')}
                onChangeText={setEphemeralSecret}
                secureTextEntry
                autoCorrect={false}
                autoCapitalize="none"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                placeholder={uiText('Paste OTP or use AutoFill')}
                placeholderTextColor={colors.muted}
                style={{
                  flex: 1,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  minHeight: touchTarget,
                  color: colors.text,
                  fontSize: 15,
                }}
                onSubmitEditing={submitAutoFill}
              />
              <Action
                label={uiText('Send once')}
                disabled={ephemeralSecret.length === 0}
                onPress={submitAutoFill}
              />
            </View>
          </View>
        )}

        {lastAuditCount !== null && !autoFillOpen && (
          <Text style={styles.muted}>
            {uiText('Sent {value0} pass-through keystrokes and cleared local buffer.', {
              value0: String(lastAuditCount),
            })}
          </Text>
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

export function BotDvrTimelineScrubber({
  frames,
  selectedIndex,
  onSelectIndex,
}: {
  frames: readonly BotDvrFrame[]
  selectedIndex: number
  onSelectIndex: (index: number) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  if (frames.length === 0) return null

  const { frame, clampedIndex } = selectDvrFrameAtIndex(frames, selectedIndex)
  const privacy = summarizeDvrPrivacy(frames)

  return (
    <View
      style={{
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 8,
        borderTopWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.elevated,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={styles.text}>
          {uiText('DVR timeline {value0} / {value1}', {
            value0: String(clampedIndex + 1),
            value1: String(frames.length),
          })}
        </Text>
        {privacy.redactedCount > 0 && (
          <Text style={styles.muted}>
            {uiText('{value0} takeover frames redacted', {
              value0: String(privacy.redactedCount),
            })}
          </Text>
        )}
      </View>

      {frame && (
        <Text style={styles.muted}>
          {frame.redactedForTakeover
            ? uiText('Recording paused for private human takeover')
            : frame.label}
        </Text>
      )}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Action
            secondary
            label={uiText('Previous frame')}
            disabled={clampedIndex <= 0}
            onPress={() => onSelectIndex(clampedIndex - 1)}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Action
            secondary
            label={uiText('Next frame')}
            disabled={clampedIndex >= frames.length - 1}
            onPress={() => onSelectIndex(clampedIndex + 1)}
          />
        </View>
      </View>
    </View>
  )
}
