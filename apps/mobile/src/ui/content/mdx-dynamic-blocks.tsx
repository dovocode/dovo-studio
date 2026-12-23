import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import * as ReactNative from 'react-native'
import { Alert, Platform, Pressable, View, type TextInputProps } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { MdxUiDynamicNode, MdxUiNode, MdxUiTone } from '@dovo/protocol'
import { Text } from './text'
import { useTheme, type MobileTheme } from '../theme'
import { MobileMdxSignalsContext } from './mdx-ui-blocks'

const monoFont = Platform.OS === 'ios' ? 'Menlo' : 'monospace'
const SIZE_POINTS: Record<string, number> = { xs: 1, s: 2, m: 4, l: 8, xl: 13 }
const SIZES = ['xs', 's', 'm', 'l', 'xl'] as const

function MdxTextInput(props: TextInputProps) {
  const NativeTextInput = ReactNative.TextInput
  if (!NativeTextInput) return null
  return <NativeTextInput {...props} />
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

function CardShell({
  title,
  meta,
  children,
}: {
  title?: string
  meta?: string
  children: ReactNode
}) {
  const { colors, highContrast } = useTheme()
  const borderWidth = highContrast ? 1 : 0.5
  return (
    <View
      style={{
        borderRadius: 12,
        borderWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      {title || meta ? (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderBottomWidth: 0.5,
            borderBottomColor: colors.border,
          }}
        >
          <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text, flex: 1 }}>
            {title ?? ''}
          </Text>
          {meta ? (
            <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>{meta}</Text>
          ) : null}
        </View>
      ) : null}
      {children}
    </View>
  )
}

function StepperRow({
  label,
  valueText,
  onDec,
  onInc,
}: {
  label: string
  valueText: string
  onDec: () => void
  onInc: () => void
}) {
  const { colors } = useTheme()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
      }}
    >
      <Text style={{ fontSize: 12.5, color: colors.text, flex: 1 }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Pressable
          onPress={onDec}
          style={{
            borderRadius: 6,
            borderWidth: 0.5,
            borderColor: colors.border,
            paddingHorizontal: 8,
            paddingVertical: 3,
          }}
        >
          <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>−</Text>
        </Pressable>
        <Text style={{ fontFamily: monoFont, fontSize: 12, fontWeight: '600', color: colors.text }}>
          {valueText}
        </Text>
        <Pressable
          onPress={onInc}
          style={{
            borderRadius: 6,
            borderWidth: 0.5,
            borderColor: colors.border,
            paddingHorizontal: 8,
            paddingVertical: 3,
          }}
        >
          <Text style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>+</Text>
        </Pressable>
      </View>
    </View>
  )
}

function MobilePoll({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'poll' }> }) {
  const { colors } = useTheme()
  const [selected, setSelected] = useState<number[]>([])
  const emit = useMobileSignalEmit(node.signal, node.event)
  const counts = node.options.map((o, i) => o.votes + (selected.includes(i) ? 1 : 0))
  const total = counts.reduce((a, b) => a + b, 0)
  return (
    <CardShell title={node.question} meta={`${total}`}>
      <View style={{ padding: 10, gap: 6 }}>
        {node.options.map((opt, idx) => {
          const picked = selected.includes(idx)
          const pct = total > 0 ? Math.round((counts[idx]! / total) * 100) : 0
          return (
            <Pressable
              key={idx}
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
              style={{
                borderRadius: 8,
                borderWidth: 0.5,
                borderColor: picked ? colors.accent : colors.border,
                backgroundColor: colors.elevated,
                padding: 10,
                gap: 4,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text, flex: 1 }}>
                  {picked ? '● ' : '○ '}
                  {opt.label}
                </Text>
                <Text style={{ fontFamily: monoFont, fontSize: 11, color: colors.muted }}>
                  {counts[idx]} ({pct}%)
                </Text>
              </View>
              {opt.note ? (
                <Text style={{ fontSize: 11.5, color: colors.muted }}>{opt.note}</Text>
              ) : null}
            </Pressable>
          )
        })}
      </View>
    </CardShell>
  )
}

function MobileRanker({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'ranker' }> }) {
  const { colors } = useTheme()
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
    <CardShell title={node.title ?? uiText('Rank order')}>
      {items.map((item, idx) => (
        <View
          key={item}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderTopWidth: idx > 0 ? 0.5 : 0,
            borderTopColor: colors.border,
          }}
        >
          <Text style={{ fontSize: 12.5, color: colors.text, flex: 1 }}>
            {idx + 1}. {item}
          </Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Pressable onPress={() => move(idx, -1)}>
              <Text style={{ fontSize: 13, color: idx === 0 ? colors.muted : colors.accent }}>
                ↑
              </Text>
            </Pressable>
            <Pressable onPress={() => move(idx, 1)}>
              <Text
                style={{
                  fontSize: 13,
                  color: idx === items.length - 1 ? colors.muted : colors.accent,
                }}
              >
                ↓
              </Text>
            </Pressable>
          </View>
        </View>
      ))}
    </CardShell>
  )
}

