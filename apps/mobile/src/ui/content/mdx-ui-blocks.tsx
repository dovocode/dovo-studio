import { createContext, lazy, Suspense, useContext, useState } from 'react'
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import Svg, { Circle, Path, Polygon, Polyline } from 'react-native-svg'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type {
  MdxUiBlock,
  MdxUiCalloutVariant,
  MdxUiChangeType,
  MdxUiChecklistStatus,
  MdxUiFileTreeEntry,
  MdxUiFindingNode,
  MdxUiFindingSeverity,
  MdxUiGap,
  MdxUiHttpMethod,
  MdxUiLogLevel,
  MdxUiMilestoneStatus,
  MdxUiNode,
  MdxUiStatusDotKind,
  MdxUiStepStatus,
  MdxUiTestStatus,
  MdxUiTimelineStatus,
  MdxUiTone,
} from '@dovo/protocol'
import { CodeBlock } from './code-block'
import { openAppLink } from './open-link'
import { Text } from './text'
import { useTheme, type MobileTheme } from '../theme'

const MobileOpenFileContext = createContext<((path: string) => void) | undefined>(undefined)

const MermaidDiagram = lazy(() =>
  import('./mermaid-diagram').then((module) => ({ default: module.MermaidDiagram })),
)
const monoFont = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

function toneColor(colors: MobileTheme['colors'], tone: MdxUiTone): string {
  switch (tone) {
    case 'success':
      return colors.success
    case 'warning':
      return colors.warning
    case 'danger':
      return colors.error
    case 'info':
      return colors.accent
    default:
      return colors.text
  }
}

function calloutColor(colors: MobileTheme['colors'], variant: MdxUiCalloutVariant): string {
  switch (variant) {
    case 'success':
      return colors.success
    case 'warning':
      return colors.warning
    case 'danger':
      return colors.error
    case 'note':
      return colors.syntaxKeyword
    default:
      return colors.accent
  }
}

function stepColor(colors: MobileTheme['colors'], status: MdxUiStepStatus): string {
  switch (status) {
    case 'done':
      return colors.success
    case 'error':
      return colors.error
    case 'active':
      return colors.accent
    default:
      return colors.muted
  }
}

function timelineColor(colors: MobileTheme['colors'], status: MdxUiTimelineStatus): string {
  switch (status) {
    case 'done':
      return colors.success
    case 'warning':
      return colors.warning
    case 'error':
      return colors.error
    case 'active':
      return colors.accent
    default:
      return colors.muted
  }
}

function severityColor(colors: MobileTheme['colors'], severity: MdxUiFindingSeverity): string {
  switch (severity) {
    case 'critical':
    case 'high':
      return colors.error
    case 'medium':
      return colors.warning
    case 'low':
      return colors.accent
    default:
      return colors.muted
  }
}

function checklistSymbol(status: MdxUiChecklistStatus): string {
  switch (status) {
    case 'pass':
      return '✓'
    case 'fail':
      return '✕'
    case 'skip':
      return '−'
    default:
      return '○'
  }
}

function checklistColor(colors: MobileTheme['colors'], status: MdxUiChecklistStatus): string {
  switch (status) {
    case 'pass':
      return colors.success
    case 'fail':
      return colors.error
    default:
      return colors.muted
  }
}

function httpMethodColor(colors: MobileTheme['colors'], method: MdxUiHttpMethod): string {
  switch (method) {
    case 'POST':
      return colors.success
    case 'PUT':
    case 'PATCH':
      return colors.warning
    case 'DELETE':
      return colors.error
    case 'GET':
      return colors.accent
    default:
      return colors.muted
  }
}

function logLevelColor(colors: MobileTheme['colors'], level: MdxUiLogLevel): string {
  switch (level) {
    case 'error':
      return colors.error
    case 'warn':
      return colors.warning
    case 'info':
      return colors.accent
    default:
      return colors.muted
  }
}

function MobileFileRefPill({
  path,
  line,
  endLine,
  label,
}: {
  path: string
  line?: number
  endLine?: number
  label?: string
}) {
  const { colors } = useTheme()
  const onOpenFile = useContext(MobileOpenFileContext)
  const loc = line !== undefined ? (endLine ? `:${line}-${endLine}` : `:${line}`) : ''
  const text = label ? `${label} (${path}${loc})` : `${path}${loc}`
  const pill = (
    <View
      style={{
        alignSelf: 'flex-start',
        borderWidth: 0.5,
        borderColor: colors.border,
        backgroundColor: colors.elevated,
        borderRadius: 6,
        paddingHorizontal: 8,
        paddingVertical: 4,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          fontFamily: monoFont,
          fontSize: 12,
          color: onOpenFile ? colors.accent : colors.text,
        }}
      >
        {text}
      </Text>
    </View>
  )
  if (!onOpenFile) return pill
  return (
    <Pressable accessibilityRole="button" onPress={() => onOpenFile(path)}>
      {pill}
    </Pressable>
  )
}

function MobileFindingCard({ node }: { node: MdxUiFindingNode }) {
  const { colors, highContrast } = useTheme()
  const uiText = useInterfaceText()
  const borderWidth = highContrast ? 1 : 0.5
  const color = severityColor(colors, node.severity)
  return (
    <View
      style={[
        styles.callout,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth,
          borderLeftColor: color,
          borderLeftWidth: 3,
          gap: 6,
        },
      ]}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <View
          style={[styles.badgePill, { borderColor: `${color}55`, backgroundColor: `${color}1a` }]}
        >
          <Text style={[styles.badgeText, { color, textTransform: 'uppercase' }]}>
            {node.severity}
          </Text>
        </View>
        <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text, flexShrink: 1 }}>
          {node.title}
        </Text>
        {node.rule ? (
          <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
            {node.rule}
          </Text>
        ) : null}
      </View>
      {node.file ? (
        <MobileFileRefPill path={node.file} line={node.line} endLine={node.endLine} />
      ) : null}
      {node.children.length > 0 ? (
        <View style={styles.childStack}>
          {node.children.map((child, idx) => (
            <MobileMdxNode key={idx} node={child} />
          ))}
        </View>
      ) : null}
      {node.fix ? (
        <View
          style={{
            borderRadius: 8,
            backgroundColor: `${colors.success}18`,
            borderWidth: 0.5,
            borderColor: `${colors.success}40`,
            paddingHorizontal: 8,
            paddingVertical: 6,
          }}
        >
          <Text style={{ fontSize: 12, color: colors.text }}>
            <Text style={{ fontWeight: '700', color: colors.success }}>{uiText('Fix:')} </Text>
            <Text style={{ fontFamily: monoFont, fontSize: 11.5 }}>{node.fix}</Text>
          </Text>
        </View>
      ) : null}
    </View>
  )
}

