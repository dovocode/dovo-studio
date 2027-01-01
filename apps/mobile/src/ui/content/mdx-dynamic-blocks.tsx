import { useContext, useMemo, useState, type ReactNode } from 'react'
import * as ReactNative from 'react-native'
import {
  Alert,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type TextInputProps,
} from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { MdxUiDynamicNode, MdxUiNode, MdxUiTone } from '@dovo/protocol'
import { Icon, type IconName } from '../controls/icon'
import { Text } from './text'
import { useTheme, type MobileTheme } from '../theme'
import {
  MDX_HORIZONTAL_SCROLL_PROPS,
  MdxBadge,
  MdxDivider,
  mdxHairline,
  MdxPanel,
  MdxPressable,
  MdxSurfaceDepth,
  useMdxType,
} from './mdx-primitives'
import { AppScrollView as ScrollView } from '../layout/scroll'
import { clampMdxTableContainerWidth, computeMdxTableLayout } from './mdx-table-layout'
import { useMdxTimer } from './use-mdx-timer'
import { MobileMdxSignalsContext } from './mdx-ui-blocks'

const PANEL_INSET = 14
const SIZE_POINTS: Record<string, number> = { xs: 1, s: 2, m: 4, l: 8, xl: 13 }
const SIZES = ['xs', 's', 'm', 'l', 'xl'] as const

function MdxTextInput(props: Omit<TextInputProps, 'style' | 'placeholderTextColor'>) {
  const { colors, highContrast } = useTheme()
  const { scale } = useMdxType()
  const NativeTextInput = ReactNative.TextInput
  if (!NativeTextInput) return null
  return (
    <NativeTextInput
      {...props}
      placeholderTextColor={colors.muted}
      style={{
        minHeight: 44,
        borderRadius: 10,
        borderWidth: mdxHairline(highContrast),
        borderColor: colors.border,
        paddingHorizontal: 12,
        paddingVertical: 8,
        fontSize: 16 * scale,
        color: colors.text,
      }}
    />
  )
}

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