function MobileOptionPicker({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'option-picker' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [picked, setPicked] = useState<string[]>(() => (node.selected ? [node.selected] : []))
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <CardShell title={node.title ?? uiText('Choose option')}>
      <View style={{ padding: 10, gap: 6 }}>
        {node.options.map((opt, idx) => {
          const active = picked.includes(opt)
          return (
            <Pressable
              key={opt}
              onPress={() => {
                const next = node.multi
                  ? picked.includes(opt)
                    ? picked.filter((x) => x !== opt)
                    : [...picked, opt]
                  : [opt]
                setPicked(next)
                emit({ selected: node.multi ? next : next[0] })
              }}
              style={{
                borderRadius: 8,
                borderWidth: 0.5,
                borderColor: active ? colors.accent : colors.border,
                backgroundColor: colors.elevated,
                padding: 10,
              }}
            >
              <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
                {active ? '✓ ' : ''}
                {opt}
              </Text>
              {node.descriptions[idx] ? (
                <Text style={{ fontSize: 11.5, color: colors.muted }}>
                  {node.descriptions[idx]}
                </Text>
              ) : null}
            </Pressable>
          )
        })}
      </View>
    </CardShell>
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
    <CardShell
      title={node.title ?? uiText('Weighted pros & cons')}
      meta={`+${proTotal} / -${conTotal}`}
    >
      <View style={{ padding: 12, gap: 6 }}>
        {node.pros.map((text, idx) => (
          <Pressable
            key={`p-${idx}`}
            onPress={() => setProW((p) => p.map((v, i) => (i === idx ? (v + 1) % 4 : v)))}
            style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}
          >
            <Text style={{ fontSize: 12.5, color: colors.success, flex: 1 }}>+ {text}</Text>
            <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.success }}>
              ×{proW[idx]}
            </Text>
          </Pressable>
        ))}
        {node.cons.map((text, idx) => (
          <Pressable
            key={`c-${idx}`}
            onPress={() => setConW((p) => p.map((v, i) => (i === idx ? (v + 1) % 4 : v)))}
            style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}
          >
            <Text style={{ fontSize: 12.5, color: colors.error, flex: 1 }}>− {text}</Text>
            <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.error }}>
              ×{conW[idx]}
            </Text>
          </Pressable>
        ))}
      </View>
    </CardShell>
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
    <CardShell title={node.label} meta={`${val}% · ${band}`}>
      <View style={{ padding: 12 }}>
        <StepperRow
          label={band}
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
      </View>
    </CardShell>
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
    <CardShell title={node.title ?? uiText('RICE impact estimator')} meta={`${score}`}>
      <View style={{ padding: 12, gap: 8 }}>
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
      </View>
    </CardShell>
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
    <CardShell
      title={node.title ?? uiText('Interactive scope')}
      meta={`${included.length}/${node.items.length}`}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 10 }}>
        {node.items.map((item) => {
          const on = included.includes(item)
          return (
            <Pressable
              key={item}
              onPress={() => {
                const next = included.includes(item)
                  ? included.filter((x) => x !== item)
                  : [...included, item]
                setIncluded(next)
                emit({ included: next })
              }}
              style={{
                borderRadius: 999,
                borderWidth: 0.5,
                borderColor: on ? colors.success : colors.border,
                paddingHorizontal: 10,
                paddingVertical: 4,
              }}
            >
              <Text style={{ fontSize: 12, color: on ? colors.success : colors.muted }}>
                {on ? '✓ ' : '✕ '}
                {item}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </CardShell>
  )
}

function MobileEffortSizer({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'effort-sizer' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [sizes, setSizes] = useState<string[]>(() =>
    node.tasks.map((_, i) => (node.defaultSizes[i] ?? 'm').toLowerCase()),
  )
  const pts = sizes.reduce((sum, s) => sum + (SIZE_POINTS[s] ?? 4), 0)
  return (
    <CardShell title={node.title ?? uiText('Effort sizer')} meta={`${pts} pts`}>
      {node.tasks.map((task, idx) => (
        <View
          key={idx}
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderTopWidth: idx > 0 ? 0.5 : 0,
            borderTopColor: colors.border,
          }}
        >
          <Text style={{ fontSize: 12.5, color: colors.text, flex: 1 }}>{task}</Text>
          <Pressable
            onPress={() =>
              setSizes((prev) =>
                prev.map((v, i) => {
                  if (i !== idx) return v
                  const nextIdx = (SIZES.indexOf(v as (typeof SIZES)[number]) + 1) % SIZES.length
                  return SIZES[nextIdx]!
                }),
              )
            }
          >
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                fontWeight: '700',
                color: colors.accent,
              }}
            >
              {(sizes[idx] ?? 'm').toUpperCase()}
            </Text>
          </Pressable>
        </View>
      ))}
    </CardShell>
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
    <CardShell title={node.label} meta={`${val}${node.unit ?? ''} · ${band}`}>
      <View style={{ padding: 12 }}>
        <StepperRow
          label={band}
          valueText={`${val}${node.unit ?? ''}`}
          onDec={() => setVal((v) => Math.max(node.min, Number((v - node.step).toFixed(2))))}
          onInc={() => setVal((v) => Math.min(node.max, Number((v + node.step).toFixed(2))))}
        />
      </View>
    </CardShell>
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
    <CardShell
      title={node.title ?? uiText('Budget allocator')}
      meta={`${allocated}/${node.total}${node.unit}`}
    >
      <View style={{ padding: 12, gap: 8 }}>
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
      </View>
    </CardShell>
  )
}

