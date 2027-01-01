import { createContext, lazy, Suspense, useContext, useMemo, useState, type ReactNode } from 'react'
import { sentenceCase } from './sentence-case'
import * as ReactNative from 'react-native'
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import Svg, { Circle, Path, Polygon, Polyline } from 'react-native-svg'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  resolveMdxUiBlock,
  type MdxSignalDispatchResponse,
  type MdxSignalEntry,
  type MdxUiBlock,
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
import { Icon, type IconName } from '../controls/icon'
import { CodeBlock } from './code-block'
import {
  HAS_INLINE_MARKDOWN_RE,
  MDX_HORIZONTAL_SCROLL_PROPS,
  MdxBadge,
  MdxDivider,
  MdxPanel,
  MdxPressable,
  mdxHairline,
  mdxTint,
  useMdxType,
  mdxMonoFont,
} from './mdx-primitives'
import { AppScrollView as ScrollView } from '../layout/scroll'
import { clampMdxTableContainerWidth, computeMdxTableLayout } from './mdx-table-layout'
import { openAppLink } from './open-link'
import { Text } from './text'
import { useTheme, type MobileTheme } from '../theme'
import { MobileMdxDynamicNode } from './mdx-dynamic-blocks'

export interface MobileMdxSignalsRuntime {
  readonly signals: ReadonlyMap<string, MdxSignalEntry>
  readonly supported: boolean
  readonly dispatch?: (request: {
    key: string
    event: string
    payload?: unknown
    confirmed?: boolean
  }) => Promise<MdxSignalDispatchResponse>
}

const MobileOpenFileContext = createContext<((path: string) => void) | undefined>(undefined)
export const MobileMdxSignalsContext = createContext<MobileMdxSignalsRuntime | undefined>(undefined)
const MobileMarkdownContext = createContext<((text: string) => ReactNode) | undefined>(undefined)

function MobileInlineMarkdown({
  text,
  style,
}: {
  text: string
  style?: TextStyle | (TextStyle | undefined | false)[]
}) {
  const renderMarkdown = useContext(MobileMarkdownContext)
  if (!renderMarkdown || !HAS_INLINE_MARKDOWN_RE.test(text)) {
    return <Text style={style}>{text}</Text>
  }
  return <View style={{ flexShrink: 1 }}>{renderMarkdown(text)}</View>
}

function calloutIconName(variant: MdxUiCalloutVariant): IconName {
  switch (variant) {
    case 'success':
      return 'checkCircle'
    case 'warning':
    case 'danger':
      return 'error'
    case 'note':
      return 'quote'
    default:
      return 'info'
  }
}

function splitFilePath(path: string): { dir: string; name: string } {
  const clean = path.replace(/\\/g, '/')
  const idx = clean.lastIndexOf('/')
  if (idx < 0) return { dir: '', name: clean }
  return { dir: clean.slice(0, idx + 1), name: clean.slice(idx + 1) }
}

const MermaidDiagram = lazy(() =>
  import('./mermaid-diagram').then((module) => ({ default: module.MermaidDiagram })),
)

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
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const onOpenFile = useContext(MobileOpenFileContext)
  const loc = line !== undefined ? (endLine ? `:${line}-${endLine}` : `:${line}`) : ''
  const { dir, name } = splitFilePath(path)
  const primaryText = label ? `${label}` : `${name}${loc}`
  const secondaryText = label ? `${path}${loc}` : dir
  const content = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        borderRadius: 10,
        borderWidth: mdxHairline(highContrast),
        borderColor: colors.border,
        backgroundColor: colors.elevated,
        paddingHorizontal: 12,
        paddingVertical: 8,
        minHeight: 44,
      }}
    >
      <Icon name="file" size={16} color={onOpenFile ? colors.accent : colors.muted} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text
          numberOfLines={1}
          style={[
            type.code,
            type.tabular,
            {
              fontWeight: '600',
              color: onOpenFile ? colors.accent : colors.text,
            },
          ]}
        >
          {primaryText}
        </Text>
        {secondaryText ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="head"
            style={[
              type.code,
              { fontSize: Math.max(12, type.code.fontSize - 1), color: colors.muted },
            ]}
          >
            {secondaryText}
          </Text>
        ) : null}
      </View>
      {onOpenFile ? <Icon name="next" size={16} color={colors.muted} /> : null}
    </View>
  )
  if (!onOpenFile) return content
  return (
    <MdxPressable
      accessibilityRole="button"
      accessibilityLabel={`${primaryText} ${secondaryText}`.trim()}
      onPress={() => onOpenFile(path)}
      style={{ borderRadius: 10 }}
    >
      {content}
    </MdxPressable>
  )
}

function MobileFindingCard({
  node,
  embedded = false,
}: {
  node: MdxUiFindingNode
  embedded?: boolean
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const color = severityColor(colors, node.severity)
  const inner = (
    <View style={{ gap: 8, padding: embedded ? 14 : 0 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <MdxBadge label={sentenceCase(node.severity)} color={color} />
        {node.rule ? <Text style={[type.code, { color: colors.muted }]}>{node.rule}</Text> : null}
      </View>
      <Text style={[type.rowTitle, { color: colors.text }]}>{node.title}</Text>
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
            borderRadius: 10,
            backgroundColor: mdxTint(colors.success, '14'),
            paddingHorizontal: 12,
            paddingVertical: 10,
            gap: 3,
          }}
        >
          <Text style={[type.label, { color: colors.success, fontWeight: '600' }]}>
            {uiText('Fix:').replace(/:$/, '')}
          </Text>
          <Text selectable style={[type.body, { color: colors.text }]}>
            {node.fix}
          </Text>
        </View>
      ) : null}
    </View>
  )
  if (embedded) return inner
  return <MdxPanel padded>{inner}</MdxPanel>
}

function MobileHttpCard({ node }: { node: Extract<MdxUiNode, { kind: 'http' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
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
    <MdxPanel>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          paddingHorizontal: 14,
          paddingVertical: 12,
        }}
      >
        <MdxBadge label={node.method} color={methodColor} />
        <Text numberOfLines={1} style={[type.code, { color: colors.text, flex: 1 }]}>
          {node.path}
        </Text>
        {node.status !== undefined ? (
          <Text style={[type.code, type.tabular, { fontWeight: '700', color: statusColor }]}>
            {String(node.status)}
          </Text>
        ) : null}
        {node.duration ? (
          <Text style={[type.code, type.tabular, { color: colors.muted }]}>{node.duration}</Text>
        ) : null}
      </View>
      {node.request || node.response ? (
        <View>
          {node.request && node.response ? (
            <>
              <MdxDivider />
              <View
                style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 14, paddingVertical: 6 }}
              >
                {(['request', 'response'] as const).map((key) => {
                  const selected = tab === key
                  return (
                    <MdxPressable
                      key={key}
                      accessibilityRole="tab"
                      accessibilityState={{ selected }}
                      onPress={() => setTab(key)}
                      style={{
                        borderRadius: 8,
                        paddingHorizontal: 12,
                        backgroundColor: selected ? colors.selection : 'transparent',
                      }}
                    >
                      <Text
                        style={[
                          type.secondary,
                          {
                            fontWeight: selected ? '600' : '500',
                            color: selected ? colors.text : colors.muted,
                          },
                        ]}
                      >
                        {key === 'request' ? 'Request' : 'Response'}
                      </Text>
                    </MdxPressable>
                  )
                })}
              </View>
            </>
          ) : null}
          {activePayload ? (
            <>
              <MdxDivider />
              <ScrollView
                {...MDX_HORIZONTAL_SCROLL_PROPS}
                style={{ width: '100%' }}
                contentContainerStyle={{ minWidth: '100%' }}
              >
                <Text
                  selectable
                  style={[
                    type.code,
                    { color: colors.text, padding: 14, flexShrink: 0, alignSelf: 'flex-start' },
                  ]}
                >
                  {activePayload}
                </Text>
              </ScrollView>
            </>
          ) : null}
        </View>
      ) : null}
    </MdxPanel>
  )
}

function MobileCommandCard({ node }: { node: Extract<MdxUiNode, { kind: 'command' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const [active, setActive] = useState(0)
  const current = node.variants[Math.min(active, node.variants.length - 1)]!

  return (
    <MdxPanel>
      {node.title || node.cwd || node.variants.length > 1 ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            paddingHorizontal: 14,
            paddingVertical: 10,
          }}
        >
          {node.title ? (
            <Text style={[type.rowTitle, { color: colors.text }]}>{node.title}</Text>
          ) : null}
          {node.cwd ? (
            <Text
              numberOfLines={1}
              ellipsizeMode="head"
              style={[type.code, { color: colors.muted, flex: 1 }]}
            >
              {node.cwd}
            </Text>
          ) : null}
          {node.variants.length > 1 ? (
            <View style={{ flexDirection: 'row', gap: 4 }}>
              {node.variants.map((variant, idx) => {
                const selected = idx === active
                return (
                  <MdxPressable
                    key={idx}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => setActive(idx)}
                    style={{
                      borderRadius: 8,
                      paddingHorizontal: 10,
                      backgroundColor: selected ? colors.selection : 'transparent',
                    }}
                  >
                    <Text
                      style={[
                        type.label,
                        {
                          fontWeight: selected ? '600' : '500',
                          color: selected ? colors.text : colors.muted,
                        },
                      ]}
                    >
                      {variant.label ?? `Option ${idx + 1}`}
                    </Text>
                  </MdxPressable>
                )
              })}
            </View>
          ) : null}
        </View>
      ) : null}
      {node.title || node.cwd || node.variants.length > 1 ? <MdxDivider /> : null}
      <ScrollView
        {...MDX_HORIZONTAL_SCROLL_PROPS}
        surfaceColor={colors.elevated}
        style={{ width: '100%', backgroundColor: colors.elevated }}
        contentContainerStyle={{ minWidth: '100%' }}
      >
        <Text
          selectable
          style={[
            type.code,
            {
              color: colors.text,
              paddingHorizontal: 14,
              paddingVertical: 12,
              flexShrink: 0,
              alignSelf: 'flex-start',
            },
          ]}
        >
          {`$ ${current.command}`}
        </Text>
      </ScrollView>
    </MdxPanel>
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
        <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>{node.title}</Text>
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
                <Text style={{ fontSize: 11, color: colors.muted }}>{node.centerLabel}</Text>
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
                  <Text numberOfLines={1} style={{ fontSize: 13, color: colors.muted, flex: 1 }}>
                    {slice.label}
                  </Text>
                </View>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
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
  const theme = useTheme()
  const { colors } = theme
  const monoFont = mdxMonoFont(theme)
  const [open, setOpen] = useState(entry.kind === 'folder' ? entry.open : false)
  const indent = depth * 14
  if (entry.kind === 'file') {
    const badgeColor = toneColor(colors, entry.tone)
    return (
      <View style={[styles.treeRow, { paddingLeft: indent }]}>
        <Text style={{ fontFamily: monoFont, fontSize: 13, color: colors.text, flex: 1 }}>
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
            fontSize: 13,
            fontWeight: '600',
            color: colors.text,
            flex: 1,
          }}
        >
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
        <Icon name={open ? 'down' : 'next'} size={14} color={colors.muted} />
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
  const { colors } = useTheme()
  const type = useMdxType()
  const [active, setActive] = useState(0)
  const current = node.tabs[active] ?? node.tabs[0]
  if (!current) return null

  const totalLabelChars = node.tabs.reduce(
    (sum, tab) => sum + tab.label.length + (tab.badge ? tab.badge.length + 3 : 0),
    0,
  )
  const useSegmented = node.tabs.length >= 2 && node.tabs.length <= 3 && totalLabelChars <= 30

  return (
    <MdxPanel>
      {useSegmented ? (
        <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 }}>
          <View
            style={{
              flexDirection: 'row',
              backgroundColor: colors.elevated,
              borderRadius: 10,
              padding: 3,
              gap: 3,
            }}
          >
            {node.tabs.map((tab, index) => {
              const selected = index === active
              return (
                <MdxPressable
                  key={`${tab.label}-${index}`}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setActive(index)}
                  minHeight={38}
                  style={{
                    flex: 1,
                    borderRadius: 8,
                    paddingHorizontal: 8,
                    alignItems: 'center',
                    backgroundColor: selected ? colors.surface : 'transparent',
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      type.secondary,
                      {
                        fontWeight: selected ? '600' : '500',
                        color: selected ? colors.text : colors.muted,
                      },
                    ]}
                  >
                    {tab.label}
                    {tab.badge ? ` (${tab.badge})` : ''}
                  </Text>
                </MdxPressable>
              )
            })}
          </View>
        </View>
      ) : (
        <ScrollView
          {...MDX_HORIZONTAL_SCROLL_PROPS}
          persistentScrollbar={false}
          style={{ width: '100%' }}
          contentContainerStyle={{
            flexDirection: 'row',
            gap: 6,
            paddingHorizontal: 14,
            paddingTop: 10,
            paddingBottom: 6,
          }}
        >
          {node.tabs.map((tab, index) => {
            const selected = index === active
            return (
              <MdxPressable
                key={`${tab.label}-${index}`}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setActive(index)}
                minHeight={40}
                style={{
                  borderRadius: 999,
                  paddingHorizontal: 14,
                  backgroundColor: selected ? colors.selection : colors.elevated,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    type.secondary,
                    {
                      fontWeight: selected ? '600' : '500',
                      color: selected ? colors.accent : colors.muted,
                    },
                  ]}
                >
                  {tab.label}
                  {tab.badge ? ` (${tab.badge})` : ''}
                </Text>
              </MdxPressable>
            )
          })}
        </ScrollView>
      )}
      <View style={{ padding: 14, gap: 10 }}>
        {current.children.map((child, idx) => (
          <MobileMdxNode key={idx} node={child} />
        ))}
      </View>
    </MdxPanel>
  )
}

