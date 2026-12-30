import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { UnifiedMdxBlockSpec } from '@dovo/protocol'
import { useMemo, useState, type ReactNode } from 'react'
import { View, useWindowDimensions } from 'react-native'
import { Text } from './text'
import {
  MDX_HORIZONTAL_SCROLL_PROPS,
  MdxBadge,
  MdxDivider,
  MdxPanel,
  MdxPressable,
  useMdxType,
} from './mdx-primitives'
import { clampMdxTableContainerWidth, computeMdxTableLayout } from './mdx-table-layout'
import { AppScrollView as ScrollView } from '../layout/scroll'
import { useTheme } from '../theme'
import { normalizeUnifiedMdxBlock, type NormalizedTableBlock } from './unified-mdx-logic'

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
    return <UnifiedMdxTable header={header} table={model.table} />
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

function UnifiedMdxTable({ header, table }: { header: ReactNode; table: NormalizedTableBlock }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const { width: windowWidth } = useWindowDimensions()
  const [containerWidth, setContainerWidth] = useState(() =>
    Math.max(260, Math.round(windowWidth - 40)),
  )
  const layout = useMemo(
    () =>
      computeMdxTableLayout({
        headers: table.columns,
        rows: table.rows,
        containerWidth,
        fontScale: type.scale,
      }),
    [table.columns, table.rows, containerWidth, type.scale],
  )
  const handleLayout = (event: { nativeEvent: { layout: { width: number } } }) => {
    const rawMeasured = event.nativeEvent.layout.width
    if (rawMeasured <= 0) return
    const measured = clampMdxTableContainerWidth(rawMeasured, windowWidth)
    if (Math.abs(measured - containerWidth) > 4) setContainerWidth(measured)
  }
  return (
    <MdxPanel style={{ width: '100%', minWidth: 0, overflow: 'hidden' }}>
      <View onLayout={handleLayout} style={{ width: '100%', minWidth: 0 }}>
        {header}
        {layout.mode === 'stack' ? (
          <View>
            {table.rows.map((row, rowIdx) => (
              <View key={`row-${rowIdx}`}>
                {(rowIdx > 0 || !!header) && <MdxDivider insetLeft={14} />}
                <View style={{ paddingHorizontal: 14, paddingVertical: 11, gap: 6 }}>
                  {!!row[0] && (
                    <Text style={[type.rowTitle, { color: colors.text }]}>{row[0]}</Text>
                  )}
                  {row.slice(1).map((cell, offset) => {
                    if (!cell) return null
                    const column = table.columns[offset + 1]
                    return (
                      <View key={offset} style={{ gap: 2 }}>
                        {!!column && (
                          <Text style={[type.label, { color: colors.muted }]}>{column}</Text>
                        )}
                        <Text style={[type.secondary, type.tabular, { color: colors.text }]}>
                          {cell}
                        </Text>
                      </View>
                    )
                  })}
                </View>
              </View>
            ))}
          </View>
        ) : (
          <ScrollView
            {...MDX_HORIZONTAL_SCROLL_PROPS}
            scrollEnabled={layout.mode === 'scroll'}
            showsHorizontalScrollIndicator={layout.mode === 'scroll'}
            persistentScrollbar={layout.mode === 'scroll'}
            style={{ width: '100%', maxWidth: '100%', flexGrow: 0 }}
            contentContainerStyle={{ width: layout.totalWidth }}
          >
            <View style={{ width: layout.totalWidth }}>
              <View style={{ flexDirection: 'row' }}>
                {table.columns.map((col, colIdx) => (
                  <View
                    key={`${col}-${colIdx}`}
                    style={{
                      width: layout.columnWidths[colIdx] ?? 110,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={[type.label, { color: colors.muted, fontWeight: '600' }]}>
                      {col}
                    </Text>
                  </View>
                ))}
              </View>
              {table.rows.map((row, rowIdx) => (
                <View key={`row-${rowIdx}`}>
                  <MdxDivider />
                  <View style={{ flexDirection: 'row' }}>
                    {row.map((cell, cellIdx) => (
                      <View
                        key={`cell-${rowIdx}-${cellIdx}`}
                        style={{
                          width: layout.columnWidths[cellIdx] ?? 110,
                          paddingHorizontal: 12,
                          paddingVertical: 9,
                          justifyContent: 'center',
                        }}
                      >
                        <Text
                          style={[
                            type.secondary,
                            type.tabular,
                            {
                              color: colors.text,
                              fontWeight: cellIdx === 0 ? '600' : '400',
                            },
                          ]}
                        >
                          {cell}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          </ScrollView>
        )}
      </View>
    </MdxPanel>
  )
}
