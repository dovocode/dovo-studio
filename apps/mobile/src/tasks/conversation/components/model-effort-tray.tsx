import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, type ComponentRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { HarnessIcon } from '../../../agents/harness-icon'
import { Text } from '../../../ui/content/text'
import { AppScrollView as ScrollView } from '../../../ui/layout/scroll'
import { useTheme } from '../../../ui/theme'
import type { MenuAnchor } from '../../../ui/controls/action-menu'
import { effortWords, type ModelChoice } from './model-effort'

const touch = designTokens.touchTarget

/** A model and its effort. The effort badge brings the levels of this model to the second row. */
export function ModelPill({
  choice,
  active,
  onInsert,
  onShowEffort,
  onLongPress,
}: {
  choice: ModelChoice
  active: boolean
  onInsert: () => void
  onShowEffort: () => void
  onLongPress: (anchor: MenuAnchor) => void
}) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  const pill = useRef<ComponentRef<typeof View>>(null)
  const shown = choice.levels.find(
    (level) => level.id === (choice.reasoning ?? choice.defaultReasoning),
  )
  const effort = shown ? effortWords(shown).label : uiText('Default')
  const openMenu = choice.levels.length
    ? () =>
        pill.current?.measureInWindow((x, y, width, height) => onLongPress({ x, y, width, height }))
    : undefined
  return (
    <View
      ref={pill}
      style={{
        flexDirection: 'row',
        alignItems: 'stretch',
        minHeight: touch + 2,
        borderRadius: 14,
        borderWidth: highContrast ? 1 : 0,
        borderColor: active ? colors.accent : colors.border,
        backgroundColor: active ? colors.selection : colors.elevated,
        overflow: 'hidden',
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Mention {value0} {value1}', {
          value0: 'model',
          value1: choice.name,
        })}
        accessibilityValue={choice.levels.length ? { text: effort } : undefined}
        onPress={onInsert}
        onLongPress={openMenu}
        style={({ pressed }) => ({
          maxWidth: 210,
          justifyContent: 'center',
          paddingHorizontal: 10,
          paddingVertical: 4,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {choice.iconProvider && <HarnessIcon provider={choice.iconProvider} size={14} />}
          <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13, flexShrink: 1 }}>
            {choice.name}
          </Text>
        </View>
        {!!choice.detail && (
          <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>
            {choice.detail}
          </Text>
        )}
      </Pressable>
      {choice.levels.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${uiText('Reasoning level')}: ${choice.name}`}
          accessibilityValue={{ text: effort }}
          accessibilityState={{ selected: active }}
          onPress={onShowEffort}
          onLongPress={openMenu}
          style={({ pressed }) => ({
            minWidth: touch,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 10,
            borderLeftWidth: highContrast ? 1 : StyleSheet.hairlineWidth,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          <Text
            style={{
              color: choice.reasoning ? colors.accent : colors.muted,
              fontSize: 12,
              fontWeight: '600',
            }}
          >
            {effort}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

/** The effort levels of one model, above the keyboard. A tap inserts the model with that level. */
export function EffortStrip({
  choice,
  showName,
  onChoose,
}: {
  choice: ModelChoice
  showName: boolean
  onChoose: (reasoning: string | undefined) => void
}) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  const segments = [
    { id: undefined, label: uiText('Default'), speed: '', description: uiText('Provider default') },
    ...choice.levels.map((level) => ({ id: level.id, ...effortWords(level) })),
  ]
  return (
    <View>
      {showName && (
        <Text
          numberOfLines={1}
          style={{ color: colors.muted, fontSize: 12, paddingHorizontal: 12 }}
        >
          {`${uiText('Reasoning level')}: ${choice.name}`}
        </Text>
      )}
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        persistentScrollbar={false}
        accessibilityLabel={`${uiText('Reasoning level')}: ${choice.name}`}
        contentContainerStyle={{
          flexGrow: 1,
          gap: 4,
          paddingHorizontal: 10,
          paddingTop: 2,
          paddingBottom: 6,
        }}
      >
        {segments.map((segment) => {
          const selected = segment.id === choice.reasoning
          return (
            <Pressable
              key={segment.id ?? 'provider-default'}
              accessibilityRole="button"
              accessibilityLabel={uiText('Mention {value0} {value1}', {
                value0: 'model',
                value1: `${choice.name} · ${segment.label}`,
              })}
              accessibilityHint={uiText(segment.description)}
              accessibilityState={{ selected }}
              onPress={() => onChoose(segment.id)}
              style={({ pressed }) => ({
                flexGrow: 1,
                minWidth: touch,
                minHeight: touch,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: 6,
                borderRadius: 10,
                borderWidth: highContrast ? 1 : 0,
                borderColor: selected ? colors.accent : colors.border,
                backgroundColor: pressed || selected ? colors.selection : colors.elevated,
              })}
            >
              <Text
                style={{
                  color: selected ? colors.accent : colors.text,
                  fontSize: 13,
                  fontWeight: '600',
                }}
              >
                {segment.label}
              </Text>
              {!!segment.speed && segment.speed !== segment.label && (
                <Text style={{ color: colors.muted, fontSize: 12 }}>{uiText(segment.speed)}</Text>
              )}
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  )
}
