import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  mcpPresetCategories,
  mcpPresets,
  mcpPresetServer,
  type McpPreset,
  type McpPresetCategory,
} from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { Field } from '../ui/controls/field'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import type { ResourceSelection } from './editor'

const authLabels: Record<McpPreset['authMode'], string> = {
  oauth: 'Built-in OAuth',
  'local-oauth': 'Local OAuth',
  token: 'Token / Env',
}

export function McpPresetPicker({
  scope,
  existingNames = [],
  onSelect,
  onClose,
}: {
  scope: string
  existingNames?: string[]
  onSelect: (entry: ResourceSelection) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const [category, setCategory] = useState<'all' | McpPresetCategory>('all')
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const visible = mcpPresets.filter(
    (preset) =>
      (category === 'all' || preset.category === category) &&
      (!needle ||
        preset.name.toLowerCase().includes(needle) ||
        preset.description.toLowerCase().includes(needle) ||
        preset.id.toLowerCase().includes(needle)),
  )

  return (
    <Sheet title={uiText('MCP presets')} onClose={onClose}>
      <Text style={styles.muted}>
        {uiText('Connect Gmail, Outlook, calendars, and productivity tools to {value0}.', {
          value0: scope,
        })}
      </Text>
      <Field
        label={uiText('Search')}
        value={query}
        onChangeText={setQuery}
        placeholder={uiText('Gmail, Outlook, Calendar, Notion…')}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {(
          [{ id: 'all' as const, label: 'All' }, ...mcpPresetCategories] as ReadonlyArray<{
            id: 'all' | McpPresetCategory
            label: string
          }>
        ).map((item) => {
          const active = category === item.id
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setCategory(item.id)}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 14,
                justifyContent: 'center',
                borderRadius: 999,
                backgroundColor: active ? colors.selection : colors.surface,
                borderWidth: active && highContrast ? 1 : 0,
                borderColor: colors.text,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: active ? '600' : '400',
                  color: active ? colors.text : colors.muted,
                }}
              >
                {item.label}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>
      <View style={{ gap: 8 }}>
        {visible.map((preset) => (
          <Pressable
            key={preset.id}
            accessibilityRole="button"
            onPress={() =>
              onSelect({
                kind: 'mcp',
                value: mcpPresetServer(preset, existingNames),
                notes: preset.setupNotes,
              })
            }
            style={({ pressed }) => [
              styles.card,
              {
                minHeight: 56,
                backgroundColor: pressed ? colors.selection : colors.surface,
              },
            ]}
          >
            <View
              style={[
                styles.row,
                { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'nowrap' },
              ]}
            >
              <Text style={[styles.text, { fontWeight: '600', flexShrink: 1 }]}>{preset.name}</Text>
              <View
                style={{
                  borderRadius: 999,
                  backgroundColor: colors.selection,
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                }}
              >
                <Text style={[styles.muted, { fontSize: 11, color: colors.text }]}>
                  {authLabels[preset.authMode]}
                </Text>
              </View>
            </View>
            <Text style={styles.muted}>{preset.description}</Text>
          </Pressable>
        ))}
        {!visible.length && (
          <View style={{ paddingVertical: 24, alignItems: 'center' }}>
            <Text style={styles.muted}>{uiText('No matching presets.')}</Text>
          </View>
        )}
      </View>
    </Sheet>
  )
}
