import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  mcpPresetCategories,
  mcpPresets,
  mcpPresetServer,
  type McpPreset,
  type McpPresetCategory,
} from '@dovo/protocol'
import { copyText } from '../ui/content/clipboard'
import { Text } from '../ui/content/text'
import { Field } from '../ui/controls/field'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import type { ResourceSelection } from './editor'

const authLabels: Record<McpPreset['authMode'], string> = {
  oauth: 'Built-in OAuth',
  'local-oauth': 'Local OAuth',
  token: 'Token / Env',
  cli: 'Official CLI',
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
  const [expandedCliId, setExpandedCliId] = useState<string | null>(null)
  const [copiedCommand, setCopiedCommand] = useState('')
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
      <ScrollView horizontal persistentScrollbar={false} contentContainerStyle={{ gap: 8 }}>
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
                backgroundColor: pressed || active ? colors.selection : colors.surface,
                borderWidth: active && highContrast ? 1 : 0,
                borderColor: colors.text,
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
        {visible.map((preset) => {
          const expanded = preset.authMode === 'cli' && expandedCliId === preset.id
          return (
            <View
              key={preset.id}
              style={[styles.card, { backgroundColor: colors.surface, gap: 8 }]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={preset.authMode === 'cli' ? { expanded } : undefined}
                onPress={() => {
                  if (preset.authMode === 'cli') {
                    setExpandedCliId((current) => (current === preset.id ? null : preset.id))
                    return
                  }
                  onSelect({
                    kind: 'mcp',
                    value: mcpPresetServer(preset, existingNames),
                    notes: preset.setupNotes,
                  })
                }}
                style={({ pressed }) => ({
                  minHeight: 44,
                  gap: 4,
                  borderRadius: 8,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <View
                  style={[
                    styles.row,
                    { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'nowrap' },
                  ]}
                >
                  <Text style={[styles.text, { fontWeight: '600', flexShrink: 1 }]}>
                    {preset.name}
                  </Text>
                  <View
                    style={{
                      borderRadius: 999,
                      backgroundColor: colors.selection,
                      paddingHorizontal: 8,
                      paddingVertical: 2,
                    }}
                  >
                    <Text style={[styles.muted, { fontSize: 12, color: colors.text }]}>
                      {authLabels[preset.authMode]}
                    </Text>
                  </View>
                </View>
                <Text style={styles.muted}>{preset.description}</Text>
              </Pressable>
              {expanded && preset.authMode === 'cli' && (
                <View
                  style={{
                    gap: 8,
                    paddingTop: 6,
                    borderTopWidth: 1,
                    borderTopColor: colors.border,
                  }}
                >
                  {preset.setupNotes.map((note) => (
                    <Text key={note} style={styles.muted}>
                      {note}
                    </Text>
                  ))}
                  {preset.commands.map((step) => (
                    <Pressable
                      key={step.label}
                      accessibilityRole="button"
                      onPress={() => {
                        void copyText(step.command).then(() => setCopiedCommand(step.command))
                      }}
                      style={({ pressed }) => ({
                        borderRadius: 10,
                        backgroundColor: pressed ? colors.selection : colors.background,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        gap: 2,
                      })}
                    >
                      <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                        {step.label} ·{' '}
                        {copiedCommand === step.command ? uiText('Copied') : uiText('Copy')}
                      </Text>
                      <Text style={[styles.muted, { fontSize: 12 }]}>{step.command}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          )
        })}
        {!visible.length && (
          <View style={{ paddingVertical: 24, alignItems: 'center' }}>
            <Text style={styles.muted}>{uiText('No matching presets.')}</Text>
          </View>
        )}
      </View>
    </Sheet>
  )
}