function MobileWhatIf({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'what-if' }> }) {
  const uiText = useInterfaceText()
  const [val, setVal] = useState(node.baseValue)
  const curOut = Number((val * node.multiplier).toFixed(2))
  return (
    <CardShell
      title={node.title ?? uiText('What-if simulator')}
      meta={`${curOut}${node.resultUnit ? ` ${node.resultUnit}` : ''}`}
    >
      <View style={{ padding: 12 }}>
        <StepperRow
          label={node.label}
          valueText={`${val}${node.unit ?? ''}`}
          onDec={() => setVal((v) => Math.max(node.min, Number((v - node.step).toFixed(2))))}
          onInc={() => setVal((v) => Math.min(node.max, Number((v + node.step).toFixed(2))))}
        />
      </View>
    </CardShell>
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
    <CardShell
      title={node.title ?? uiText('Cost estimator')}
      meta={`${node.currency}${total.toFixed(2)}/${node.period}`}
    >
      <View style={{ padding: 12 }}>
        <StepperRow
          label={node.unitLabel}
          valueText={String(qty)}
          onDec={() => setQty((v) => Math.max(node.min, v - node.step))}
          onInc={() => setQty((v) => Math.min(node.max, v + node.step))}
        />
      </View>
    </CardShell>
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
    <CardShell title={node.title ?? uiText('Latency budget')} meta={`${total}/${node.budgetMs}ms`}>
      <View style={{ padding: 12, gap: 8 }}>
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
      </View>
    </CardShell>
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
    <CardShell title={node.title ?? uiText('Capacity planner')} meta={`${util}%`}>
      <View style={{ padding: 12, gap: 8 }}>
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
      </View>
    </CardShell>
  )
}

function MobileRolloutDial({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'rollout-dial' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [pct, setPct] = useState(node.percent)
  const emit = useMobileSignalEmit(node.signal, node.event)
  const presets = [0, 1, 5, 10, 25, 50, 100]
  return (
    <CardShell
      title={node.title ?? uiText('Rollout dial')}
      meta={`${pct}% (${Math.round((node.totalUsers * pct) / 100)})`}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 10 }}>
        {presets.map((p) => (
          <Pressable
            key={p}
            onPress={() => {
              setPct(p)
              emit({ percent: p })
            }}
            style={{
              borderRadius: 999,
              borderWidth: 0.5,
              borderColor: pct === p ? colors.accent : colors.border,
              paddingHorizontal: 10,
              paddingVertical: 4,
            }}
          >
            <Text
              style={{
                fontFamily: monoFont,
                fontSize: 11.5,
                color: pct === p ? colors.accent : colors.text,
              }}
            >
              {p}%
            </Text>
          </Pressable>
        ))}
      </View>
    </CardShell>
  )
}

function MobileABTestCalc({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'ab-test-calc' }> }) {
  const uiText = useInterfaceText()
  const [control, setControl] = useState(node.controlRate)
  const [variant, setVariant] = useState(node.variantRate)
  const lift = ((variant - control) / Math.max(0.01, control)) * 100
  return (
    <CardShell
      title={node.title ?? node.metric}
      meta={`${lift >= 0 ? '+' : ''}${lift.toFixed(1)}%`}
    >
      <View style={{ padding: 12, gap: 8 }}>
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
      </View>
    </CardShell>
  )
}