function MobileHttpCard({ node }: { node: Extract<MdxUiNode, { kind: 'http' }> }) {
  const { colors, highContrast } = useTheme()
  const borderWidth = highContrast ? 1 : 0.5
  const [tab, setTab] = useState<'response' | 'request'>(node.response ? 'response' : 'request')
  const activePayload = tab === 'request' ? node.request : node.response
  const methodColor = httpMethodColor(colors, node.method)
  const statusColor =
    node.status === undefined
      ? colors.muted
      : node.status < 300
        ? colors.success
        : node.status < 400
          ? colors.accent
          : node.status < 500
            ? colors.warning
            : colors.error

  return (
    <View
      style={[
        styles.cardBox,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth,
          padding: 0,
          overflow: 'hidden',
        },
      ]}
    >
      <View
        style={[
          styles.panelHeader,
          { borderBottomColor: colors.border, backgroundColor: colors.elevated, flexWrap: 'wrap' },
        ]}
      >
        <View
          style={{
            borderRadius: 5,
            borderWidth: 0.5,
            borderColor: `${methodColor}55`,
            backgroundColor: `${methodColor}1a`,
            paddingHorizontal: 6,
            paddingVertical: 2,
          }}
        >
          <Text
            style={{ fontFamily: monoFont, fontSize: 11, fontWeight: '700', color: methodColor }}
          >
            {node.method}
          </Text>
        </View>
        <Text
          numberOfLines={1}
          style={{ fontFamily: monoFont, fontSize: 12.5, color: colors.text, flex: 1 }}
        >
          {node.path}
        </Text>
        {node.status !== undefined ? (
          <Text
            style={{ fontFamily: monoFont, fontSize: 11.5, fontWeight: '700', color: statusColor }}
          >
            {String(node.status)}
          </Text>
        ) : null}
        {node.duration ? (
          <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
            {node.duration}
          </Text>
        ) : null}
      </View>
      {node.request || node.response ? (
        <View>
          {node.request && node.response ? (
            <View
              style={[styles.tabBar, { borderBottomWidth: 0.5, borderBottomColor: colors.border }]}
            >
              {(['request', 'response'] as const).map((key) => {
                const selected = tab === key
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => setTab(key)}
                    style={[
                      styles.tabButton,
                      selected ? { backgroundColor: colors.elevated } : undefined,
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: selected ? '600' : '500',
                        color: selected ? colors.text : colors.muted,
                      }}
                    >
                      {key === 'request' ? 'Request' : 'Response'}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          ) : null}
          {activePayload ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Text
                selectable
                style={{
                  fontFamily: monoFont,
                  fontSize: 12,
                  lineHeight: 18,
                  color: colors.text,
                  padding: 10,
                }}
              >
                {activePayload}
              </Text>
            </ScrollView>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

function MobileCommandCard({ node }: { node: Extract<MdxUiNode, { kind: 'command' }> }) {
  const { colors, highContrast } = useTheme()
  const borderWidth = highContrast ? 1 : 0.5
  const [active, setActive] = useState(0)
  const current = node.variants[Math.min(active, node.variants.length - 1)]!

  return (
    <View
      style={[
        styles.cardBox,
        {
          backgroundColor: colors.elevated,
          borderColor: colors.border,
          borderWidth,
          padding: 0,
          overflow: 'hidden',
        },
      ]}
    >
      {node.title || node.cwd || node.variants.length > 1 ? (
        <View
          style={[
            styles.panelHeader,
            { borderBottomColor: colors.border, backgroundColor: colors.surface, flexWrap: 'wrap' },
          ]}
        >
          {node.title ? (
            <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
              {node.title}
            </Text>
          ) : null}
          {node.cwd ? (
            <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted, flex: 1 }}>
              {node.cwd}
            </Text>
          ) : null}
          {node.variants.length > 1 ? (
            <View style={{ flexDirection: 'row', gap: 4 }}>
              {node.variants.map((variant, idx) => {
                const selected = idx === active
                return (
                  <Pressable
                    key={idx}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => setActive(idx)}
                    style={[
                      styles.tabButton,
                      selected ? { backgroundColor: colors.elevated } : undefined,
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: selected ? '600' : '500',
                        color: selected ? colors.text : colors.muted,
                      }}
                    >
                      {variant.label ?? `Option ${idx + 1}`}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          ) : null}
        </View>
      ) : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text
          selectable
          style={{
            fontFamily: monoFont,
            fontSize: 12.5,
            color: colors.text,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          {`$ ${current.command}`}
        </Text>
      </ScrollView>
    </View>
  )
}

function MobileSparklineCard({ node }: { node: Extract<MdxUiNode, { kind: 'sparkline' }> }) {
  const { colors, highContrast } = useTheme()
  const borderWidth = highContrast ? 1 : 0.5
  const width = 148
  const height = 40
  const pad = 4
  const min = Math.min(...node.values)
  const max = Math.max(...node.values)
  const span = max - min || 1
  const points = node.values.map((v, idx) => {
    const x = pad + (idx / Math.max(1, node.values.length - 1)) * (width - pad * 2)
    const y = height - pad - ((v - min) / span) * (height - pad * 2)
    return { x, y }
  })
  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`
  const stroke = toneColor(colors, node.tone)
  const last = points[points.length - 1]!
  const latest =
    node.value ?? `${node.values[node.values.length - 1]}${node.unit ? ` ${node.unit}` : ''}`

  return (
    <View
      style={[
        styles.cardBox,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        },
      ]}
    >
      <View style={{ flex: 1 }}>
        {node.label ? (
          <Text style={[styles.metricLabel, { color: colors.muted }]}>{node.label}</Text>
        ) : null}
        <View style={styles.metricValueRow}>
          <Text style={[styles.metricValue, { color: colors.text, fontSize: 18 }]}>{latest}</Text>
          {node.delta ? (
            <Text style={[styles.metricDelta, { color: stroke }]}>{node.delta}</Text>
          ) : null}
        </View>
      </View>
      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <Polygon points={area} fill={stroke} fillOpacity={0.16} />
        <Polyline
          points={line}
          fill="none"
          stroke={stroke}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Circle cx={last.x} cy={last.y} r={3} fill={stroke} />
      </Svg>
    </View>
  )
}

function MobileDonutChartCard({ node }: { node: Extract<MdxUiNode, { kind: 'donut-chart' }> }) {
  const { colors, highContrast } = useTheme()
  const borderWidth = highContrast ? 1 : 0.5
  const total = node.slices.reduce((sum, s) => sum + s.value, 0) || 1
  const size = 104
  const radius = 38
  const circumference = 2 * Math.PI * radius
  let cumulative = 0

  return (
    <View
      style={[
        styles.cardBox,
        { backgroundColor: colors.surface, borderColor: colors.border, borderWidth, gap: 10 },
      ]}
    >
      {node.title ? (
        <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>{node.title}</Text>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <Svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            style={{ transform: [{ rotate: '-90deg' }] }}
          >
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={colors.border}
              strokeWidth={11}
            />
            {node.slices.map((slice, idx) => {
              const frac = slice.value / total
              const dash = frac * circumference
              const offset = -cumulative * circumference
              cumulative += frac
              return (
                <Circle
                  key={idx}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={toneColor(colors, slice.tone)}
                  strokeWidth={11}
                  strokeDasharray={`${dash} ${circumference - dash}`}
                  strokeDashoffset={offset}
                />
              )
            })}
          </Svg>
          {node.centerValue || node.centerLabel ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                inset: 0,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {node.centerValue ? (
                <Text style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>
                  {node.centerValue}
                </Text>
              ) : null}
              {node.centerLabel ? (
                <Text style={{ fontSize: 10, color: colors.muted }}>{node.centerLabel}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
        <View style={{ flex: 1, minWidth: 140, gap: 6 }}>
          {node.slices.map((slice, idx) => {
            const pct = Math.round((slice.value / total) * 100)
            return (
              <View
                key={idx}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <View
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: 5,
                      backgroundColor: toneColor(colors, slice.tone),
                    }}
                  />
                  <Text numberOfLines={1} style={{ fontSize: 12.5, color: colors.muted, flex: 1 }}>
                    {slice.label}
                  </Text>
                </View>
                <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
                  {`${slice.value}${node.unit ? ` ${node.unit}` : ''} (${pct}%)`}
                </Text>
              </View>
            )
          })}
        </View>
      </View>
    </View>
  )
}

function MobileFileTreeEntry({ entry, depth = 0 }: { entry: MdxUiFileTreeEntry; depth?: number }) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(entry.kind === 'folder' ? entry.open : false)
  const indent = depth * 14
  if (entry.kind === 'file') {
    const badgeColor = toneColor(colors, entry.tone)
    return (
      <View style={[styles.treeRow, { paddingLeft: indent }]}>
        <Text style={{ fontFamily: monoFont, fontSize: 12.5, color: colors.text, flex: 1 }}>
          · {entry.name}
        </Text>
        {entry.badge ? (
          <View
            style={[
              styles.badgePill,
              { borderColor: `${badgeColor}44`, backgroundColor: `${badgeColor}18` },
            ]}
          >
            <Text style={[styles.badgeText, { color: badgeColor }]}>{entry.badge}</Text>
          </View>
        ) : null}
      </View>
    )
  }
  const badgeColor = toneColor(colors, entry.tone)
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={[styles.treeRow, { paddingLeft: indent }]}
      >
        <Text
          style={{
            fontFamily: monoFont,
            fontSize: 12.5,
            fontWeight: '600',
            color: colors.text,
            flex: 1,
          }}
        >
          {open ? '▾ ' : '▸ '}
          {entry.name}/
        </Text>
        {entry.badge ? (
          <View
            style={[
              styles.badgePill,
              { borderColor: `${badgeColor}44`, backgroundColor: `${badgeColor}18` },
            ]}
          >
            <Text style={[styles.badgeText, { color: badgeColor }]}>{entry.badge}</Text>
          </View>
        ) : null}
      </Pressable>
      {open
        ? entry.children.map((child, idx) => (
            <MobileFileTreeEntry key={`${child.name}-${idx}`} entry={child} depth={depth + 1} />
          ))
        : null}
    </View>
  )
}

function gapSize(gap: MdxUiGap): number {
  return gap === 'sm' ? 8 : gap === 'lg' ? 16 : 12
}

function MobileTabsNode({ node }: { node: Extract<MdxUiNode, { kind: 'tabs' }> }) {
  const { colors, highContrast } = useTheme()
  const [active, setActive] = useState(0)
  const current = node.tabs[active] ?? node.tabs[0]
  if (!current) return null

  return (
    <View
      style={[
        styles.cardBox,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: highContrast ? 1 : 0.5,
          padding: 0,
          overflow: 'hidden',
        },
      ]}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ borderBottomWidth: 0.5, borderBottomColor: colors.border }}
        contentContainerStyle={styles.tabBar}
      >
        {node.tabs.map((tab, index) => {
          const selected = index === active
          return (
            <Pressable
              key={`${tab.label}-${index}`}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setActive(index)}
              style={[
                styles.tabButton,
                selected && {
                  backgroundColor: colors.selection,
                  borderColor: colors.accent,
                  borderWidth: 0.5,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: selected ? '600' : '500',
                  color: selected ? colors.text : colors.muted,
                }}
              >
                {tab.label}
                {tab.badge ? ` (${tab.badge})` : ''}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>
      <View style={styles.tabPanel}>
        {current.children.map((child, idx) => (
          <MobileMdxNode key={idx} node={child} />
        ))}
      </View>
    </View>
  )
}

function MobileDetailsNode({ node }: { node: Extract<MdxUiNode, { kind: 'details' }> }) {
  const { colors, highContrast } = useTheme()
  const [open, setOpen] = useState(node.open)
  return (
    <View
      style={[
        styles.cardBox,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: highContrast ? 1 : 0.5,
          padding: 0,
          overflow: 'hidden',
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={styles.detailsSummary}
      >
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
          {open ? '▾ ' : '▸ '}
          {node.summary}
        </Text>
      </Pressable>
      {open ? (
        <View style={[styles.detailsBody, { borderTopWidth: 0.5, borderTopColor: colors.border }]}>
          {node.children.map((child, idx) => (
            <MobileMdxNode key={idx} node={child} />
          ))}
        </View>
      ) : null}
    </View>
  )
}

function MobileChildren({ nodes }: { nodes: readonly MdxUiNode[] }) {
  return (
    <>
      {nodes.map((child, idx) => (
        <MobileMdxNode key={idx} node={child} />
      ))}
    </>
  )
}

function MobileMdxNode({ node }: { node: MdxUiNode }) {
  const { colors, highContrast } = useTheme()
  const uiText = useInterfaceText()
  const borderWidth = highContrast ? 1 : 0.5

  switch (node.kind) {
    case 'text':
      return (
        <Text selectable style={[styles.bodyText, { color: colors.text }]}>
          {node.text}
        </Text>
      )

    case 'callout': {
      const accent = calloutColor(colors, node.variant)
      return (
        <View
          style={[
            styles.callout,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              borderLeftWidth: 3,
              borderLeftColor: accent,
            },
          ]}
        >
          {node.title ? (
            <Text style={[styles.calloutTitle, { color: accent }]}>{node.title}</Text>
          ) : null}
          <View style={styles.childStack}>
            {node.children.map((child, idx) => (
              <MobileMdxNode key={idx} node={child} />
            ))}
          </View>
        </View>
      )
    }

    case 'card': {
      const accent = toneColor(colors, node.tone === 'neutral' ? 'info' : node.tone)
      return (
        <View
          style={[
            styles.cardBox,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title || node.subtitle || node.badge ? (
            <View style={styles.cardHeader}>
              <View style={{ flex: 1 }}>
                {node.title ? (
                  <Pressable
                    disabled={!node.href}
                    onPress={() => {
                      if (node.href) void openAppLink(node.href, true)
                    }}
                  >
                    <Text
                      style={[
                        styles.cardTitle,
                        { color: node.href ? colors.accent : colors.text },
                        node.href ? { textDecorationLine: 'underline' } : undefined,
                      ]}
                    >
                      {node.title}
                    </Text>
                  </Pressable>
                ) : null}
                {node.subtitle ? (
                  <Text style={[styles.captionText, { color: colors.muted }]}>{node.subtitle}</Text>
                ) : null}
              </View>
              {node.badge ? (
                <View
                  style={[
                    styles.badgePill,
                    { borderColor: `${accent}44`, backgroundColor: `${accent}18` },
                  ]}
                >
                  <Text style={[styles.badgeText, { color: accent }]}>{node.badge}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
          {node.children.length > 0 ? (
            <View style={styles.childStack}>
              {node.children.map((child, idx) => (
                <MobileMdxNode key={idx} node={child} />
              ))}
            </View>
          ) : null}
        </View>
      )
    }

    case 'metric': {
      const accent = toneColor(colors, node.tone === 'neutral' ? 'info' : node.tone)
      return (
        <View
          style={[
            styles.cardBox,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <Text style={[styles.metricLabel, { color: colors.muted }]}>{node.label}</Text>
          <View style={styles.metricValueRow}>
            <Text style={[styles.metricValue, { color: colors.text }]}>{node.value}</Text>
            {node.delta ? (
              <Text style={[styles.metricDelta, { color: accent }]}>{node.delta}</Text>
            ) : null}
          </View>
          {node.caption ? (
            <Text style={[styles.captionText, { color: colors.muted }]}>{node.caption}</Text>
          ) : null}
        </View>
      )
    }

    case 'badge': {
      const accent = toneColor(colors, node.tone)
      return (
        <View
          style={[
            styles.badgePill,
            {
              alignSelf: 'flex-start',
              borderColor: `${accent}44`,
              backgroundColor: `${accent}18`,
            },
          ]}
        >
          <Text style={[styles.badgeText, { color: accent }]}>{node.label}</Text>
        </View>
      )
    }

    case 'progress': {
      const pct = Math.round((node.value / node.max) * 100)
      const accent = toneColor(colors, node.tone)
      return (
        <View
          style={[
            styles.cardBox,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View style={styles.progressHead}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
              {node.label ?? 'Progress'}
            </Text>
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted }}>{pct}%</Text>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: colors.elevated }]}>
            <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: accent }]} />
          </View>
          {node.caption ? (
            <Text style={[styles.captionText, { color: colors.muted, marginTop: 4 }]}>
              {node.caption}
            </Text>
          ) : null}
        </View>
      )
    }

    case 'grid':
      return (
        <View style={{ gap: 10 }}>
          {node.children.map((child, idx) => (
            <MobileMdxNode key={idx} node={child} />
          ))}
        </View>
      )

    case 'stack':
      return (
        <View style={{ gap: gapSize(node.gap) }}>
          {node.children.map((child, idx) => (
            <MobileMdxNode key={idx} node={child} />
          ))}
        </View>
      )

    case 'row':
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: gapSize(node.gap) }}>
          {node.children.map((child, idx) => (
            <MobileMdxNode key={idx} node={child} />
          ))}
        </View>
      )

    case 'tabs':
      return <MobileTabsNode node={node} />

    case 'details':
      return <MobileDetailsNode node={node} />

    case 'steps':
      return (
        <View
          style={[
            styles.cardBox,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth, gap: 10 },
          ]}
        >
          {node.steps.map((step, idx) => {
            const accent = stepColor(colors, step.status)
            const glyph =
              step.status === 'done'
                ? '✓'
                : step.status === 'error'
                  ? '!'
                  : step.status === 'active'
                    ? '•'
                    : '○'
            return (
              <View key={`${step.title}-${idx}`} style={styles.stepRow}>
                <View
                  style={[styles.stepDot, { borderColor: accent, backgroundColor: `${accent}18` }]}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: accent }}>{glyph}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>
                    {step.title}
                  </Text>
                  {step.children.map((child, cIdx) => (
                    <MobileMdxNode key={cIdx} node={child} />
                  ))}
                </View>
              </View>
            )
          })}
        </View>
      )

    case 'key-value':
      return (
        <View
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              padding: 0,
              overflow: 'hidden',
            },
          ]}
        >
          {node.items.map((item, idx) => (
            <View
              key={`${item.label}-${idx}`}
              style={[
                styles.kvRow,
                idx > 0 && { borderTopWidth: 0.5, borderTopColor: colors.border },
              ]}
            >
              <Text style={{ fontSize: 13, color: colors.muted, flex: 1 }}>{item.label}</Text>
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                {item.value}
              </Text>
            </View>
          ))}
        </View>
      )

    case 'bar-chart': {
      const maxVal = node.bars.reduce((m, bar) => Math.max(m, bar.value), 0) || 1
      return (
        <View
          style={[
            styles.cardBox,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth, gap: 8 },
          ]}
        >
          {node.title ? (
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>
              {node.title}
            </Text>
          ) : null}
          {node.bars.map((bar, idx) => {
            const widthPct = Math.max(0, Math.min(100, (bar.value / maxVal) * 100))
            const accent = toneColor(colors, bar.tone)
            return (
              <View key={`${bar.label}-${idx}`} style={{ gap: 4 }}>
                <View style={styles.progressHead}>
                  <Text style={{ fontSize: 12.5, color: colors.muted }}>{bar.label}</Text>
                  <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
                    {bar.value}
                    {node.unit ? ` ${node.unit}` : ''}
                  </Text>
                </View>
                <View style={[styles.progressTrack, { backgroundColor: colors.elevated }]}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${widthPct}%`, backgroundColor: accent },
                    ]}
                  />
                </View>
                {bar.caption ? (
                  <Text style={[styles.captionText, { color: colors.muted }]}>{bar.caption}</Text>
                ) : null}
              </View>
            )
          })}
        </View>
      )
    }

    case 'mermaid':
      return (
        <View
          style={[
            styles.cardBox,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth, gap: 6 },
          ]}
        >
          {node.title ? (
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>
              {node.title}
            </Text>
          ) : null}
          <Suspense
            fallback={
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {node.chart}
              </Text>
            }
          >
            <MermaidDiagram chart={node.chart} />
          </Suspense>
          {node.caption ? (
            <Text style={[styles.captionText, { color: colors.muted }]}>{node.caption}</Text>
          ) : null}
        </View>
      )

    case 'diff':
      return (
        <View
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              padding: 0,
              overflow: 'hidden',
            },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, backgroundColor: colors.elevated },
            ]}
          >
            <Text
              numberOfLines={1}
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                fontWeight: '600',
                color: colors.text,
                flex: 1,
              }}
            >
              {node.title ?? 'Diff'}
            </Text>
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 11.5,
                fontWeight: '600',
                color: colors.success,
              }}
            >
              +{node.added}
            </Text>
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 11.5,
                fontWeight: '600',
                color: colors.error,
              }}
            >
              -{node.removed}
            </Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ paddingVertical: 6 }}>
              {node.lines.map((line, idx) => {
                const bg =
                  line.kind === 'add'
                    ? `${colors.success}22`
                    : line.kind === 'remove'
                      ? `${colors.error}22`
                      : line.kind === 'hunk'
                        ? `${colors.accent}18`
                        : 'transparent'
                const prefix =
                  line.kind === 'add'
                    ? '+'
                    : line.kind === 'remove'
                      ? '-'
                      : line.kind === 'hunk'
                        ? '@@'
                        : ' '
                return (
                  <View
                    key={idx}
                    style={{ backgroundColor: bg, paddingHorizontal: 10, paddingVertical: 1 }}
                  >
                    <Text
                      selectable
                      style={{
                        fontFamily: monoFont,
                        fontSize: 12,
                        lineHeight: 18,
                        color: line.kind === 'hunk' ? colors.accent : colors.text,
                      }}
                    >
                      {`${prefix} ${line.text}`}
                    </Text>
                  </View>
                )
              })}
            </View>
          </ScrollView>
        </View>
      )

    case 'code-block':
      return (
        <CodeBlock
          content={node.code}
          language={node.lang}
          path={node.title}
          showLineNumbers={node.showLineNumbers}
        />
      )

    case 'terminal':
      return (
        <View
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.elevated,
              borderColor: colors.border,
              borderWidth,
              padding: 0,
              overflow: 'hidden',
            },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, backgroundColor: colors.surface },
            ]}
          >
            <Text
              numberOfLines={1}
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                fontWeight: '600',
                color: colors.text,
                flex: 1,
              }}
            >
              {node.command ? `$ ${node.command}` : (node.title ?? 'Terminal')}
            </Text>
            {node.exitCode !== undefined ? (
              <View
                style={[
                  styles.badgePill,
                  {
                    borderColor: `${node.exitCode === 0 ? colors.success : colors.error}44`,
                    backgroundColor: `${node.exitCode === 0 ? colors.success : colors.error}18`,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    { color: node.exitCode === 0 ? colors.success : colors.error },
                  ]}
                >
                  {uiText('exit {code}', { code: node.exitCode })}
                </Text>
              </View>
            ) : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Text
              selectable
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                lineHeight: 18,
                color: colors.text,
                padding: 10,
              }}
            >
              {node.output || '(no output)'}
            </Text>
          </ScrollView>
        </View>
      )

    case 'timeline':
      return (
        <View
          style={[
            styles.cardBox,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth, gap: 10 },
          ]}
        >
          {node.title ? (
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>
              {node.title}
            </Text>
          ) : null}
          {node.events.map((event, idx) => (
            <View key={`${event.title}-${idx}`} style={styles.stepRow}>
              <View
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 999,
                  marginTop: 5,
                  backgroundColor: timelineColor(colors, event.status),
                }}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <View
                  style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}
                >
                  <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>
                    {event.title}
                  </Text>
                  {event.time ? (
                    <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
                      {event.time}
                    </Text>
                  ) : null}
                </View>
                {event.children.map((child, cIdx) => (
                  <MobileMdxNode key={cIdx} node={child} />
                ))}
              </View>
            </View>
          ))}
        </View>
      )

    case 'file-tree':
      return (
        <View
          style={[
            styles.cardBox,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth, gap: 4 },
          ]}
        >
          {node.title ? (
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 12.5,
                fontWeight: '600',
                color: colors.text,
                marginBottom: 4,
              }}
            >
              {node.title}
            </Text>
          ) : null}
          {node.entries.map((entry, idx) => (
            <MobileFileTreeEntry key={`${entry.name}-${idx}`} entry={entry} />
          ))}
        </View>
      )

    case 'compare':
      return (
        <View style={{ gap: 8 }}>
          {node.title ? (
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>
              {node.title}
            </Text>
          ) : null}
          {node.options.map((opt, idx) => {
            const accent = toneColor(colors, opt.tone === 'neutral' ? 'info' : opt.tone)
            return (
              <View
                key={`${opt.title}-${idx}`}
                style={[
                  styles.cardBox,
                  { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
                ]}
              >
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cardTitle, { color: colors.text }]}>{opt.title}</Text>
                    {opt.subtitle ? (
                      <Text style={[styles.captionText, { color: colors.muted }]}>
                        {opt.subtitle}
                      </Text>
                    ) : null}
                  </View>
                  {opt.badge ? (
                    <View
                      style={[
                        styles.badgePill,
                        { borderColor: `${accent}44`, backgroundColor: `${accent}18` },
                      ]}
                    >
                      <Text style={[styles.badgeText, { color: accent }]}>{opt.badge}</Text>
                    </View>
                  ) : null}
                </View>
                <View style={styles.childStack}>
                  {opt.children.map((child, cIdx) => (
                    <MobileMdxNode key={cIdx} node={child} />
                  ))}
                </View>
              </View>
            )
          })}
        </View>
      )

    case 'table':
      return (
        <View
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              padding: 0,
              overflow: 'hidden',
            },
          ]}
        >
          {node.title ? (
            <View
              style={[
                styles.panelHeader,
                { borderBottomColor: colors.border, backgroundColor: colors.elevated },
              ]}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                {node.title}
              </Text>
            </View>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View>
              {node.headers.length > 0 ? (
                <View
                  style={{
                    flexDirection: 'row',
                    borderBottomWidth: 0.5,
                    borderBottomColor: colors.border,
                    backgroundColor: colors.elevated,
                  }}
                >
                  {node.headers.map((header, idx) => (
                    <Text
                      key={idx}
                      style={{
                        minWidth: 110,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        fontSize: 12,
                        fontWeight: '600',
                        color: colors.muted,
                      }}
                    >
                      {header}
                    </Text>
                  ))}
                </View>
              ) : null}
              {node.rows.map((row, rIdx) => (
                <View
                  key={rIdx}
                  style={{
                    flexDirection: 'row',
                    borderTopWidth: rIdx > 0 ? 0.5 : 0,
                    borderTopColor: colors.border,
                  }}
                >
                  {row.map((cell, cIdx) => (
                    <Text
                      key={cIdx}
                      style={{
                        minWidth: 110,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        fontSize: 12.5,
                        fontWeight: cIdx === 0 ? '600' : '400',
                        color: colors.text,
                      }}
                    >
                      {cell}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      )

    case 'finding':
      return <MobileFindingCard node={node} />

    case 'review-list':
      return (
        <View style={{ gap: 8 }}>
          {node.title ? (
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>
              {`${node.title} (${node.findings.length})`}
            </Text>
          ) : null}
          {node.findings.map((finding, idx) => (
            <MobileFindingCard key={idx} node={finding} />
          ))}
        </View>
      )

    case 'checklist': {
      const passed = node.items.filter((item) => item.status === 'pass').length
      return (
        <View
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              padding: 0,
              overflow: 'hidden',
            },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                backgroundColor: colors.elevated,
                justifyContent: 'space-between',
              },
            ]}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
              {node.title ?? 'Checklist'}
            </Text>
            <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.muted }}>
              {`${passed}/${node.items.length}`}
            </Text>
          </View>
          {node.items.map((item, idx) => (
            <View
              key={idx}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 8,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: '700',
                  color: checklistColor(colors, item.status),
                  width: 16,
                }}
              >
                {checklistSymbol(item.status)}
              </Text>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '500',
                    color: item.status === 'skip' ? colors.muted : colors.text,
                    textDecorationLine: item.status === 'skip' ? 'line-through' : 'none',
                  }}
                >
                  {item.label}
                </Text>
                {item.note ? (
                  <Text style={[styles.captionText, { color: colors.muted }]}>{item.note}</Text>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      )
    }

    case 'http':
      return <MobileHttpCard node={node} />

    case 'log':
      return (
        <View
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.elevated,
              borderColor: colors.border,
              borderWidth,
              padding: 0,
              overflow: 'hidden',
            },
          ]}
        >
          {node.title ? (
            <View
              style={[
                styles.panelHeader,
                { borderBottomColor: colors.border, backgroundColor: colors.surface },
              ]}
            >
              <Text
                style={{
                  fontFamily: monoFont,
                  fontSize: 12,
                  fontWeight: '600',
                  color: colors.text,
                }}
              >
                {node.title}
              </Text>
            </View>
          ) : null}
          {node.entries.map((entry, idx) => {
            const levelClr = logLevelColor(colors, entry.level)
            return (
              <View
                key={idx}
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'baseline',
                  gap: 6,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderTopWidth: idx > 0 ? 0.5 : 0,
                  borderTopColor: colors.border,
                }}
              >
                {entry.time ? (
                  <Text style={{ fontFamily: monoFont, fontSize: 10.5, color: colors.muted }}>
                    {entry.time}
                  </Text>
                ) : null}
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 10.5,
                    fontWeight: '700',
                    textTransform: 'uppercase',
                    color: levelClr,
                  }}
                >
                  {entry.level}
                </Text>
                {entry.source ? (
                  <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
                    {entry.source}
                  </Text>
                ) : null}
                <Text
                  selectable
                  style={{ fontFamily: monoFont, fontSize: 12, color: colors.text, flexShrink: 1 }}
                >
                  {entry.message}
                </Text>
              </View>
            )
          })}
        </View>
      )

    case 'sparkline':
      return <MobileSparklineCard node={node} />

    case 'donut-chart':
      return <MobileDonutChartCard node={node} />

    case 'command':
      return <MobileCommandCard node={node} />

    case 'file-ref':
      return (
        <MobileFileRefPill
          path={node.path}
          line={node.line}
          endLine={node.endLine}
          label={node.label}
        />
      )

    case 'kbd':
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 }}>
          {node.keys.map((key, idx) => (
            <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              {idx > 0 && <Text style={[styles.captionText, { color: colors.muted }]}>+</Text>}
              <View
                style={{
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.elevated,
                  borderRadius: 6,
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                }}
              >
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '600',
                    color: colors.text,
                  }}
                >
                  {key}
                </Text>
              </View>
            </View>
          ))}
          {node.label && (
            <Text style={[styles.captionText, { color: colors.muted }]}>{node.label}</Text>
          )}
        </View>
      )

    case 'status-dot': {
      const dotColor = (status: MdxUiStatusDotKind): string => {
        switch (status) {
          case 'online':
            return colors.success
          case 'active':
            return colors.accent
          case 'warning':
            return colors.warning
          case 'error':
            return colors.error
          default:
            return colors.muted
        }
      }
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 999,
              backgroundColor: dotColor(node.status),
            }}
          />
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
            {node.label ?? node.status}
          </Text>
        </View>
      )
    }

    case 'tag-list':
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          {node.title && (
            <Text style={[styles.captionText, { color: colors.muted, fontWeight: '600' }]}>
              {node.title}:
            </Text>
          )}
          {node.tags.map((tag, idx) => {
            const accent = toneColor(colors, tag.tone)
            return (
              <View
                key={idx}
                style={[
                  styles.badgePill,
                  {
                    borderColor: tag.tone === 'neutral' ? colors.border : accent,
                    backgroundColor: colors.elevated,
                  },
                ]}
              >
                <Text style={[styles.badgeText, { color: accent }]}>{tag.label}</Text>
              </View>
            )
          })}
        </View>
      )

    case 'rating': {
      const fullStars = Math.round(node.value)
      const accent = toneColor(colors, node.tone)
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          {node.label && (
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
              {node.label}
            </Text>
          )}
          <Text style={{ fontSize: 14, color: accent }}>
            {'★'.repeat(Math.max(0, fullStars))}
            {'☆'.repeat(Math.max(0, node.max - fullStars))}
          </Text>
          <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
            {node.value}/{node.max}
          </Text>
          {node.caption && (
            <Text style={[styles.captionText, { color: colors.muted }]}>{node.caption}</Text>
          )}
        </View>
      )
    }

    case 'avatar': {
      const accent = toneColor(colors, node.tone)
      return (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            alignSelf: 'flex-start',
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            borderRadius: 999,
            paddingVertical: 4,
            paddingLeft: 5,
            paddingRight: 12,
          }}
        >
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: accent,
              backgroundColor: colors.elevated,
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
            }}
          >
            {node.src ? (
              <Image source={{ uri: node.src }} style={{ width: 26, height: 26 }} />
            ) : (
              <Text style={{ fontSize: 11, fontWeight: '700', color: accent }}>
                {node.initials}
              </Text>
            )}
          </View>
          <View>
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>{node.name}</Text>
            {node.role && <Text style={{ fontSize: 11, color: colors.muted }}>{node.role}</Text>}
          </View>
        </View>
      )
    }

    case 'link-card': {
      const accent = toneColor(colors, node.tone)
      return (
        <Pressable
          accessibilityRole="link"
          onPress={() => void openAppLink(node.href, false)}
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 0.5,
              gap: 4,
            },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: colors.accent, flex: 1 }]}>
              {node.title} ↗
            </Text>
            {node.badge && (
              <View
                style={[
                  styles.badgePill,
                  {
                    borderColor: node.tone === 'neutral' ? colors.border : accent,
                    backgroundColor: colors.elevated,
                  },
                ]}
              >
                <Text style={[styles.badgeText, { color: accent }]}>{node.badge}</Text>
              </View>
            )}
          </View>
          {node.description && (
            <Text style={[styles.captionText, { color: colors.muted }]}>{node.description}</Text>
          )}
          {node.domain && (
            <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
              {node.domain}
            </Text>
          )}
        </Pressable>
      )
    }

    case 'banner': {
      const accent = toneColor(colors, node.tone)
      const body = (
        <View
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.elevated,
              borderColor: accent,
              borderWidth: 1,
              gap: 6,
            },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: accent, flex: 1 }]}>{node.title}</Text>
            {node.badge && (
              <View
                style={[styles.badgePill, { borderColor: accent, backgroundColor: colors.surface }]}
              >
                <Text style={[styles.badgeText, { color: accent }]}>{node.badge}</Text>
              </View>
            )}
          </View>
          {node.children.length > 0 && <MobileChildren nodes={node.children} />}
        </View>
      )
      return node.href ? (
        <Pressable accessibilityRole="link" onPress={() => void openAppLink(node.href!, false)}>
          {body}
        </Pressable>
      ) : (
        body
      )
    }

    case 'accordion':
      return <MobileAccordionCard node={node} />

    case 'quote': {
      const accent = toneColor(colors, node.tone)
      return (
        <View
          style={[
            styles.callout,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 0.5,
              borderLeftWidth: 3,
              borderLeftColor: node.tone === 'neutral' ? colors.muted : accent,
              gap: 6,
            },
          ]}
        >
          <MobileChildren nodes={node.children} />
          {(node.author || node.source) && (
            <Text style={[styles.captionText, { color: colors.muted }]}>
              {node.author ? `— ${node.author}` : ''}
              {node.author && node.source ? ' · ' : ''}
              {node.source ?? ''}
            </Text>
          )}
        </View>
      )
    }

    case 'divider': {
      const accent = node.tone === 'neutral' ? colors.muted : toneColor(colors, node.tone)
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 4 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
          {node.label && (
            <Text
              style={{
                fontSize: 11,
                fontWeight: '600',
                textTransform: 'uppercase',
                letterSpacing: 0.5,
                color: accent,
              }}
            >
              {node.label}
            </Text>
          )}
          {node.label && <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />}
        </View>
      )
    }

    case 'pros-cons':
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          {node.title && (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          )}
          <View style={{ padding: 12, gap: 10 }}>
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.success }}>
                {uiText('+ Pros ({count})', { count: node.pros.length })}
              </Text>
              {node.pros.map((item, idx) => (
                <Text key={idx} style={[styles.bodyText, { color: colors.text }]}>
                  ✓ {item}
                </Text>
              ))}
            </View>
            <View style={{ height: 0.5, backgroundColor: colors.border }} />
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.error }}>
                {uiText('− Cons ({count})', { count: node.cons.length })}
              </Text>
              {node.cons.map((item, idx) => (
                <Text key={idx} style={[styles.bodyText, { color: colors.text }]}>
                  ✕ {item}
                </Text>
              ))}
            </View>
          </View>
        </View>
      )

    case 'definition-list':
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          {node.title && (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          )}
          {node.items.map((item, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 4,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.text }}>
                  {item.term}
                </Text>
                {item.badge && (
                  <View
                    style={[
                      styles.badgePill,
                      { borderColor: colors.border, backgroundColor: colors.elevated },
                    ]}
                  >
                    <Text style={[styles.badgeText, { color: colors.muted }]}>{item.badge}</Text>
                  </View>
                )}
              </View>
              <MobileChildren nodes={item.children} />
            </View>
          ))}
        </View>
      )

    case 'test-results': {
      const total = Math.max(1, node.passed + node.failed + node.skipped)
      const caseSymbol = (status: MdxUiTestStatus) =>
        status === 'pass' ? '✓' : status === 'fail' ? '✕' : '–'
      const caseColor = (status: MdxUiTestStatus) =>
        status === 'pass' ? colors.success : status === 'fail' ? colors.error : colors.muted
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? 'Test results'}
            </Text>
            <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.muted }}>
              {node.passed}✓{node.failed > 0 ? ` ${node.failed}✕` : ''}
              {node.skipped > 0 ? ` ${node.skipped}–` : ''}
              {node.duration ? ` · ${node.duration}` : ''}
            </Text>
          </View>
          <View style={{ padding: 12 }}>
            <View
              style={[
                styles.progressTrack,
                { backgroundColor: colors.elevated, flexDirection: 'row' },
              ]}
            >
              {node.passed > 0 && (
                <View style={{ flex: node.passed / total, backgroundColor: colors.success }} />
              )}
              {node.failed > 0 && (
                <View style={{ flex: node.failed / total, backgroundColor: colors.error }} />
              )}
              {node.skipped > 0 && (
                <View style={{ flex: node.skipped / total, backgroundColor: colors.muted }} />
              )}
            </View>
          </View>
          {node.cases.map((tc, idx) => (
            <View
              key={idx}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                gap: 4,
                borderTopWidth: 0.5,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    color: colors.text,
                    flex: 1,
                  }}
                >
                  <Text style={{ color: caseColor(tc.status), fontWeight: '700' }}>
                    {caseSymbol(tc.status)}{' '}
                  </Text>
                  {tc.name}
                </Text>
                {tc.duration && (
                  <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
                    {tc.duration}
                  </Text>
                )}
              </View>
              {tc.error && (
                <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.error }}>
                  {tc.error}
                </Text>
              )}
            </View>
          ))}
        </View>
      )
    }

    case 'env-vars':
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? 'Environment variables'}
            </Text>
          </View>
          {node.items.map((item, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 4,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View
                style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}
              >
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12.5,
                    fontWeight: '700',
                    color: colors.text,
                  }}
                >
                  {item.name}
                </Text>
                {item.required && (
                  <Text style={{ fontSize: 11, fontWeight: '600', color: colors.warning }}>
                    {uiText('required')}
                  </Text>
                )}
                {item.secret && (
                  <Text style={{ fontSize: 11, fontWeight: '600', color: colors.muted }}>
                    {uiText('secret')}
                  </Text>
                )}
                {item.value !== undefined && (
                  <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                    = {item.secret ? '••••••••' : item.value}
                  </Text>
                )}
              </View>
              {item.description && (
                <Text style={[styles.captionText, { color: colors.muted }]}>
                  {item.description}
                </Text>
              )}
            </View>
          ))}
        </View>
      )

    case 'schema':
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          {(node.title || node.kindLabel) && (
            <View
              style={[
                styles.panelHeader,
                { borderBottomColor: colors.border, justifyContent: 'space-between' },
              ]}
            >
              <Text style={[styles.cardTitle, { fontFamily: monoFont, color: colors.text }]}>
                {node.title ?? 'Schema'}
              </Text>
              {node.kindLabel && (
                <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
                  {node.kindLabel}
                </Text>
              )}
            </View>
          )}
          {node.fields.map((field, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 4,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View
                style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}
              >
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12.5,
                    fontWeight: '700',
                    color: colors.text,
                  }}
                >
                  {field.name}
                  {field.required ? '' : '?'}
                </Text>
                <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.accent }}>
                  {field.type}
                </Text>
                {field.defaultValue !== undefined && (
                  <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.muted }}>
                    = {field.defaultValue}
                  </Text>
                )}
              </View>
              {field.description && (
                <Text style={[styles.captionText, { color: colors.muted }]}>
                  {field.description}
                </Text>
              )}
            </View>
          ))}
        </View>
      )

    case 'changelog': {
      const changeColor = (type: MdxUiChangeType): string => {
        switch (type) {
          case 'added':
            return colors.success
          case 'changed':
            return colors.accent
          case 'fixed':
            return colors.warning
          default:
            return colors.error
        }
      }
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          {(node.title || node.date) && (
            <View
              style={[
                styles.panelHeader,
                { borderBottomColor: colors.border, justifyContent: 'space-between' },
              ]}
            >
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                {node.title ?? 'Changelog'}
              </Text>
              {node.date && (
                <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
                  {node.date}
                </Text>
              )}
            </View>
          )}
          {node.changes.map((entry, idx) => {
            const accent = changeColor(entry.type)
            return (
              <View
                key={idx}
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderTopWidth: idx > 0 ? 0.5 : 0,
                  borderTopColor: colors.border,
                }}
              >
                <Text
                  style={{
                    fontSize: 10.5,
                    fontWeight: '700',
                    textTransform: 'uppercase',
                    color: accent,
                    minWidth: 56,
                    marginTop: 2,
                  }}
                >
                  {entry.type}
                </Text>
                <Text style={[styles.bodyText, { color: colors.text, flex: 1 }]}>
                  {entry.scope ? `${entry.scope}: ` : ''}
                  {entry.text}
                </Text>
              </View>
            )
          })}
        </View>
      )
    }

    case 'git-commit':
      return (
        <View
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 0.5,
              gap: 6,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                fontWeight: '700',
                color: colors.accent,
              }}
            >
              {node.hash.slice(0, 9)}
            </Text>
            {node.branch && (
              <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.muted }}>
                {node.branch}
              </Text>
            )}
            {node.additions !== undefined && (
              <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.success }}>
                +{node.additions}
              </Text>
            )}
            {node.deletions !== undefined && (
              <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.error }}>
                -{node.deletions}
              </Text>
            )}
          </View>
          <Text style={[styles.cardTitle, { color: colors.text }]}>{node.message}</Text>
          {(node.author || node.date) && (
            <Text style={[styles.captionText, { color: colors.muted }]}>
              {[node.author, node.date].filter(Boolean).join(' · ')}
            </Text>
          )}
        </View>
      )

    case 'gauge': {
      const ratio = (node.value - node.min) / Math.max(1e-9, node.max - node.min)
      const pct = Math.max(0, Math.min(1, ratio))
      const radius = 36
      const circumference = Math.PI * radius
      const offset = circumference * (1 - pct)
      const accent = toneColor(colors, node.tone)
      return (
        <View
          style={[
            styles.cardBox,
            {
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 0.5,
            },
          ]}
        >
          <View style={{ alignItems: 'center', justifyContent: 'center' }}>
            <Svg width={92} height={54} viewBox="0 0 92 54">
              <Path
                d="M 10 46 A 36 36 0 0 1 82 46"
                fill="none"
                stroke={colors.elevated}
                strokeWidth={8}
                strokeLinecap="round"
              />
              <Path
                d="M 10 46 A 36 36 0 0 1 82 46"
                fill="none"
                stroke={accent}
                strokeWidth={8}
                strokeLinecap="round"
                strokeDasharray={`${circumference}`}
                strokeDashoffset={offset}
              />
            </Svg>
            <Text
              style={{
                position: 'absolute',
                bottom: 4,
                fontSize: 13,
                fontWeight: '700',
                color: colors.text,
              }}
            >
              {node.value}
              {node.unit ?? ''}
            </Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>{node.label}</Text>
            <Text style={[styles.captionText, { color: colors.muted }]}>
              {uiText('Range {min}–{max}{unit}', {
                min: node.min,
                max: node.max,
                unit: node.unit ?? '',
              })}
            </Text>
            {node.caption && (
              <Text style={[styles.captionText, { color: colors.muted }]}>{node.caption}</Text>
            )}
          </View>
        </View>
      )
    }

    case 'heatmap': {
      const allVals = node.rows.flatMap((row) => row.values)
      const maxVal = Math.max(1, ...allVals)
      const accent = toneColor(colors, node.tone)
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          {node.title && (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          )}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ padding: 12 }}>
            <View style={{ gap: 6 }}>
              {node.columns.length > 0 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View style={{ width: 52 }} />
                  {node.columns.map((col, idx) => (
                    <Text
                      key={idx}
                      style={{
                        width: 28,
                        textAlign: 'center',
                        fontFamily: monoFont,
                        fontSize: 10.5,
                        color: colors.muted,
                      }}
                    >
                      {col}
                    </Text>
                  ))}
                </View>
              )}
              {node.rows.map((row, rIdx) => (
                <View key={rIdx} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      width: 52,
                      textAlign: 'right',
                      fontFamily: monoFont,
                      fontSize: 11,
                      color: colors.muted,
                    }}
                  >
                    {row.label}
                  </Text>
                  {row.values.map((val, cIdx) => (
                    <View
                      key={cIdx}
                      style={{
                        width: 28,
                        height: 24,
                        borderRadius: 5,
                        backgroundColor: accent,
                        opacity: val <= 0 ? 0.12 : 0.25 + 0.75 * Math.min(1, val / maxVal),
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ fontFamily: monoFont, fontSize: 10, color: colors.text }}>
                        {val}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      )
    }

    case 'roadmap': {
      const msColor = (status: MdxUiMilestoneStatus): string => {
        switch (status) {
          case 'done':
            return colors.success
          case 'active':
            return colors.accent
          case 'blocked':
            return colors.error
          default:
            return colors.muted
        }
      }
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          {node.title && (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          )}
          {node.milestones.map((ms, idx) => {
            const accent = msColor(ms.status)
            return (
              <View
                key={idx}
                style={{
                  padding: 12,
                  gap: 6,
                  borderTopWidth: idx > 0 ? 0.5 : 0,
                  borderTopColor: colors.border,
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
                    {ms.title}
                  </Text>
                  <Text style={{ fontSize: 11.5, fontWeight: '600', color: accent }}>
                    {ms.status}
                    {ms.date ? ` · ${ms.date}` : ''}
                  </Text>
                </View>
                {ms.progress !== undefined && (
                  <View style={[styles.progressTrack, { backgroundColor: colors.elevated }]}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${ms.progress}%`, backgroundColor: accent },
                      ]}
                    />
                  </View>
                )}
                {ms.children.length > 0 && <MobileChildren nodes={ms.children} />}
              </View>
            )
          })}
        </View>
      )
    }
  }
}

function MobileAccordionCard({ node }: { node: Extract<MdxUiNode, { kind: 'accordion' }> }) {
  const { colors } = useTheme()
  const [openIndices, setOpenIndices] = useState<ReadonlySet<number>>(
    () => new Set(node.items.map((item, idx) => (item.open ? idx : -1)).filter((idx) => idx >= 0)),
  )
  const toggle = (idx: number) =>
    setOpenIndices((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  return (
    <View
      style={{
        borderRadius: 12,
        borderWidth: 0.5,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      {node.title && (
        <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
        </View>
      )}
      {node.items.map((item, idx) => {
        const isOpen = openIndices.has(idx)
        return (
          <View
            key={idx}
            style={{
              borderTopWidth: idx > 0 ? 0.5 : 0,
              borderTopColor: colors.border,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }}
              onPress={() => toggle(idx)}
              style={[
                styles.detailsSummary,
                { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
              ]}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text, flex: 1 }}>
                {isOpen ? '▾ ' : '▸ '}
                {item.title}
              </Text>
              {item.badge && (
                <Text style={[styles.captionText, { color: colors.muted }]}>{item.badge}</Text>
              )}
            </Pressable>
            {isOpen && (
              <View
                style={[styles.detailsBody, { borderTopWidth: 0.5, borderTopColor: colors.border }]}
              >
                <MobileChildren nodes={item.children} />
              </View>
            )}
          </View>
        )
      })}
    </View>
  )
}

export function MobileMdxUiBlock({
  block,
  source,
  onOpenFile,
}: {
  block: MdxUiBlock
  source: string
  onOpenFile?: (path: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const [showSource, setShowSource] = useState(false)

  return (
    <View style={styles.root}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            showSource ? uiText('Show rendered MDX UI') : uiText('Show MDX source')
          }
          onPress={() => setShowSource((value) => !value)}
          hitSlop={8}
        >
          <Text style={[styles.toggleText, { color: colors.muted }]}>
            {showSource ? uiText('Preview') : 'MDX'}
          </Text>
        </Pressable>
      </View>
      {showSource ? (
        <View
          style={[
            styles.sourceBox,
            { backgroundColor: colors.elevated, borderColor: colors.border },
          ]}
        >
          <Text selectable style={[styles.sourceText, { color: colors.muted }]}>
            {source}
          </Text>
        </View>
      ) : (
        <MobileOpenFileContext.Provider value={onOpenFile}>
          <View style={{ gap: 10 }}>
            {block.nodes.map((node, index) => (
              <MobileMdxNode key={index} node={node} />
            ))}
          </View>
        </MobileOpenFileContext.Provider>
      )}
    </View>
  )
}

const styles = {
  root: { marginVertical: 8 } as ViewStyle,
  headerRow: { flexDirection: 'row', justifyContent: 'flex-end', marginBottom: 4 } as ViewStyle,
  toggleText: { fontSize: 11, fontWeight: '600' } as TextStyle,
  sourceBox: {
    borderWidth: 0.5,
    borderRadius: 10,
    padding: 10,
  } as ViewStyle,
  sourceText: { fontSize: 12, lineHeight: 18 } as TextStyle,
  cardBox: { borderRadius: 12, padding: 12 } as ViewStyle,
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  } as ViewStyle,
  cardTitle: { fontSize: 14.5, fontWeight: '600' } as TextStyle,
  callout: { borderRadius: 12, padding: 12 } as ViewStyle,
  calloutTitle: { fontSize: 13.5, fontWeight: '600', marginBottom: 4 } as TextStyle,
  bodyText: { fontSize: 14, lineHeight: 21 } as TextStyle,
  captionText: { fontSize: 12, lineHeight: 17 } as TextStyle,
  childStack: { gap: 6 } as ViewStyle,
  metricLabel: {
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  } as TextStyle,
  metricValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  } as ViewStyle,
  metricValue: { fontSize: 22, fontWeight: '700' } as TextStyle,
  metricDelta: { fontSize: 12.5, fontWeight: '600' } as TextStyle,
  badgePill: {
    borderWidth: 0.5,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  } as ViewStyle,
  badgeText: { fontSize: 11, fontWeight: '600' } as TextStyle,
  progressHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  } as ViewStyle,
  progressTrack: { height: 8, borderRadius: 999, overflow: 'hidden' } as ViewStyle,
  progressFill: { height: '100%', borderRadius: 999 } as ViewStyle,
  tabBar: { flexDirection: 'row', gap: 6, padding: 8 } as ViewStyle,
  tabButton: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 } as ViewStyle,
  tabPanel: { padding: 12, gap: 8 } as ViewStyle,
  detailsSummary: { paddingHorizontal: 12, paddingVertical: 10 } as ViewStyle,
  detailsBody: { padding: 12, gap: 8 } as ViewStyle,
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 } as ViewStyle,
  stepDot: {
    width: 22,
    height: 22,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  } as ViewStyle,
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  } as ViewStyle,
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 0.5,
  } as ViewStyle,
  treeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 3,
  } as ViewStyle,
}
