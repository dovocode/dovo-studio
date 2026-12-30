import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { UnifiedMdxBlockSpec } from '@dovo/protocol'
import { View } from 'react-native'
import { Text } from './text'
import {
  MDX_HORIZONTAL_SCROLL_PROPS,
  MdxBadge,
  MdxDivider,
  MdxPanel,
  MdxPressable,
  useMdxType,
} from './mdx-primitives'
import { AppScrollView as ScrollView } from '../layout/scroll'
import { useTheme } from '../theme'
import { normalizeUnifiedMdxBlock } from './unified-mdx-logic'

export {
  normalizeUnifiedMdxBlock,
  parseUnifiedMdxBlockSpec,
  type NormalizedChecklistRow,
  type NormalizedFindingRow,
  type NormalizedMetricTile,
  type NormalizedStepRow,
  type NormalizedTableBlock,
  type NormalizedUnifiedMdxBlock,
} from './unified-mdx-logic'

/** Native mobile adapter rendering schema-compiled UnifiedMdxBlockSpec blocks. */
export function UnifiedMdxBlockView({
  spec,
  onToggleChecklistItem,
}: {
  spec: UnifiedMdxBlockSpec
  onToggleChecklistItem?: (itemId: string, nextChecked: boolean) => void
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const type = useMdxType()
  const model = normalizeUnifiedMdxBlock(spec)

  const header = model.title ? (
    <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8 }}>
      <Text style={[type.title, { color: colors.text }]}>{model.title}</Text>
    </View>
  ) : null

  if (model.kind === 'Checklist') {
    return (
      <MdxPanel>
        {header}
        {model.items.map((item, idx) => (
          <View key={item.id}>
            {idx > 0 && <MdxDivider insetLeft={14} />}
            <MdxPressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.checked }}
              accessibilityLabel={item.label}
              disabled={!onToggleChecklistItem}
              onPress={() => onToggleChecklistItem?.(item.id, !item.checked)}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 10,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <MdxBadge
                label={item.checked ? uiText('Done') : uiText('Open')}
                color={item.checked ? colors.success : colors.muted}
                mutedBackground={!item.checked}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[type.rowTitle, { color: colors.text }]}>{item.label}</Text>
                {!!item.detail && (
                  <Text style={[type.secondary, { color: colors.muted }]}>{item.detail}</Text>
                )}
              </View>
            </MdxPressable>
          </View>
        ))}
      </MdxPanel>
    )
  }

  if (model.kind === 'Steps') {
    return (
      <MdxPanel>
        {header}
        {model.items.map((step, idx) => {
          const statusColor =
            step.status === 'done'
              ? colors.success
              : step.status === 'failed'
                ? colors.error
                : step.status === 'active'
                  ? colors.accent
                  : colors.muted
          return (
            <View key={step.id}>
              {idx > 0 && <MdxDivider insetLeft={14} />}
              <View
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 10,
                }}
              >
                <MdxBadge label={String(idx + 1)} color={statusColor} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[type.rowTitle, { color: colors.text }]}>{step.title}</Text>
                  {!!step.detail && (
                    <Text style={[type.secondary, { color: colors.muted }]}>{step.detail}</Text>
                  )}
                </View>
                <MdxBadge
                  label={step.status}
                  color={statusColor}
                  mutedBackground={step.status === 'pending'}
                />
              </View>
            </View>
          )
        })}
      </MdxPanel>
    )
  }

  if (model.kind === 'Table') {
    return (
      <MdxPanel style={{ width: '100%', overflow: 'hidden' }}>
        {header}
        <ScrollView {...MDX_HORIZONTAL_SCROLL_PROPS} style={{ width: '100%' }}>
          <View>
            <View
              style={{ flexDirection: 'row', paddingHorizontal: 14, paddingVertical: 8, gap: 16 }}
            >
              {model.table.columns.map((col) => (
                <Text
                  key={col}
                  style={[type.label, { color: colors.muted, minWidth: 96, fontWeight: '600' }]}
                >
                  {col}
                </Text>
              ))}
            </View>
            {model.table.rows.map((row, rowIdx) => (
              <View key={`row-${rowIdx}`}>
                <MdxDivider />
                <View
                  style={{
                    flexDirection: 'row',
                    paddingHorizontal: 14,
                    paddingVertical: 9,
                    gap: 16,
                  }}
                >
                  {row.map((cell, cellIdx) => (
                    <Text
                      key={`cell-${rowIdx}-${cellIdx}`}
                      style={[type.secondary, type.tabular, { color: colors.text, minWidth: 96 }]}
                    >
                      {cell}
                    </Text>
                  ))}
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      </MdxPanel>
    )
  }

  if (model.kind === 'MetricGrid') {
    return (
      <MdxPanel padded>
        {model.title && (
          <Text style={[type.title, { color: colors.text, marginBottom: 10 }]}>{model.title}</Text>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {model.items.map((metric) => (
            <View
              key={metric.id}
              style={{
                minWidth: 132,
                flexGrow: 1,
                padding: 10,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.elevated,
                gap: 4,
              }}
            >
              <Text style={[type.label, { color: colors.muted }]}>{metric.label}</Text>
              <Text style={[type.metric, { color: colors.text }]}>{metric.value}</Text>
              {!!metric.delta && <MdxBadge label={metric.delta} color={colors.accent} />}
            </View>
          ))}
        </View>
      </MdxPanel>
    )
  }

  return (
    <MdxPanel>
      {header}
      {model.items.map((finding, idx) => {
        const badgeColor =
          finding.severity === 'critical' || finding.severity === 'high'
            ? colors.error
            : finding.severity === 'medium'
              ? colors.warning
              : colors.accent
        return (
          <View key={finding.id}>
            {idx > 0 && <MdxDivider insetLeft={14} />}
            <View style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <MdxBadge label={finding.severity} color={badgeColor} />
                <Text style={[type.rowTitle, { color: colors.text, flex: 1 }]}>
                  {finding.title}
                </Text>
              </View>
              {!!finding.location && (
                <Text style={[type.code, { color: colors.muted }]}>{finding.location}</Text>
              )}
              {!!finding.summary && (
                <Text style={[type.secondary, { color: colors.text }]}>{finding.summary}</Text>
              )}
            </View>
          </View>
        )
      })}
    </MdxPanel>
  )
}