function MobileSLACalculator({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'sla-calculator' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const presets = [99, 99.5, 99.9, 99.95, 99.99]
  const [target, setTarget] = useState(node.target)
  const err = Math.max(0, (100 - target) / 100)
  return (
    <CardShell title={node.title ?? uiText('SLA downtime budget')} meta={`${target}%`}>
      <View style={{ padding: 12, gap: 8 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {presets.map((p) => (
            <Pressable
              key={p}
              onPress={() => setTarget(p)}
              style={{
                borderRadius: 999,
                borderWidth: 0.5,
                borderColor: target === p ? colors.accent : colors.border,
                paddingHorizontal: 8,
                paddingVertical: 3,
              }}
            >
              <Text
                style={{
                  fontFamily: monoFont,
                  fontSize: 11,
                  color: target === p ? colors.accent : colors.text,
                }}
              >
                {p}%
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.muted }}>
          {`${formatDowntime(86400 * err)} / ${formatDowntime(2592000 * err)} / ${formatDowntime(31536000 * err)}`}
        </Text>
      </View>
    </CardShell>
  )
}

function MobileUnitConverter({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'unit-converter' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [val, setVal] = useState(node.value)
  return (
    <CardShell title={node.title ?? uiText('Unit converter')} meta={`${val} ${node.fromUnit}`}>
      <View style={{ padding: 12, gap: 6 }}>
        <StepperRow
          label={node.fromUnit}
          valueText={String(val)}
          onDec={() => setVal((v) => v - 1)}
          onInc={() => setVal((v) => v + 1)}
        />
        {node.options.map((opt, idx) => (
          <Text key={idx} style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>
            {opt.label}: {Number((val * opt.factor).toFixed(4))} {opt.unit}
          </Text>
        ))}
      </View>
    </CardShell>
  )
}

function MobileFilterableList({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'filterable-list' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [query, setQuery] = useState('')
  const filtered = node.items.filter((i) => {
    const q = query.trim().toLowerCase()
    return !q || i.label.toLowerCase().includes(q) || (i.detail ?? '').toLowerCase().includes(q)
  })
  return (
    <CardShell
      title={node.title ?? uiText('Filterable list')}
      meta={`${filtered.length}/${node.items.length}`}
    >
      <View style={{ padding: 10, gap: 6 }}>
        <MdxTextInput
          value={query}
          onChangeText={setQuery}
          placeholder={node.placeholder ?? uiText('Filter items…')}
          placeholderTextColor={colors.muted}
          style={{
            borderRadius: 8,
            borderWidth: 0.5,
            borderColor: colors.border,
            paddingHorizontal: 10,
            paddingVertical: 6,
            fontSize: 12.5,
            color: colors.text,
          }}
        />
        {filtered.map((item, idx) => (
          <View key={idx} style={{ gap: 2 }}>
            <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
              {item.label}
              {item.tag ? ` · ${item.tag}` : ''}
            </Text>
            {item.detail ? (
              <Text style={{ fontSize: 11.5, color: colors.muted }}>{item.detail}</Text>
            ) : null}
          </View>
        ))}
      </View>
    </CardShell>
  )
}

function MobileSortableTable({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'sortable-table' }>
}) {
  const { colors } = useTheme()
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
  return (
    <CardShell title={node.title}>
      <View style={{ padding: 10, gap: 6 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {node.headers.map((h, idx) => (
            <Pressable
              key={idx}
              onPress={() => {
                if (sortCol === idx) setAsc((v) => !v)
                else {
                  setSortCol(idx)
                  setAsc(true)
                }
              }}
              style={{ flex: 1 }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.accent }}>
                {h} {sortCol === idx ? (asc ? '▲' : '▼') : '⇅'}
              </Text>
            </Pressable>
          ))}
        </View>
        {rows.map((r, rIdx) => (
          <View key={rIdx} style={{ flexDirection: 'row', gap: 8 }}>
            {node.headers.map((_, cIdx) => (
              <Text key={cIdx} style={{ flex: 1, fontSize: 12, color: colors.text }}>
                {r[cIdx] ?? '—'}
              </Text>
            ))}
          </View>
        ))}
      </View>
    </CardShell>
  )
}

function MobileSearchableGlossary({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'searchable-glossary' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [q, setQ] = useState('')
  const entries = node.entries.filter(
    (e) =>
      !q.trim() ||
      e.term.toLowerCase().includes(q.toLowerCase()) ||
      e.definition.toLowerCase().includes(q.toLowerCase()),
  )
  return (
    <CardShell title={node.title ?? uiText('Glossary')}>
      <View style={{ padding: 10, gap: 6 }}>
        <MdxTextInput
          value={q}
          onChangeText={setQ}
          placeholder={uiText('Search terms…')}
          placeholderTextColor={colors.muted}
          style={{
            borderRadius: 8,
            borderWidth: 0.5,
            borderColor: colors.border,
            paddingHorizontal: 10,
            paddingVertical: 6,
            fontSize: 12.5,
            color: colors.text,
          }}
        />
        {entries.map((e, idx) => (
          <View key={idx} style={{ gap: 2 }}>
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.text }}>{e.term}</Text>
            <Text style={{ fontSize: 12, color: colors.muted }}>{e.definition}</Text>
          </View>
        ))}
      </View>
    </CardShell>
  )
}

function MobileExpandableJson({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'expandable-json' }>
}) {
  const { colors } = useTheme()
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
    <CardShell title={node.title ?? uiText('JSON')}>
      <View style={{ padding: 10, gap: 6 }}>
        <Pressable onPress={() => setOpen((v) => !v)}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
            {open ? uiText('Collapse') : uiText('Expand')}
          </Text>
        </Pressable>
        <Text selectable style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.text }}>
          {open ? formatted : `${formatted.split('\n')[0]} …`}
        </Text>
      </View>
    </CardShell>
  )
}

function MobileDiffToggle({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'diff-toggle' }> }) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [showAfter, setShowAfter] = useState(true)
  return (
    <CardShell title={node.title ?? uiText('Comparison')}>
      <View style={{ padding: 10, gap: 6 }}>
        <Pressable onPress={() => setShowAfter((v) => !v)}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
            {showAfter ? node.afterLabel : node.beforeLabel}
          </Text>
        </Pressable>
        <Text selectable style={{ fontFamily: monoFont, fontSize: 12, color: colors.text }}>
          {showAfter ? node.after : node.before}
        </Text>
      </View>
    </CardShell>
  )
}

