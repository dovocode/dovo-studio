import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Children, type ReactNode } from 'react'
import { designTokens } from '@dovo/design'
import type { ModelCatalog } from '@dovo/protocol'
import { View } from 'react-native'
import { Text } from '../ui/content/text'
import { Choice } from '../ui/controls/choice'
import { useTheme } from '../ui/theme'

/** How the model in use runs, one label and value per line. */
export function ModelOptions({ model, children }: { model?: string; children: ReactNode }) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const rows = Children.toArray(children)
  if (!rows.length) return null
  return (
    <View style={{ gap: 6 }}>
      <Text numberOfLines={1} style={[styles.muted, { paddingHorizontal: 4, fontSize: 13 }]}>
        <Text style={[styles.muted, { fontSize: 13, fontWeight: '600' }]}>{uiText('Options')}</Text>
        {!!model && ` · ${model}`}
      </Text>
      <View
        style={{
          borderRadius: designTokens.radius.card,
          backgroundColor: colors.surface,
          overflow: 'hidden',
        }}
      >
        {rows.map((row, index) => (
          <View
            key={index}
            style={{
              borderTopWidth: index ? (highContrast ? 1 : 0.5) : 0,
              borderTopColor: colors.border,
            }}
          >
            {row}
          </View>
        ))}
      </View>
    </View>
  )
}

export function ReasoningChoice({
  value,
  levels,
  defaultLevel,
  disabled,
  onChange,
}: {
  value: string
  levels: ModelCatalog['reasoning']
  defaultLevel?: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const uiText = useInterfaceText()
  const providerDefault = levels.find((level) => level.id === defaultLevel)?.name
  return (
    <Choice
      row
      alignValue="trailing"
      label={uiText('Reasoning level')}
      value={value}
      disabled={disabled}
      items={[
        {
          id: '',
          name: providerDefault
            ? uiText('Default ({value0})', { value0: providerDefault })
            : uiText('Provider default'),
        },
        ...levels.map(({ id, name }) => ({ id, name })),
      ]}
      onChange={onChange}
    />
  )
}