function MobileDetailsNode({ node }: { node: Extract<MdxUiNode, { kind: 'details' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const [open, setOpen] = useState(node.open)
  return (
    <MdxPanel>
      <MdxPressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        minHeight={48}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          paddingHorizontal: 14,
          paddingVertical: 12,
        }}
      >
        <Text style={[type.rowTitle, { color: colors.text, flex: 1 }]}>{node.summary}</Text>
        <Icon name={open ? 'down' : 'next'} size={16} color={colors.muted} />
      </MdxPressable>
      {open ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: 14, gap: 10 }}>
          {node.children.map((child, idx) => (
            <MobileMdxNode key={idx} node={child} />
          ))}
        </View>
      ) : null}
    </MdxPanel>
  )
}

function MobileTableNode({ node }: { node: Extract<MdxUiNode, { kind: 'table' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const { width: windowWidth } = useWindowDimensions()
  const [containerWidth, setContainerWidth] = useState(() =>
    Math.max(260, Math.round(windowWidth - 40)),
  )

  const layout = useMemo(
    () =>
      computeMdxTableLayout({
        headers: node.headers,
        rows: node.rows,
        containerWidth,
        fontScale: type.scale,
      }),
    [node.headers, node.rows, containerWidth, type.scale],
  )

  const handleLayout = (event: { nativeEvent: { layout: { width: number } } }) => {
    const rawMeasured = event.nativeEvent.layout.width
    if (rawMeasured <= 0) return
    const measured = clampMdxTableContainerWidth(rawMeasured, windowWidth)
    if (Math.abs(measured - containerWidth) > 4) {
      setContainerWidth(measured)
    }
  }

  return (
    <MdxPanel style={{ width: '100%', minWidth: 0, overflow: 'hidden' }}>
      <View onLayout={handleLayout} style={{ width: '100%', minWidth: 0 }}>
        {node.title ? (
          <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8 }}>
            <Text style={[type.title, { color: colors.text }]}>{node.title}</Text>
          </View>
        ) : null}

        {layout.mode === 'stack' ? (
          <View>
            {node.rows.map((row, rIdx) => {
              const titleCell = row[0] ?? ''
              const restCells = row.slice(1)
              return (
                <View key={rIdx}>
                  {rIdx > 0 || node.title ? <MdxDivider insetLeft={14} /> : null}
                  <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 8 }}>
                    {titleCell ? (
                      <MobileInlineMarkdown
                        text={titleCell}
                        style={[type.rowTitle, { color: colors.text }]}
                      />
                    ) : null}
                    {restCells.map((cell, offset) => {
                      if (!cell) return null
                      const header = node.headers[offset + 1]
                      return (
                        <View key={offset} style={{ gap: 2 }}>
                          {header ? (
                            <Text style={[type.label, { color: colors.muted }]}>{header}</Text>
                          ) : null}
                          <MobileInlineMarkdown
                            text={cell}
                            style={[type.body, { color: colors.text }]}
                          />
                        </View>
                      )
                    })}
                  </View>
                </View>
              )
            })}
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
              {node.headers.length > 0 ? (
                <View style={{ flexDirection: 'row' }}>
                  {node.headers.map((header, cIdx) => (
                    <View
                      key={cIdx}
                      style={{
                        width: layout.columnWidths[cIdx] ?? 110,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={[type.label, { color: colors.muted }]}>{header}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              {node.rows.map((row, rIdx) => (
                <View key={rIdx}>
                  {rIdx > 0 || node.headers.length > 0 ? <MdxDivider /> : null}
                  <View style={{ flexDirection: 'row' }}>
                    {row.map((cell, cIdx) => (
                      <View
                        key={cIdx}
                        style={{
                          width: layout.columnWidths[cIdx] ?? 110,
                          paddingHorizontal: 12,
                          paddingVertical: 11,
                          justifyContent: 'center',
                        }}
                      >
                        <MobileInlineMarkdown
                          text={cell}
                          style={[
                            type.body,
                            type.tabular,
                            {
                              fontWeight: cIdx === 0 ? '600' : '400',
                              color: colors.text,
                            },
                          ]}
                        />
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

function MobileTestResultsNode({ node }: { node: Extract<MdxUiNode, { kind: 'test-results' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const [showAllPassing, setShowAllPassing] = useState(false)
  const total = Math.max(1, node.passed + node.failed + node.skipped)

  const failedCases = node.cases.filter((c) => c.status === 'fail')
  const skippedCases = node.cases.filter((c) => c.status === 'skip')
  const passingCases = node.cases.filter((c) => c.status === 'pass')
  const collapsePassing = passingCases.length > 5 && !showAllPassing
  const visibleCases = [...failedCases, ...skippedCases, ...(collapsePassing ? [] : passingCases)]

  const summaryParts = [
    `${node.passed} passed`,
    ...(node.failed > 0 ? [`${node.failed} failed`] : []),
    ...(node.skipped > 0 ? [`${node.skipped} skipped`] : []),
  ]

  const caseIcon = (status: MdxUiTestStatus): IconName =>
    status === 'pass' ? 'checkCircle' : status === 'fail' ? 'close' : 'circle'
  const caseColor = (status: MdxUiTestStatus) =>
    status === 'pass' ? colors.success : status === 'fail' ? colors.error : colors.muted

  return (
    <MdxPanel>
      <View style={{ padding: 14, gap: 10 }}>
        <View style={{ gap: 2 }}>
          {node.title ? (
            <Text style={[type.label, { color: colors.muted }]}>{node.title}</Text>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
            <Text style={[type.title, type.tabular, { color: colors.text }]}>
              {summaryParts.join(', ')}
            </Text>
            {node.duration ? (
              <Text style={[type.label, type.tabular, { color: colors.muted }]}>
                {node.duration}
              </Text>
            ) : null}
          </View>
        </View>
        <View
          style={[styles.progressTrack, { backgroundColor: colors.elevated, flexDirection: 'row' }]}
        >
          {node.passed > 0 ? (
            <View style={{ flex: node.passed / total, backgroundColor: colors.success }} />
          ) : null}
          {node.failed > 0 ? (
            <View style={{ flex: node.failed / total, backgroundColor: colors.error }} />
          ) : null}
          {node.skipped > 0 ? (
            <View style={{ flex: node.skipped / total, backgroundColor: colors.muted }} />
          ) : null}
        </View>
      </View>

      {visibleCases.map((tc, idx) => (
        <View key={`${tc.name}-${idx}`}>
          <MdxDivider insetLeft={42} />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 10,
              paddingHorizontal: 14,
              paddingVertical: 11,
            }}
          >
            <View style={{ paddingTop: 2 }}>
              <Icon name={caseIcon(tc.status)} size={16} color={caseColor(tc.status)} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={[type.code, { color: colors.text, flex: 1 }]}>{tc.name}</Text>
                {tc.duration ? (
                  <Text style={[type.code, type.tabular, { color: colors.muted }]}>
                    {tc.duration}
                  </Text>
                ) : null}
              </View>
              {tc.error ? (
                <Text style={[type.code, { color: colors.error }]}>{tc.error}</Text>
              ) : null}
            </View>
          </View>
        </View>
      ))}

      {passingCases.length > 5 ? (
        <>
          <MdxDivider />
          <MdxPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showAllPassing }}
            onPress={() => setShowAllPassing((prev) => !prev)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
            }}
          >
            <Text
              style={[type.secondary, type.tabular, { color: colors.accent, fontWeight: '600' }]}
            >
              {showAllPassing
                ? `Hide ${passingCases.length} passing`
                : `Show ${passingCases.length} passing`}
            </Text>
            <Icon name={showAllPassing ? 'down' : 'next'} size={16} color={colors.accent} />
          </MdxPressable>
        </>
      ) : null}
    </MdxPanel>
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
  const theme = useTheme()
  const { colors, highContrast } = theme
  const monoFont = mdxMonoFont(theme)
  const type = useMdxType()
  const uiText = useInterfaceText()
  const renderMarkdown = useContext(MobileMarkdownContext)
  const borderWidth = mdxHairline(highContrast)

  switch (node.kind) {
    case 'text':
      if (renderMarkdown) {
        return <View style={{ width: '100%' }}>{renderMarkdown(node.text)}</View>
      }
      return (
        <Text selectable style={[type.body, { color: colors.text }]}>
          {node.text}
        </Text>
      )

    case 'callout': {
      const accent = calloutColor(colors, node.variant)
      return (
        <MdxPanel padded tintedColor={accent} style={{ gap: 8 }}>
          {node.title ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name={calloutIconName(node.variant)} size={18} color={accent} />
              <Text style={[type.title, { color: colors.text, flex: 1 }]}>{node.title}</Text>
            </View>
          ) : null}
          <View style={styles.childStack}>
            {node.children.map((child, idx) => (
              <MobileMdxNode key={idx} node={child} />
            ))}
          </View>
        </MdxPanel>
      )
    }

    case 'card': {
      const accent = toneColor(colors, node.tone === 'neutral' ? 'info' : node.tone)
      return (
        <MdxPanel padded style={{ gap: 10 }}>
          {node.title || node.subtitle || node.badge ? (
            <View style={{ gap: 6 }}>
              {node.title ? (
                node.href ? (
                  <MdxPressable
                    accessibilityRole="link"
                    accessibilityLabel={node.title}
                    onPress={() => {
                      if (node.href) void openAppLink(node.href, true)
                    }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      marginVertical: -6,
                      borderRadius: 8,
                    }}
                  >
                    <Text style={[type.title, { color: colors.accent, flex: 1 }]}>
                      {node.title}
                    </Text>
                    <Icon name="external" size={16} color={colors.accent} />
                  </MdxPressable>
                ) : (
                  <Text style={[type.title, { color: colors.text }]}>{node.title}</Text>
                )
              ) : null}
              {node.subtitle ? (
                <Text style={[type.secondary, { color: colors.muted }]}>{node.subtitle}</Text>
              ) : null}
              {node.badge ? <MdxBadge label={node.badge} color={accent} /> : null}
            </View>
          ) : null}
          {node.children.length > 0 ? (
            <View style={styles.childStack}>
              {node.children.map((child, idx) => (
                <MobileMdxNode key={idx} node={child} />
              ))}
            </View>
          ) : null}
        </MdxPanel>
      )
    }

    case 'metric': {
      const accent = toneColor(colors, node.tone === 'neutral' ? 'info' : node.tone)
      return (
        <MdxPanel forceFrame style={{ padding: 12, gap: 4 }}>
          <Text numberOfLines={2} style={[type.label, { color: colors.muted }]}>
            {node.label}
          </Text>
          <Text numberOfLines={2} style={[type.metric, { color: colors.text }]}>
            {node.value}
          </Text>
          {node.delta ? (
            <Text style={[type.label, type.tabular, { color: accent, fontWeight: '600' }]}>
              {node.delta}
            </Text>
          ) : null}
          {node.caption ? (
            <Text style={[type.secondary, { color: colors.muted }]}>{node.caption}</Text>
          ) : null}
        </MdxPanel>
      )
    }

    case 'badge': {
      const accent = toneColor(colors, node.tone)
      return <MdxBadge label={node.label} color={accent} />
    }

    case 'progress': {
      const pct = Math.round((node.value / node.max) * 100)
      const accent = toneColor(colors, node.tone)
      return (
        <MdxPanel padded style={{ gap: 8 }}>
          <View style={styles.progressHead}>
            <Text style={[type.rowTitle, { color: colors.text, flex: 1 }]}>
              {node.label ?? 'Progress'}
            </Text>
            <Text
              style={[type.secondary, type.tabular, { fontWeight: '600', color: colors.muted }]}
            >
              {pct}%
            </Text>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: colors.elevated }]}>
            <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: accent }]} />
          </View>
          {node.caption ? (
            <Text style={[type.secondary, { color: colors.muted }]}>{node.caption}</Text>
          ) : null}
        </MdxPanel>
      )
    }

    case 'grid': {
      const allMetrics =
        node.children.length > 0 && node.children.every((child) => child.kind === 'metric')
      if (allMetrics) {
        const effectiveCols = Math.max(2, Math.min(node.cols || 2, 3))
        const basisPct = `${Math.floor(100 / effectiveCols) - 3}%` as `${number}%`
        const minTileWidth = Math.round(138 * type.scale)
        return (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {node.children.map((child, idx) => (
              <View
                key={idx}
                style={{
                  flexGrow: 1,
                  flexBasis: basisPct,
                  minWidth: minTileWidth,
                }}
              >
                <MobileMdxNode node={child} />
              </View>
            ))}
          </View>
        )
      }
      return (
        <View style={{ gap: 12 }}>
          {node.children.map((child, idx) => (
            <MobileMdxNode key={idx} node={child} />
          ))}
        </View>
      )
    }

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
        <View style={{ paddingVertical: 2 }}>
          {node.steps.map((step, idx) => {
            const accent = stepColor(colors, step.status)
            const isLast = idx === node.steps.length - 1
            const isPending = step.status === 'pending'
            return (
              <View key={`${step.title}-${idx}`} style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ width: 24, alignItems: 'center' }}>
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 999,
                      backgroundColor: mdxTint(accent, '1e'),
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {step.status === 'done' ? (
                      <Icon name="check" size={14} color={accent} />
                    ) : step.status === 'error' ? (
                      <Icon name="error" size={14} color={accent} />
                    ) : step.status === 'active' ? (
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 999,
                          backgroundColor: accent,
                        }}
                      />
                    ) : (
                      <Icon name="circle" size={13} color={accent} />
                    )}
                  </View>
                  {!isLast ? (
                    <View
                      style={{
                        width: 2,
                        flex: 1,
                        minHeight: 12,
                        marginVertical: 4,
                        borderRadius: 1,
                        backgroundColor: colors.border,
                      }}
                    />
                  ) : null}
                </View>
                <View style={{ flex: 1, gap: 4, paddingBottom: isLast ? 2 : 14 }}>
                  <Text style={[type.rowTitle, { color: isPending ? colors.muted : colors.text }]}>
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

    case 'key-value': {
      const canSideBySide = node.items.every(
        (item) =>
          (!item.children || item.children.length === 0) &&
          item.label.length + item.value.length <= 34,
      )
      return (
        <MdxPanel>
          {node.items.map((item, idx) => (
            <View key={`${item.label}-${idx}`}>
              {idx > 0 ? <MdxDivider insetLeft={14} /> : null}
              {canSideBySide ? (
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 14,
                    paddingVertical: 11,
                  }}
                >
                  <Text style={[type.secondary, { color: colors.muted, flexShrink: 0 }]}>
                    {item.label}
                  </Text>
                  <View style={{ flex: 1, alignItems: 'flex-end' }}>
                    <MobileInlineMarkdown
                      text={item.value}
                      style={[type.rowTitle, type.tabular, { color: colors.text }]}
                    />
                  </View>
                </View>
              ) : (
                <View style={{ paddingHorizontal: 14, paddingVertical: 11, gap: 3 }}>
                  <Text style={[type.label, { color: colors.muted }]}>{item.label}</Text>
                  {item.children && item.children.length > 0 ? (
                    <View style={{ gap: 6 }}>
                      <MobileChildren nodes={item.children} />
                    </View>
                  ) : (
                    <MobileInlineMarkdown
                      text={item.value}
                      style={[type.body, { color: colors.text }]}
                    />
                  )}
                </View>
              )}
            </View>
          ))}
        </MdxPanel>
      )
    }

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
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
              {node.title}
            </Text>
          ) : null}
          {node.bars.map((bar, idx) => {
            const widthPct = Math.max(0, Math.min(100, (bar.value / maxVal) * 100))
            const accent = toneColor(colors, bar.tone)
            return (
              <View key={`${bar.label}-${idx}`} style={{ gap: 4 }}>
                <View style={styles.progressHead}>
                  <Text style={{ fontSize: 13, color: colors.muted }}>{bar.label}</Text>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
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
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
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
        <MdxPanel>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 14,
              paddingVertical: 11,
            }}
          >
            <Text
              numberOfLines={1}
              style={[type.code, { fontWeight: '600', color: colors.text, flex: 1 }]}
            >
              {node.title ?? 'Diff'}
            </Text>
            <Text style={[type.code, type.tabular, { fontWeight: '600', color: colors.success }]}>
              +{node.added}
            </Text>
            <Text style={[type.code, type.tabular, { fontWeight: '600', color: colors.error }]}>
              -{node.removed}
            </Text>
          </View>
          <MdxDivider />
          <ScrollView
            {...MDX_HORIZONTAL_SCROLL_PROPS}
            style={{ width: '100%' }}
            contentContainerStyle={{ minWidth: '100%' }}
          >
            <View style={{ paddingVertical: 6, minWidth: '100%' }}>
              {node.lines.map((line, idx) => {
                const bg =
                  line.kind === 'add'
                    ? mdxTint(colors.success, '20')
                    : line.kind === 'remove'
                      ? mdxTint(colors.error, '20')
                      : line.kind === 'hunk'
                        ? mdxTint(colors.accent, '16')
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
                    style={{
                      backgroundColor: bg,
                      paddingHorizontal: 14,
                      paddingVertical: 1.5,
                      minWidth: '100%',
                    }}
                  >
                    <Text
                      selectable
                      style={[
                        type.code,
                        {
                          color: line.kind === 'hunk' ? colors.accent : colors.text,
                          flexShrink: 0,
                          alignSelf: 'flex-start',
                        },
                      ]}
                    >
                      {`${prefix} ${line.text}`}
                    </Text>
                  </View>
                )
              })}
            </View>
          </ScrollView>
        </MdxPanel>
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
        <MdxPanel>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 14,
              paddingVertical: 11,
            }}
          >
            <Icon name="terminal" size={16} color={colors.muted} />
            <Text
              numberOfLines={1}
              style={[type.code, { fontWeight: '600', color: colors.text, flex: 1 }]}
            >
              {node.command ? `$ ${node.command}` : (node.title ?? 'Terminal')}
            </Text>
            {node.exitCode !== undefined ? (
              <MdxBadge
                label={uiText('exit {code}', { code: node.exitCode })}
                color={node.exitCode === 0 ? colors.success : colors.error}
              />
            ) : null}
          </View>
          <MdxDivider />
          <ScrollView
            {...MDX_HORIZONTAL_SCROLL_PROPS}
            surfaceColor={colors.elevated}
            style={{ width: '100%', backgroundColor: colors.elevated }}
            contentContainerStyle={{ minWidth: '100%' }}
          >
            <Text
              selectable
              style={[
                type.code,
                { color: colors.text, padding: 14, flexShrink: 0, alignSelf: 'flex-start' },
              ]}
            >
              {node.output || '(no output)'}
            </Text>
          </ScrollView>
        </MdxPanel>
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
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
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
                  <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
                    {event.title}
                  </Text>
                  {event.time ? (
                    <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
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
                fontSize: 13,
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
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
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
      return <MobileTableNode node={node} />

    case 'finding':
      return <MobileFindingCard node={node} />

    case 'review-list':
      return (
        <MdxPanel>
          {node.title ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 14,
                paddingTop: 12,
                paddingBottom: 6,
              }}
            >
              <Text style={[type.title, { color: colors.text, flex: 1 }]}>{node.title}</Text>
              <Text style={[type.label, type.tabular, { color: colors.muted }]}>
                {node.findings.length}
              </Text>
            </View>
          ) : null}
          {node.findings.map((finding, idx) => (
            <View key={idx}>
              {idx > 0 || node.title ? <MdxDivider insetLeft={14} /> : null}
              <MobileFindingCard node={finding} embedded />
            </View>
          ))}
        </MdxPanel>
      )

    case 'checklist': {
      const passed = node.items.filter((item) => item.status === 'pass').length
      const statusIcon = (status: MdxUiChecklistStatus): IconName =>
        status === 'pass' ? 'checkCircle' : status === 'fail' ? 'close' : 'circle'
      return (
        <MdxPanel>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingHorizontal: 14,
              paddingTop: 12,
              paddingBottom: 8,
            }}
          >
            <Text style={[type.title, { color: colors.text, flex: 1 }]}>
              {node.title ?? 'Checklist'}
            </Text>
            <Text style={[type.label, type.tabular, { color: colors.muted }]}>
              {`${passed} of ${node.items.length}`}
            </Text>
          </View>
          {node.items.map((item, idx) => (
            <View key={idx}>
              {idx > 0 ? <MdxDivider insetLeft={44} /> : null}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 11,
                  minHeight: 44,
                }}
              >
                <View style={{ paddingTop: 2 }}>
                  <Icon
                    name={statusIcon(item.status)}
                    size={18}
                    color={checklistColor(colors, item.status)}
                  />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <MobileInlineMarkdown
                    text={item.label}
                    style={[
                      type.rowTitle,
                      {
                        fontWeight: '500',
                        color: item.status === 'skip' ? colors.muted : colors.text,
                        textDecorationLine: item.status === 'skip' ? 'line-through' : 'none',
                      },
                    ]}
                  />
                  {item.children && item.children.length > 0 ? (
                    <View style={styles.childStack}>
                      <MobileChildren nodes={item.children} />
                    </View>
                  ) : item.note ? (
                    <MobileInlineMarkdown
                      text={item.note}
                      style={[type.secondary, { color: colors.muted }]}
                    />
                  ) : null}
                </View>
              </View>
            </View>
          ))}
        </MdxPanel>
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
                  <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                    {entry.time}
                  </Text>
                ) : null}
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '700',
                    color: levelClr,
                  }}
                >
                  {sentenceCase(entry.level)}
                </Text>
                {entry.source ? (
                  <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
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
                  borderWidth,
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
            borderWidth,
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
              backgroundColor: colors.elevated,
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
            }}
          >
            {node.src && ReactNative.Image ? (
              <ReactNative.Image source={{ uri: node.src }} style={{ width: 26, height: 26 }} />
            ) : (
              <Text style={{ fontSize: 11, fontWeight: '700', color: accent }}>
                {node.initials}
              </Text>
            )}
          </View>
          <View>
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>{node.name}</Text>
            {node.role && <Text style={{ fontSize: 12, color: colors.muted }}>{node.role}</Text>}
          </View>
        </View>
      )
    }

    case 'link-card': {
      const accent = toneColor(colors, node.tone)
      return (
        <MdxPressable
          accessibilityRole="link"
          onPress={() => void openAppLink(node.href, false)}
          style={[
            styles.cardBox,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              gap: 4,
            },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>{node.title}</Text>
            {node.badge && <MdxBadge label={node.badge} color={accent} />}
            <Icon name="external" size={16} color={colors.muted} />
          </View>
          {node.description && (
            <Text style={[styles.captionText, { color: colors.muted }]}>{node.description}</Text>
          )}
          {node.domain && (
            <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
              {node.domain}
            </Text>
          )}
        </MdxPressable>
      )
    }

    case 'banner': {
      const accent = toneColor(colors, node.tone)
      const body = (
        <MdxPanel
          padded
          tintedColor={accent}
          style={{ gap: 6, borderWidth: highContrast ? 1 : 0, borderColor: accent }}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: accent, flex: 1 }]}>{node.title}</Text>
            {node.badge && <MdxBadge label={node.badge} color={accent} />}
          </View>
          {node.children.length > 0 && <MobileChildren nodes={node.children} />}
        </MdxPanel>
      )
      return node.href ? (
        <MdxPressable
          accessibilityRole="link"
          onPress={() => void openAppLink(node.href!, false)}
          style={{ borderRadius: theme.styles.card.borderRadius }}
        >
          {body}
        </MdxPressable>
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
              borderWidth,
              borderLeftWidth: 2,
              borderLeftColor: node.tone === 'neutral' ? colors.muted : accent,
              gap: 6,
            },
          ]}
        >
          <MobileChildren nodes={node.children} />
          {(node.author || node.source) && (
            <Text style={[styles.captionText, { color: colors.muted }]}>
              {node.author ? `By ${node.author}` : ''}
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
                fontSize: 12,
                fontWeight: '600',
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
        <MdxPanel>
          {node.title ? (
            <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6 }}>
              <Text style={[type.title, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          <View style={{ padding: 14, gap: 12 }}>
            <View style={{ gap: 8 }}>
              <Text style={[type.label, { fontWeight: '700', color: colors.success }]}>
                {uiText('+ Pros ({count})', { count: node.pros.length })}
              </Text>
              {node.pros.map((item, idx) => {
                const richNodes = node.proNodes?.[idx]
                return (
                  <View
                    key={idx}
                    style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}
                  >
                    <View style={{ width: 18, paddingTop: 3, alignItems: 'center' }}>
                      <Icon name="check" size={16} color={colors.success} />
                    </View>
                    <View style={{ flex: 1, gap: 4 }}>
                      {richNodes && richNodes.length > 0 ? (
                        <MobileChildren nodes={richNodes} />
                      ) : (
                        <MobileInlineMarkdown
                          text={item}
                          style={[type.body, { color: colors.text }]}
                        />
                      )}
                    </View>
                  </View>
                )
              })}
            </View>
            <MdxDivider />
            <View style={{ gap: 8 }}>
              <Text style={[type.label, { fontWeight: '700', color: colors.error }]}>
                {uiText('− Cons ({count})', { count: node.cons.length })}
              </Text>
              {node.cons.map((item, idx) => {
                const richNodes = node.conNodes?.[idx]
                return (
                  <View
                    key={idx}
                    style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}
                  >
                    <View style={{ width: 18, paddingTop: 3, alignItems: 'center' }}>
                      <Icon name="close" size={16} color={colors.error} />
                    </View>
                    <View style={{ flex: 1, gap: 4 }}>
                      {richNodes && richNodes.length > 0 ? (
                        <MobileChildren nodes={richNodes} />
                      ) : (
                        <MobileInlineMarkdown
                          text={item}
                          style={[type.body, { color: colors.text }]}
                        />
                      )}
                    </View>
                  </View>
                )
              })}
            </View>
          </View>
        </MdxPanel>
      )

    case 'definition-list':
      return (
        <MdxPanel>
          {node.title ? (
            <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6 }}>
              <Text style={[type.title, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.items.map((item, idx) => (
            <View key={idx}>
              {idx > 0 || node.title ? <MdxDivider insetLeft={14} /> : null}
              <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 4 }}>
                <View
                  style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}
                >
                  <Text style={[type.rowTitle, { color: colors.text }]}>{item.term}</Text>
                  {item.badge ? (
                    <MdxBadge label={item.badge} color={colors.muted} mutedBackground />
                  ) : null}
                </View>
                <MobileChildren nodes={item.children} />
              </View>
            </View>
          ))}
        </MdxPanel>
      )

    case 'test-results':
      return <MobileTestResultsNode node={node} />

    case 'env-vars':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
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
                    fontSize: 13,
                    fontWeight: '700',
                    color: colors.text,
                  }}
                >
                  {item.name}
                </Text>
                {item.required && (
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.warning }}>
                    {uiText('required')}
                  </Text>
                )}
                {item.secret && (
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted }}>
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
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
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
                <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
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
                    fontSize: 13,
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
                  <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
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
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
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
                <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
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
                    fontSize: 12,
                    fontWeight: '700',
                    color: accent,
                    minWidth: 56,
                    marginTop: 2,
                  }}
                >
                  {sentenceCase(entry.type)}
                </Text>
                <View style={{ flex: 1, gap: 4 }}>
                  {entry.scope ? (
                    <Text
                      style={{
                        fontFamily: monoFont,
                        fontSize: 12,
                        fontWeight: '600',
                        color: colors.muted,
                      }}
                    >
                      {entry.scope}
                    </Text>
                  ) : null}
                  {entry.children && entry.children.length > 0 ? (
                    <MobileChildren nodes={entry.children} />
                  ) : (
                    <MobileInlineMarkdown
                      text={entry.text}
                      style={[styles.bodyText, { color: colors.text }]}
                    />
                  )}
                </View>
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
              borderWidth,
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
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {node.branch}
              </Text>
            )}
            {node.additions !== undefined && (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.success }}>
                +{node.additions}
              </Text>
            )}
            {node.deletions !== undefined && (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.error }}>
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
              borderWidth,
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
      const colCount = Math.max(node.columns.length, ...node.rows.map((row) => row.values.length))
      const gridWidth = 52 + (colCount > 0 ? colCount * (28 + 6) : 0)
      return (
        <View
          style={[
            styles.panel,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              minWidth: 0,
              overflow: 'hidden',
            },
          ]}
        >
          {node.title && (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          )}
          <ScrollView
            {...MDX_HORIZONTAL_SCROLL_PROPS}
            style={{ width: '100%', maxWidth: '100%', flexGrow: 0 }}
            contentContainerStyle={{ padding: 12, width: gridWidth + 24 }}
          >
            <View style={{ gap: 6, width: gridWidth }}>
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
                        fontSize: 11,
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
                      <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.text }}>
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
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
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
                  <Text style={{ fontSize: 12, fontWeight: '600', color: accent }}>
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

    case 'pill': {
      const accent = toneColor(colors, node.tone)
      return (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            alignSelf: 'flex-start',
            gap: 6,
            borderRadius: 999,
            borderWidth,
            borderColor: accent,
            backgroundColor: colors.surface,
            paddingHorizontal: 10,
            paddingVertical: 4,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: '600', color: accent }}>{node.label}</Text>
          {node.value ? (
            <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
              {node.value}
            </Text>
          ) : null}
        </View>
      )
    }

    case 'copy-text':
      return (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 6,
            borderRadius: 10,
            borderWidth,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            paddingHorizontal: 10,
            paddingVertical: 7,
          }}
        >
          {node.label ? (
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted }}>
              {node.label}
            </Text>
          ) : null}
          <Text
            selectable
            style={{
              fontFamily: node.monospace ? monoFont : undefined,
              fontSize: 13,
              color: colors.text,
            }}
          >
            {node.masked ? '••••••••' : node.value}
          </Text>
        </View>
      )

    case 'timestamp': {
      const accent = toneColor(colors, node.tone)
      return (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            alignSelf: 'flex-start',
            flexWrap: 'wrap',
            gap: 6,
            borderRadius: 8,
            borderWidth,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            paddingHorizontal: 9,
            paddingVertical: 4,
          }}
        >
          {node.label ? (
            <Text style={{ fontSize: 12, fontWeight: '600', color: accent }}>{node.label}</Text>
          ) : null}
          <Text selectable style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>
            {node.value}
          </Text>
          {node.timezone ? (
            <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
              {node.timezone}
            </Text>
          ) : null}
          {node.relative ? (
            <Text style={{ fontSize: 12, color: colors.muted }}>({node.relative})</Text>
          ) : null}
        </View>
      )
    }

    case 'breadcrumb':
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
          {node.items.map((item, idx) => {
            const isLast = idx === node.items.length - 1
            const labelNode = (
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: isLast ? '700' : '500',
                  color: isLast ? colors.text : colors.muted,
                }}
              >
                {item.label}
              </Text>
            )
            return (
              <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {idx > 0 ? <Text style={{ fontSize: 12, color: colors.muted }}>/</Text> : null}
                {item.href && !isLast ? (
                  <MdxPressable
                    accessibilityRole="link"
                    onPress={() => void openAppLink(item.href!)}
                  >
                    {labelNode}
                  </MdxPressable>
                ) : (
                  labelNode
                )}
              </View>
            )
          })}
        </View>
      )

    case 'color-swatch':
      return (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            borderRadius: 10,
            borderWidth,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            paddingHorizontal: 10,
            paddingVertical: 8,
          }}
        >
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              borderWidth: 0.5,
              borderColor: colors.border,
              backgroundColor: node.hex,
            }}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {node.name ? (
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                  {node.name}
                </Text>
              ) : null}
              <Text selectable style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {node.hex}
              </Text>
              {node.token ? (
                <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                  {node.token}
                </Text>
              ) : null}
            </View>
            {node.usage || node.contrast ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {[node.contrast, node.usage].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
          </View>
        </View>
      )

    case 'pipeline': {
      const stageColor = (status: string) =>
        status === 'pass'
          ? colors.success
          : status === 'fail'
            ? colors.error
            : status === 'running'
              ? colors.accent
              : colors.muted
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('Pipeline')}
            </Text>
            {node.duration || node.status ? (
              <Text
                style={{
                  fontFamily: monoFont,
                  fontSize: 12,
                  color: node.status ? stageColor(node.status) : colors.muted,
                }}
              >
                {[node.status, node.duration].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
          </View>
          <View style={{ padding: 12, gap: 8 }}>
            {node.stages.map((stage, idx) => (
              <View
                key={idx}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                    {stage.name}
                  </Text>
                  {stage.detail ? (
                    <Text style={{ fontSize: 12, color: colors.muted }}>{stage.detail}</Text>
                  ) : null}
                </View>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '600',
                    color: stageColor(stage.status),
                  }}
                >
                  {stage.status}
                  {stage.duration ? ` · ${stage.duration}` : ''}
                </Text>
              </View>
            ))}
          </View>
        </View>
      )
    }

    case 'service-status': {
      const healthColor = (status: string) =>
        status === 'operational'
          ? colors.success
          : status === 'degraded'
            ? colors.warning
            : status === 'outage'
              ? colors.error
              : colors.accent
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.services.map((svc, idx) => (
            <View
              key={idx}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: 12,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                  {svc.name}
                </Text>
                {svc.region || svc.latency || svc.uptime ? (
                  <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                    {[svc.region, svc.latency, svc.uptime].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
              <Text style={{ fontSize: 12, fontWeight: '600', color: healthColor(svc.status) }}>
                {svc.status}
              </Text>
            </View>
          ))}
        </View>
      )
    }

    case 'alert-rule': {
      const accent = severityColor(colors, node.severity)
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
              },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>{node.name}</Text>
            <Text style={{ fontSize: 12, fontWeight: '700', color: accent }}>
              {sentenceCase(node.severity)} · {sentenceCase(node.status)}
            </Text>
          </View>
          <View style={{ padding: 12, gap: 8 }}>
            <Text
              selectable
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                color: colors.text,
                backgroundColor: colors.elevated,
                padding: 8,
                borderRadius: 8,
              }}
            >
              {node.condition}
            </Text>
            {node.threshold || node.window ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {[node.threshold, node.window].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
            {node.runbookHref ? (
              <MdxPressable
                accessibilityRole="link"
                onPress={() => void openAppLink(node.runbookHref!)}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                  {uiText('Runbook')}
                </Text>
              </MdxPressable>
            ) : null}
          </View>
        </View>
      )
    }

    case 'dependency-list': {
      const depColor = (status: string) =>
        status === 'ok' ? colors.success : status === 'outdated' ? colors.warning : colors.error
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.items.map((dep, idx) => (
            <View
              key={idx}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: 12,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 13,
                    fontWeight: '600',
                    color: colors.text,
                  }}
                >
                  {dep.name}
                </Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {[dep.kind, dep.license].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>
                  {dep.version}
                  {dep.latest && dep.latest !== dep.version ? ` → ${dep.latest}` : ''}
                </Text>
                <Text style={{ fontSize: 12, fontWeight: '600', color: depColor(dep.status) }}>
                  {dep.status}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )
    }

    case 'permission-matrix': {
      const contentWidth = 20 + 96 + node.columns.length * (68 + 10)
      return (
        <View
          style={[
            styles.panel,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              minWidth: 0,
              overflow: 'hidden',
            },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          <ScrollView
            {...MDX_HORIZONTAL_SCROLL_PROPS}
            style={{ width: '100%', maxWidth: '100%', flexGrow: 0 }}
            contentContainerStyle={{ width: contentWidth }}
          >
            <View style={{ padding: 10, gap: 6, width: contentWidth }}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Text style={{ width: 96, fontSize: 12, fontWeight: '700', color: colors.muted }}>
                  {uiText('Role')}
                </Text>
                {node.columns.map((col, idx) => (
                  <Text
                    key={idx}
                    style={{
                      width: 68,
                      textAlign: 'center',
                      fontSize: 12,
                      fontWeight: '700',
                      color: colors.muted,
                    }}
                  >
                    {col}
                  </Text>
                ))}
              </View>
              {node.rows.map((row, rIdx) => (
                <View key={rIdx} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                  <Text style={{ width: 96, fontSize: 12, fontWeight: '600', color: colors.text }}>
                    {row.role}
                  </Text>
                  {node.columns.map((_, cIdx) => {
                    const raw = (row.permissions[cIdx] ?? '').trim().toLowerCase()
                    const allowed = ['yes', 'true', 'allow', '✓', '1', 'full'].includes(raw)
                    const denied = ['no', 'false', 'deny', '✕', '0', 'none', '-'].includes(raw)
                    return (
                      <Text
                        key={cIdx}
                        style={{
                          width: 68,
                          textAlign: 'center',
                          fontFamily: monoFont,
                          fontSize: 12,
                          color: allowed ? colors.success : colors.muted,
                        }}
                      >
                        {allowed ? '✓' : denied ? '-' : (row.permissions[cIdx] ?? '-')}
                      </Text>
                    )
                  })}
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      )
    }

    case 'benchmark': {
      const maxVal = Math.max(...node.rows.map((r) => Math.max(r.value, r.baseline ?? 0)), 1)
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          <View style={{ padding: 12, gap: 10 }}>
            {node.rows.map((row, idx) => {
              const unit = row.unit ?? node.unit ?? ''
              const pct = Math.max(4, Math.min(100, Math.round((row.value / maxVal) * 100)))
              const delta =
                row.baseline && row.baseline !== 0
                  ? Math.round(((row.value - row.baseline) / row.baseline) * 100)
                  : undefined
              return (
                <View key={idx} style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                      {row.name}
                    </Text>
                    <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>
                      {row.value}
                      {unit ? ` ${unit}` : ''}
                      {delta !== undefined ? ` (${delta > 0 ? `+${delta}%` : `${delta}%`})` : ''}
                    </Text>
                  </View>
                  <View style={[styles.progressTrack, { backgroundColor: colors.elevated }]}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${pct}%`, backgroundColor: toneColor(colors, row.tone) },
                      ]}
                    />
                  </View>
                </View>
              )
            })}
          </View>
        </View>
      )
    }

    case 'trace':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('Trace')}
            </Text>
            <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
              {`${node.totalMs} ms`}
            </Text>
          </View>
          <View style={{ padding: 12, gap: 8 }}>
            {node.spans.map((span, idx) => {
              const leftPct = Math.min(96, (span.startMs / node.totalMs) * 100)
              const widthPct = Math.max(
                4,
                Math.min(100 - leftPct, (span.durationMs / node.totalMs) * 100),
              )
              const color =
                span.status === 'error'
                  ? colors.error
                  : span.status === 'slow'
                    ? colors.warning
                    : colors.accent
              return (
                <View key={idx} style={{ gap: 3, paddingLeft: span.depth * 10 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
                      {span.name}
                      {span.service ? ` · ${span.service}` : ''}
                    </Text>
                    <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                      {`${span.durationMs}ms`}
                    </Text>
                  </View>
                  <View
                    style={{
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: colors.elevated,
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        position: 'absolute',
                        top: 0,
                        bottom: 0,
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        borderRadius: 3,
                        backgroundColor: color,
                      }}
                    />
                  </View>
                </View>
              )
            })}
          </View>
        </View>
      )

    case 'sql-query':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('SQL Query')}
              {node.dialect ? ` (${node.dialect})` : ''}
            </Text>
            {node.duration || node.rows !== undefined ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {[
                  node.duration,
                  node.rows !== undefined
                    ? uiText('{count} rows', { count: node.rows })
                    : undefined,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            ) : null}
          </View>
          <CodeBlock content={node.query} language={node.dialect ?? 'sql'} />
          {node.plan ? (
            <View style={{ padding: 10, borderTopWidth: 0.5, borderTopColor: colors.border }}>
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {node.plan}
              </Text>
            </View>
          ) : null}
        </View>
      )

    case 'vulnerability': {
      const accent = severityColor(colors, node.severity)
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
            ]}
          >
            <Text style={{ fontFamily: monoFont, fontSize: 13, fontWeight: '700', color: accent }}>
              {sentenceCase(node.severity)} · {node.id}
            </Text>
            {node.cvss !== undefined ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {uiText('CVSS {score}', { score: node.cvss.toFixed(1) })}
              </Text>
            ) : null}
          </View>
          <View style={{ padding: 12, gap: 6 }}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            {node.pkg || node.fixedIn ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {[node.pkg, node.fixedIn ? `→ ${node.fixedIn}` : undefined]
                  .filter(Boolean)
                  .join(' ')}
              </Text>
            ) : null}
            {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
            {node.href ? (
              <MdxPressable accessibilityRole="link" onPress={() => void openAppLink(node.href!)}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                  {uiText('Advisory')}
                </Text>
              </MdxPressable>
            ) : null}
          </View>
        </View>
      )
    }

    case 'migration': {
      const migColor = (status: string) =>
        status === 'applied'
          ? colors.success
          : status === 'failed'
            ? colors.error
            : status === 'rolled-back'
              ? colors.warning
              : colors.accent
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.steps.map((step, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 4,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {step.order ? `${step.order} · ` : ''}
                  {step.title}
                </Text>
                <Text style={{ fontSize: 12, fontWeight: '600', color: migColor(step.status) }}>
                  {step.status}
                </Text>
              </View>
              {!step.reversible ? (
                <Text style={{ fontSize: 12, fontWeight: '600', color: colors.warning }}>
                  {uiText('irreversible')}
                </Text>
              ) : null}
              {step.children.length > 0 ? <MobileChildren nodes={step.children} /> : null}
            </View>
          ))}
        </View>
      )
    }

    case 'stat-row':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', padding: 10, gap: 12 }}>
            {node.items.map((item, idx) => (
              <View key={idx} style={{ minWidth: 96, flex: 1 }}>
                <Text style={{ fontSize: 12, color: colors.muted }}>{item.label}</Text>
                <Text
                  style={{ fontSize: 16, fontWeight: '700', color: toneColor(colors, item.tone) }}
                >
                  {item.value}
                </Text>
                {item.delta ? (
                  <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                    {item.delta}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      )

    case 'stacked-bar': {
      const total = node.segments.reduce((sum, s) => sum + s.value, 0) || 1
      return (
        <View
          style={[
            styles.panel,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              padding: 12,
              gap: 8,
            },
          ]}
        >
          {node.title ? (
            <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
          ) : null}
          <View
            style={{
              flexDirection: 'row',
              height: 10,
              borderRadius: 5,
              overflow: 'hidden',
              backgroundColor: colors.elevated,
            }}
          >
            {node.segments.map((seg, idx) => (
              <View
                key={idx}
                style={{
                  width: `${(seg.value / total) * 100}%`,
                  backgroundColor: toneColor(colors, seg.tone),
                }}
              />
            ))}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {node.segments.map((seg, idx) => (
              <Text key={idx} style={{ fontSize: 12, color: colors.muted }}>
                {seg.label}: {seg.value}
                {node.unit ? ` ${node.unit}` : ''} ({Math.round((seg.value / total) * 100)}%)
              </Text>
            ))}
          </View>
        </View>
      )
    }

    case 'funnel': {
      const top = Math.max(node.steps[0]?.value ?? 1, ...node.steps.map((s) => s.value), 1)
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          <View style={{ padding: 12, gap: 8 }}>
            {node.steps.map((step, idx) => {
              const pct = Math.max(6, Math.round((step.value / top) * 100))
              return (
                <View key={idx} style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                      {step.label}
                    </Text>
                    <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                      {step.value}
                      {node.unit ? ` ${node.unit}` : ''} ({pct}%)
                    </Text>
                  </View>
                  <View style={[styles.progressTrack, { backgroundColor: colors.elevated }]}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${pct}%`,
                          alignSelf: 'center',
                          backgroundColor: toneColor(colors, step.tone),
                        },
                      ]}
                    />
                  </View>
                  {step.note ? (
                    <Text style={{ fontSize: 12, color: colors.muted }}>{step.note}</Text>
                  ) : null}
                </View>
              )
            })}
          </View>
        </View>
      )
    }

    case 'scorecard': {
      const totalScore = node.rows.reduce((sum, r) => sum + r.score, 0)
      const totalMax = node.rows.reduce((sum, r) => sum + r.max, 0) || 1
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('Scorecard')}
            </Text>
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                fontWeight: '700',
                color: colors.success,
              }}
            >
              {Math.round((totalScore / totalMax) * 100)}%{node.grade ? ` · ${node.grade}` : ''}
            </Text>
          </View>
          <View style={{ padding: 12, gap: 8 }}>
            {node.rows.map((row, idx) => (
              <View key={idx} style={{ gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                    {row.label}
                    {row.weight ? ` (${row.weight})` : ''}
                  </Text>
                  <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                    {row.score}/{row.max}
                  </Text>
                </View>
                <View style={[styles.progressTrack, { backgroundColor: colors.elevated }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.round((row.score / row.max) * 100)}%`,
                        backgroundColor: toneColor(colors, row.tone),
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        </View>
      )
    }

    case 'matrix': {
      const contentWidth = 20 + 84 + node.cols.length * (84 + 8)
      return (
        <View
          style={[
            styles.panel,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              minWidth: 0,
              overflow: 'hidden',
            },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          <ScrollView
            {...MDX_HORIZONTAL_SCROLL_PROPS}
            style={{ width: '100%', maxWidth: '100%', flexGrow: 0 }}
            contentContainerStyle={{ width: contentWidth }}
          >
            <View style={{ padding: 10, gap: 6, width: contentWidth }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Text style={{ width: 84 }} />
                {node.cols.map((col, idx) => (
                  <Text
                    key={idx}
                    style={{
                      width: 84,
                      textAlign: 'center',
                      fontSize: 12,
                      fontWeight: '700',
                      color: colors.muted,
                    }}
                  >
                    {col}
                  </Text>
                ))}
              </View>
              {node.rows.map((rowLabel, rIdx) => (
                <View key={rIdx} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Text style={{ width: 84, fontSize: 12, fontWeight: '600', color: colors.text }}>
                    {rowLabel}
                  </Text>
                  {node.cols.map((_, cIdx) => {
                    const match = node.cells.find((cell) => cell.row === rIdx && cell.col === cIdx)
                    return (
                      <Text
                        key={cIdx}
                        style={{
                          width: 84,
                          textAlign: 'center',
                          fontSize: 12,
                          fontWeight: match ? '600' : '400',
                          color: match ? toneColor(colors, match.tone) : colors.muted,
                        }}
                      >
                        {match ? match.label : '-'}
                      </Text>
                    )
                  })}
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      )
    }

    case 'kanban':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          <View style={{ padding: 12, gap: 10 }}>
            {node.columns.map((col, idx) => (
              <View key={idx} style={{ gap: 6 }}>
                <Text
                  style={{ fontSize: 12, fontWeight: '700', color: toneColor(colors, col.tone) }}
                >
                  {col.title} ({col.cards.length})
                </Text>
                {col.cards.map((card, cIdx) => (
                  <View
                    key={cIdx}
                    style={{
                      borderRadius: 8,
                      borderWidth,
                      borderColor: colors.border,
                      backgroundColor: colors.elevated,
                      padding: 9,
                      gap: 3,
                    }}
                  >
                    <MobileInlineMarkdown
                      text={card.title}
                      style={{ fontSize: 13, fontWeight: '600', color: colors.text }}
                    />
                    {card.children && card.children.length > 0 ? (
                      <View style={styles.childStack}>
                        <MobileChildren nodes={card.children} />
                      </View>
                    ) : null}
                    {card.tag || card.priority || card.assignee ? (
                      <Text style={{ fontSize: 12, color: colors.muted }}>
                        {[card.tag, card.priority, card.assignee ? `@${card.assignee}` : undefined]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            ))}
          </View>
        </View>
      )

    case 'decision-record':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
              },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
              {node.id ? `${node.id}: ` : ''}
              {node.title}
            </Text>
            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>
              {node.status}
            </Text>
          </View>
          <View style={{ padding: 12, gap: 6 }}>
            {node.context ? (
              <Text style={[styles.bodyText, { color: colors.text }]}>{node.context}</Text>
            ) : null}
            {node.decision ? (
              <Text style={[styles.bodyText, { color: colors.text, fontWeight: '600' }]}>
                {node.decision}
              </Text>
            ) : null}
            {node.consequences ? (
              <Text style={[styles.captionText, { color: colors.muted }]}>{node.consequences}</Text>
            ) : null}
            {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
          </View>
        </View>
      )

    case 'release-notes':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.version}
              {node.channel ? ` (${node.channel})` : ''}
            </Text>
            {node.date ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {node.date}
              </Text>
            ) : null}
          </View>
          <View style={{ padding: 12, gap: 8 }}>
            {node.items.map((item, idx) => (
              <View key={idx} style={{ gap: 2 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                  {sentenceCase(item.kind)}: {item.title}
                  {item.pr ? ` (${item.pr})` : ''}
                </Text>
                {item.children && item.children.length > 0 ? (
                  <View style={styles.childStack}>
                    <MobileChildren nodes={item.children} />
                  </View>
                ) : item.detail ? (
                  <MobileInlineMarkdown
                    text={item.detail}
                    style={{ fontSize: 12, color: colors.muted }}
                  />
                ) : null}
              </View>
            ))}
          </View>
        </View>
      )

    case 'issue-card':
      return (
        <View
          style={[
            styles.panel,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              padding: 12,
              gap: 6,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text
              style={{ fontFamily: monoFont, fontSize: 12, fontWeight: '700', color: colors.muted }}
            >
              {node.key}
            </Text>
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
              {node.state}
              {node.priority ? ` · ${node.priority}` : ''}
            </Text>
          </View>
          <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
          {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
          {node.assignee || node.labels.length > 0 ? (
            <Text style={{ fontSize: 12, color: colors.muted }}>
              {[node.assignee ? `@${node.assignee}` : undefined, ...node.labels]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          ) : null}
          {node.href ? (
            <MdxPressable accessibilityRole="link" onPress={() => void openAppLink(node.href!)}>
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                {uiText('Open issue')}
              </Text>
            </MdxPressable>
          ) : null}
        </View>
      )

    case 'pull-request':
      return (
        <View
          style={[
            styles.panel,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth,
              padding: 12,
              gap: 6,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                fontWeight: '700',
                color: colors.accent,
              }}
            >
              {node.number.startsWith('#') ? node.number : `#${node.number}`} · {node.state}
            </Text>
            {node.additions !== undefined || node.deletions !== undefined ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {node.additions !== undefined ? `+${node.additions} ` : ''}
                {node.deletions !== undefined ? `-${node.deletions}` : ''}
              </Text>
            ) : null}
          </View>
          <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
          {node.sourceBranch || node.targetBranch ? (
            <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
              {node.sourceBranch ?? 'head'} → {node.targetBranch ?? 'main'}
            </Text>
          ) : null}
          {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
          {node.href ? (
            <MdxPressable accessibilityRole="link" onPress={() => void openAppLink(node.href!)}>
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                {uiText('Open pull request')}
              </Text>
            </MdxPressable>
          ) : null}
        </View>
      )

    case 'empty-state':
      return (
        <View
          style={{
            borderRadius: 12,
            borderWidth,
            borderStyle: 'dashed',
            borderColor: colors.border,
            backgroundColor: colors.surface,
            padding: 18,
            alignItems: 'center',
            gap: 6,
          }}
        >
          {node.badge ? (
            <Text style={{ fontSize: 12, fontWeight: '700', color: toneColor(colors, node.tone) }}>
              {node.badge}
            </Text>
          ) : null}
          <Text style={[styles.cardTitle, { color: colors.text, textAlign: 'center' }]}>
            {node.title}
          </Text>
          {node.children && node.children.length > 0 ? (
            <View style={[styles.childStack, { width: '100%' }]}>
              <MobileChildren nodes={node.children} />
            </View>
          ) : node.description ? (
            <MobileInlineMarkdown
              text={node.description}
              style={[styles.captionText, { color: colors.muted, textAlign: 'center' }]}
            />
          ) : null}
          {node.actionLabel && node.href ? (
            <MdxPressable accessibilityRole="link" onPress={() => void openAppLink(node.href!)}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>
                {node.actionLabel}
              </Text>
            </MdxPressable>
          ) : null}
        </View>
      )

    case 'feature-grid':
      return (
        <View style={{ gap: 8 }}>
          {node.title ? (
            <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
          ) : null}
          {node.items.map((item, idx) => (
            <View
              key={idx}
              style={[
                styles.panel,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderWidth,
                  padding: 12,
                  gap: 4,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
                  {item.title}
                </Text>
                {item.badge ? (
                  <Text
                    style={{ fontSize: 12, fontWeight: '600', color: toneColor(colors, item.tone) }}
                  >
                    {item.badge}
                  </Text>
                ) : null}
              </View>
              {item.children.length > 0 ? <MobileChildren nodes={item.children} /> : null}
            </View>
          ))}
        </View>
      )

    case 'pricing-table':
      return (
        <View style={{ gap: 8 }}>
          {node.title ? (
            <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
          ) : null}
          {node.plans.map((plan, idx) => (
            <View
              key={idx}
              style={[
                styles.panel,
                {
                  backgroundColor: colors.surface,
                  borderColor: plan.highlighted ? colors.accent : colors.border,
                  borderWidth: plan.highlighted ? 1.5 : borderWidth,
                  padding: 12,
                  gap: 6,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>{plan.name}</Text>
                {plan.badge ? (
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>
                    {plan.badge}
                  </Text>
                ) : null}
              </View>
              <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text }}>
                {plan.price}
                {plan.period ? `/${plan.period}` : ''}
              </Text>
              {plan.features.map((feat, fIdx) => (
                <Text key={fIdx} style={{ fontSize: 12, color: colors.muted }}>
                  ✓ {feat}
                </Text>
              ))}
            </View>
          ))}
        </View>
      )

    case 'api-param-list':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.params.map((param, idx) => (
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
                style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}
              >
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 13,
                    fontWeight: '700',
                    color: colors.text,
                  }}
                >
                  {param.name}
                </Text>
                <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                  {param.type}
                </Text>
                {param.location ? (
                  <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                    {param.location}
                  </Text>
                ) : null}
                {param.required ? (
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.warning }}>
                    {uiText('required')}
                  </Text>
                ) : null}
              </View>
              {param.description ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{param.description}</Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'keyboard-shortcuts':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.shortcuts.map((item, idx) => (
            <View
              key={idx}
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: 12,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <Text style={{ fontSize: 13, color: colors.text, flex: 1 }}>
                {item.action}
                {item.scope ? ` (${item.scope})` : ''}
              </Text>
              <Text
                style={{
                  fontFamily: monoFont,
                  fontSize: 12,
                  fontWeight: '600',
                  color: colors.muted,
                }}
              >
                {item.keys.join(' + ')}
              </Text>
            </View>
          ))}
        </View>
      )

    case 'slot': {
      const hasLiveNodes = Boolean(node.resolvedChildren && node.resolvedChildren.length > 0)
      return (
        <View style={{ gap: 8 }}>
          {hasLiveNodes ? (
            <MobileChildren nodes={node.resolvedChildren!} />
          ) : node.resolvedText !== undefined ? (
            <Text style={[styles.bodyText, { color: colors.text }]}>{node.resolvedText}</Text>
          ) : node.children.length > 0 ? (
            <MobileChildren nodes={node.children} />
          ) : node.fallback ? (
            <Text style={[styles.captionText, { color: colors.muted }]}>{node.fallback}</Text>
          ) : null}
        </View>
      )
    }

    case 'signal-action':
      return <MobileSignalActionNode node={node} />

    case 'idea-card': {
      const stageColor =
        node.stage === 'recommended' || node.stage === 'validated'
          ? colors.success
          : node.stage === 'spark'
            ? colors.accent
            : node.stage === 'parked'
              ? colors.warning
              : colors.muted
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View style={{ padding: 12, gap: 8 }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: 8,
              }}
            >
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
                {node.summary ? (
                  <Text style={[styles.captionText, { color: colors.muted }]}>{node.summary}</Text>
                ) : null}
              </View>
              <View
                style={[
                  styles.badgePill,
                  { borderColor: `${stageColor}55`, backgroundColor: `${stageColor}1a` },
                ]}
              >
                <Text style={[styles.badgeText, { color: stageColor }]}>
                  {sentenceCase(node.stage)}
                </Text>
              </View>
            </View>
            {node.impact || node.effort || node.confidence || node.audience ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {node.impact ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {uiText('Impact: {value}', { value: node.impact })}
                  </Text>
                ) : null}
                {node.effort ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {uiText('Effort: {value}', { value: node.effort.toUpperCase() })}
                  </Text>
                ) : null}
                {node.confidence ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {uiText('Confidence: {value}', { value: node.confidence })}
                  </Text>
                ) : null}
                {node.audience ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {uiText('For: {value}', { value: node.audience })}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
          </View>
          {node.nextStep ? (
            <View
              style={{
                borderTopWidth: 0.5,
                borderTopColor: colors.border,
                backgroundColor: colors.elevated,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.muted }}>
                <Text style={{ fontWeight: '700', color: colors.text }}>
                  {uiText('Next step:')}{' '}
                </Text>
                {node.nextStep}
              </Text>
            </View>
          ) : null}
        </View>
      )
    }

    case 'feasibility': {
      const verdictColor = (v: typeof node.verdict) =>
        v === 'feasible' ? colors.success : v === 'conditional' ? colors.warning : colors.error
      const headColor = verdictColor(node.verdict)
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              {
                borderBottomColor: colors.border,
                justifyContent: 'space-between',
                flexWrap: 'wrap',
              },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                {node.title ?? uiText('Feasibility')}
              </Text>
              {node.summary ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{node.summary}</Text>
              ) : null}
            </View>
            <View
              style={[
                styles.badgePill,
                { borderColor: `${headColor}55`, backgroundColor: `${headColor}1a` },
              ]}
            >
              <Text style={[styles.badgeText, { color: headColor }]}>
                {[sentenceCase(node.verdict), node.effort?.toUpperCase()]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          </View>
          {node.items.map((item, idx) => {
            const c = verdictColor(item.verdict)
            return (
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
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                    {item.dimension}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: c,
                    }}
                  >
                    {[sentenceCase(item.verdict), item.effort?.toUpperCase()]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                {item.detail ? (
                  <Text style={{ fontSize: 13, color: colors.muted }}>{item.detail}</Text>
                ) : null}
                {item.mitigation ? (
                  <Text style={{ fontSize: 12, color: colors.accent }}>
                    {uiText('Mitigation: {value}', { value: item.mitigation })}
                  </Text>
                ) : null}
              </View>
            )
          })}
        </View>
      )
    }

    case 'scope-fence': {
      const sections: { label: string; items: readonly string[]; color: string; icon: IconName }[] =
        [
          node.inScope.length > 0
            ? {
                label: uiText('In scope (v1)'),
                items: node.inScope,
                color: colors.success,
                icon: 'check' as IconName,
              }
            : null,
          node.outOfScope.length > 0
            ? {
                label: uiText('Out of scope / Non-goals'),
                items: node.outOfScope,
                color: colors.error,
                icon: 'close' as IconName,
              }
            : null,
          node.later.length > 0
            ? {
                label: uiText('Later / Stretch'),
                items: node.later,
                color: colors.accent,
                icon: 'next' as IconName,
              }
            : null,
        ].filter((section): section is NonNullable<typeof section> => section !== null)
      return (
        <MdxPanel>
          {node.title ? (
            <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6 }}>
              <Text style={[type.title, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {sections.map((section, sIdx) => (
            <View key={section.label}>
              {sIdx > 0 || node.title ? <MdxDivider insetLeft={14} /> : null}
              <View style={{ padding: 14, gap: 8 }}>
                <Text style={[type.label, { fontWeight: '700', color: section.color }]}>
                  {section.label}
                </Text>
                {section.items.map((item, idx) => (
                  <View
                    key={idx}
                    style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}
                  >
                    <View style={{ width: 18, paddingTop: 3, alignItems: 'center' }}>
                      <Icon name={section.icon} size={16} color={section.color} />
                    </View>
                    <Text style={[type.body, { color: colors.text, flex: 1 }]}>{item}</Text>
                  </View>
                ))}
              </View>
            </View>
          ))}
        </MdxPanel>
      )
    }

    case 'assumption-list':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('Assumptions')}
            </Text>
          </View>
          {node.items.map((item, idx) => {
            const statusColor =
              item.status === 'validated'
                ? colors.success
                : item.status === 'invalidated'
                  ? colors.error
                  : item.status === 'validating'
                    ? colors.accent
                    : colors.warning
            return (
              <View
                key={idx}
                style={{
                  padding: 12,
                  gap: 4,
                  borderTopWidth: idx > 0 ? 0.5 : 0,
                  borderTopColor: colors.border,
                }}
              >
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: statusColor,
                    }}
                  >
                    {sentenceCase(item.status)}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {uiText('{level} risk', { level: item.risk })}
                  </Text>
                  {item.owner ? (
                    <Text style={{ fontSize: 12, color: colors.muted }}>{item.owner}</Text>
                  ) : null}
                </View>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                  {item.statement}
                </Text>
                {item.test ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {uiText('Validation test: {value}', { value: item.test })}
                  </Text>
                ) : null}
              </View>
            )
          })}
        </View>
      )

    case 'hypothesis': {
      const statusColor =
        node.status === 'proven'
          ? colors.success
          : node.status === 'disproven'
            ? colors.error
            : node.status === 'testing'
              ? colors.warning
              : colors.accent
      const rows = [
        node.belief ? { label: uiText('We believe'), value: node.belief } : null,
        node.change ? { label: uiText('If we'), value: node.change } : null,
        node.outcome ? { label: uiText('Then'), value: node.outcome } : null,
        node.metric ? { label: uiText('Measured by'), value: node.metric } : null,
      ].filter((r): r is { label: string; value: string } => r !== null)
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
              {node.title ?? uiText('Hypothesis')}
            </Text>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '700',
                color: statusColor,
              }}
            >
              {sentenceCase(node.status)}
            </Text>
          </View>
          <View style={{ padding: 12, gap: 6 }}>
            {rows.map((row) => (
              <Text key={row.label} style={{ fontSize: 13, lineHeight: 19, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.muted }}>{row.label}: </Text>
                {row.value}
              </Text>
            ))}
            {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
            {node.killCriteria ? (
              <Text style={{ fontSize: 12, color: colors.warning }}>
                {uiText('Stop / Kill criteria: {value}', { value: node.killCriteria })}
              </Text>
            ) : null}
          </View>
        </View>
      )
    }

    case 'open-questions':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('Open questions')}
            </Text>
          </View>
          {node.items.map((item, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 6,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {item.blocking ? (
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: colors.error,
                    }}
                  >
                    {uiText('Blocking')}
                  </Text>
                ) : null}
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: item.status === 'answered' ? colors.success : colors.accent,
                  }}
                >
                  {sentenceCase(item.status)}
                </Text>
                {item.owner ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>{item.owner}</Text>
                ) : null}
              </View>
              <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
                {item.question}
              </Text>
              {item.children.length > 0 ? <MobileChildren nodes={item.children} /> : null}
              {item.options.length > 0 ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {item.options.map((opt, oIdx) => {
                    const isDef = item.defaultOption === opt
                    return (
                      <View
                        key={oIdx}
                        style={{
                          borderRadius: 6,
                          borderWidth: highContrast ? 1 : 0,
                          borderColor: isDef ? colors.accent : colors.border,
                          backgroundColor: isDef ? colors.selection : colors.elevated,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: isDef ? '600' : '400',
                            color: isDef ? colors.accent : colors.text,
                          }}
                        >
                          {isDef ? uiText('{option} (default)', { option: opt }) : opt}
                        </Text>
                      </View>
                    )
                  })}
                </View>
              ) : null}
              {item.defaultOption && !item.options.includes(item.defaultOption) ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {uiText('Default: {value}', { value: item.defaultOption })}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'tradeoff-matrix':
      return (
        <MdxPanel>
          {node.title || node.recommended ? (
            <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8, gap: 6 }}>
              <Text style={[type.title, { color: colors.text }]}>
                {node.title ?? uiText('Trade-offs')}
              </Text>
              {node.recommended ? (
                <MdxBadge
                  label={uiText('Recommended: {value}', { value: node.recommended })}
                  color={colors.success}
                />
              ) : null}
            </View>
          ) : null}
          {node.rows.map((row, idx) => {
            const shouldStackValues = row.values.some((val) => val.length > 24)
            return (
              <View key={idx}>
                {idx > 0 || node.title || node.recommended ? <MdxDivider insetLeft={14} /> : null}
                <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 8 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={[type.rowTitle, { color: colors.text, flex: 1 }]}>
                      {row.criterion}
                    </Text>
                    {row.weight ? (
                      <Text style={[type.label, type.tabular, { color: colors.muted }]}>
                        {row.weight}
                      </Text>
                    ) : null}
                  </View>
                  {node.options.map((opt, colIdx) => {
                    const isWinner = row.winner === opt
                    const valueText = row.values[colIdx] ?? '-'
                    if (shouldStackValues) {
                      return (
                        <View key={opt} style={{ gap: 2 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text
                              style={[
                                type.label,
                                {
                                  fontWeight: isWinner ? '700' : '500',
                                  color: isWinner ? colors.success : colors.muted,
                                },
                              ]}
                            >
                              {opt}
                            </Text>
                            {isWinner ? (
                              <Icon name="check" size={14} color={colors.success} />
                            ) : null}
                          </View>
                          <Text
                            style={[
                              type.body,
                              {
                                fontWeight: isWinner ? '600' : '400',
                                color: colors.text,
                              },
                            ]}
                          >
                            {valueText}
                          </Text>
                        </View>
                      )
                    }
                    return (
                      <View
                        key={opt}
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text
                            style={[
                              type.secondary,
                              {
                                fontWeight: isWinner ? '600' : '400',
                                color: isWinner ? colors.success : colors.muted,
                              },
                            ]}
                          >
                            {opt}
                          </Text>
                          {isWinner ? <Icon name="check" size={14} color={colors.success} /> : null}
                        </View>
                        <Text
                          style={[
                            type.secondary,
                            type.tabular,
                            {
                              fontWeight: isWinner ? '600' : '400',
                              color: colors.text,
                              flexShrink: 1,
                              textAlign: 'right',
                            },
                          ]}
                        >
                          {valueText}
                        </Text>
                      </View>
                    )
                  })}
                </View>
              </View>
            )
          })}
        </MdxPanel>
      )

    case 'user-journey':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('User journey')}
            </Text>
            {node.persona ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>{node.persona}</Text>
            ) : null}
          </View>
          {node.stages.map((stage, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 4,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {`${idx + 1}. ${stage.stage}`}
                </Text>
                {stage.touchpoint ? (
                  <Text style={{ fontSize: 12, color: toneColor(colors, stage.tone) }}>
                    {stage.touchpoint}
                  </Text>
                ) : null}
              </View>
              {stage.pain ? (
                <Text style={{ fontSize: 12, color: colors.warning }}>
                  {uiText('Pain: {value}', { value: stage.pain })}
                </Text>
              ) : null}
              {stage.opportunity ? (
                <Text style={{ fontSize: 12, color: colors.accent }}>
                  {uiText('Idea: {value}', { value: stage.opportunity })}
                </Text>
              ) : null}
              {stage.outcome ? (
                <Text style={{ fontSize: 12, color: colors.success }}>
                  {uiText('Outcome: {value}', { value: stage.outcome })}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'priority-map': {
      const quads: Array<{
        key: (typeof node.items)[number]['quadrant']
        label: string
        color: string
      }> = [
        { key: 'quick-wins', label: uiText('Quick wins'), color: colors.success },
        { key: 'big-bets', label: uiText('Big bets'), color: colors.accent },
        { key: 'fill-ins', label: uiText('Fill-ins'), color: colors.muted },
        { key: 'defer', label: uiText('Defer / Avoid'), color: colors.warning },
      ]
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {quads.map((q, qIdx) => {
            const qItems = node.items.filter((item) => item.quadrant === q.key)
            if (qItems.length === 0) return null
            return (
              <View
                key={q.key}
                style={{
                  padding: 12,
                  gap: 6,
                  borderTopWidth: qIdx > 0 ? 0.5 : 0,
                  borderTopColor: colors.border,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: q.color,
                  }}
                >
                  {q.label}
                </Text>
                {qItems.map((item, idx) => (
                  <View key={idx} style={{ gap: 2 }}>
                    <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                      {item.recommended ? `★ ${item.title}` : item.title}
                      {item.tag ? ` · ${item.tag}` : ''}
                    </Text>
                    {item.note ? (
                      <Text style={{ fontSize: 12, color: colors.muted }}>{item.note}</Text>
                    ) : null}
                  </View>
                ))}
              </View>
            )
          })}
        </View>
      )
    }

    case 'concept-shift':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.items.map((item, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 6,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              {item.area ? (
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>
                  {item.area}
                </Text>
              ) : null}
              <Text style={{ fontSize: 13, color: colors.muted }}>
                <Text style={{ fontWeight: '700', color: colors.warning }}>
                  {node.beforeLabel}:{' '}
                </Text>
                {item.before}
              </Text>
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.success }}>
                  {node.afterLabel}:{' '}
                </Text>
                {item.after}
              </Text>
              {item.impact ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{item.impact}</Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'wireframe':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('Wireframe')}
            </Text>
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                color: colors.muted,
              }}
            >
              {sentenceCase(node.device)}
            </Text>
          </View>
          <View style={{ padding: 10, gap: 8 }}>
            {node.regions.map((region, idx) => (
              <View
                key={idx}
                style={{
                  borderRadius: 8,
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor:
                    region.tone === 'neutral' ? colors.border : toneColor(colors, region.tone),
                  backgroundColor: colors.elevated,
                  padding: 10,
                  gap: 4,
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                  <Text
                    style={{
                      fontFamily: monoFont,
                      fontSize: 12,
                      fontWeight: '700',
                      color: colors.text,
                    }}
                  >
                    {region.label}
                  </Text>
                  <Text
                    style={{
                      fontFamily: monoFont,
                      fontSize: 12,
                      color: colors.muted,
                    }}
                  >
                    {region.badge ? `${region.badge} · ${region.area}` : region.area}
                  </Text>
                </View>
                {region.note ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>{region.note}</Text>
                ) : null}
                {region.items.length > 0 ? (
                  <Text style={{ fontSize: 12, color: colors.text }}>
                    {region.items.join(' · ')}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
          {node.caption ? (
            <View
              style={{
                borderTopWidth: 0.5,
                borderTopColor: colors.border,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.muted }}>{node.caption}</Text>
            </View>
          ) : null}
        </View>
      )

    case 'problem-frame': {
      const urgencyColor =
        node.urgency === 'high'
          ? colors.error
          : node.urgency === 'medium'
            ? colors.warning
            : colors.muted
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>{node.title}</Text>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '700',
                color: urgencyColor,
              }}
            >
              {sentenceCase(node.urgency)}
            </Text>
          </View>
          <View style={{ padding: 12, gap: 6 }}>
            {node.who ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.muted }}>
                  {uiText('Affected:')}{' '}
                </Text>
                {node.who}
              </Text>
            ) : null}
            {node.problem ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.muted }}>
                  {uiText('Problem:')}{' '}
                </Text>
                {node.problem}
              </Text>
            ) : null}
            {node.rootCause ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.muted }}>
                  {uiText('Root cause:')}{' '}
                </Text>
                {node.rootCause}
              </Text>
            ) : null}
            {node.costOfInaction ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.warning }}>
                  {uiText('Cost of inaction:')}{' '}
                </Text>
                {node.costOfInaction}
              </Text>
            ) : null}
            {node.evidence ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {uiText('Evidence:')} {node.evidence}
              </Text>
            ) : null}
            {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
          </View>
        </View>
      )
    }

    case 'persona':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
              {node.name}
              {node.role ? ` · ${node.role}` : ''}
            </Text>
            {node.context ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>{node.context}</Text>
            ) : null}
          </View>
          <View style={{ padding: 12, gap: 6 }}>
            {node.quote ? (
              <Text style={{ fontSize: 13, fontStyle: 'italic', color: colors.muted }}>
                “{node.quote}”
              </Text>
            ) : null}
            {node.goal ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.success }}>{uiText('Goal:')} </Text>
                {node.goal}
              </Text>
            ) : null}
            {node.pain ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.warning }}>
                  {uiText('Friction:')}{' '}
                </Text>
                {node.pain}
              </Text>
            ) : null}
            {node.needs.length > 0 ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {uiText('Needs:')} {node.needs.join(' · ')}
              </Text>
            ) : null}
          </View>
        </View>
      )

    case 'scenario':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>{node.title}</Text>
            {node.outcome ? (
              <Text
                style={{ fontSize: 12, fontWeight: '700', color: toneColor(colors, node.tone) }}
              >
                {node.outcome}
              </Text>
            ) : null}
          </View>
          <View style={{ padding: 12, gap: 6 }}>
            {node.actor ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {uiText('Actor:')} {node.actor}
              </Text>
            ) : null}
            {node.given ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.muted }}>{uiText('Given:')} </Text>
                {node.given}
              </Text>
            ) : null}
            {node.when ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.accent }}>{uiText('When:')} </Text>
                {node.when}
              </Text>
            ) : null}
            {node.then ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.success }}>{uiText('Then:')} </Text>
                {node.then}
              </Text>
            ) : null}
            {node.edgeCase ? (
              <Text style={{ fontSize: 12, color: colors.warning }}>
                {uiText('Edge case:')} {node.edgeCase}
              </Text>
            ) : null}
            {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
          </View>
        </View>
      )

    case 'decision-tree':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          <View style={{ padding: 12, gap: 8 }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>{node.root}</Text>
            {node.branches.map((branch, idx) => (
              <View
                key={idx}
                style={{
                  borderLeftWidth: 2,
                  borderLeftColor: branch.recommended
                    ? colors.success
                    : toneColor(colors, branch.tone),
                  paddingLeft: 10,
                  gap: 2,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                  {branch.condition} → {branch.outcome}
                  {branch.recommended ? ` (${uiText('Recommended')})` : ''}
                </Text>
                {branch.action ? (
                  <Text style={{ fontSize: 12, color: colors.muted }}>{branch.action}</Text>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      )

    case 'non-goals':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              {node.title ?? uiText('Non-goals')}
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
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                ✕ {item.item}
              </Text>
              {item.reason ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{item.reason}</Text>
              ) : null}
              {item.revisitWhen ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {uiText('Revisit when:')} {item.revisitWhen}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'risk-register':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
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
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {item.risk}
                </Text>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '700',
                    color: item.impact === 'high' ? colors.error : colors.warning,
                  }}
                >
                  {sentenceCase(`${item.likelihood}/${item.impact}`)}
                </Text>
              </View>
              {item.mitigation ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {uiText('Mitigation:')} {item.mitigation}
                </Text>
              ) : null}
              {item.fallback ? (
                <Text style={{ fontSize: 12, color: colors.warning }}>
                  {uiText('Fallback:')} {item.fallback}
                </Text>
              ) : null}
              {item.owner ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {uiText('Owner:')} {item.owner}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'tracer-bullet':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>{node.title}</Text>
            {node.effort ? (
              <Text
                style={{
                  fontFamily: monoFont,
                  fontSize: 12,
                  color: colors.muted,
                }}
              >
                {sentenceCase(node.effort)}
              </Text>
            ) : null}
          </View>
          <View style={{ padding: 12, gap: 6 }}>
            {node.goal ? (
              <Text style={[styles.bodyText, { color: colors.text }]}>{node.goal}</Text>
            ) : null}
            {node.layers.length > 0 ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.accent }}>
                {node.layers.join(' → ')}
              </Text>
            ) : null}
            {node.proves ? (
              <Text style={{ fontSize: 13, color: colors.text }}>
                <Text style={{ fontWeight: '700', color: colors.success }}>
                  {uiText('Proves:')}{' '}
                </Text>
                {node.proves}
              </Text>
            ) : null}
            {node.demo ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {uiText('Demo:')} {node.demo}
              </Text>
            ) : null}
            {node.cuts.length > 0 ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {uiText('Cut:')} {node.cuts.join(' · ')}
              </Text>
            ) : null}
            {node.exitCriteria ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {uiText('Exit criteria:')} {node.exitCriteria}
              </Text>
            ) : null}
            {node.children.length > 0 ? <MobileChildren nodes={node.children} /> : null}
          </View>
        </View>
      )

    case 'slice-plan':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.slices.map((slice, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 4,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {slice.slice} · {slice.title}
                </Text>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '700',
                    color:
                      slice.status === 'now'
                        ? colors.success
                        : slice.status === 'next'
                          ? colors.accent
                          : colors.muted,
                  }}
                >
                  {sentenceCase(slice.status)}
                  {slice.effort ? ` · ${slice.effort}` : ''}
                </Text>
              </View>
              {slice.value ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{slice.value}</Text>
              ) : null}
              {slice.verification ? (
                <Text style={{ fontSize: 12, color: colors.success }}>
                  {uiText('Verify:')} {slice.verification}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'system-flow':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.hops.map((hop, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 3,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <Text
                style={{
                  fontFamily: monoFont,
                  fontSize: 12,
                  fontWeight: '700',
                  color: colors.text,
                }}
              >
                {idx + 1}. {hop.from} → {hop.to}
                {hop.protocol ? ` [${hop.protocol}]` : ''}
              </Text>
              {hop.label ? (
                <Text style={{ fontSize: 13, color: colors.text }}>{hop.label}</Text>
              ) : null}
              {hop.data || hop.note ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {[hop.data, hop.note].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'blast-radius': {
      const riskColor =
        node.risk === 'high' ? colors.error : node.risk === 'medium' ? colors.warning : colors.muted
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
              {node.title ?? uiText('Blast radius')}
            </Text>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '700',
                color: riskColor,
              }}
            >
              {sentenceCase(node.risk)}
            </Text>
          </View>
          {node.surfaces.map((surface, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 3,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {surface.surface}
                </Text>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '700',
                    color: surface.impact === 'high' ? colors.error : colors.warning,
                  }}
                >
                  {sentenceCase(surface.impact)}
                  {surface.compat ? ` · ${surface.compat}` : ''}
                </Text>
              </View>
              {surface.change ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{surface.change}</Text>
              ) : null}
            </View>
          ))}
          {node.rollback ? (
            <View
              style={{
                borderTopWidth: 0.5,
                borderTopColor: colors.border,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {uiText('Rollback:')} {node.rollback}
              </Text>
            </View>
          ) : null}
        </View>
      )
    }

    case 'dependency-map':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.links.map((link, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 3,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  [{link.kind}] {link.item}
                </Text>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '700',
                    color:
                      link.status === 'ready'
                        ? colors.success
                        : link.status === 'blocked'
                          ? colors.error
                          : colors.warning,
                  }}
                >
                  {sentenceCase(link.status)}
                </Text>
              </View>
              {link.note || link.owner ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {[link.owner, link.note].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'success-criteria':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          {node.title ? (
            <View style={[styles.panelHeader, { borderBottomColor: colors.border }]}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{node.title}</Text>
            </View>
          ) : null}
          {node.items.map((item, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 3,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {item.metric}
                  {item.mustHave ? ` (${uiText('Must-have')})` : ''}
                </Text>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '700',
                    color: colors.success,
                  }}
                >
                  {item.baseline ? `${item.baseline} → ${item.target}` : item.target}
                </Text>
              </View>
              {item.method ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{item.method}</Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'rollout-plan':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
              {node.title ?? uiText('Rollout plan')}
            </Text>
            {node.flag ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {node.flag}
              </Text>
            ) : null}
          </View>
          {node.phases.map((phase, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 3,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {idx + 1}. {phase.phase}
                  {phase.audience ? ` · ${phase.audience}` : ''}
                </Text>
                <Text
                  style={{
                    fontFamily: monoFont,
                    fontSize: 12,
                    fontWeight: '700',
                    color:
                      phase.status === 'active'
                        ? colors.success
                        : phase.status === 'ready'
                          ? colors.accent
                          : colors.muted,
                  }}
                >
                  {sentenceCase(phase.status)}
                  {phase.duration ? ` · ${phase.duration}` : ''}
                </Text>
              </View>
              {phase.gate ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {uiText('Gate:')} {phase.gate}
                </Text>
              ) : null}
            </View>
          ))}
          {node.rollback ? (
            <View
              style={{
                borderTopWidth: 0.5,
                borderTopColor: colors.border,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.warning }}>
                {uiText('Rollback:')} {node.rollback}
              </Text>
            </View>
          ) : null}
        </View>
      )

    case 'effort-breakdown':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
              {node.title ?? uiText('Effort breakdown')}
            </Text>
            {node.total || node.confidence ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {[node.total, node.confidence].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
          </View>
          {node.tasks.map((task, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 3,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {task.area}
                </Text>
                <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>
                  {[task.size?.toUpperCase(), task.estimate].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {task.owner || task.note ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {[task.owner, task.note].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    case 'state-flow':
      return (
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.surface, borderColor: colors.border, borderWidth },
          ]}
        >
          <View
            style={[
              styles.panelHeader,
              { borderBottomColor: colors.border, justifyContent: 'space-between' },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.text, flex: 1 }]}>
              {node.title ?? uiText('State flow')}
            </Text>
            {node.initial ? (
              <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.muted }}>
                {node.initial}
              </Text>
            ) : null}
          </View>
          {node.states.map((st, idx) => (
            <View
              key={idx}
              style={{
                padding: 12,
                gap: 3,
                borderTopWidth: idx > 0 ? 0.5 : 0,
                borderTopColor: colors.border,
              }}
            >
              <Text
                style={{
                  fontFamily: monoFont,
                  fontSize: 13,
                  fontWeight: '700',
                  color: toneColor(colors, st.tone),
                }}
              >
                {st.state}
                {st.terminal ? ` (${uiText('Terminal')})` : ''}
              </Text>
              {st.description ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{st.description}</Text>
              ) : null}
              {st.transitions.length > 0 ? (
                <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>
                  → {st.transitions.join(', ')}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      )

    default:
      return (
        <MobileMdxDynamicNode
          node={node}
          renderChildren={(children) => <MobileChildren nodes={children} />}
        />
      )
  }
}

function MobileSignalActionNode({ node }: { node: Extract<MdxUiNode, { kind: 'signal-action' }> }) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const runtime = useContext(MobileMdxSignalsContext)
  const [busy, setBusy] = useState(false)
  const [pendingConfirm, setPendingConfirm] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  )
  const accent = toneColor(colors, node.tone)
  const disabled = busy || !runtime?.supported || !runtime?.dispatch

  const run = async (confirmed: boolean) => {
    if (!runtime?.dispatch) return
    setBusy(true)
    setFeedback(null)
    try {
      const res = await runtime.dispatch({
        key: node.signal,
        event: node.event,
        payload: node.payload,
        confirmed,
      })
      if (res.requiresConfirmation) {
        setPendingConfirm(res.summary ?? uiText('Confirm {label}?', { label: node.label }))
        return
      }
      setPendingConfirm(null)
      setFeedback({ tone: 'success', text: uiText('Done') })
    } catch (error) {
      setPendingConfirm(null)
      setFeedback({
        tone: 'danger',
        text: error instanceof Error ? error.message : uiText('Action failed'),
      })
    } finally {
      setBusy(false)
    }
  }

  const handlePress = () => {
    if (disabled) return
    if (node.confirm && !pendingConfirm) {
      setPendingConfirm(uiText('Confirm {label}?', { label: node.label }))
      return
    }
    void run(false)
  }

  return (
    <View style={{ gap: 8, alignSelf: 'flex-start' }}>
      {pendingConfirm ? (
        <MdxPanel padded tintedColor={colors.warning} style={{ gap: 10 }}>
          <Text style={[type.body, { color: colors.text }]}>{pendingConfirm}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <MdxPressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void run(true)}
              style={{
                borderRadius: 10,
                backgroundColor: colors.accent,
                paddingHorizontal: 16,
              }}
            >
              <Text style={[type.secondary, { fontWeight: '600', color: colors.onAccent }]}>
                {busy ? uiText('Running…') : uiText('Confirm')}
              </Text>
            </MdxPressable>
            <MdxPressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => setPendingConfirm(null)}
              style={{
                borderRadius: 10,
                borderWidth: mdxHairline(highContrast),
                borderColor: colors.border,
                paddingHorizontal: 16,
              }}
            >
              <Text style={[type.secondary, { fontWeight: '600', color: colors.muted }]}>
                {uiText('Cancel')}
              </Text>
            </MdxPressable>
          </View>
        </MdxPanel>
      ) : (
        <MdxPressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={handlePress}
          style={{
            borderRadius: 10,
            backgroundColor: mdxTint(accent, '18'),
            paddingHorizontal: 16,
          }}
        >
          <Text style={[type.rowTitle, { color: accent }]}>
            {busy ? uiText('Running…') : node.label}
          </Text>
        </MdxPressable>
      )}
      {feedback ? (
        <Text
          style={[
            type.label,
            {
              fontWeight: '600',
              color: feedback.tone === 'success' ? colors.success : colors.error,
            },
          ]}
        >
          {feedback.text}
        </Text>
      ) : null}
    </View>
  )
}

function MobileAccordionCard({ node }: { node: Extract<MdxUiNode, { kind: 'accordion' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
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
    <MdxPanel>
      {node.title ? (
        <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6 }}>
          <Text style={[type.title, { color: colors.text }]}>{node.title}</Text>
        </View>
      ) : null}
      {node.items.map((item, idx) => {
        const isOpen = openIndices.has(idx)
        return (
          <View key={idx}>
            {idx > 0 || node.title ? <MdxDivider insetLeft={14} /> : null}
            <MdxPressable
              accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }}
              onPress={() => toggle(idx)}
              minHeight={48}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                paddingHorizontal: 14,
                paddingVertical: 12,
              }}
            >
              <Text style={[type.rowTitle, { color: colors.text, flex: 1 }]}>{item.title}</Text>
              {item.badge ? (
                <Text style={[type.label, { color: colors.muted }]}>{item.badge}</Text>
              ) : null}
              <Icon name={isOpen ? 'down' : 'next'} size={16} color={colors.muted} />
            </MdxPressable>
            {isOpen ? (
              <View style={{ paddingHorizontal: 14, paddingBottom: 14, gap: 10 }}>
                <MobileChildren nodes={item.children} />
              </View>
            ) : null}
          </View>
        )
      })}
    </MdxPanel>
  )
}