function MobileVariantSwitch({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'variant-switch' }>
  renderChildren: (nodes: readonly MdxUiNode[]) => ReactNode
}) {
  const { colors } = useTheme()
  const [idx, setIdx] = useState(0)
  const active = node.variants[idx] ?? node.variants[0]!
  return (
    <CardShell title={node.title}>
      <View style={{ padding: 10, gap: 8 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {node.variants.map((v, i) => (
            <Pressable
              key={i}
              onPress={() => setIdx(i)}
              style={{
                borderRadius: 999,
                borderWidth: 0.5,
                borderColor: i === idx ? colors.accent : colors.border,
                paddingHorizontal: 10,
                paddingVertical: 4,
              }}
            >
              <Text style={{ fontSize: 12, color: i === idx ? colors.accent : colors.text }}>
                {v.label}
              </Text>
            </Pressable>
          ))}
        </View>
        {renderChildren(active.children)}
      </View>
    </CardShell>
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
    <CardShell title={node.title ?? uiText('Inspector')}>
      <View style={{ padding: 10, gap: 8 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {node.items.map((it, idx) => (
            <Pressable
              key={idx}
              onPress={() => setActive(active === idx ? null : idx)}
              style={{
                borderRadius: 8,
                borderWidth: 0.5,
                borderColor: active === idx ? toneColor(colors, it.tone) : colors.border,
                paddingHorizontal: 10,
                paddingVertical: 4,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.text }}>{it.label}</Text>
            </Pressable>
          ))}
        </View>
        {active !== null && node.items[active]
          ? renderChildren(node.items[active]!.children)
          : null}
      </View>
    </CardShell>
  )
}

function MobileComparisonSlider({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'comparison-slider' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [pct, setPct] = useState(node.initial)
  return (
    <CardShell title={node.title ?? uiText('Comparison')} meta={`${100 - pct}% / ${pct}%`}>
      <View style={{ padding: 12, gap: 8 }}>
        <StepperRow
          label={node.rightLabel}
          valueText={`${pct}%`}
          onDec={() => setPct((v) => Math.max(0, v - 10))}
          onInc={() => setPct((v) => Math.min(100, v + 10))}
        />
        <Text style={{ fontSize: 12, color: colors.text }}>
          {node.leftLabel}: {node.leftText}
        </Text>
        <Text style={{ fontSize: 12, color: colors.text }}>
          {node.rightLabel}: {node.rightText}
        </Text>
      </View>
    </CardShell>
  )
}

function MobileInteractiveChecklist({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'interactive-checklist' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [checked, setChecked] = useState<boolean[]>(() => node.items.map((i) => i.checked))
  const emit = useMobileSignalEmit(node.signal, node.event)
  const doneCount = checked.filter(Boolean).length
  return (
    <CardShell
      title={node.title ?? uiText('Interactive checklist')}
      meta={`${doneCount}/${checked.length}`}
    >
      {node.items.map((item, idx) => (
        <Pressable
          key={idx}
          onPress={() => {
            const next = checked.map((v, i) => (i === idx ? !v : v))
            setChecked(next)
            emit({ done: next.filter(Boolean).length, total: next.length })
          }}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderTopWidth: idx > 0 ? 0.5 : 0,
            borderTopColor: colors.border,
          }}
        >
          <Text style={{ fontSize: 12.5, color: checked[idx] ? colors.muted : colors.text }}>
            {checked[idx] ? '☑ ' : '☐ '}
            {item.label}
          </Text>
        </Pressable>
      ))}
    </CardShell>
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
  const uiText = useInterfaceText()
  const [step, setStep] = useState(0)
  const stop = node.stops[step] ?? node.stops[0]!
  return (
    <CardShell
      title={node.title ?? uiText('Guided tour')}
      meta={`${step + 1}/${node.stops.length}`}
    >
      <View style={{ padding: 12, gap: 8 }}>
        <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.text }}>{stop.title}</Text>
        {renderChildren(stop.children)}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Pressable disabled={step === 0} onPress={() => setStep((s) => Math.max(0, s - 1))}>
            <Text style={{ fontSize: 12, color: step === 0 ? colors.muted : colors.accent }}>
              {uiText('Previous')}
            </Text>
          </Pressable>
          <Pressable
            disabled={step >= node.stops.length - 1}
            onPress={() => setStep((s) => Math.min(node.stops.length - 1, s + 1))}
          >
            <Text
              style={{
                fontSize: 12,
                color: step >= node.stops.length - 1 ? colors.muted : colors.accent,
              }}
            >
              {uiText('Next')}
            </Text>
          </Pressable>
        </View>
      </View>
    </CardShell>
  )
}

function MobileDecisionWizard({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'decision-wizard' }>
}) {
  const { colors } = useTheme()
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
    <CardShell title={node.title ?? uiText('Decision wizard')}>
      <View style={{ padding: 12, gap: 8 }}>
        {result ? (
          <>
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.success }}>{result}</Text>
            <Pressable
              onPress={() => {
                setIdx(0)
                setResult(null)
              }}
            >
              <Text style={{ fontSize: 12, color: colors.accent }}>{uiText('Reset')}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={{ fontSize: 13, color: colors.text }}>{cur.prompt}</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable onPress={() => answer(true)}>
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.success }}>
                  {cur.yesLabel}
                </Text>
              </Pressable>
              <Pressable onPress={() => answer(false)}>
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.muted }}>
                  {cur.noLabel}
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </View>
    </CardShell>
  )
}