function formatDuration(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec))
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`
}

function formatDowntime(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  if (seconds < 3600) return `${(seconds / 60).toFixed(1)}m`
  if (seconds < 86400) return `${(seconds / 3600).toFixed(2)}h`
  return `${(seconds / 86400).toFixed(2)}d`
}

function useMobileSignalEmit(signal?: string, event?: string) {
  const runtime = useContext(MobileMdxSignalsContext)
  const uiText = useInterfaceText()
  return (payload: unknown, overrideEvent?: string, onSuccess?: () => void) => {
    const ev = overrideEvent ?? event
    if (!signal || !ev || !runtime?.supported || !runtime.dispatch) {
      onSuccess?.()
      return
    }
    const dispatch = runtime.dispatch
    void dispatch({ key: signal, event: ev, payload, confirmed: false })
      .then((res) => {
        if (res.requiresConfirmation) {
          Alert.alert(
            uiText('Confirm action'),
            res.summary ?? uiText('Run {event} on {signal}?', { event: ev, signal }),
            [
              { text: uiText('Cancel'), style: 'cancel' },
              {
                text: uiText('Confirm'),
                onPress: () => {
                  void dispatch({ key: signal, event: ev, payload, confirmed: true })
                    .then((confirmedRes) => {
                      if (confirmedRes.ok) onSuccess?.()
                    })
                    .catch(() => {})
                },
              },
            ],
          )
          return
        }
        if (res.ok) onSuccess?.()
      })
      .catch(() => {})
  }
}

function CardHeader({ title, meta }: { title?: string; meta?: string }) {
  const { colors } = useTheme()
  const type = useMdxType()
  if (!title && !meta) return null
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
      <Text accessibilityRole="header" style={[type.title, { color: colors.text, flex: 1 }]}>
        {title ?? ''}
      </Text>
      {meta ? (
        <Text
          style={[
            type.secondary,
            type.tabular,
            { color: colors.muted, flexShrink: 1, maxWidth: '55%', textAlign: 'right' },
          ]}
        >
          {meta}
        </Text>
      ) : null}
    </View>
  )
}

function DynamicCard({
  title,
  meta,
  children,
}: {
  title?: string
  meta?: string
  children: ReactNode
}) {
  return (
    <MdxPanel padded style={{ gap: 10 }}>
      <CardHeader title={title} meta={meta} />
      {children}
    </MdxPanel>
  )
}

/** Outlined action. The fill stays free so the pressed highlight is always visible. */
function ActionButton({
  label,
  onPress,
  color,
  disabled,
  icon,
  expanded,
}: {
  label: string
  onPress: () => void
  color?: string
  disabled?: boolean
  icon?: IconName
  expanded?: boolean
}) {
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const ink = color ?? colors.accent
  return (
    <MdxPressable
      accessibilityRole="button"
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      disabled={disabled}
      onPress={onPress}
      style={{
        maxWidth: '100%',
        borderRadius: 10,
        borderWidth: mdxHairline(highContrast),
        borderColor: colors.border,
        paddingHorizontal: 14,
        paddingVertical: 8,
      }}
    >
      <View
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}
      >
        <Text style={[type.secondary, { color: ink, fontWeight: '600', flexShrink: 1 }]}>
          {label}
        </Text>
        {icon ? (
          <View style={{ flexShrink: 0 }}>
            <Icon name={icon} size={16} color={ink} />
          </View>
        ) : null}
      </View>
    </MdxPressable>
  )
}

function ButtonRow({ children }: { children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {children}
    </View>
  )
}

function Chip({
  label,
  role,
  selected,
  onPress,
  color,
  icon,
}: {
  label: string
  role: 'radio' | 'checkbox' | 'tab'
  selected: boolean
  onPress: () => void
  color?: string
  icon?: IconName
}) {
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const activeColor = color ?? colors.accent
  return (
    <MdxPressable
      accessibilityRole={role}
      accessibilityState={role === 'checkbox' ? { checked: selected } : { selected }}
      onPress={onPress}
      style={{
        minWidth: 44,
        maxWidth: '100%',
        borderRadius: 22,
        borderWidth: selected ? 1 : mdxHairline(highContrast),
        borderColor: selected ? activeColor : colors.border,
        paddingHorizontal: 14,
        paddingVertical: 8,
      }}
    >
      <View
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}
      >
        {icon ? (
          <View style={{ flexShrink: 0 }}>
            <Icon name={icon} size={16} color={selected ? activeColor : colors.muted} />
          </View>
        ) : null}
        <Text
          style={[
            type.secondary,
            type.tabular,
            {
              color: selected ? activeColor : colors.text,
              fontWeight: selected ? '600' : '500',
              flexShrink: 1,
            },
          ]}
        >
          {label}
        </Text>
      </View>
    </MdxPressable>
  )
}

function ChoiceRow({
  label,
  detail,
  trailing,
  role,
  selected,
  onPress,
  color,
  icon,
}: {
  label: string
  detail?: string
  trailing?: string
  role: 'radio' | 'checkbox'
  selected: boolean
  onPress: () => void
  /** Outline and icon color; defaults to accent while selected. */
  color?: string
  icon?: IconName
}) {
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const markColor = color ?? (selected ? colors.accent : undefined)
  const markIcon = icon ?? (selected ? 'check' : undefined)
  return (
    <MdxPressable
      accessibilityRole={role}
      accessibilityState={role === 'checkbox' ? { checked: selected } : { selected }}
      onPress={onPress}
      minHeight={48}
      style={{
        borderRadius: 10,
        borderWidth: markColor ? 1 : mdxHairline(highContrast),
        borderColor: markColor ?? colors.border,
        paddingHorizontal: 12,
        paddingVertical: 10,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[type.rowTitle, { color: colors.text }]}>{label}</Text>
          {detail ? <Text style={[type.secondary, { color: colors.muted }]}>{detail}</Text> : null}
        </View>
        {trailing ? (
          <Text style={[type.secondary, type.tabular, { color: colors.muted }]}>{trailing}</Text>
        ) : null}
        <View style={{ width: 20 }}>
          {markIcon ? <Icon name={markIcon} size={20} color={markColor} /> : null}
        </View>
      </View>
    </MdxPressable>
  )
}

function CheckRow({
  label,
  detail,
  checked,
  onPress,
}: {
  label: string
  detail?: string
  checked: boolean
  onPress: () => void
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  return (
    <MdxPressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onPress}
      style={{ marginHorizontal: -8, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 10 }}
    >
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Icon
          name={checked ? 'checkCircle' : 'circle'}
          size={22}
          color={checked ? colors.success : colors.muted}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[type.body, { color: checked ? colors.muted : colors.text }]}>{label}</Text>
          {detail ? <Text style={[type.code, { color: colors.muted }]}>{detail}</Text> : null}
        </View>
      </View>
    </MdxPressable>
  )
}

function IconButton({
  name,
  label,
  onPress,
  disabled,
}: {
  name: IconName
  label: string
  onPress: () => void
  disabled?: boolean
}) {
  const { colors } = useTheme()
  return (
    <MdxPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: 10, alignItems: 'center' }}
    >
      <Icon name={name} size={20} color={disabled ? colors.muted : colors.accent} />
    </MdxPressable>
  )
}

function LabeledText({ label, text }: { label: string; text: string }) {
  const { colors } = useTheme()
  const type = useMdxType()
  return (
    <View style={{ gap: 2 }}>
      <Text style={[type.label, { color: colors.muted }]}>{label}</Text>
      <Text style={[type.body, { color: colors.text }]}>{text}</Text>
    </View>
  )
}

function StepperRow({
  label,
  controlName = label,
  valueText,
  onDec,
  onInc,
}: {
  label: string
  /** Names the adjusted value for screen readers when `label` shows a changing band instead. */
  controlName?: string
  valueText: string
  onDec: () => void
  onInc: () => void
}) {
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const decreaseLabel = `Decrease ${controlName}`
  const increaseLabel = `Increase ${controlName}`
  const buttonStyle = {
    width: 44,
    height: 44,
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: mdxHairline(highContrast),
    borderColor: colors.border,
  } as const
  const symbolStyle = [type.title, { color: colors.accent }]
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <Text style={[type.body, { color: colors.text, flexGrow: 1, flexShrink: 1, flexBasis: 96 }]}>
        {label}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
        <MdxPressable
          accessibilityRole="button"
          accessibilityLabel={decreaseLabel}
          onPress={onDec}
          style={buttonStyle}
        >
          <Text style={symbolStyle}>−</Text>
        </MdxPressable>
        <Text
          accessibilityLiveRegion="polite"
          style={[
            type.rowTitle,
            type.tabular,
            { color: colors.text, minWidth: 56, textAlign: 'center' },
          ]}
        >
          {valueText}
        </Text>
        <MdxPressable
          accessibilityRole="button"
          accessibilityLabel={increaseLabel}
          onPress={onInc}
          style={buttonStyle}
        >
          <Text style={symbolStyle}>+</Text>
        </MdxPressable>
      </View>
    </View>
  )
}

function MobilePoll({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'poll' }> }) {
  const [selected, setSelected] = useState<number[]>([])
  const emit = useMobileSignalEmit(node.signal, node.event)
  const counts = node.options.map((o, i) => o.votes + (selected.includes(i) ? 1 : 0))
  const total = counts.reduce((a, b) => a + b, 0)
  return (
    <DynamicCard title={node.question} meta={`${total}`}>
      {node.options.map((opt, idx) => {
        const pct = total > 0 ? Math.round((counts[idx]! / total) * 100) : 0
        return (
          <ChoiceRow
            key={idx}
            label={opt.label}
            detail={opt.note}
            trailing={`${counts[idx]} (${pct}%)`}
            role={node.multi ? 'checkbox' : 'radio'}
            selected={selected.includes(idx)}
            onPress={() => {
              const next = node.multi
                ? selected.includes(idx)
                  ? selected.filter((i) => i !== idx)
                  : [...selected, idx]
                : selected.includes(idx)
                  ? []
                  : [idx]
              setSelected(next)
              emit({ selected: next.map((i) => node.options[i]?.label) })
            }}
          />
        )
      })}
    </DynamicCard>
  )
}

function MobileRanker({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'ranker' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [items, setItems] = useState<string[]>(() => [...node.items])
  const emit = useMobileSignalEmit(node.signal, node.event)
  const move = (idx: number, delta: -1 | 1) => {
    const target = idx + delta
    if (target < 0 || target >= items.length) return
    const next = [...items]
    const tmp = next[idx]!
    next[idx] = next[target]!
    next[target] = tmp
    setItems(next)
    emit({ order: next })
  }
  return (
    <DynamicCard title={node.title ?? uiText('Rank order')}>
      <View>
        {items.map((item, idx) => (
          <View key={item}>
            {idx > 0 ? <MdxDivider /> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 4 }}>
              <Text style={[type.body, type.tabular, { color: colors.text, flex: 1 }]}>
                {idx + 1}. {item}
              </Text>
              <IconButton
                name="moveUp"
                label={uiText('Move {value0} up', { value0: item })}
                disabled={idx === 0}
                onPress={() => move(idx, -1)}
              />
              <IconButton
                name="moveDown"
                label={uiText('Move {value0} down', { value0: item })}
                disabled={idx === items.length - 1}
                onPress={() => move(idx, 1)}
              />
            </View>
          </View>
        ))}
      </View>
    </DynamicCard>
  )
}

function MobileOptionPicker({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'option-picker' }>
}) {
  const uiText = useInterfaceText()
  const [picked, setPicked] = useState<string[]>(() => (node.selected ? [node.selected] : []))
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <DynamicCard title={node.title ?? uiText('Choose option')}>
      {node.options.map((opt, idx) => (
        <ChoiceRow
          key={opt}
          label={opt}
          detail={node.descriptions[idx]}
          role={node.multi ? 'checkbox' : 'radio'}
          selected={picked.includes(opt)}
          onPress={() => {
            const next = node.multi
              ? picked.includes(opt)
                ? picked.filter((x) => x !== opt)
                : [...picked, opt]
              : [opt]
            setPicked(next)
            emit({ selected: node.multi ? next : next[0] })
          }}
        />
      ))}
    </DynamicCard>
  )
}

function WeightRow({
  text,
  weight,
  color,
  onPress,
}: {
  text: string
  weight: number
  color: string
  onPress: () => void
}) {
  const type = useMdxType()
  return (
    <MdxPressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ marginHorizontal: -8, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 8 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={[type.body, { color, flex: 1 }]}>{text}</Text>
        <Text style={[type.rowTitle, type.tabular, { color }]}>×{weight}</Text>
      </View>
    </MdxPressable>
  )
}

function MobileProsConsVoter({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'pros-cons-voter' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [proW, setProW] = useState<number[]>(() => node.pros.map(() => 1))
  const [conW, setConW] = useState<number[]>(() => node.cons.map(() => 1))
  const proTotal = proW.reduce((a, b) => a + b, 0)
  const conTotal = conW.reduce((a, b) => a + b, 0)
  return (
    <DynamicCard
      title={node.title ?? uiText('Weighted pros & cons')}
      meta={`+${proTotal} / -${conTotal}`}
    >
      <View>
        {node.pros.map((text, idx) => (
          <WeightRow
            key={`p-${idx}`}
            text={`+ ${text}`}
            weight={proW[idx]!}
            color={colors.success}
            onPress={() => setProW((p) => p.map((v, i) => (i === idx ? (v + 1) % 4 : v)))}
          />
        ))}
        {node.cons.map((text, idx) => (
          <WeightRow
            key={`c-${idx}`}
            text={`− ${text}`}
            weight={conW[idx]!}
            color={colors.error}
            onPress={() => setConW((p) => p.map((v, i) => (i === idx ? (v + 1) % 4 : v)))}
          />
        ))}
      </View>
    </DynamicCard>
  )
}

function MobileConfidenceSlider({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'confidence-slider' }>
}) {
  const [val, setVal] = useState(node.value)
  const emit = useMobileSignalEmit(node.signal, node.event)
  const band = val >= 70 ? node.highLabel : val >= 40 ? node.midLabel : node.lowLabel
  return (
    <DynamicCard title={node.label} meta={`${val}% · ${band}`}>
      <StepperRow
        label={band}
        controlName={node.label}
        valueText={`${val}%`}
        onDec={() => {
          const next = Math.max(0, val - 5)
          setVal(next)
          emit({ value: next })
        }}
        onInc={() => {
          const next = Math.min(100, val + 5)
          setVal(next)
          emit({ value: next })
        }}
      />
    </DynamicCard>
  )
}

function MobileImpactEstimator({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'impact-estimator' }>
}) {
  const uiText = useInterfaceText()
  const [reach, setReach] = useState(node.reach)
  const [impact, setImpact] = useState(node.impact)
  const [confidence, setConfidence] = useState(node.confidence)
  const [effort, setEffort] = useState(node.effort)
  const score = Math.round((reach * impact * (confidence / 100)) / Math.max(0.5, effort))
  return (
    <DynamicCard title={node.title ?? uiText('RICE impact estimator')} meta={`${score}`}>
      <StepperRow
        label={uiText('Reach')}
        valueText={String(reach)}
        onDec={() => setReach((v) => Math.max(50, v - 100))}
        onInc={() => setReach((v) => v + 100)}
      />
      <StepperRow
        label={uiText('Impact')}
        valueText={`${impact}×`}
        onDec={() => setImpact((v) => Math.max(0.25, Number((v - 0.25).toFixed(2))))}
        onInc={() => setImpact((v) => Math.min(3, Number((v + 0.25).toFixed(2))))}
      />
      <StepperRow
        label={uiText('Confidence')}
        valueText={`${confidence}%`}
        onDec={() => setConfidence((v) => Math.max(10, v - 10))}
        onInc={() => setConfidence((v) => Math.min(100, v + 10))}
      />
      <StepperRow
        label={uiText('Effort')}
        valueText={`${effort}w`}
        onDec={() => setEffort((v) => Math.max(0.5, v - 0.5))}
        onInc={() => setEffort((v) => v + 0.5)}
      />
    </DynamicCard>
  )
}

function MobileScopeToggle({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'scope-toggle' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [included, setIncluded] = useState<string[]>(() => [...node.defaultIncluded])
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <DynamicCard
      title={node.title ?? uiText('Interactive scope')}
      meta={`${included.length}/${node.items.length}`}
    >
      <ButtonRow>
        {node.items.map((item) => {
          const on = included.includes(item)
          return (
            <Chip
              key={item}
              label={item}
              role="checkbox"
              selected={on}
              color={colors.success}
              icon={on ? 'check' : 'close'}
              onPress={() => {
                const next = on ? included.filter((x) => x !== item) : [...included, item]
                setIncluded(next)
                emit({ included: next })
              }}
            />
          )
        })}
      </ButtonRow>
    </DynamicCard>
  )
}

function MobileEffortSizer({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'effort-sizer' }>
}) {
  const { colors, highContrast } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [sizes, setSizes] = useState<string[]>(() =>
    node.tasks.map((_, i) => (node.defaultSizes[i] ?? 'm').toLowerCase()),
  )
  const pts = sizes.reduce((sum, s) => sum + (SIZE_POINTS[s] ?? 4), 0)
  return (
    <DynamicCard title={node.title ?? uiText('Effort sizer')} meta={`${pts} pts`}>
      <View>
        {node.tasks.map((task, idx) => {
          const size = (sizes[idx] ?? 'm').toUpperCase()
          return (
            <View key={idx}>
              {idx > 0 ? <MdxDivider /> : null}
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}
              >
                <Text style={[type.body, { color: colors.text, flex: 1 }]}>{task}</Text>
                <MdxPressable
                  accessibilityRole="button"
                  accessibilityLabel={`${task}, ${size}`}
                  onPress={() =>
                    setSizes((prev) =>
                      prev.map((v, i) => {
                        if (i !== idx) return v
                        const nextIdx =
                          (SIZES.indexOf(v as (typeof SIZES)[number]) + 1) % SIZES.length
                        return SIZES[nextIdx]!
                      }),
                    )
                  }
                  style={{
                    minWidth: 52,
                    alignItems: 'center',
                    borderRadius: 10,
                    borderWidth: mdxHairline(highContrast),
                    borderColor: colors.border,
                  }}
                >
                  <Text style={[type.rowTitle, { color: colors.accent }]}>{size}</Text>
                </MdxPressable>
              </View>
            </View>
          )
        })}
      </View>
    </DynamicCard>
  )
}

function MobileRiskSlider({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'risk-slider' }> }) {
  const uiText = useInterfaceText()
  const [val, setVal] = useState(node.value)
  const band =
    val <= node.safeMax
      ? uiText('Safe')
      : val <= node.warnMax
        ? uiText('Caution')
        : uiText('High risk')
  return (
    <DynamicCard title={node.label} meta={`${val}${node.unit ?? ''} · ${band}`}>
      <StepperRow
        label={band}
        controlName={node.label}
        valueText={`${val}${node.unit ?? ''}`}
        onDec={() => setVal((v) => Math.max(node.min, Number((v - node.step).toFixed(2))))}
        onInc={() => setVal((v) => Math.min(node.max, Number((v + node.step).toFixed(2))))}
      />
    </DynamicCard>
  )
}

function MobileBudgetAllocator({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'budget-allocator' }>
}) {
  const uiText = useInterfaceText()
  const [vals, setVals] = useState<number[]>(() => [...node.values])
  const allocated = vals.reduce((a, b) => a + b, 0)
  return (
    <DynamicCard
      title={node.title ?? uiText('Budget allocator')}
      meta={`${allocated}/${node.total}${node.unit}`}
    >
      {node.categories.map((cat, idx) => (
        <StepperRow
          key={cat}
          label={cat}
          valueText={`${vals[idx]}${node.unit}`}
          onDec={() => setVals((p) => p.map((v, i) => (i === idx ? Math.max(0, v - 5) : v)))}
          onInc={() =>
            setVals((p) => p.map((v, i) => (i === idx ? Math.min(node.total, v + 5) : v)))
          }
        />
      ))}
    </DynamicCard>
  )
}

function MobileWhatIf({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'what-if' }> }) {
  const uiText = useInterfaceText()
  const [val, setVal] = useState(node.baseValue)
  const curOut = Number((val * node.multiplier).toFixed(2))
  return (
    <DynamicCard
      title={node.title ?? uiText('What-if simulator')}
      meta={`${curOut}${node.resultUnit ? ` ${node.resultUnit}` : ''}`}
    >
      <StepperRow
        label={node.label}
        valueText={`${val}${node.unit ?? ''}`}
        onDec={() => setVal((v) => Math.max(node.min, Number((v - node.step).toFixed(2))))}
        onInc={() => setVal((v) => Math.min(node.max, Number((v + node.step).toFixed(2))))}
      />
    </DynamicCard>
  )
}

function MobileCostCalculator({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'cost-calculator' }>
}) {
  const uiText = useInterfaceText()
  const [qty, setQty] = useState(node.quantity)
  const total = node.fixedCost + qty * node.unitPrice
  return (
    <DynamicCard
      title={node.title ?? uiText('Cost estimator')}
      meta={`${node.currency}${total.toFixed(2)}/${node.period}`}
    >
      <StepperRow
        label={node.unitLabel}
        valueText={String(qty)}
        onDec={() => setQty((v) => Math.max(node.min, v - node.step))}
        onInc={() => setQty((v) => Math.min(node.max, v + node.step))}
      />
    </DynamicCard>
  )
}

function MobileLatencyBudget({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'latency-budget' }>
}) {
  const uiText = useInterfaceText()
  const [msOverrides, setMsOverrides] = useState<Record<number, number>>({})
  const msList = node.stages.map((s, idx) => {
    const val = msOverrides[idx] ?? s.ms
    return Number.isFinite(val) ? val : 0
  })
  const total = msList.reduce((a, b) => a + b, 0)
  return (
    <DynamicCard
      title={node.title ?? uiText('Latency budget')}
      meta={`${total}/${node.budgetMs}ms`}
    >
      {node.stages.map((st, idx) => (
        <StepperRow
          key={idx}
          label={st.name}
          valueText={`${msList[idx]}ms`}
          onDec={() =>
            setMsOverrides((p) => ({
              ...p,
              [idx]: Math.max(0, (p[idx] ?? st.ms) - 5),
            }))
          }
          onInc={() =>
            setMsOverrides((p) => ({
              ...p,
              [idx]: (p[idx] ?? st.ms) + 5,
            }))
          }
        />
      ))}
    </DynamicCard>
  )
}

function MobileCapacityPlanner({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'capacity-planner' }>
}) {
  const uiText = useInterfaceText()
  const [rps, setRps] = useState(node.rps)
  const [nodes, setNodes] = useState(node.nodes)
  const util = Math.round((rps / Math.max(1, nodes * node.perNodeRps)) * 100)
  return (
    <DynamicCard title={node.title ?? uiText('Capacity planner')} meta={`${util}%`}>
      <StepperRow
        label={uiText('Load')}
        valueText={`${rps} ${node.unit}`}
        onDec={() => setRps((v) => Math.max(10, v - 50))}
        onInc={() => setRps((v) => v + 50)}
      />
      <StepperRow
        label={uiText('Nodes')}
        valueText={String(nodes)}
        onDec={() => setNodes((v) => Math.max(1, v - 1))}
        onInc={() => setNodes((v) => Math.min(node.maxNodes, v + 1))}
      />
    </DynamicCard>
  )
}

function MobileRolloutDial({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'rollout-dial' }>
}) {
  const uiText = useInterfaceText()
  const [pct, setPct] = useState(node.percent)
  const emit = useMobileSignalEmit(node.signal, node.event)
  const presets = [0, 1, 5, 10, 25, 50, 100]
  return (
    <DynamicCard
      title={node.title ?? uiText('Rollout dial')}
      meta={`${pct}% (${Math.round((node.totalUsers * pct) / 100)})`}
    >
      <ButtonRow>
        {presets.map((p) => (
          <Chip
            key={p}
            label={`${p}%`}
            role="radio"
            selected={pct === p}
            onPress={() => {
              setPct(p)
              emit({ percent: p })
            }}
          />
        ))}
      </ButtonRow>
    </DynamicCard>
  )
}

function MobileABTestCalc({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'ab-test-calc' }> }) {
  const uiText = useInterfaceText()
  const [control, setControl] = useState(node.controlRate)
  const [variant, setVariant] = useState(node.variantRate)
  const lift = ((variant - control) / Math.max(0.01, control)) * 100
  return (
    <DynamicCard
      title={node.title ?? node.metric}
      meta={`${lift >= 0 ? '+' : ''}${lift.toFixed(1)}%`}
    >
      <StepperRow
        label={uiText('Control')}
        valueText={`${control.toFixed(1)}%`}
        onDec={() => setControl((v) => Math.max(0.5, v - 0.5))}
        onInc={() => setControl((v) => Math.min(99, v + 0.5))}
      />
      <StepperRow
        label={uiText('Variant')}
        valueText={`${variant.toFixed(1)}%`}
        onDec={() => setVariant((v) => Math.max(0.5, v - 0.5))}
        onInc={() => setVariant((v) => Math.min(99, v + 0.5))}
      />
    </DynamicCard>
  )
}

function MobileSLACalculator({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'sla-calculator' }>
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const presets = [99, 99.5, 99.9, 99.95, 99.99]
  const [target, setTarget] = useState(node.target)
  const err = Math.max(0, (100 - target) / 100)
  return (
    <DynamicCard title={node.title ?? uiText('SLA downtime budget')} meta={`${target}%`}>
      <ButtonRow>
        {presets.map((p) => (
          <Chip
            key={p}
            label={`${p}%`}
            role="radio"
            selected={target === p}
            onPress={() => setTarget(p)}
          />
        ))}
      </ButtonRow>
      <Text style={[type.secondary, type.tabular, { color: colors.muted }]}>
        {`${formatDowntime(86400 * err)} / ${formatDowntime(2592000 * err)} / ${formatDowntime(31536000 * err)}`}
      </Text>
    </DynamicCard>
  )
}

function MobileUnitConverter({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'unit-converter' }>
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [val, setVal] = useState(node.value)
  return (
    <DynamicCard title={node.title ?? uiText('Unit converter')} meta={`${val} ${node.fromUnit}`}>
      <StepperRow
        label={node.fromUnit}
        valueText={String(val)}
        onDec={() => setVal((v) => v - 1)}
        onInc={() => setVal((v) => v + 1)}
      />
      {node.options.map((opt, idx) => (
        <View key={idx} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={[type.body, { color: colors.muted, flex: 1 }]}>{opt.label}</Text>
          <Text style={[type.rowTitle, type.tabular, { color: colors.text, flexShrink: 1 }]}>
            {Number((val * opt.factor).toFixed(4))} {opt.unit}
          </Text>
        </View>
      ))}
    </DynamicCard>
  )
}

function MobileFilterableList({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'filterable-list' }>
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [query, setQuery] = useState('')
  const filtered = node.items.filter((i) => {
    const q = query.trim().toLowerCase()
    return !q || i.label.toLowerCase().includes(q) || (i.detail ?? '').toLowerCase().includes(q)
  })
  return (
    <DynamicCard
      title={node.title ?? uiText('Filterable list')}
      meta={`${filtered.length}/${node.items.length}`}
    >
      <MdxTextInput
        accessibilityLabel={node.placeholder ?? uiText('Filter items…')}
        value={query}
        onChangeText={setQuery}
        placeholder={node.placeholder ?? uiText('Filter items…')}
      />
      <View>
        {filtered.map((item, idx) => (
          <View key={idx}>
            {idx > 0 ? <MdxDivider /> : null}
            <View style={{ gap: 2, paddingVertical: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[type.rowTitle, { color: colors.text, flex: 1 }]}>{item.label}</Text>
                {item.tag ? (
                  <MdxBadge label={item.tag} color={colors.muted} mutedBackground />
                ) : null}
              </View>
              {item.detail ? (
                <Text style={[type.secondary, { color: colors.muted }]}>{item.detail}</Text>
              ) : null}
            </View>
          </View>
        ))}
      </View>
    </DynamicCard>
  )
}

function SortButton({
  label,
  direction,
  width,
  onPress,
}: {
  label: string
  direction?: 'ascending' | 'descending'
  width?: number
  onPress: () => void
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const arrow = direction === 'ascending' ? '↑' : direction === 'descending' ? '↓' : ''
  return (
    <MdxPressable
      accessibilityRole="button"
      accessibilityLabel={`${uiText('Sort by')} ${label} ${arrow}`.trim()}
      accessibilityState={{ selected: !!direction }}
      onPress={onPress}
      style={{
        width,
        minWidth: 44,
        borderRadius: 8,
        paddingHorizontal: PANEL_INSET,
        paddingVertical: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text
          style={[
            type.label,
            { color: direction ? colors.accent : colors.muted, fontWeight: '600', flexShrink: 1 },
          ]}
        >
          {label}
        </Text>
        {direction ? (
          <Icon
            name={direction === 'ascending' ? 'moveUp' : 'moveDown'}
            size={14}
            color={colors.accent}
          />
        ) : (
          <Text style={[type.label, { color: colors.muted }]}>⇅</Text>
        )}
      </View>
    </MdxPressable>
  )
}

function MobileSortableTable({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'sortable-table' }>
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const { width: windowWidth } = useWindowDimensions()
  const [containerWidth, setContainerWidth] = useState(windowWidth - 40)
  const [sortCol, setSortCol] = useState<number | null>(null)
  const [asc, setAsc] = useState(true)
  const rows = useMemo(() => {
    if (sortCol === null) return node.rows
    return [...node.rows].sort((a, b) => {
      const av = a[sortCol] ?? ''
      const bv = b[sortCol] ?? ''
      const cmp = av.localeCompare(bv)
      return asc ? cmp : -cmp
    })
  }, [node.rows, sortCol, asc])
  const layout = useMemo(
    () =>
      computeMdxTableLayout({
        // The sort glyph shares the header cell, so it counts toward the column width.
        headers: node.headers.map((header) => `${header} ⇅`),
        rows: node.rows.map((row) => row.slice(0, node.headers.length)),
        containerWidth,
        fontScale: type.scale,
      }),
    [node.headers, node.rows, containerWidth, type.scale],
  )
  const handleLayout = (event: LayoutChangeEvent) => {
    const rawMeasured = event.nativeEvent.layout.width
    if (rawMeasured <= 0) return
    const measured = clampMdxTableContainerWidth(rawMeasured, windowWidth)
    if (Math.abs(measured - containerWidth) > 4) {
      setContainerWidth(measured)
    }
  }
  const sortBy = (idx: number) => {
    if (sortCol === idx) setAsc((v) => !v)
    else {
      setSortCol(idx)
      setAsc(true)
    }
  }
  const sortButtons = node.headers.map((header, idx) => (
    <SortButton
      key={idx}
      label={header}
      direction={sortCol === idx ? (asc ? 'ascending' : 'descending') : undefined}
      width={layout.mode === 'stack' ? undefined : layout.columnWidths[idx]}
      onPress={() => sortBy(idx)}
    />
  ))
  return (
    <MdxPanel style={{ width: '100%', minWidth: 0, overflow: 'hidden' }}>
      <View onLayout={handleLayout} style={{ width: '100%', minWidth: 0 }}>
        {node.title ? (
          <View
            style={{ paddingHorizontal: PANEL_INSET, paddingTop: PANEL_INSET, paddingBottom: 4 }}
          >
            <CardHeader title={node.title} />
          </View>
        ) : null}
        {layout.mode === 'stack' ? (
          <>
            <View
              style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4 }}
            >
              <Text style={[type.label, { color: colors.muted, paddingLeft: PANEL_INSET }]}>
                {uiText('Sort by')}
              </Text>
              {sortButtons}
            </View>
            {rows.map((row, rIdx) => (
              <View key={rIdx}>
                <MdxDivider />
                <View style={{ paddingHorizontal: PANEL_INSET, paddingVertical: 12, gap: 8 }}>
                  <Text style={[type.rowTitle, type.tabular, { color: colors.text }]}>
                    {row[0] ?? '-'}
                  </Text>
                  {node.headers.slice(1).map((header, offset) => (
                    <LabeledText key={offset} label={header} text={row[offset + 1] ?? '-'} />
                  ))}
                </View>
              </View>
            ))}
          </>
        ) : (
          <ScrollView
            {...MDX_HORIZONTAL_SCROLL_PROPS}
            keyboardShouldPersistTaps="handled"
            scrollEnabled={layout.mode === 'scroll'}
            showsHorizontalScrollIndicator={layout.mode === 'scroll'}
            persistentScrollbar={layout.mode === 'scroll'}
            style={{ width: '100%', maxWidth: '100%', flexGrow: 0 }}
            contentContainerStyle={{ width: layout.totalWidth }}
          >
            <View style={{ width: layout.totalWidth }}>
              <View style={{ flexDirection: 'row' }}>{sortButtons}</View>
              {rows.map((row, rIdx) => (
                <View key={rIdx}>
                  <MdxDivider />
                  <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44 }}>
                    {node.headers.map((_, cIdx) => (
                      <Text
                        key={cIdx}
                        style={[
                          type.body,
                          type.tabular,
                          {
                            width: layout.columnWidths[cIdx],
                            paddingHorizontal: PANEL_INSET,
                            paddingVertical: 10,
                            color: colors.text,
                            fontWeight: cIdx === 0 ? '600' : '400',
                          },
                        ]}
                      >
                        {row[cIdx] ?? '-'}
                      </Text>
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

function MobileSearchableGlossary({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'searchable-glossary' }>
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [q, setQ] = useState('')
  const entries = node.entries.filter(
    (e) =>
      !q.trim() ||
      e.term.toLowerCase().includes(q.toLowerCase()) ||
      e.definition.toLowerCase().includes(q.toLowerCase()),
  )
  return (
    <DynamicCard title={node.title ?? uiText('Glossary')}>
      <MdxTextInput
        accessibilityLabel={uiText('Search terms…')}
        value={q}
        onChangeText={setQ}
        placeholder={uiText('Search terms…')}
      />
      <View>
        {entries.map((e, idx) => (
          <View key={idx}>
            {idx > 0 ? <MdxDivider /> : null}
            <View style={{ gap: 2, paddingVertical: 10 }}>
              <Text style={[type.rowTitle, { color: colors.text }]}>{e.term}</Text>
              <Text style={[type.secondary, { color: colors.muted }]}>{e.definition}</Text>
            </View>
          </View>
        ))}
      </View>
    </DynamicCard>
  )
}

function MobileExpandableJson({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'expandable-json' }>
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(!node.collapsed)
  const formatted = useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(node.raw), null, 2)
    } catch {
      return node.raw
    }
  }, [node.raw])
  return (
    <DynamicCard title={node.title ?? uiText('JSON')}>
      <ButtonRow>
        <ActionButton
          label={open ? uiText('Collapse') : uiText('Expand')}
          icon={open ? 'down' : 'next'}
          expanded={open}
          onPress={() => setOpen((v) => !v)}
        />
      </ButtonRow>
      <ScrollView
        {...MDX_HORIZONTAL_SCROLL_PROPS}
        keyboardShouldPersistTaps="handled"
        style={{ width: '100%' }}
        contentContainerStyle={{ minWidth: '100%' }}
      >
        <Text
          selectable
          style={[type.code, { color: colors.text, flexShrink: 0, alignSelf: 'flex-start' }]}
        >
          {open ? formatted : `${formatted.split('\n')[0]} …`}
        </Text>
      </ScrollView>
    </DynamicCard>
  )
}

function MobileDiffToggle({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'diff-toggle' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [showAfter, setShowAfter] = useState(true)
  return (
    <DynamicCard title={node.title ?? uiText('Comparison')}>
      <ButtonRow>
        <Chip
          label={node.beforeLabel}
          role="tab"
          selected={!showAfter}
          onPress={() => setShowAfter(false)}
        />
        <Chip
          label={node.afterLabel}
          role="tab"
          selected={showAfter}
          onPress={() => setShowAfter(true)}
        />
      </ButtonRow>
      <Text selectable style={[type.code, { color: colors.text }]}>
        {showAfter ? node.after : node.before}
      </Text>
    </DynamicCard>
  )
}

function MobileVariantSwitch({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'variant-switch' }>
  renderChildren: (nodes: readonly MdxUiNode[]) => ReactNode
}) {
  const [idx, setIdx] = useState(0)
  const active = node.variants[idx] ?? node.variants[0]!
  return (
    <DynamicCard title={node.title}>
      <ButtonRow>
        {node.variants.map((v, i) => (
          <Chip key={i} label={v.label} role="tab" selected={i === idx} onPress={() => setIdx(i)} />
        ))}
      </ButtonRow>
      {renderChildren(active.children)}
    </DynamicCard>
  )
}

function MobileInspectDrawer({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'inspect-drawer' }>
  renderChildren: (nodes: readonly MdxUiNode[]) => ReactNode
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [active, setActive] = useState<number | null>(0)
  return (
    <DynamicCard title={node.title ?? uiText('Inspector')}>
      <ButtonRow>
        {node.items.map((it, idx) => (
          <ActionButton
            key={idx}
            label={it.label}
            color={active === idx ? toneColor(colors, it.tone) : colors.text}
            icon={active === idx ? 'down' : 'next'}
            expanded={active === idx}
            onPress={() => setActive(active === idx ? null : idx)}
          />
        ))}
      </ButtonRow>
      {active !== null && node.items[active] ? renderChildren(node.items[active]!.children) : null}
    </DynamicCard>
  )
}

function MobileComparisonSlider({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'comparison-slider' }>
}) {
  const uiText = useInterfaceText()
  const [pct, setPct] = useState(node.initial)
  return (
    <DynamicCard title={node.title ?? uiText('Comparison')} meta={`${100 - pct}% / ${pct}%`}>
      <StepperRow
        label={node.rightLabel}
        valueText={`${pct}%`}
        onDec={() => setPct((v) => Math.max(0, v - 10))}
        onInc={() => setPct((v) => Math.min(100, v + 10))}
      />
      <LabeledText label={node.leftLabel} text={node.leftText} />
      <LabeledText label={node.rightLabel} text={node.rightText} />
    </DynamicCard>
  )
}

function MobileInteractiveChecklist({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'interactive-checklist' }>
}) {
  const uiText = useInterfaceText()
  const [checked, setChecked] = useState<boolean[]>(() => node.items.map((i) => i.checked))
  const emit = useMobileSignalEmit(node.signal, node.event)
  const doneCount = checked.filter(Boolean).length
  return (
    <DynamicCard
      title={node.title ?? uiText('Interactive checklist')}
      meta={`${doneCount}/${checked.length}`}
    >
      <View>
        {node.items.map((item, idx) => (
          <View key={idx}>
            {idx > 0 ? <MdxDivider insetLeft={32} /> : null}
            <CheckRow
              label={item.label}
              checked={!!checked[idx]}
              onPress={() => {
                const next = checked.map((v, i) => (i === idx ? !v : v))
                setChecked(next)
                emit({ done: next.filter(Boolean).length, total: next.length })
              }}
            />
          </View>
        ))}
      </View>
    </DynamicCard>
  )
}

function MobileGuidedTour({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'guided-tour' }>
  renderChildren: (nodes: readonly MdxUiNode[]) => ReactNode
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [step, setStep] = useState(0)
  const stop = node.stops[step] ?? node.stops[0]!
  return (
    <DynamicCard
      title={node.title ?? uiText('Guided tour')}
      meta={`${step + 1}/${node.stops.length}`}
    >
      <Text style={[type.rowTitle, { color: colors.text }]}>{stop.title}</Text>
      {renderChildren(stop.children)}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <ActionButton
          label={uiText('Previous')}
          disabled={step === 0}
          onPress={() => setStep((s) => Math.max(0, s - 1))}
        />
        <ActionButton
          label={uiText('Next')}
          disabled={step >= node.stops.length - 1}
          onPress={() => setStep((s) => Math.min(node.stops.length - 1, s + 1))}
        />
      </View>
    </DynamicCard>
  )
}

function MobileDecisionWizard({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'decision-wizard' }>
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [idx, setIdx] = useState(0)
  const [result, setResult] = useState<string | null>(null)
  const cur = node.steps[idx] ?? node.steps[0]!
  const answer = (yes: boolean) => {
    const res = yes ? cur.yesResult : cur.noResult
    if (res) setResult(res)
    else if (idx < node.steps.length - 1) setIdx(idx + 1)
    else setResult(yes ? cur.yesLabel : cur.noLabel)
  }
  return (
    <DynamicCard title={node.title ?? uiText('Decision wizard')}>
      {result ? (
        <>
          <Text style={[type.rowTitle, { color: colors.success }]}>{result}</Text>
          <ButtonRow>
            <ActionButton
              label={uiText('Reset')}
              onPress={() => {
                setIdx(0)
                setResult(null)
              }}
            />
          </ButtonRow>
        </>
      ) : (
        <>
          <Text style={[type.body, { color: colors.text }]}>{cur.prompt}</Text>
          <ButtonRow>
            <ActionButton
              label={cur.yesLabel}
              color={colors.success}
              onPress={() => answer(true)}
            />
            <ActionButton label={cur.noLabel} color={colors.muted} onPress={() => answer(false)} />
          </ButtonRow>
        </>
      )}
    </DynamicCard>
  )
}

function MobileQuizCard({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'quiz-card' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const [picked, setPicked] = useState<number | null>(null)
  return (
    <DynamicCard title={node.question}>
      {node.options.map((opt, idx) => {
        const verdict =
          picked === null
            ? undefined
            : idx === node.answerIndex
              ? 'correct'
              : picked === idx
                ? 'wrong'
                : undefined
        return (
          <ChoiceRow
            key={idx}
            label={opt}
            role="radio"
            selected={picked === idx}
            color={
              verdict === 'correct'
                ? colors.success
                : verdict === 'wrong'
                  ? colors.error
                  : undefined
            }
            icon={verdict === 'correct' ? 'check' : verdict === 'wrong' ? 'close' : undefined}
            onPress={() => setPicked(idx)}
          />
        )
      })}
      {picked !== null && node.explanation ? (
        <Text style={[type.secondary, { color: colors.muted }]}>{node.explanation}</Text>
      ) : null}
    </DynamicCard>
  )
}

function MobileSpoiler({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'spoiler' }>
  renderChildren: (nodes: readonly MdxUiNode[]) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <DynamicCard title={node.label}>
      <ButtonRow>
        <ActionButton
          label={open ? node.hideLabel : node.revealLabel}
          icon={open ? 'down' : 'next'}
          expanded={open}
          onPress={() => setOpen((v) => !v)}
        />
      </ButtonRow>
      {open ? renderChildren(node.children) : null}
    </DynamicCard>
  )
}

/** The whole card is the control, so the highlight sits inside the panel frame. */
function PressableCard({
  role,
  checked,
  onPress,
  children,
}: {
  role: 'button' | 'switch'
  checked?: boolean
  onPress: () => void
  children: ReactNode
}) {
  const nested = useContext(MdxSurfaceDepth) > 0
  return (
    <MdxPanel>
      <MdxPressable
        accessibilityRole={role}
        accessibilityState={checked === undefined ? undefined : { checked }}
        onPress={onPress}
        style={{ padding: nested ? 0 : PANEL_INSET }}
      >
        <View style={{ gap: 8 }}>{children}</View>
      </MdxPressable>
    </MdxPanel>
  )
}

function MobileFlashcard({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'flashcard' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [flipped, setFlipped] = useState(false)
  return (
    <PressableCard role="button" onPress={() => setFlipped((v) => !v)}>
      <Text style={[type.label, { color: colors.muted }]}>
        {flipped ? uiText('Back') : (node.badge ?? uiText('Front'))}
      </Text>
      <Text style={[type.title, { color: colors.text }]}>{flipped ? node.back : node.front}</Text>
    </PressableCard>
  )
}

function MobileStateSimulator({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'state-simulator' }>
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [current, setCurrent] = useState(node.initial)
  const st = node.states.find((s) => s.state === current) ?? node.states[0]!
  return (
    <DynamicCard title={node.title ?? uiText('State simulator')} meta={st.state}>
      {st.description ? (
        <Text style={[type.secondary, { color: colors.muted }]}>{st.description}</Text>
      ) : null}
      <ButtonRow>
        {st.next.map((next) => (
          <ActionButton key={next} label={next} icon="next" onPress={() => setCurrent(next)} />
        ))}
        <ActionButton
          label={uiText('Reset')}
          color={colors.muted}
          onPress={() => setCurrent(node.initial)}
        />
      </ButtonRow>
    </DynamicCard>
  )
}

function MobilePlaybookRunner({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'playbook-runner' }>
}) {
  const uiText = useInterfaceText()
  const [done, setDone] = useState<boolean[]>(() => node.steps.map(() => false))
  return (
    <DynamicCard
      title={node.title ?? uiText('Playbook')}
      meta={`${done.filter(Boolean).length}/${node.steps.length}`}
    >
      <View>
        {node.steps.map((s, idx) => (
          <View key={idx}>
            {idx > 0 ? <MdxDivider insetLeft={32} /> : null}
            <CheckRow
              label={`${idx + 1}. ${s.title}`}
              detail={s.command}
              checked={!!done[idx]}
              onPress={() => setDone((p) => p.map((v, i) => (i === idx ? !v : v)))}
            />
          </View>
        ))}
      </View>
    </DynamicCard>
  )
}

function MobileLiveCounter({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'live-counter' }>
}) {
  const [val, setVal] = useState(node.value)
  const emit = useMobileSignalEmit(node.signal, node.event)
  const update = (next: number) => {
    const clamped = Math.min(
      node.max ?? Number.POSITIVE_INFINITY,
      Math.max(node.min ?? Number.NEGATIVE_INFINITY, next),
    )
    setVal(clamped)
    emit({ value: clamped })
  }
  return (
    <DynamicCard title={node.label}>
      <StepperRow
        label={node.label}
        valueText={`${val}${node.unit ?? ''}`}
        onDec={() => update(val - node.step)}
        onInc={() => update(val + node.step)}
      />
    </DynamicCard>
  )
}

function MobileStopwatch({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'stopwatch' }> }) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const { seconds, running, toggle, reset } = useMdxTimer(node.autoStart)
  return (
    <DynamicCard title={node.label} meta={formatDuration(seconds)}>
      <ButtonRow>
        <ActionButton
          label={running ? uiText('Pause') : uiText('Start')}
          icon={running ? 'pause' : 'play'}
          onPress={toggle}
        />
        <ActionButton label={uiText('Reset')} color={colors.muted} onPress={reset} />
      </ButtonRow>
    </DynamicCard>
  )
}

function MobileCountdown({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'countdown' }> }) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const { seconds, running, toggle, reset } = useMdxTimer(node.autoStart, node.seconds)
  const left = node.seconds - seconds
  return (
    <DynamicCard title={node.label} meta={left === 0 ? uiText('Done') : formatDuration(left)}>
      <ButtonRow>
        <ActionButton
          label={running ? uiText('Pause') : uiText('Start')}
          icon={running ? 'pause' : 'play'}
          disabled={left === 0}
          onPress={toggle}
        />
        <ActionButton label={uiText('Reset')} color={colors.muted} onPress={reset} />
      </ButtonRow>
    </DynamicCard>
  )
}

function MobileLiveToggle({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-toggle' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const [on, setOn] = useState(node.checked)
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <PressableCard
      role="switch"
      checked={on}
      onPress={() => {
        const next = !on
        setOn(next)
        emit({ checked: next })
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={[type.title, { color: colors.text, flex: 1 }]}>{node.label}</Text>
        <MdxBadge
          label={on ? node.activeLabel : node.inactiveLabel}
          color={on ? toneColor(colors, node.tone) : colors.muted}
          mutedBackground={!on}
        />
      </View>
      {node.description ? (
        <Text style={[type.secondary, { color: colors.muted }]}>{node.description}</Text>
      ) : null}
    </PressableCard>
  )
}

function MobileLiveSelect({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-select' }> }) {
  const [val, setVal] = useState(node.value)
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <DynamicCard title={node.label} meta={val}>
      <ButtonRow>
        {node.options.map((opt) => (
          <Chip
            key={opt}
            label={opt}
            role="radio"
            selected={val === opt}
            onPress={() => {
              setVal(opt)
              emit({ value: opt })
            }}
          />
        ))}
      </ButtonRow>
    </DynamicCard>
  )
}

function MobileLiveRange({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-range' }> }) {
  const [val, setVal] = useState(node.value)
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <DynamicCard title={node.label} meta={`${val}${node.unit ? ` ${node.unit}` : ''}`}>
      <StepperRow
        label={node.label}
        valueText={`${val}${node.unit ? ` ${node.unit}` : ''}`}
        onDec={() => {
          const next = Math.max(node.min, Number((val - node.step).toFixed(2)))
          setVal(next)
          emit({ value: next })
        }}
        onInc={() => {
          const next = Math.min(node.max, Number((val + node.step).toFixed(2)))
          setVal(next)
          emit({ value: next })
        }}
      />
    </DynamicCard>
  )
}

function MobileLiveFeed({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-feed' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [paused, setPaused] = useState(false)
  const [frozenEntries, setFrozenEntries] = useState<typeof node.entries | null>(null)
  const visibleEntries = paused && frozenEntries ? frozenEntries : node.entries
  return (
    <DynamicCard
      title={node.title ?? uiText('Live feed')}
      meta={paused ? uiText('Paused') : uiText('Live')}
    >
      <ButtonRow>
        <ActionButton
          label={paused ? uiText('Resume') : uiText('Pause')}
          icon={paused ? 'play' : 'pause'}
          onPress={() => {
            if (!paused) {
              setFrozenEntries([...node.entries])
              setPaused(true)
            } else {
              setFrozenEntries(null)
              setPaused(false)
            }
          }}
        />
      </ButtonRow>
      {visibleEntries.slice(0, node.maxItems).map((e, idx) => (
        <View key={idx} style={{ gap: 2 }}>
          {e.time ? (
            <Text style={[type.label, type.tabular, { color: colors.muted }]}>{e.time}</Text>
          ) : null}
          <Text style={[type.body, { color: colors.text }]}>{e.label}</Text>
          {e.detail ? (
            <Text style={[type.secondary, { color: colors.muted }]}>{e.detail}</Text>
          ) : null}
        </View>
      ))}
    </DynamicCard>
  )
}

function MobileApprovalGate({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'approval-gate' }>
  renderChildren: (nodes: readonly MdxUiNode[]) => ReactNode
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [decision, setDecision] = useState(node.status)
  const emit = useMobileSignalEmit(node.signal, node.approveEvent)
  return (
    <DynamicCard title={node.title} meta={decision}>
      {node.children && node.children.length > 0 ? (
        <View style={{ gap: 8 }}>{renderChildren(node.children)}</View>
      ) : node.summary ? (
        <Text style={[type.body, { color: colors.muted }]}>{node.summary}</Text>
      ) : null}
      <ButtonRow>
        <ActionButton
          label={uiText('Approve')}
          color={colors.success}
          onPress={() => {
            emit({ decision: 'approved' }, node.approveEvent, () => setDecision('approved'))
          }}
        />
        <ActionButton
          label={uiText('Request changes')}
          color={colors.error}
          onPress={() => {
            emit({ decision: 'changes-requested' }, node.rejectEvent, () =>
              setDecision('changes-requested'),
            )
          }}
        />
        <ActionButton
          label={uiText('Hold')}
          color={colors.warning}
          onPress={() => {
            emit({ decision: 'on-hold' }, 'hold', () => setDecision('on-hold'))
          }}
        />
      </ButtonRow>
    </DynamicCard>
  )
}

function MobileQuickForm({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'quick-form' }> }) {
  const { colors } = useTheme()
  const type = useMdxType()
  const uiText = useInterfaceText()
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      node.fields.map((f) => [
        f.name,
        f.defaultValue ??
          (f.kind === 'select' ? (f.options[0] ?? '') : f.kind === 'toggle' ? 'false' : ''),
      ]),
    ),
  )
  const [submitted, setSubmitted] = useState(false)
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <DynamicCard
      title={node.title ?? uiText('Quick form')}
      meta={submitted ? uiText('Submitted') : undefined}
    >
      {node.fields.map((field) => {
        const enabled = values[field.name] === 'true'
        return (
          <View key={field.name} style={{ gap: 6 }}>
            <Text style={[type.label, { color: colors.muted }]}>{field.label}</Text>
            {field.kind === 'toggle' ? (
              <MdxPressable
                accessibilityRole="switch"
                accessibilityLabel={field.label}
                accessibilityState={{ checked: enabled }}
                onPress={() =>
                  setValues((v) => ({
                    ...v,
                    [field.name]: v[field.name] === 'true' ? 'false' : 'true',
                  }))
                }
                style={{ marginHorizontal: -8, borderRadius: 8, paddingHorizontal: 8 }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Icon
                    name={enabled ? 'checkCircle' : 'circle'}
                    size={22}
                    color={enabled ? colors.accent : colors.muted}
                  />
                  <Text style={[type.body, { color: colors.text }]}>
                    {enabled ? uiText('Enabled') : uiText('Disabled')}
                  </Text>
                </View>
              </MdxPressable>
            ) : (
              <MdxTextInput
                accessibilityLabel={field.label}
                value={values[field.name] ?? ''}
                onChangeText={(text) => setValues((v) => ({ ...v, [field.name]: text }))}
                placeholder={field.placeholder}
              />
            )}
          </View>
        )
      })}
      <ActionButton
        label={node.submitLabel}
        onPress={() => {
          setSubmitted(true)
          emit(values)
        }}
      />
    </DynamicCard>
  )
}

export function MobileMdxDynamicNode({
  node,
  renderChildren,
}: {
  node: MdxUiDynamicNode
  renderChildren: (nodes: readonly MdxUiNode[]) => ReactNode
}) {
  switch (node.kind) {
    case 'poll':
      return <MobilePoll node={node} />
    case 'ranker':
      return <MobileRanker node={node} />
    case 'option-picker':
      return <MobileOptionPicker node={node} />
    case 'pros-cons-voter':
      return <MobileProsConsVoter node={node} />
    case 'confidence-slider':
      return <MobileConfidenceSlider node={node} />
    case 'impact-estimator':
      return <MobileImpactEstimator node={node} />
    case 'scope-toggle':
      return <MobileScopeToggle node={node} />
    case 'effort-sizer':
      return <MobileEffortSizer node={node} />
    case 'risk-slider':
      return <MobileRiskSlider node={node} />
    case 'budget-allocator':
      return <MobileBudgetAllocator node={node} />
    case 'what-if':
      return <MobileWhatIf node={node} />
    case 'cost-calculator':
      return <MobileCostCalculator node={node} />
    case 'latency-budget':
      return <MobileLatencyBudget node={node} />
    case 'capacity-planner':
      return <MobileCapacityPlanner node={node} />
    case 'rollout-dial':
      return <MobileRolloutDial node={node} />
    case 'ab-test-calc':
      return <MobileABTestCalc node={node} />
    case 'sla-calculator':
      return <MobileSLACalculator node={node} />
    case 'unit-converter':
      return <MobileUnitConverter node={node} />
    case 'filterable-list':
      return <MobileFilterableList node={node} />
    case 'sortable-table':
      return <MobileSortableTable node={node} />
    case 'searchable-glossary':
      return <MobileSearchableGlossary node={node} />
    case 'expandable-json':
      return <MobileExpandableJson node={node} />
    case 'diff-toggle':
      return <MobileDiffToggle node={node} />
    case 'variant-switch':
      return <MobileVariantSwitch node={node} renderChildren={renderChildren} />
    case 'inspect-drawer':
      return <MobileInspectDrawer node={node} renderChildren={renderChildren} />
    case 'comparison-slider':
      return <MobileComparisonSlider node={node} />
    case 'interactive-checklist':
      return <MobileInteractiveChecklist node={node} />
    case 'guided-tour':
      return <MobileGuidedTour node={node} renderChildren={renderChildren} />
    case 'decision-wizard':
      return <MobileDecisionWizard node={node} />
    case 'quiz-card':
      return <MobileQuizCard node={node} />
    case 'spoiler':
      return <MobileSpoiler node={node} renderChildren={renderChildren} />
    case 'flashcard':
      return <MobileFlashcard node={node} />
    case 'state-simulator':
      return <MobileStateSimulator node={node} />
    case 'playbook-runner':
      return <MobilePlaybookRunner node={node} />
    case 'live-counter':
      return <MobileLiveCounter node={node} />
    case 'stopwatch':
      return <MobileStopwatch node={node} />
    case 'countdown':
      return <MobileCountdown node={node} />
    case 'live-toggle':
      return <MobileLiveToggle node={node} />
    case 'live-select':
      return <MobileLiveSelect node={node} />
    case 'live-range':
      return <MobileLiveRange node={node} />
    case 'live-feed':
      return <MobileLiveFeed node={node} />
    case 'approval-gate':
      return <MobileApprovalGate node={node} renderChildren={renderChildren} />
    case 'quick-form':
      return <MobileQuickForm node={node} />
  }
}