export function MobileMdxUiBlock({
  block,
  source: _source,
  renderMarkdown,
  onOpenFile,
  mdxSignals,
}: {
  block: MdxUiBlock
  source: string
  renderMarkdown?: (text: string) => ReactNode
  onOpenFile?: (path: string) => void
  mdxSignals?: MobileMdxSignalsRuntime
}) {
  const inheritedSignals = useContext(MobileMdxSignalsContext)
  const inheritedMarkdown = useContext(MobileMarkdownContext)
  const effectiveSignals = mdxSignals ?? inheritedSignals
  const effectiveMarkdown = renderMarkdown ?? inheritedMarkdown
  const resolvedBlock = useMemo(
    () => resolveMdxUiBlock(block, effectiveSignals?.signals),
    [block, effectiveSignals?.signals],
  )

  return (
    <View style={styles.root}>
      <MobileMarkdownContext.Provider value={effectiveMarkdown}>
        <MobileMdxSignalsContext.Provider value={effectiveSignals}>
          <MobileOpenFileContext.Provider value={onOpenFile}>
            <View style={{ gap: 14 }}>
              {resolvedBlock.nodes.map((node, index) => (
                <MobileMdxNode key={index} node={node} />
              ))}
            </View>
          </MobileOpenFileContext.Provider>
        </MobileMdxSignalsContext.Provider>
      </MobileMarkdownContext.Provider>
    </View>
  )
}