function MobileQuizCard({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'quiz-card' }> }) {
  const { colors } = useTheme()
  const [picked, setPicked] = useState<number | null>(null)
  return (
    <CardShell title={node.question}>
      <View style={{ padding: 10, gap: 6 }}>
        {node.options.map((opt, idx) => (
          <Pressable
            key={idx}
            onPress={() => setPicked(idx)}
            style={{
              borderRadius: 8,
              borderWidth: 0.5,
              borderColor:
                picked === null
                  ? colors.border
                  : idx === node.answerIndex
                    ? colors.success
                    : picked === idx
                      ? colors.error
                      : colors.border,
              padding: 8,
            }}
          >
            <Text style={{ fontSize: 12.5, color: colors.text }}>{opt}</Text>
          </Pressable>
        ))}
        {picked !== null && node.explanation ? (
          <Text style={{ fontSize: 12, color: colors.muted }}>{node.explanation}</Text>
        ) : null}
      </View>
    </CardShell>
  )
}

function MobileSpoiler({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'spoiler' }>
  renderChildren: (nodes: readonly MdxUiNode[]) => ReactNode
}) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  return (
    <CardShell title={node.label}>
      <View style={{ padding: 12, gap: 6 }}>
        <Pressable onPress={() => setOpen((v) => !v)}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
            {open ? node.hideLabel : node.revealLabel}
          </Text>
        </Pressable>
        {open ? renderChildren(node.children) : null}
      </View>
    </CardShell>
  )
}

function MobileFlashcard({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'flashcard' }> }) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [flipped, setFlipped] = useState(false)
  return (
    <Pressable onPress={() => setFlipped((v) => !v)}>
      <CardShell title={flipped ? uiText('Back') : (node.badge ?? uiText('Front'))}>
        <View style={{ padding: 14 }}>
          <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.text }}>
            {flipped ? node.back : node.front}
          </Text>
        </View>
      </CardShell>
    </Pressable>
  )
}

