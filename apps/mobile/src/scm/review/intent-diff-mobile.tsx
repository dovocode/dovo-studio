import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { IntentDiffGroup } from '@dovo/protocol'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import type { MobileDiffOrderMode } from './intent-diff-logic'

export {
  buildMobileIntentDiffGroups,
  classifyIntentDiffCategory,
  type IntentDiffFileInput,
  type MobileDiffOrderMode,
} from './intent-diff-logic'

export function MobileIntentDiffPanel({
  supported,
  mode,
  onChangeMode,
  groups,
  selectedPath,
  onSelectFile,
}: {
  supported: boolean
  mode: MobileDiffOrderMode
  onChangeMode: (next: MobileDiffOrderMode) => void
  groups: readonly IntentDiffGroup[]
  selectedPath: string
  onSelectFile: (path: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({})

  if (!supported || groups.length === 0) return null

  const toggleGroup = (group: IntentDiffGroup) => {
    const currentlyExpanded =
      expandedOverrides[group.id] !== undefined
        ? expandedOverrides[group.id]
        : !group.foldedByDefault
    setExpandedOverrides((prev) => ({ ...prev, [group.id]: !currentlyExpanded }))
  }

  return (
    <View style={{ gap: 8, paddingVertical: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: mode === 'intent' }}
          onPress={() => onChangeMode('intent')}
          style={({ pressed }) => ({
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 999,
            borderWidth: hairline,
            borderColor: mode === 'intent' ? colors.accent : colors.border,
            backgroundColor: mode === 'intent' || pressed ? colors.selection : colors.surface,
          })}
        >
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
            {uiText('Intent order')}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: mode === 'tree' }}
          onPress={() => onChangeMode('tree')}
          style={({ pressed }) => ({
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 999,
            borderWidth: hairline,
            borderColor: mode === 'tree' ? colors.accent : colors.border,
            backgroundColor: mode === 'tree' || pressed ? colors.selection : colors.surface,
          })}
        >
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
            {uiText('File tree')}
          </Text>
        </Pressable>
      </View>

      {mode === 'intent' && (
        <View style={{ gap: 8 }}>
          {groups.map((group) => {
            const expanded =
              expandedOverrides[group.id] !== undefined
                ? expandedOverrides[group.id]
                : !group.foldedByDefault
            const proofColor =
              group.proofStatus === 'verified'
                ? colors.success
                : group.proofStatus === 'failed'
                  ? colors.error
                  : colors.muted
            return (
              <View
                key={group.id}
                style={{
                  borderWidth: hairline,
                  borderColor: colors.border,
                  borderRadius: 10,
                  backgroundColor: colors.surface,
                  overflow: 'hidden',
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => toggleGroup(group)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    backgroundColor: pressed ? colors.selection : colors.surface,
                  })}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.text, { fontSize: 14, fontWeight: '600' }]}>
                      {group.title}
                    </Text>
                    <Text style={[styles.muted, { fontSize: 12 }]}>{group.summary}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 2 }}>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                      {uiText('Impact {value0}', { value0: String(group.blastRadiusScore) })}
                    </Text>
                    <Text style={{ fontSize: 12, color: proofColor }}>{group.proofStatus}</Text>
                  </View>
                </Pressable>

                {expanded && (
                  <View
                    style={{
                      borderTopWidth: hairline,
                      borderColor: colors.border,
                    }}
                  >
                    {group.files.map((filePath) => {
                      const active = filePath === selectedPath
                      return (
                        <Pressable
                          key={filePath}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => onSelectFile(filePath)}
                          style={({ pressed }) => ({
                            paddingHorizontal: 12,
                            paddingVertical: 8,
                            backgroundColor: active
                              ? colors.selection
                              : pressed
                                ? colors.elevated
                                : 'transparent',
                          })}
                        >
                          <Text
                            numberOfLines={1}
                            style={{
                              fontSize: 13,
                              fontWeight: active ? '600' : '400',
                              color: active ? colors.accent : colors.text,
                            }}
                          >
                            {filePath}
                          </Text>
                        </Pressable>
                      )
                    })}
                  </View>
                )}
              </View>
            )
          })}
        </View>
      )}
    </View>
  )
}
