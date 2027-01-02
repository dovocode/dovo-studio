import { useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  SECTION_FILTER_MAX_RULES,
  SECTION_FILTER_MAX_VALUE_LENGTH,
  changeSectionFilterRuleField,
  defaultSectionFilterRule,
  findSectionFilterField,
  isBooleanFilterOperator,
  isWildcardFilterOperator,
  sectionFilterModeLabels,
  sectionFilterModes,
  sectionFilterOperatorLabels,
  type SectionFilter,
  type SectionFilterFieldDef,
  type SectionFilterMode,
  type SectionFilterOperator,
  type SectionFilterRule,
  type SectionFilterSuggestions,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../content/text'
import { useTheme } from '../theme'
import { Action } from './action'
import { Choice } from './choice'
import { Field } from './field'
import { Icon } from './icon'

export type SectionFilterEditorProps<F extends string> = {
  fields: readonly SectionFilterFieldDef<F>[]
  value: SectionFilter<F> | undefined
  onChange: (next: SectionFilter<F> | undefined) => void
  suggestions?: SectionFilterSuggestions<F>
}

export function SectionFilterEditor<F extends string>({
  fields,
  value,
  onChange,
  suggestions,
}: SectionFilterEditorProps<F>) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const rules = value?.rules ?? []
  const mode: SectionFilterMode = value?.mode ?? 'all'
  const [expanded, setExpanded] = useState(() => rules.length > 0)

  const commitRules = (nextRules: SectionFilterRule<F>[], nextMode: SectionFilterMode = mode) => {
    if (nextRules.length === 0) {
      onChange(undefined)
      return
    }
    onChange({ mode: nextMode, rules: nextRules })
  }

  const addRule = () => {
    const rule = defaultSectionFilterRule(fields)
    if (!rule || rules.length >= SECTION_FILTER_MAX_RULES) return
    setExpanded(true)
    commitRules([...rules, rule])
  }

  const updateRule = (index: number, nextRule: SectionFilterRule<F>) => {
    commitRules(rules.map((entry, idx) => (idx === index ? nextRule : entry)))
  }

  const removeRule = (index: number) => {
    commitRules(rules.filter((_, idx) => idx !== index))
  }

  const hasMissingValues = rules.some((rule) => {
    if (isBooleanFilterOperator(rule.operator)) return false
    return !rule.value?.trim().length
  })

  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingHorizontal: 10,
          paddingVertical: 6,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((current) => !current)}
          style={{
            flex: 1,
            minHeight: 36,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Icon name={expanded ? 'down' : 'next'} size={14} color={colors.muted} />
          <Icon name="filters" size={14} color={colors.muted} />
          <Text style={[styles.caption, { fontWeight: '600', color: colors.text }]}>
            {uiText('Advanced filters')}
          </Text>
          {rules.length > 0 && (
            <View
              style={{
                borderRadius: 999,
                paddingHorizontal: 8,
                paddingVertical: 2,
                backgroundColor: colors.selection,
              }}
            >
              <Text style={[styles.caption, { color: colors.accent, fontWeight: '600' }]}>
                {rules.length}
              </Text>
            </View>
          )}
        </Pressable>

        {!expanded && rules.length === 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Add filter')}
            onPress={addRule}
            style={{
              minHeight: 36,
              paddingHorizontal: 10,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: colors.border,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Icon name="add" size={14} color={colors.accent} />
            <Text style={[styles.caption, { color: colors.accent }]}>{uiText('Add filter')}</Text>
          </Pressable>
        )}
      </View>

      {expanded && (
        <View
          style={{
            gap: 10,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            padding: 10,
          }}
        >
          {rules.length > 0 && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text style={styles.muted}>{uiText('Match')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {sectionFilterModes.map((candidate) => {
                  const selected = mode === candidate
                  const label = uiText(sectionFilterModeLabels[candidate])
                  return (
                    <Pressable
                      key={candidate}
                      accessibilityRole="button"
                      accessibilityLabel={`${uiText('Match')}: ${label}`}
                      accessibilityState={{ selected }}
                      onPress={() => commitRules(rules, candidate)}
                      style={{
                        minHeight: 36,
                        paddingHorizontal: 10,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: selected ? colors.accent : colors.border,
                        backgroundColor: selected ? colors.selection : 'transparent',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text
                        style={[styles.caption, { color: selected ? colors.accent : colors.text }]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            </View>
          )}

          {rules.length === 0 ? (
            <Text style={styles.muted}>
              {uiText('Combine rules on properties, patterns, or flags to narrow this section.')}
            </Text>
          ) : (
            <View style={{ gap: 10 }}>
              {rules.map((rule, index) => {
                const def = findSectionFilterField(fields, rule.field) ?? fields[0]
                if (!def) return null
                const isBool = isBooleanFilterOperator(rule.operator)
                const fieldSuggestions = suggestions?.[rule.field] ?? []
                const quickSuggestions =
                  !isBool && def.kind === 'text'
                    ? fieldSuggestions
                        .filter(
                          (item) => item.toLowerCase() !== (rule.value?.trim().toLowerCase() ?? ''),
                        )
                        .slice(0, 6)
                    : []
                const placeholder = isWildcardFilterOperator(rule.operator)
                  ? uiText('Use * or ? wildcards')
                  : def.placeholder
                    ? uiText(def.placeholder)
                    : uiText('Enter a value')

                return (
                  <View
                    key={`${rule.field}-${index}`}
                    testID={`Section filter rule ${index}`}
                    style={{
                      gap: 8,
                      padding: 10,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.elevated,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'flex-end',
                        gap: 8,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Choice
                          compact
                          pill
                          label={uiText('Filter field')}
                          value={rule.field}
                          items={fields.map((option) => ({
                            id: option.field,
                            name: uiText(option.label),
                          }))}
                          onChange={(nextField) =>
                            updateRule(
                              index,
                              changeSectionFilterRuleField(rule, nextField as F, fields),
                            )
                          }
                        />
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={uiText('Remove filter')}
                        onPress={() => removeRule(index)}
                        style={{
                          minWidth: 36,
                          minHeight: 36,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: colors.border,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Icon name="close" size={14} color={colors.text} />
                      </Pressable>
                    </View>

                    <Choice
                      compact
                      pill
                      label={uiText('Filter operator')}
                      value={rule.operator}
                      items={def.operators.map((op) => ({
                        id: op,
                        name: uiText(sectionFilterOperatorLabels[op]),
                      }))}
                      onChange={(nextOp) => {
                        const operator = nextOp as SectionFilterOperator
                        updateRule(index, {
                          field: rule.field,
                          operator,
                          ...(isBooleanFilterOperator(operator) ? {} : { value: rule.value ?? '' }),
                        })
                      }}
                    />

                    {!isBool && def.kind === 'enum' && def.options && (
                      <Choice
                        compact
                        pill
                        label={uiText('Filter value')}
                        value={rule.value ?? def.options[0]?.value ?? ''}
                        items={def.options.map((opt) => ({
                          id: opt.value,
                          name: uiText(opt.label),
                        }))}
                        onChange={(nextValue) => updateRule(index, { ...rule, value: nextValue })}
                      />
                    )}

                    {!isBool && def.kind === 'text' && (
                      <View style={{ gap: 6 }}>
                        <Field
                          label={uiText('Filter value')}
                          placeholder={placeholder}
                          maxLength={SECTION_FILTER_MAX_VALUE_LENGTH}
                          autoCapitalize="none"
                          autoCorrect={false}
                          value={rule.value ?? ''}
                          onChangeText={(nextValue) =>
                            updateRule(index, { ...rule, value: nextValue })
                          }
                        />
                        {quickSuggestions.length > 0 && (
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            {quickSuggestions.map((item) => (
                              <Pressable
                                key={item}
                                accessibilityRole="button"
                                accessibilityLabel={item}
                                onPress={() => updateRule(index, { ...rule, value: item })}
                                style={{
                                  minHeight: 36,
                                  paddingHorizontal: 10,
                                  borderRadius: 999,
                                  borderWidth: 1,
                                  borderColor: colors.border,
                                  backgroundColor: colors.surface,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                              >
                                <Text numberOfLines={1} style={styles.caption}>
                                  {item}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        )}
                      </View>
                    )}
                  </View>
                )
              })}
            </View>
          )}

          {hasMissingValues && (
            <Text style={[styles.caption, { color: colors.error }]}>
              {uiText('Fill in every filter value to save.')}
            </Text>
          )}

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Action
                compact
                variant="outline"
                disabled={rules.length >= SECTION_FILTER_MAX_RULES}
                label={uiText('Add filter')}
                onPress={addRule}
              />
            </View>
            {rules.length > 0 && (
              <Action
                compact
                secondary
                label={uiText('Clear filters')}
                onPress={() => onChange(undefined)}
              />
            )}
          </View>
        </View>
      )}
    </View>
  )
}