function MobileStateSimulator({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'state-simulator' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [current, setCurrent] = useState(node.initial)
  const st = node.states.find((s) => s.state === current) ?? node.states[0]!
  return (
    <CardShell title={node.title ?? uiText('State simulator')} meta={st.state}>
      <View style={{ padding: 12, gap: 8 }}>
        {st.description ? (
          <Text style={{ fontSize: 12, color: colors.muted }}>{st.description}</Text>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {st.next.map((next) => (
            <Pressable
              key={next}
              onPress={() => setCurrent(next)}
              style={{
                borderRadius: 8,
                borderWidth: 0.5,
                borderColor: colors.accent,
                paddingHorizontal: 10,
                paddingVertical: 4,
              }}
            >
              <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.accent }}>
                → {next}
              </Text>
            </Pressable>
          ))}
          <Pressable onPress={() => setCurrent(node.initial)}>
            <Text style={{ fontSize: 11.5, color: colors.muted }}>{uiText('Reset')}</Text>
          </Pressable>
        </View>
      </View>
    </CardShell>
  )
}

function MobilePlaybookRunner({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'playbook-runner' }>
}) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [done, setDone] = useState<boolean[]>(() => node.steps.map(() => false))
  return (
    <CardShell
      title={node.title ?? uiText('Playbook')}
      meta={`${done.filter(Boolean).length}/${node.steps.length}`}
    >
      {node.steps.map((s, idx) => (
        <Pressable
          key={idx}
          onPress={() => setDone((p) => p.map((v, i) => (i === idx ? !v : v)))}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderTopWidth: idx > 0 ? 0.5 : 0,
            borderTopColor: colors.border,
            gap: 2,
          }}
        >
          <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
            {done[idx] ? '✓ ' : `${idx + 1}. `}
            {s.title}
          </Text>
          {s.command ? (
            <Text style={{ fontFamily: monoFont, fontSize: 11.5, color: colors.accent }}>
              {s.command}
            </Text>
          ) : null}
        </Pressable>
      ))}
    </CardShell>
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
    <CardShell title={node.label}>
      <View style={{ padding: 12 }}>
        <StepperRow
          label={node.label}
          valueText={`${val}${node.unit ?? ''}`}
          onDec={() => update(val - node.step)}
          onInc={() => update(val + node.step)}
        />
      </View>
    </CardShell>
  )
}

function MobileStopwatch({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'stopwatch' }> }) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [running, setRunning] = useState(node.autoStart)
  const [sec, setSec] = useState(0)
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setSec((s) => s + 1), 1000)
    return () => clearInterval(id)
  }, [running])
  return (
    <CardShell title={node.label} meta={formatDuration(sec)}>
      <View style={{ flexDirection: 'row', gap: 12, padding: 12 }}>
        <Pressable onPress={() => setRunning((r) => !r)}>
          <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.accent }}>
            {running ? uiText('Pause') : uiText('Start')}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => {
            setRunning(false)
            setSec(0)
          }}
        >
          <Text style={{ fontSize: 12.5, color: colors.muted }}>{uiText('Reset')}</Text>
        </Pressable>
      </View>
    </CardShell>
  )
}

function MobileCountdown({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'countdown' }> }) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [running, setRunning] = useState(node.autoStart)
  const [left, setLeft] = useState(node.seconds)
  useEffect(() => {
    if (!running || left <= 0) return
    const id = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(id)
  }, [running, left])
  return (
    <CardShell title={node.label} meta={left === 0 ? uiText('Done') : formatDuration(left)}>
      <View style={{ flexDirection: 'row', gap: 12, padding: 12 }}>
        <Pressable disabled={left === 0} onPress={() => setRunning((r) => !r)}>
          <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.accent }}>
            {running ? uiText('Pause') : uiText('Start')}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => {
            setRunning(false)
            setLeft(node.seconds)
          }}
        >
          <Text style={{ fontSize: 12.5, color: colors.muted }}>{uiText('Reset')}</Text>
        </Pressable>
      </View>
    </CardShell>
  )
}

function MobileLiveToggle({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-toggle' }> }) {
  const { colors } = useTheme()
  const [on, setOn] = useState(node.checked)
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <Pressable
      onPress={() => {
        const next = !on
        setOn(next)
        emit({ checked: next })
      }}
    >
      <CardShell title={node.label} meta={on ? node.activeLabel : node.inactiveLabel}>
        {node.description ? (
          <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{node.description}</Text>
          </View>
        ) : null}
      </CardShell>
    </Pressable>
  )
}

function MobileLiveSelect({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-select' }> }) {
  const { colors } = useTheme()
  const [val, setVal] = useState(node.value)
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <CardShell title={node.label} meta={val}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 10 }}>
        {node.options.map((opt) => (
          <Pressable
            key={opt}
            onPress={() => {
              setVal(opt)
              emit({ value: opt })
            }}
            style={{
              borderRadius: 999,
              borderWidth: 0.5,
              borderColor: val === opt ? colors.accent : colors.border,
              paddingHorizontal: 10,
              paddingVertical: 4,
            }}
          >
            <Text style={{ fontSize: 12, color: val === opt ? colors.accent : colors.text }}>
              {opt}
            </Text>
          </Pressable>
        ))}
      </View>
    </CardShell>
  )
}