const styles = {
  root: { marginVertical: 10 } as ViewStyle,
  cardBox: { borderRadius: 14, padding: 14 } as ViewStyle,
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  } as ViewStyle,
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.2 } as TextStyle,
  callout: { borderRadius: 14, padding: 14 } as ViewStyle,
  calloutTitle: { fontSize: 16, lineHeight: 22, fontWeight: '600', marginBottom: 4 } as TextStyle,
  bodyText: { fontSize: 16, lineHeight: 23 } as TextStyle,
  captionText: { fontSize: 14, lineHeight: 20 } as TextStyle,
  childStack: { gap: 8 } as ViewStyle,
  metricLabel: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  } as TextStyle,
  metricValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  } as ViewStyle,
  metricValue: {
    fontSize: 24,
    lineHeight: 29,
    fontWeight: '700',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  } as TextStyle,
  metricDelta: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  } as TextStyle,
  badgePill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  } as ViewStyle,
  badgeText: { fontSize: 13, lineHeight: 17, fontWeight: '600' } as TextStyle,
  progressHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  } as ViewStyle,
  progressTrack: { height: 7, borderRadius: 999, overflow: 'hidden' } as ViewStyle,
  progressFill: { height: '100%', borderRadius: 999 } as ViewStyle,
  tabBar: { flexDirection: 'row', gap: 6, padding: 10 } as ViewStyle,
  tabButton: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 40,
    justifyContent: 'center',
  } as ViewStyle,
  tabPanel: { padding: 14, gap: 10 } as ViewStyle,
  detailsSummary: { paddingHorizontal: 14, paddingVertical: 12, minHeight: 48 } as ViewStyle,
  detailsBody: { paddingHorizontal: 14, paddingBottom: 14, gap: 10 } as ViewStyle,
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 } as ViewStyle,
  stepDot: {
    width: 24,
    height: 24,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  } as ViewStyle,
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  } as ViewStyle,
  panel: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  } as ViewStyle,
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  } as ViewStyle,
  treeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    minHeight: 36,
  } as ViewStyle,
}