function MobileLiveRange({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-range' }> }) {
  const [val, setVal] = useState(node.value)
  const emit = useMobileSignalEmit(node.signal, node.event)
  return (
    <CardShell title={node.label} meta={`${val}${node.unit ? ` ${node.unit}` : ''}`}>
      <View style={{ padding: 12 }}>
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
      </View>
    </CardShell>
  )
}

function MobileLiveFeed({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-feed' }> }) {
  const { colors } = useTheme()
  const uiText = useInterfaceText()
  const [paused, setPaused] = useState(false)
  const [frozenEntries, setFrozenEntries] = useState<typeof node.entries | null>(null)
  const visibleEntries = paused && frozenEntries ? frozenEntries : node.entries
  return (
    <CardShell
      title={node.title ?? uiText('Live feed')}
      meta={paused ? uiText('Paused') : uiText('Live')}
    >
      <View style={{ padding: 10, gap: 6 }}>
        <Pressable
          onPress={() => {
            if (!paused) {
              setFrozenEntries([...node.entries])
              setPaused(true)
            } else {
              setFrozenEntries(null)
              setPaused(false)
            }
          }}
        >
          <Text style={{ fontSize: 12, color: colors.accent }}>
            {paused ? uiText('Resume') : uiText('Pause')}
          </Text>
        </Pressable>
        {visibleEntries.slice(0, node.maxItems).map((e, idx) => (
          <Text key={idx} style={{ fontSize: 12, color: colors.text }}>
            {e.time ? `${e.time} · ` : ''}
            {e.label}
            {e.detail ? ` — ${e.detail}` : ''}
          </Text>
        ))}
      </View>
    </CardShell>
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
  const uiText = useInterfaceText()
  const [decision, setDecision] = useState(node.status)
  const emit = useMobileSignalEmit(node.signal, node.approveEvent)
  return (
    <CardShell title={node.title} meta={decision}>
      <View style={{ padding: 12, gap: 8 }}>
        {node.children && node.children.length > 0 ? (
          <View style={{ gap: 6 }}>{renderChildren(node.children)}</View>
        ) : node.summary ? (
          <Text style={{ fontSize: 12, color: colors.muted }}>{node.summary}</Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Pressable
            onPress={() => {
              emit({ decision: 'approved' }, node.approveEvent, () => setDecision('approved'))
            }}
          >
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.success }}>
              {uiText('Approve')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              emit({ decision: 'changes-requested' }, node.rejectEvent, () =>
                setDecision('changes-requested'),
              )
            }}
          >
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.error }}>
              {uiText('Request changes')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              emit({ decision: 'on-hold' }, 'hold', () => setDecision('on-hold'))
            }}
          >
            <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.warning }}>
              {uiText('Hold')}
            </Text>
          </Pressable>
        </View>
      </View>
    </CardShell>
  )
}

function MobileQuickForm({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'quick-form' }> }) {
  const { colors } = useTheme()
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
    <CardShell
      title={node.title ?? uiText('Quick form')}
      meta={submitted ? uiText('Submitted') : undefined}
    >
      <View style={{ padding: 12, gap: 8 }}>
        {node.fields.map((field) => (
          <View key={field.name} style={{ gap: 4 }}>
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted }}>
              {field.label}
            </Text>
            {field.kind === 'toggle' ? (
              <Pressable
                onPress={() =>
                  setValues((v) => ({
                    ...v,
                    [field.name]: v[field.name] === 'true' ? 'false' : 'true',
                  }))
                }
              >
                <Text style={{ fontSize: 12.5, color: colors.accent }}>
                  {values[field.name] === 'true' ? uiText('Enabled') : uiText('Disabled')}
                </Text>
              </Pressable>
            ) : (
              <MdxTextInput
                value={values[field.name] ?? ''}
                onChangeText={(text) => setValues((v) => ({ ...v, [field.name]: text }))}
                placeholder={field.placeholder}
                placeholderTextColor={colors.muted}
                style={{
                  borderRadius: 8,
                  borderWidth: 0.5,
                  borderColor: colors.border,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  fontSize: 12.5,
                  color: colors.text,
                }}
              />
            )}
          </View>
        ))}
        <Pressable
          onPress={() => {
            setSubmitted(true)
            emit(values)
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: '700', color: colors.accent }}>
            {node.submitLabel}
          </Text>
        </Pressable>
      </View>
    </CardShell>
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
