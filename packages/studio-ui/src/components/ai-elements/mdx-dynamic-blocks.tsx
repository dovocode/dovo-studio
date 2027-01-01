import { badgeLabel } from './mdx-badge-label'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { MdxUiDynamicNode, MdxUiNode, MdxUiTone } from '@dovo/protocol'
import { cn } from '../../lib/utils'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { MdxSignalsContext } from './mdx-signals-context'

export type MdxChildrenRenderer = (nodes: readonly MdxUiNode[]) => ReactNode

const toneBadgeClass: Record<MdxUiTone, string> = {
  neutral: 'border-border-hairline bg-surface-l2 text-ink-secondary',
  info: 'border-status-info/25 bg-status-info/10 text-status-info',
  success: 'border-status-success/25 bg-status-success/10 text-status-success',
  warning: 'border-status-warning/25 bg-status-warning/10 text-status-warning',
  danger: 'border-status-danger/25 bg-status-danger/10 text-status-danger',
}

const toneBarClass: Record<MdxUiTone, string> = {
  neutral: 'bg-ink-secondary',
  info: 'bg-status-info',
  success: 'bg-status-success',
  warning: 'bg-status-warning',
  danger: 'bg-status-danger',
}

function useSignalEmit(signal?: string, event?: string) {
  const runtime = useContext(MdxSignalsContext)
  const [status, setStatus] = useState<string | null>(null)
  useEffect(() => {
    if (status !== 'Synced') return
    const timer = window.setTimeout(() => setStatus(null), 1800)
    return () => window.clearTimeout(timer)
  }, [status])
  const [pendingConfirm, setPendingConfirm] = useState<{
    event: string
    payload: unknown
    summary: string
    onConfirmed?: () => void
  } | null>(null)
  const dispatch = (
    payload: unknown,
    ev: string,
    confirmed: boolean,
    onConfirmed?: () => void,
  ): Promise<boolean> => {
    if (!signal || !ev || !runtime?.supported || !runtime.dispatch) return Promise.resolve(false)
    return runtime
      .dispatch({ key: signal, event: ev, payload, confirmed })
      .then((res) => {
        if (res.requiresConfirmation && !confirmed) {
          setPendingConfirm({
            event: ev,
            payload,
            summary: res.summary ?? `Confirm ${ev}`,
            onConfirmed,
          })
          setStatus('Needs confirmation')
          return false
        }
        setPendingConfirm(null)
        if (res.ok) {
          onConfirmed?.()
          setStatus('Synced')
          return true
        }
        setStatus('Sync failed')
        return false
      })
      .catch(() => {
        setStatus('Sync failed')
        return false
      })
  }
  const emit = (payload: unknown, overrideEvent?: string, onConfirmed?: () => void) => {
    const ev = overrideEvent ?? event
    if (!signal || !ev || !runtime?.supported || !runtime.dispatch) return Promise.resolve(false)
    return dispatch(payload, ev, false, onConfirmed)
  }
  const confirmPending = () => {
    if (!pendingConfirm) return
    const current = pendingConfirm
    void dispatch(current.payload, current.event, true, current.onConfirmed)
  }
  const cancelPending = () => {
    setPendingConfirm(null)
    setStatus(null)
  }
  return {
    emit,
    status,
    pendingConfirm,
    confirmPending,
    cancelPending,
    signalBound: Boolean(signal && event && runtime?.supported),
  }
}

function Shell({
  title,
  right,
  children,
}: {
  title?: string
  right?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
      {(title || right) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
          <span className="min-w-0 wrap-anywhere font-semibold text-ink-primary">{title}</span>
          {right && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 wrap-anywhere">{right}</div>
          )}
        </div>
      )}
      {children}
    </section>
  )
}

function formatDuration(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec))
  const m = Math.floor(clamped / 60)
  const s = clamped % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatDowntime(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  if (seconds < 3600) return `${(seconds / 60).toFixed(1)}m`
  if (seconds < 86400) return `${(seconds / 3600).toFixed(2)}h`
  return `${(seconds / 86400).toFixed(2)}d`
}

const SIZE_POINTS: Record<string, number> = { xs: 1, s: 2, m: 4, l: 8, xl: 13 }
const SIZES = ['xs', 's', 'm', 'l', 'xl'] as const

function PollView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'poll' }> }) {
  const [selected, setSelected] = useState<number[]>([])
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const toggle = (idx: number) => {
    const next = node.multi
      ? selected.includes(idx)
        ? selected.filter((i) => i !== idx)
        : [...selected, idx]
      : selected.includes(idx)
        ? []
        : [idx]
    setSelected(next)
    void emit({ selected: next.map((i) => node.options[i]?.label) })
  }
  const counts = node.options.map((o, idx) => o.votes + (selected.includes(idx) ? 1 : 0))
  const total = counts.reduce((a, b) => a + b, 0)
  return (
    <Shell
      title={node.question}
      right={
        <span className="font-mono text-micro text-ink-tertiary">{status ?? `${total} votes`}</span>
      }
    >
      <div className="space-y-1.5 p-3 text-xs">
        {node.options.map((opt, idx) => {
          const picked = selected.includes(idx)
          const pct = total > 0 ? Math.round((counts[idx]! / total) * 100) : 0
          return (
            <button
              key={idx}
              type="button"
              onClick={() => toggle(idx)}
              className={cn(
                'block w-full rounded-lg border p-2.5 text-left transition-colors',
                picked
                  ? 'border-status-info/50 bg-status-info/10'
                  : 'border-border-hairline bg-surface-l2/30 hover:bg-surface-l2/70',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink-primary">
                  {picked ? '● ' : '○ '}
                  {opt.label}
                </span>
                <span className="font-mono text-micro tabular-nums text-ink-secondary">
                  {counts[idx]} ({pct}%)
                </span>
              </div>
              {opt.note && <div className="mt-0.5 text-micro text-ink-tertiary">{opt.note}</div>}
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-l2">
                <div
                  className={cn(
                    'h-full rounded-full',
                    picked ? 'bg-status-info' : 'bg-ink-secondary/40',
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </button>
          )
        })}
      </div>
    </Shell>
  )
}

function RankerView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'ranker' }> }) {
  const uiText = useInterfaceText()

  const [items, setItems] = useState<string[]>(() => [...node.items])
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const move = (idx: number, delta: -1 | 1) => {
    const target = idx + delta
    if (target < 0 || target >= items.length) return
    const next = [...items]
    const tmp = next[idx]!
    next[idx] = next[target]!
    next[target] = tmp
    setItems(next)
    void emit({ order: next })
  }
  return (
    <Shell
      title={node.title ?? uiText('Rank order')}
      right={status ? <span className="text-micro text-status-success">{status}</span> : undefined}
    >
      <div className="divide-y divide-border-hairline text-xs">
        {items.map((item, idx) => (
          <div key={item} className="flex items-center justify-between gap-2 px-3.5 py-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex size-5 items-center justify-center rounded-full border border-border-hairline bg-surface-l2 font-mono text-micro font-semibold text-ink-secondary">
                {idx + 1}
              </span>
              <span className="font-medium text-ink-primary">{item}</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => move(idx, -1)}
                className="rounded border border-border-hairline px-1.5 py-0.5 text-micro text-ink-secondary hover:bg-control-hover disabled:opacity-35"
              >
                ↑
              </button>
              <button
                type="button"
                disabled={idx === items.length - 1}
                onClick={() => move(idx, 1)}
                className="rounded border border-border-hairline px-1.5 py-0.5 text-micro text-ink-secondary hover:bg-control-hover disabled:opacity-35"
              >
                ↓
              </button>
            </div>
          </div>
        ))}
      </div>
    </Shell>
  )
}

function OptionPickerView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'option-picker' }>
}) {
  const uiText = useInterfaceText()

  const [picked, setPicked] = useState<string[]>(() => (node.selected ? [node.selected] : []))
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const toggle = (opt: string) => {
    const next = node.multi
      ? picked.includes(opt)
        ? picked.filter((x) => x !== opt)
        : [...picked, opt]
      : [opt]
    setPicked(next)
    void emit({ selected: node.multi ? next : next[0] })
  }
  return (
    <Shell
      title={node.title ?? uiText('Choose option')}
      right={
        <span className="text-micro text-ink-tertiary">
          {status ?? (picked.length > 0 ? picked.join(', ') : 'None selected')}
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 text-xs">
        {node.options.map((opt, idx) => {
          const active = picked.includes(opt)
          return (
            <button
              key={opt}
              type="button"
              onClick={() => toggle(opt)}
              className={cn(
                'rounded-lg border p-2.5 text-left transition-colors',
                active
                  ? 'border-status-info/50 bg-status-info/10 text-ink-primary'
                  : 'border-border-hairline bg-surface-l2/30 text-ink-secondary hover:bg-surface-l2/70',
              )}
            >
              <div className="font-semibold text-ink-primary">
                {active ? '✓ ' : ''}
                {opt}
              </div>
              {node.descriptions[idx] && (
                <div className="mt-0.5 text-micro text-ink-secondary">{node.descriptions[idx]}</div>
              )}
            </button>
          )
        })}
      </div>
    </Shell>
  )
}

function ProsConsVoterView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'pros-cons-voter' }>
}) {
  const uiText = useInterfaceText()

  const [proW, setProW] = useState<number[]>(() => node.pros.map(() => 1))
  const [conW, setConW] = useState<number[]>(() => node.cons.map(() => 1))
  const cycle = (setter: React.Dispatch<React.SetStateAction<number[]>>, idx: number) =>
    setter((prev) => prev.map((v, i) => (i === idx ? (v + 1) % 4 : v)))
  const proTotal = proW.reduce((a, b) => a + b, 0)
  const conTotal = conW.reduce((a, b) => a + b, 0)
  const sum = proTotal + conTotal || 1
  const proPct = Math.round((proTotal / sum) * 100)
  return (
    <Shell
      title={node.title ?? uiText('Weighted pros & cons')}
      right={
        <span className="font-mono text-micro text-ink-secondary">
          +{proTotal} / -{conTotal}
        </span>
      }
    >
      <div className="space-y-3 p-3 text-xs">
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-status-danger/30">
          <div className="h-full bg-status-success" style={{ width: `${proPct}%` }} />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="font-semibold text-status-success">Pros</div>
            {node.pros.map((text, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => cycle(setProW, idx)}
                className="flex w-full items-center justify-between gap-2 rounded-md border border-border-hairline bg-surface-l2/40 px-2.5 py-1.5 text-left hover:bg-surface-l2"
              >
                <span className="text-ink-primary">{text}</span>
                <span className="font-mono text-micro font-semibold text-status-success">
                  ×{proW[idx]}
                </span>
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold text-status-danger">Cons</div>
            {node.cons.map((text, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => cycle(setConW, idx)}
                className="flex w-full items-center justify-between gap-2 rounded-md border border-border-hairline bg-surface-l2/40 px-2.5 py-1.5 text-left hover:bg-surface-l2"
              >
                <span className="text-ink-primary">{text}</span>
                <span className="font-mono text-micro font-semibold text-status-danger">
                  ×{conW[idx]}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Shell>
  )
}

function ConfidenceSliderView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'confidence-slider' }>
}) {
  const [val, setVal] = useState(node.value)
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const tone: MdxUiTone = val >= 70 ? 'success' : val >= 40 ? 'warning' : 'danger'
  const band = val >= 70 ? node.highLabel : val >= 40 ? node.midLabel : node.lowLabel
  return (
    <Shell
      title={node.label}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px font-mono text-micro font-semibold',
            toneBadgeClass[tone],
          )}
        >
          {val}% · {band}
          {status ? ` (${status})` : ''}
        </span>
      }
    >
      <div className="space-y-2 p-3.5 text-xs">
        <input
          type="range"
          min={0}
          max={100}
          value={val}
          aria-label={node.label}
          onChange={(e) => {
            const next = Number(e.target.value)
            setVal(next)
            void emit({ value: next })
          }}
          className="w-full accent-primary"
        />
        <div className="flex justify-between text-micro text-ink-tertiary">
          <span>{node.lowLabel}</span>
          <span>{node.midLabel}</span>
          <span>{node.highLabel}</span>
        </div>
      </div>
    </Shell>
  )
}

function ImpactEstimatorView({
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
    <Shell
      title={node.title ?? uiText('RICE impact estimator')}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px font-mono text-micro font-semibold',
            toneBadgeClass.info,
          )}
        >
          Score {score}
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-3 p-3.5 text-xs sm:grid-cols-4">
        <label className="space-y-1">
          <div className="text-micro text-ink-tertiary">Reach: {reach}</div>
          <input
            type="range"
            min={50}
            max={Math.max(5000, node.reach * 2)}
            step={50}
            value={reach}
            onChange={(e) => setReach(Number(e.target.value))}
            className="w-full"
          />
        </label>
        <label className="space-y-1">
          <div className="text-micro text-ink-tertiary">Impact: {impact}×</div>
          <input
            type="range"
            min={0.25}
            max={3}
            step={0.25}
            value={impact}
            onChange={(e) => setImpact(Number(e.target.value))}
            className="w-full"
          />
        </label>
        <label className="space-y-1">
          <div className="text-micro text-ink-tertiary">Confidence: {confidence}%</div>
          <input
            type="range"
            min={10}
            max={100}
            step={10}
            value={confidence}
            onChange={(e) => setConfidence(Number(e.target.value))}
            className="w-full"
          />
        </label>
        <label className="space-y-1">
          <div className="text-micro text-ink-tertiary">Effort: {effort}w</div>
          <input
            type="range"
            min={0.5}
            max={12}
            step={0.5}
            value={effort}
            onChange={(e) => setEffort(Number(e.target.value))}
            className="w-full"
          />
        </label>
      </div>
    </Shell>
  )
}

function ScopeToggleView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'scope-toggle' }> }) {
  const uiText = useInterfaceText()

  const [included, setIncluded] = useState<string[]>(() => [...node.defaultIncluded])
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const toggle = (item: string) => {
    const next = included.includes(item) ? included.filter((x) => x !== item) : [...included, item]
    setIncluded(next)
    void emit({ included: next })
  }
  return (
    <Shell
      title={node.title ?? uiText('Interactive scope')}
      right={
        <span className="font-mono text-micro text-ink-secondary">
          {included.length}/{node.items.length} in v1{status ? ` · ${status}` : ''}
        </span>
      }
    >
      <div className="flex flex-wrap gap-1.5 p-3 text-xs">
        {node.items.map((item) => {
          const on = included.includes(item)
          return (
            <button
              key={item}
              type="button"
              onClick={() => toggle(item)}
              className={cn(
                'rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                on
                  ? toneBadgeClass.success
                  : 'border-border-hairline bg-surface-l2/30 text-ink-tertiary line-through',
              )}
            >
              {on ? '✓ ' : '✕ '}
              {item}
            </button>
          )
        })}
      </div>
    </Shell>
  )
}

function EffortSizerView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'effort-sizer' }> }) {
  const uiText = useInterfaceText()

  const [sizes, setSizes] = useState<string[]>(() =>
    node.tasks.map((_, i) => (node.defaultSizes[i] ?? 'm').toLowerCase()),
  )
  const totalPoints = sizes.reduce((sum, s) => sum + (SIZE_POINTS[s] ?? 4), 0)
  return (
    <Shell
      title={node.title ?? uiText('Effort sizer')}
      right={
        <span className="font-mono text-micro font-semibold text-ink-primary">
          {totalPoints} pts
        </span>
      }
    >
      <div className="divide-y divide-border-hairline text-xs">
        {node.tasks.map((task, idx) => (
          <div key={idx} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <span className="min-w-0 wrap-anywhere font-medium text-ink-primary">{task}</span>
            <div className="flex items-center gap-1">
              {SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  aria-pressed={sizes[idx] === sz}
                  onClick={() => setSizes((prev) => prev.map((v, i) => (i === idx ? sz : v)))}
                  className={cn(
                    'rounded border hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring px-1.5 py-0.5 font-mono text-micro uppercase',
                    sizes[idx] === sz
                      ? toneBadgeClass.info
                      : 'border-border-hairline bg-surface-l2/40 text-ink-tertiary',
                  )}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Shell>
  )
}

function RiskSliderView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'risk-slider' }> }) {
  const [val, setVal] = useState(node.value)
  const band = val <= node.safeMax ? 'Safe' : val <= node.warnMax ? 'Caution' : 'High risk'
  const tone: MdxUiTone =
    val <= node.safeMax ? 'success' : val <= node.warnMax ? 'warning' : 'danger'
  return (
    <Shell
      title={node.label}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px font-mono text-micro font-semibold',
            toneBadgeClass[tone],
          )}
        >
          {val}
          {node.unit ?? ''} · {band}
        </span>
      }
    >
      <div className="space-y-1.5 p-3.5 text-xs">
        <input
          type="range"
          min={node.min}
          max={node.max}
          step={node.step}
          value={val}
          aria-label={node.label}
          onChange={(e) => setVal(Number(e.target.value))}
          className="w-full"
        />
        <div className="flex justify-between font-mono text-micro text-ink-tertiary">
          <span>
            {node.min}
            {node.unit ?? ''}
          </span>
          <span>
            Safe ≤ {node.safeMax}
            {node.unit ?? ''} · Warn ≤ {node.warnMax}
            {node.unit ?? ''}
          </span>
          <span>
            {node.max}
            {node.unit ?? ''}
          </span>
        </div>
      </div>
    </Shell>
  )
}

function BudgetAllocatorView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'budget-allocator' }>
}) {
  const uiText = useInterfaceText()

  const [vals, setVals] = useState<number[]>(() => [...node.values])
  const allocated = vals.reduce((a, b) => a + b, 0)
  const remaining = node.total - allocated
  return (
    <Shell
      title={node.title ?? uiText('Budget allocator')}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px font-mono text-micro font-semibold',
            remaining < 0
              ? toneBadgeClass.danger
              : remaining === 0
                ? toneBadgeClass.success
                : toneBadgeClass.info,
          )}
        >
          {allocated}/{node.total}
          {node.unit} ({remaining >= 0 ? `${remaining} left` : `${-remaining} over`})
        </span>
      }
    >
      <div className="space-y-2.5 p-3.5 text-xs">
        {node.categories.map((cat, idx) => (
          <div key={cat} className="space-y-1">
            <div className="flex justify-between">
              <span className="font-medium text-ink-primary">{cat}</span>
              <span className="font-mono text-ink-secondary">
                {vals[idx]}
                {node.unit}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={node.total}
              value={vals[idx]}
              aria-label={cat}
              onChange={(e) =>
                setVals((prev) => prev.map((v, i) => (i === idx ? Number(e.target.value) : v)))
              }
              className="w-full"
            />
          </div>
        ))}
      </div>
    </Shell>
  )
}

function WhatIfView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'what-if' }> }) {
  const uiText = useInterfaceText()

  const [val, setVal] = useState(node.baseValue)
  const baseOut = Number((node.baseValue * node.multiplier).toFixed(2))
  const curOut = Number((val * node.multiplier).toFixed(2))
  const delta = Number((curOut - baseOut).toFixed(2))
  return (
    <Shell
      title={node.title ?? uiText('What-if simulator')}
      right={
        <span className="font-mono text-micro text-ink-secondary">
          {node.resultLabel}: <strong className="text-ink-primary">{curOut}</strong>
          {node.resultUnit ? ` ${node.resultUnit}` : ''} ({delta >= 0 ? `+${delta}` : delta})
        </span>
      }
    >
      <div className="space-y-2 p-3.5 text-xs">
        <div className="flex justify-between">
          <span className="font-medium text-ink-primary">{node.label}</span>
          <span className="font-mono text-ink-secondary">
            {val}
            {node.unit ?? ''} (base {node.baseValue}
            {node.unit ?? ''})
          </span>
        </div>
        <input
          type="range"
          min={node.min}
          max={node.max}
          step={node.step}
          value={val}
          aria-label={node.label}
          onChange={(e) => setVal(Number(e.target.value))}
          className="w-full"
        />
      </div>
    </Shell>
  )
}

function CostCalculatorView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'cost-calculator' }>
}) {
  const uiText = useInterfaceText()

  const [qty, setQty] = useState(node.quantity)
  const periodCost = node.fixedCost + qty * node.unitPrice
  const annual = node.period === 'mo' ? periodCost * 12 : periodCost
  return (
    <Shell
      title={node.title ?? uiText('Cost estimator')}
      right={
        <span className="font-mono text-micro font-semibold text-status-success">
          {node.currency}
          {periodCost.toFixed(2)}/{node.period}
        </span>
      }
    >
      <div className="space-y-2 p-3.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-medium text-ink-primary">
            {qty} {node.unitLabel} × {node.currency}
            {node.unitPrice}
            {node.fixedCost > 0 ? ` + ${node.currency}${node.fixedCost} fixed` : ''}
          </span>
          <span className="font-mono text-micro text-ink-tertiary">
            ~{node.currency}
            {annual.toFixed(0)}/yr
          </span>
        </div>
        <input
          type="range"
          min={node.min}
          max={node.max}
          step={node.step}
          value={qty}
          aria-label={node.unitLabel}
          onChange={(e) => setQty(Number(e.target.value))}
          className="w-full"
        />
      </div>
    </Shell>
  )
}

function LatencyBudgetView({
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
  const over = total > node.budgetMs
  return (
    <Shell
      title={node.title ?? uiText('Latency budget')}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px font-mono text-micro font-semibold',
            over ? toneBadgeClass.danger : toneBadgeClass.success,
          )}
        >
          {total}ms / {node.budgetMs}ms
        </span>
      }
    >
      <div className="space-y-2.5 p-3.5 text-xs">
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-l2">
          {node.stages.map((st, idx) => (
            <div
              key={idx}
              className={cn('h-full', toneBarClass[st.tone])}
              style={{
                width: `${Math.min(100, ((msList[idx] ?? 0) / Math.max(1, total, node.budgetMs)) * 100)}%`,
              }}
            />
          ))}
        </div>
        <div className="space-y-1.5">
          {node.stages.map((st, idx) => (
            <div key={idx} className="flex items-center justify-between gap-2">
              <span className="font-medium text-ink-primary">{st.name}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setMsOverrides((p) => ({
                      ...p,
                      [idx]: Math.max(0, (p[idx] ?? st.ms) - 5),
                    }))
                  }
                  className="rounded border border-border-hairline px-1.5 py-0.5 font-mono text-micro"
                >
                  -5
                </button>
                <span className="w-14 text-center font-mono">{msList[idx]}ms</span>
                <button
                  type="button"
                  onClick={() =>
                    setMsOverrides((p) => ({
                      ...p,
                      [idx]: (p[idx] ?? st.ms) + 5,
                    }))
                  }
                  className="rounded border border-border-hairline px-1.5 py-0.5 font-mono text-micro"
                >
                  +5
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Shell>
  )
}

function CapacityPlannerView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'capacity-planner' }>
}) {
  const uiText = useInterfaceText()

  const [rps, setRps] = useState(node.rps)
  const [nodes, setNodes] = useState(node.nodes)
  const capacity = nodes * node.perNodeRps
  const util = Math.round((rps / Math.max(1, capacity)) * 100)
  const recommended = Math.ceil((rps * 1.25) / node.perNodeRps)
  const tone: MdxUiTone = util > 90 ? 'danger' : util > 75 ? 'warning' : 'success'
  return (
    <Shell
      title={node.title ?? uiText('Capacity planner')}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px font-mono text-micro font-semibold',
            toneBadgeClass[tone],
          )}
        >
          {util}% util · rec {recommended} nodes
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-3 p-3.5 text-xs sm:grid-cols-2">
        <label className="space-y-1">
          <div className="font-medium text-ink-primary">
            Load: {rps} {node.unit}
          </div>
          <input
            type="range"
            min={Math.max(10, Math.round(node.rps * 0.2))}
            max={Math.max(node.rps * 4, node.perNodeRps * node.maxNodes)}
            step={10}
            value={rps}
            onChange={(e) => setRps(Number(e.target.value))}
            className="w-full"
          />
        </label>
        <label className="space-y-1">
          <div className="font-medium text-ink-primary">
            Nodes: {nodes} ({capacity} {node.unit})
          </div>
          <input
            type="range"
            min={1}
            max={node.maxNodes}
            value={nodes}
            onChange={(e) => setNodes(Number(e.target.value))}
            className="w-full"
          />
        </label>
      </div>
    </Shell>
  )
}

function RolloutDialView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'rollout-dial' }> }) {
  const uiText = useInterfaceText()

  const [pct, setPct] = useState(node.percent)
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const presets = [0, 1, 5, 10, 25, 50, 100]
  const users = Math.round((node.totalUsers * pct) / 100)
  return (
    <Shell
      title={node.title ?? uiText('Rollout dial')}
      right={
        <span className="font-mono text-micro text-ink-secondary">
          {pct}% ({users.toLocaleString()} users){status ? ` · ${status}` : ''}
        </span>
      }
    >
      <div className="space-y-2.5 p-3.5 text-xs">
        {node.flag && (
          <div className="font-mono text-micro text-ink-tertiary">flag: {node.flag}</div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={pct === p}
              onClick={() => {
                setPct(p)
                void emit({ percent: p })
              }}
              className={cn(
                'rounded-full border px-2.5 py-0.5 font-mono text-micro font-semibold',
                pct === p
                  ? toneBadgeClass.info
                  : 'border-border-hairline bg-surface-l2/40 text-ink-secondary',
              )}
            >
              {p}%
            </button>
          ))}
        </div>
      </div>
    </Shell>
  )
}

function ABTestCalcView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'ab-test-calc' }> }) {
  const [control, setControl] = useState(node.controlRate)
  const [variant, setVariant] = useState(node.variantRate)
  const [visitors, setVisitors] = useState(node.visitors)
  const lift = ((variant - control) / Math.max(0.01, control)) * 100
  const p1 = control / 100
  const p2 = variant / 100
  const se = Math.sqrt((p1 * (1 - p1) + p2 * (1 - p2)) / Math.max(1, visitors / 2))
  const z = se > 0 ? Math.abs(p2 - p1) / se : 0
  const significant = z >= 1.96
  return (
    <Shell
      title={node.title ?? `${node.metric} A/B calculator`}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px font-mono text-micro font-semibold',
            significant ? toneBadgeClass.success : toneBadgeClass.warning,
          )}
        >
          {lift >= 0 ? '+' : ''}
          {lift.toFixed(1)}% · {significant ? 'Likely significant' : 'More sample needed'}
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-2.5 p-3.5 text-xs sm:grid-cols-3">
        <label className="space-y-1">
          <div className="text-ink-secondary">Control: {control.toFixed(1)}%</div>
          <input
            type="range"
            min={1}
            max={80}
            step={0.5}
            value={control}
            onChange={(e) => setControl(Number(e.target.value))}
            className="w-full"
          />
        </label>
        <label className="space-y-1">
          <div className="text-ink-secondary">Variant: {variant.toFixed(1)}%</div>
          <input
            type="range"
            min={1}
            max={80}
            step={0.5}
            value={variant}
            onChange={(e) => setVariant(Number(e.target.value))}
            className="w-full"
          />
        </label>
        <label className="space-y-1">
          <div className="text-ink-secondary">Visitors: {visitors.toLocaleString()}</div>
          <input
            type="range"
            min={200}
            max={50000}
            step={200}
            value={visitors}
            onChange={(e) => setVisitors(Number(e.target.value))}
            className="w-full"
          />
        </label>
      </div>
    </Shell>
  )
}

function SLACalculatorView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'sla-calculator' }>
}) {
  const uiText = useInterfaceText()

  const presets = [99, 99.5, 99.9, 99.95, 99.99]
  const [target, setTarget] = useState(node.target)
  const errFrac = Math.max(0, (100 - target) / 100)
  return (
    <Shell
      title={node.title ?? uiText('SLA downtime budget')}
      right={<span className="font-mono text-micro font-semibold text-ink-primary">{target}%</span>}
    >
      <div className="space-y-3 p-3.5 text-xs">
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setTarget(p)}
              className={cn(
                'rounded-full border px-2.5 py-0.5 font-mono text-micro',
                target === p
                  ? toneBadgeClass.info
                  : 'border-border-hairline bg-surface-l2/40 text-ink-secondary',
              )}
            >
              {p}%
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2 text-center font-mono">
          <div className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2">
            <div className="text-micro text-ink-tertiary">{uiText('Daily')}</div>
            <div className="font-semibold text-ink-primary">{formatDowntime(86400 * errFrac)}</div>
          </div>
          <div className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2">
            <div className="text-micro text-ink-tertiary">Monthly</div>
            <div className="font-semibold text-ink-primary">
              {formatDowntime(2592000 * errFrac)}
            </div>
          </div>
          <div className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2">
            <div className="text-micro text-ink-tertiary">Yearly</div>
            <div className="font-semibold text-ink-primary">
              {formatDowntime(31536000 * errFrac)}
            </div>
          </div>
        </div>
      </div>
    </Shell>
  )
}

function UnitConverterView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'unit-converter' }>
}) {
  const uiText = useInterfaceText()

  const [val, setVal] = useState(node.value)
  return (
    <Shell
      title={node.title ?? uiText('Unit converter')}
      right={
        <div className="flex items-center gap-1">
          <Input
            type="number"
            value={val}
            aria-label={node.fromUnit}
            onChange={(e) => setVal(Number(e.target.value) || 0)}
            className="h-6 w-20 px-1.5 py-0.5 font-mono text-micro"
          />
          <span className="font-mono text-micro text-ink-tertiary">{node.fromUnit}</span>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 text-xs">
        {node.options.map((opt, idx) => (
          <div
            key={idx}
            className="flex items-center justify-between rounded-lg border border-border-hairline bg-surface-l2/40 px-3 py-2"
          >
            <span className="text-ink-secondary">{opt.label}</span>
            <span className="font-mono font-semibold text-ink-primary">
              {Number((val * opt.factor).toFixed(4))} {opt.unit}
            </span>
          </div>
        ))}
      </div>
    </Shell>
  )
}

function FilterableListView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'filterable-list' }>
}) {
  const uiText = useInterfaceText()

  const [query, setQuery] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  const tags = useMemo(
    () => Array.from(new Set(node.items.map((i) => i.tag).filter((t): t is string => Boolean(t)))),
    [node.items],
  )
  const filtered = node.items.filter((item) => {
    if (tag && item.tag !== tag) return false
    if (!query.trim()) return true
    const q = query.toLowerCase()
    return (
      item.label.toLowerCase().includes(q) ||
      (item.detail ?? '').toLowerCase().includes(q) ||
      (item.tag ?? '').toLowerCase().includes(q)
    )
  })
  return (
    <Shell
      title={node.title ?? uiText('Filterable list')}
      right={
        <span className="font-mono text-micro text-ink-tertiary">
          {filtered.length}/{node.items.length}
        </span>
      }
    >
      <div className="space-y-2 border-b border-border-hairline p-3 text-xs">
        <Input
          type="search"
          aria-label={node.placeholder?.trim() || uiText('Filter items…')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={node.placeholder ?? uiText('Filter items…')}
          className="h-7.5 w-full text-xs"
        />
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setTag(null)}
              className={cn(
                'rounded-full border px-2 py-px text-micro',
                tag === null ? toneBadgeClass.info : 'border-border-hairline text-ink-secondary',
              )}
            >
              {uiText('All')}
            </button>
            {tags.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTag(tag === t ? null : t)}
                className={cn(
                  'rounded-full border px-2 py-px text-micro',
                  tag === t ? toneBadgeClass.info : 'border-border-hairline text-ink-secondary',
                )}
              >
                {t}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="divide-y divide-border-hairline text-xs">
        {filtered.map((item, idx) => (
          <div key={idx} className="flex items-start justify-between gap-2 px-3.5 py-2">
            <div>
              <div className="font-medium text-ink-primary">{item.label}</div>
              {item.detail && <div className="text-micro text-ink-secondary">{item.detail}</div>}
            </div>
            {item.tag && (
              <span
                className={cn(
                  'rounded-full border px-2 py-px text-micro font-medium',
                  toneBadgeClass[item.tone],
                )}
              >
                {item.tag}
              </span>
            )}
          </div>
        ))}
      </div>
    </Shell>
  )
}

function SortableTableView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'sortable-table' }>
}) {
  const [sortCol, setSortCol] = useState<number | null>(null)
  const [asc, setAsc] = useState(true)
  const [query, setQuery] = useState('')
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = q
      ? node.rows.filter((r) => r.some((c) => c.toLowerCase().includes(q)))
      : [...node.rows]
    if (sortCol === null) return base
    return [...base].sort((a, b) => {
      const av = a[sortCol] ?? ''
      const bv = b[sortCol] ?? ''
      const an = Number(av)
      const bn = Number(bv)
      const cmp =
        Number.isFinite(an) && Number.isFinite(bn) && av.trim() !== '' && bv.trim() !== ''
          ? an - bn
          : av.localeCompare(bv)
      return asc ? cmp : -cmp
    })
  }, [node.rows, query, sortCol, asc])
  const toggleSort = (col: number) => {
    if (sortCol === col) setAsc((v) => !v)
    else {
      setSortCol(col)
      setAsc(true)
    }
  }
  return (
    <div data-chat-wide-surface="table" className="min-w-0 max-w-full">
      <div data-chat-wide-table-inner className="min-w-0 max-w-full">
        <Shell
          title={node.title}
          right={
            node.searchable ? (
              <Input
                type="search"
                aria-label="Filter table rows"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter…"
                className="h-6 w-32 px-2 py-0.5 text-micro"
              />
            ) : undefined
          }
        >
          <div
            data-mdx-table-scroll
            className="w-full min-w-0 overflow-x-auto overscroll-x-contain"
          >
            <table className="m-0 w-full min-w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border-hairline bg-surface-l2/40 text-left">
                  {node.headers.map((h, idx) => (
                    <th
                      key={idx}
                      className="whitespace-nowrap px-3 py-2 font-semibold text-ink-secondary"
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(idx)}
                        className="inline-flex items-center gap-1 hover:text-ink-primary"
                      >
                        <span>{h}</span>
                        <span className="text-micro opacity-70">
                          {sortCol === idx ? (asc ? '▲' : '▼') : '⇅'}
                        </span>
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {node.headers.map((_, cIdx) => (
                      <td
                        key={cIdx}
                        data-mdx-col={node.headers.length >= 3 ? 'medium' : undefined}
                        className="px-3 py-2 align-top text-ink-primary"
                      >
                        {row[cIdx] ?? '-'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Shell>
      </div>
    </div>
  )
}

function SearchableGlossaryView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'searchable-glossary' }>
}) {
  const uiText = useInterfaceText()

  const [q, setQ] = useState('')
  const list = node.entries.filter((e) => {
    const s = q.trim().toLowerCase()
    if (!s) return true
    return (
      e.term.toLowerCase().includes(s) ||
      e.definition.toLowerCase().includes(s) ||
      (e.tag ?? '').toLowerCase().includes(s)
    )
  })
  return (
    <Shell
      title={node.title ?? uiText('Glossary')}
      right={
        <Input
          type="search"
          aria-label={uiText('Search terms…')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={uiText('Search terms…')}
          className="h-6 w-36 px-2 py-0.5 text-micro"
        />
      }
    >
      <div className="divide-y divide-border-hairline text-xs">
        {list.map((entry, idx) => (
          <div key={idx} className="space-y-0.5 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <strong className="text-ink-primary">{entry.term}</strong>
              {entry.tag && (
                <span className="rounded bg-surface-l2 px-1.5 py-px text-micro text-ink-tertiary">
                  {entry.tag}
                </span>
              )}
            </div>
            <div className="text-ink-secondary">{entry.definition}</div>
          </div>
        ))}
      </div>
    </Shell>
  )
}

function ExpandableJsonView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'expandable-json' }>
}) {
  const uiText = useInterfaceText()

  const [expanded, setExpanded] = useState(!node.collapsed)
  const formatted = useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(node.raw), null, 2)
    } catch {
      return node.raw
    }
  }, [node.raw])
  return (
    <Shell
      title={node.title ?? uiText('JSON')}
      right={
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="rounded border border-border-hairline bg-surface-l1 px-2 py-0.5 text-micro text-ink-secondary hover:text-ink-primary"
        >
          {expanded ? uiText('Collapse') : uiText('Expand')}
        </button>
      }
    >
      <pre className="m-0 overflow-x-auto bg-surface-l2/40 p-3 font-mono text-xs text-ink-primary">
        <code>{expanded ? formatted : formatted.split('\n')[0] + ' …'}</code>
      </pre>
    </Shell>
  )
}

function DiffToggleView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'diff-toggle' }> }) {
  const uiText = useInterfaceText()

  const [mode, setMode] = useState<'split' | 'before' | 'after'>('split')
  return (
    <Shell
      title={node.title ?? uiText('Comparison')}
      right={
        <div className="flex items-center gap-1">
          {(['split', 'before', 'after'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn(
                'rounded border px-2 py-0.5 text-micro capitalize',
                mode === m ? toneBadgeClass.info : 'border-border-hairline text-ink-secondary',
              )}
            >
              {m === 'before' ? node.beforeLabel : m === 'after' ? node.afterLabel : 'Split'}
            </button>
          ))}
        </div>
      }
    >
      <div
        className={cn(
          'grid gap-2 p-3 text-xs',
          mode === 'split' ? 'sm:grid-cols-2' : 'grid-cols-1',
        )}
      >
        {(mode === 'split' || mode === 'before') && (
          <pre className="m-0 overflow-x-auto rounded-lg border border-status-warning/30 bg-status-warning/5 p-2.5 font-mono text-xs text-ink-primary">
            {node.before}
          </pre>
        )}
        {(mode === 'split' || mode === 'after') && (
          <pre className="m-0 overflow-x-auto rounded-lg border border-status-success/30 bg-status-success/5 p-2.5 font-mono text-xs text-ink-primary">
            {node.after}
          </pre>
        )}
      </div>
    </Shell>
  )
}

function VariantSwitchView({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'variant-switch' }>
  renderChildren: MdxChildrenRenderer
}) {
  const [idx, setIdx] = useState(0)
  const active = node.variants[idx] ?? node.variants[0]!
  return (
    <Shell
      title={node.title}
      right={
        <div className="flex flex-wrap gap-1">
          {node.variants.map((v, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setIdx(i)}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-micro font-medium',
                i === idx ? toneBadgeClass.info : 'border-border-hairline text-ink-secondary',
              )}
            >
              {v.label}
              {v.badge ? ` · ${v.badge}` : ''}
            </button>
          ))}
        </div>
      }
    >
      <div className="space-y-2 p-3.5 text-xs text-ink-primary">
        {renderChildren(active.children)}
      </div>
    </Shell>
  )
}

function InspectDrawerView({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'inspect-drawer' }>
  renderChildren: MdxChildrenRenderer
}) {
  const uiText = useInterfaceText()

  const [active, setActive] = useState<number | null>(0)
  return (
    <Shell title={node.title ?? uiText('Inspector')}>
      <div className="space-y-2.5 p-3 text-xs">
        <div className="flex flex-wrap gap-1.5">
          {node.items.map((item, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setActive(active === idx ? null : idx)}
              className={cn(
                'rounded-lg border px-2.5 py-1 font-medium',
                active === idx
                  ? toneBadgeClass[item.tone]
                  : 'border-border-hairline bg-surface-l2/40 text-ink-secondary',
              )}
            >
              {item.label}
              {item.badge ? ` (${item.badge})` : ''}
            </button>
          ))}
        </div>
        {active !== null && node.items[active] && (
          <div className="rounded-lg border border-border-hairline bg-surface-l2/40 p-3 text-ink-primary">
            {renderChildren(node.items[active]!.children)}
          </div>
        )}
      </div>
    </Shell>
  )
}

function ComparisonSliderView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'comparison-slider' }>
}) {
  const uiText = useInterfaceText()

  const [pct, setPct] = useState(node.initial)
  return (
    <Shell
      title={node.title ?? uiText('Comparison')}
      right={
        <span className="font-mono text-micro text-ink-secondary">
          {100 - pct}% / {pct}%
        </span>
      }
    >
      <div className="space-y-2.5 p-3.5 text-xs">
        <input
          type="range"
          min={0}
          max={100}
          value={pct}
          aria-label={node.title ?? 'Comparison slider'}
          onChange={(e) => setPct(Number(e.target.value))}
          className="w-full"
        />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div
            className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2.5"
            style={{ opacity: Math.max(0.35, (100 - pct) / 100) }}
          >
            <div className="font-semibold text-ink-primary">{node.leftLabel}</div>
            <div className="mt-0.5 text-ink-secondary">{node.leftText}</div>
          </div>
          <div
            className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2.5"
            style={{ opacity: Math.max(0.35, pct / 100) }}
          >
            <div className="font-semibold text-ink-primary">{node.rightLabel}</div>
            <div className="mt-0.5 text-ink-secondary">{node.rightText}</div>
          </div>
        </div>
      </div>
    </Shell>
  )
}

function InteractiveChecklistView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'interactive-checklist' }>
}) {
  const uiText = useInterfaceText()

  const [checked, setChecked] = useState<boolean[]>(() => node.items.map((i) => i.checked))
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const doneCount = checked.filter(Boolean).length
  const pct = Math.round((doneCount / Math.max(1, checked.length)) * 100)
  const toggle = (idx: number) => {
    const next = checked.map((v, i) => (i === idx ? !v : v))
    setChecked(next)
    void emit({ done: next.filter(Boolean).length, total: next.length })
  }
  return (
    <Shell
      title={node.title ?? uiText('Interactive checklist')}
      right={
        <span className="font-mono text-micro text-ink-secondary">
          {doneCount}/{checked.length} ({pct}%){status ? ` · ${status}` : ''}
        </span>
      }
    >
      <div className="h-1 w-full bg-surface-l2">
        <div
          className="h-full w-full origin-left bg-status-success transition-transform motion-reduce:transition-none"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      <div className="divide-y divide-border-hairline text-xs">
        {node.items.map((item, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => toggle(idx)}
            className="flex w-full items-start gap-2 px-3.5 py-2 text-left hover:bg-surface-l2/40"
          >
            <span className="mt-0.5 font-mono text-xs">{checked[idx] ? '☑' : '☐'}</span>
            <span
              className={cn(checked[idx] ? 'line-through text-ink-tertiary' : 'text-ink-primary')}
            >
              {item.label}
              {item.note && <span className="block text-micro text-ink-tertiary">{item.note}</span>}
            </span>
          </button>
        ))}
      </div>
    </Shell>
  )
}

function GuidedTourView({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'guided-tour' }>
  renderChildren: MdxChildrenRenderer
}) {
  const uiText = useInterfaceText()

  const [step, setStep] = useState(0)
  const stop = node.stops[step] ?? node.stops[0]!
  return (
    <Shell
      title={node.title ?? uiText('Guided tour')}
      right={
        <span className="font-mono text-micro text-ink-tertiary">
          {step + 1} / {node.stops.length}
        </span>
      }
    >
      <div className="space-y-2.5 p-3.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <strong className="text-sm text-ink-primary">{stop.title}</strong>
          {stop.badge && (
            <span className={cn('rounded-full border px-2 py-px text-micro', toneBadgeClass.info)}>
              {stop.badge}
            </span>
          )}
        </div>
        <div className="text-ink-primary">{renderChildren(stop.children)}</div>
        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="rounded border border-border-hairline px-2.5 py-1 text-micro text-ink-secondary disabled:opacity-40"
          >
            Prev
          </button>
          <button
            type="button"
            disabled={step >= node.stops.length - 1}
            onClick={() => setStep((s) => Math.min(node.stops.length - 1, s + 1))}
            className="rounded border border-border-hairline px-2.5 py-1 text-micro text-ink-primary disabled:opacity-40"
          >
            {uiText('Next')}
          </button>
        </div>
      </div>
    </Shell>
  )
}

function DecisionWizardView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'decision-wizard' }>
}) {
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
    <Shell
      title={node.title ?? uiText('Decision wizard')}
      right={
        result ? (
          <button
            type="button"
            onClick={() => {
              setIdx(0)
              setResult(null)
            }}
            className="rounded border border-border-hairline px-2 py-0.5 text-micro text-ink-secondary"
          >
            {uiText('Reset')}
          </button>
        ) : undefined
      }
    >
      <div className="space-y-2.5 p-3.5 text-xs">
        {result ? (
          <div className="rounded-lg border border-status-success/35 bg-status-success/10 p-3 font-medium text-ink-primary">
            Recommendation: {result}
          </div>
        ) : (
          <>
            <div className="font-medium text-ink-primary">{cur.prompt}</div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => answer(true)}
                className={cn('rounded-lg border px-3 py-1 font-medium', toneBadgeClass.success)}
              >
                {cur.yesLabel}
              </button>
              <button
                type="button"
                onClick={() => answer(false)}
                className={cn('rounded-lg border px-3 py-1 font-medium', toneBadgeClass.neutral)}
              >
                {cur.noLabel}
              </button>
            </div>
          </>
        )}
      </div>
    </Shell>
  )
}

function QuizCardView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'quiz-card' }> }) {
  const [picked, setPicked] = useState<number | null>(null)
  return (
    <Shell title={node.question}>
      <div className="space-y-2 p-3.5 text-xs">
        <div className="space-y-1.5">
          {node.options.map((opt, idx) => {
            const isPicked = picked === idx
            const isCorrect = idx === node.answerIndex
            return (
              <button
                key={idx}
                type="button"
                onClick={() => setPicked(idx)}
                className={cn(
                  'block w-full rounded-lg border px-3 py-2 text-left',
                  picked === null
                    ? 'border-border-hairline bg-surface-l2/30 hover:bg-surface-l2'
                    : isCorrect
                      ? toneBadgeClass.success
                      : isPicked
                        ? toneBadgeClass.danger
                        : 'border-border-hairline opacity-60',
                )}
              >
                {opt}
              </button>
            )
          })}
        </div>
        {picked !== null && node.explanation && (
          <div className="rounded-lg border border-border-hairline bg-surface-l2/50 p-2.5 text-ink-secondary">
            {node.explanation}
          </div>
        )}
      </div>
    </Shell>
  )
}

function SpoilerView({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'spoiler' }>
  renderChildren: MdxChildrenRenderer
}) {
  const [open, setOpen] = useState(false)
  return (
    <Shell
      title={node.label}
      right={
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="rounded border border-border-hairline bg-surface-l1 px-2 py-0.5 text-micro font-medium text-ink-primary"
        >
          {open ? node.hideLabel : node.revealLabel}
        </button>
      }
    >
      {open ? (
        <div className="space-y-1.5 p-3.5 text-xs text-ink-primary">
          {renderChildren(node.children)}
        </div>
      ) : (
        <div className="p-3 text-xs italic text-ink-tertiary">
          Click “{node.revealLabel}” to show.
        </div>
      )}
    </Shell>
  )
}

function FlashcardView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'flashcard' }> }) {
  const uiText = useInterfaceText()

  const [flipped, setFlipped] = useState(false)
  return (
    <button
      type="button"
      onClick={() => setFlipped((v) => !v)}
      className="block w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l1 text-left transition-colors hover:bg-surface-l2/40"
    >
      <div className="flex items-center justify-between border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
        <span
          className={cn(
            'rounded-full border px-2 py-px text-micro font-semibold',
            toneBadgeClass[node.tone],
          )}
        >
          {flipped ? uiText('Back') : (node.badge ?? uiText('Front'))}
        </span>
        <span className="text-micro text-ink-tertiary">Click to flip</span>
      </div>
      <div className="p-4 text-sm font-medium text-ink-primary">
        {flipped ? node.back : node.front}
      </div>
    </button>
  )
}

function StateSimulatorView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'state-simulator' }>
}) {
  const uiText = useInterfaceText()

  const [current, setCurrent] = useState(node.initial)
  const [history, setHistory] = useState<string[]>([node.initial])
  const st = node.states.find((s) => s.state === current) ?? node.states[0]!
  const go = (next: string) => {
    setCurrent(next)
    setHistory((h) => [...h, next])
  }
  return (
    <Shell
      title={node.title ?? uiText('State simulator')}
      right={
        <button
          type="button"
          onClick={() => {
            setCurrent(node.initial)
            setHistory([node.initial])
          }}
          className="rounded border border-border-hairline px-2 py-0.5 text-micro text-ink-secondary"
        >
          {uiText('Reset')}
        </button>
      }
    >
      <div className="space-y-2.5 p-3.5 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'rounded-full border px-2.5 py-0.5 font-mono font-semibold',
              toneBadgeClass[st.tone],
            )}
          >
            {st.state}
          </span>
          {st.description && <span className="text-ink-secondary">{st.description}</span>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {st.next.length === 0 ? (
            <span className="italic text-ink-tertiary">Terminal state</span>
          ) : (
            st.next.map((next) => (
              <button
                key={next}
                type="button"
                onClick={() => go(next)}
                className="rounded-lg border border-border-hairline bg-surface-l2/60 px-2.5 py-1 font-mono text-micro text-ink-primary hover:bg-control-hover"
              >
                → {next}
              </button>
            ))
          )}
        </div>
        <div className="font-mono text-micro text-ink-tertiary">Path: {history.join(' → ')}</div>
      </div>
    </Shell>
  )
}

function PlaybookRunnerView({
  node,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'playbook-runner' }>
}) {
  const uiText = useInterfaceText()

  const [states, setStates] = useState<Array<'todo' | 'done' | 'skip'>>(() =>
    node.steps.map(() => 'todo'),
  )
  const doneCount = states.filter((s) => s === 'done').length
  return (
    <Shell
      title={node.title ?? uiText('Playbook')}
      right={
        <span className="font-mono text-micro text-ink-secondary">
          {doneCount}/{node.steps.length} done
        </span>
      }
    >
      <div className="divide-y divide-border-hairline text-xs">
        {node.steps.map((step, idx) => (
          <div key={idx} className="space-y-1.5 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 wrap-anywhere font-semibold text-ink-primary">
                {idx + 1}. {step.title}
              </span>
              <div className="flex gap-1">
                {(['todo', 'done', 'skip'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={states[idx] === s}
                    onClick={() => setStates((p) => p.map((v, i) => (i === idx ? s : v)))}
                    className={cn(
                      'rounded border hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring px-2 py-0.5 text-micro',
                      states[idx] === s
                        ? s === 'done'
                          ? toneBadgeClass.success
                          : s === 'skip'
                            ? toneBadgeClass.warning
                            : toneBadgeClass.info
                        : 'border-border-hairline text-ink-tertiary',
                    )}
                  >
                    {s === 'todo' ? 'To do' : badgeLabel(s)}
                  </button>
                ))}
              </div>
            </div>
            {step.command && (
              <pre className="m-0 overflow-x-auto rounded bg-surface-l2/60 px-2.5 py-1 font-mono text-micro text-ink-primary">
                {step.command}
              </pre>
            )}
            {(step.check || step.note) && (
              <div className="text-micro text-ink-secondary">
                {[step.check ? `Check: ${step.check}` : null, step.note]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
          </div>
        ))}
      </div>
    </Shell>
  )
}

function LiveCounterView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-counter' }> }) {
  const [val, setVal] = useState(node.value)
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const update = (next: number) => {
    const clamped = Math.min(
      node.max ?? Number.POSITIVE_INFINITY,
      Math.max(node.min ?? Number.NEGATIVE_INFINITY, next),
    )
    setVal(clamped)
    void emit({ value: clamped })
  }
  return (
    <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-border-hairline bg-surface-l1 px-3 py-2 text-xs">
      <span className="font-semibold text-ink-primary">{node.label}</span>
      <button
        type="button"
        onClick={() => update(val - node.step)}
        className="rounded border border-border-hairline px-2 py-0.5 font-mono text-ink-primary hover:bg-control-hover"
      >
        −
      </button>
      <span
        className={cn(
          'rounded-full border px-2.5 py-0.5 font-mono font-semibold',
          toneBadgeClass[node.tone],
        )}
      >
        {val}
        {node.unit ?? ''}
      </span>
      <button
        type="button"
        onClick={() => update(val + node.step)}
        className="rounded border border-border-hairline px-2 py-0.5 font-mono text-ink-primary hover:bg-control-hover"
      >
        +
      </button>
      {status && <span className="text-micro text-status-success">{status}</span>}
    </div>
  )
}

function StopwatchView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'stopwatch' }> }) {
  const uiText = useInterfaceText()

  const [running, setRunning] = useState(node.autoStart)
  const [sec, setSec] = useState(0)
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => setSec((s) => s + 1), 1000)
    return () => window.clearInterval(id)
  }, [running])
  return (
    <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-border-hairline bg-surface-l1 px-3 py-2 text-xs">
      <span className="font-semibold text-ink-primary">{node.label}</span>
      <span className="font-mono text-sm font-bold tabular-nums text-ink-primary">
        {formatDuration(sec)}
      </span>
      <button
        type="button"
        onClick={() => setRunning((r) => !r)}
        className={cn(
          'rounded border px-2 py-0.5 font-medium',
          running ? toneBadgeClass.warning : toneBadgeClass.success,
        )}
      >
        {running ? uiText('Pause') : uiText('Start')}
      </button>
      <button
        type="button"
        onClick={() => {
          setRunning(false)
          setSec(0)
        }}
        className="rounded border border-border-hairline px-2 py-0.5 text-ink-secondary"
      >
        {uiText('Reset')}
      </button>
    </div>
  )
}

function CountdownView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'countdown' }> }) {
  const uiText = useInterfaceText()

  const [running, setRunning] = useState(node.autoStart)
  const [left, setLeft] = useState(node.seconds)
  useEffect(() => {
    if (!running || left <= 0) return
    const id = window.setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearInterval(id)
  }, [running, left])
  return (
    <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-border-hairline bg-surface-l1 px-3 py-2 text-xs">
      <span className="font-semibold text-ink-primary">{node.label}</span>
      <span
        className={cn(
          'rounded-full border px-2.5 py-0.5 font-mono font-bold tabular-nums',
          toneBadgeClass[left === 0 ? 'success' : node.tone],
        )}
      >
        {left === 0 ? uiText('Done') : formatDuration(left)}
      </span>
      <button
        type="button"
        onClick={() => setRunning((r) => !r)}
        disabled={left === 0}
        className="rounded border border-border-hairline px-2 py-0.5 text-ink-primary disabled:opacity-40"
      >
        {running ? uiText('Pause') : uiText('Start')}
      </button>
      <button
        type="button"
        onClick={() => {
          setRunning(false)
          setLeft(node.seconds)
        }}
        className="rounded border border-border-hairline px-2 py-0.5 text-ink-secondary"
      >
        {uiText('Reset')}
      </button>
    </div>
  )
}

function LiveToggleView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-toggle' }> }) {
  const [on, setOn] = useState(node.checked)
  const { emit, status } = useSignalEmit(node.signal, node.event)
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-hairline bg-surface-l1 px-3.5 py-2.5 text-xs">
      <div>
        <div className="font-semibold text-ink-primary">{node.label}</div>
        {node.description && (
          <div className="text-micro text-ink-secondary">{node.description}</div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-label={node.label}
        aria-checked={on}
        onClick={() => {
          const next = !on
          setOn(next)
          void emit({ checked: next })
        }}
        className={cn(
          'rounded-full border px-3 py-1 font-semibold',
          on ? toneBadgeClass[node.tone] : toneBadgeClass.neutral,
        )}
      >
        {on ? node.activeLabel : node.inactiveLabel}
        {status ? ` · ${status}` : ''}
      </button>
    </div>
  )
}

function LiveSelectView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-select' }> }) {
  const [val, setVal] = useState(node.value)
  const { emit, status } = useSignalEmit(node.signal, node.event)
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-hairline bg-surface-l1 px-3.5 py-2.5 text-xs">
      <span className="font-semibold text-ink-primary">{node.label}</span>
      <div className="flex flex-wrap items-center gap-1">
        {node.options.map((opt) => (
          <button
            key={opt}
            type="button"
            aria-pressed={val === opt}
            onClick={() => {
              setVal(opt)
              void emit({ value: opt })
            }}
            className={cn(
              'rounded-full border px-2.5 py-0.5 font-medium',
              val === opt ? toneBadgeClass[node.tone] : 'border-border-hairline text-ink-secondary',
            )}
          >
            {opt}
          </button>
        ))}
        {status && <span className="text-micro text-status-success">{status}</span>}
      </div>
    </div>
  )
}

function LiveRangeView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-range' }> }) {
  const [val, setVal] = useState(node.value)
  const { emit, status } = useSignalEmit(node.signal, node.event)
  return (
    <Shell
      title={node.label}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px font-mono text-micro font-semibold',
            toneBadgeClass[node.tone],
          )}
        >
          {val}
          {node.unit ? ` ${node.unit}` : ''}
          {status ? ` · ${status}` : ''}
        </span>
      }
    >
      <div className="p-3.5">
        <input
          type="range"
          min={node.min}
          max={node.max}
          step={node.step}
          value={val}
          aria-label={node.label}
          onChange={(e) => {
            const next = Number(e.target.value)
            setVal(next)
            void emit({ value: next })
          }}
          className="w-full"
        />
      </div>
    </Shell>
  )
}

function LiveFeedView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'live-feed' }> }) {
  const uiText = useInterfaceText()

  const [paused, setPaused] = useState(false)
  const [frozenEntries, setFrozenEntries] = useState<typeof node.entries | null>(null)
  const [toneFilter, setToneFilter] = useState<MdxUiTone | 'all'>('all')
  const sourceEntries = paused && frozenEntries ? frozenEntries : node.entries
  const visible = sourceEntries
    .filter((e) => toneFilter === 'all' || e.tone === toneFilter)
    .slice(0, node.maxItems)
  return (
    <Shell
      title={node.title ?? uiText('Live feed')}
      right={
        <>
          <button
            type="button"
            onClick={() =>
              setToneFilter((t) => (t === 'all' ? 'danger' : t === 'danger' ? 'warning' : 'all'))
            }
            className="rounded border border-border-hairline px-2 py-0.5 text-micro text-ink-secondary"
          >
            Filter: {toneFilter}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!paused) {
                setFrozenEntries([...node.entries])
                setPaused(true)
              } else {
                setFrozenEntries(null)
                setPaused(false)
              }
            }}
            className="rounded border border-border-hairline px-2 py-0.5 text-micro text-ink-secondary"
          >
            {paused ? uiText('Resume') : uiText('Pause')}
          </button>
        </>
      }
    >
      <div className="divide-y divide-border-hairline text-xs">
        {visible.map((e, idx) => (
          <div key={idx} className="flex items-start justify-between gap-2 px-3.5 py-2">
            <div>
              <span className="font-medium text-ink-primary">{e.label}</span>
              {e.detail && <span className="ml-1.5 text-ink-secondary">· {e.detail}</span>}
            </div>
            <div className="flex items-center gap-1.5">
              {e.time && <span className="font-mono text-micro text-ink-tertiary">{e.time}</span>}
              <span className={cn('size-2 rounded-full', toneBarClass[e.tone])} />
            </div>
          </div>
        ))}
      </div>
    </Shell>
  )
}

function ApprovalGateView({
  node,
  renderChildren,
}: {
  node: Extract<MdxUiDynamicNode, { kind: 'approval-gate' }>
  renderChildren: MdxChildrenRenderer
}) {
  const uiText = useInterfaceText()

  const [decision, setDecision] = useState(node.status)
  const { emit, status, pendingConfirm, confirmPending, cancelPending, signalBound } =
    useSignalEmit(node.signal, node.approveEvent)
  const applyDecision = (next: typeof decision, eventName: string | undefined) => {
    if (signalBound && eventName) {
      void emit({ decision: next }, eventName, () => setDecision(next))
    } else {
      setDecision(next)
    }
  }
  const tone: MdxUiTone =
    decision === 'approved'
      ? 'success'
      : decision === 'changes-requested'
        ? 'danger'
        : decision === 'on-hold'
          ? 'warning'
          : 'info'
  return (
    <Shell
      title={node.title}
      right={
        <span
          className={cn(
            'rounded-full border px-2 py-px text-micro font-semibold',
            toneBadgeClass[tone],
          )}
        >
          {badgeLabel(decision)}
          {status ? ` · ${status}` : ''}
        </span>
      }
    >
      <div className="space-y-2.5 p-3.5 text-xs">
        {node.children && node.children.length > 0 ? (
          <div className="space-y-2 text-ink-secondary">{renderChildren(node.children)}</div>
        ) : (
          node.summary && <div className="text-ink-secondary">{node.summary}</div>
        )}
        {pendingConfirm && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-hairline bg-surface-l2/70 px-2.5 py-2">
            <span className="text-ink-primary">{pendingConfirm.summary}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={confirmPending}
                className={cn('rounded border px-2 py-0.5 font-medium', toneBadgeClass.success)}
              >
                {uiText('Confirm')}
              </button>
              <button
                type="button"
                onClick={cancelPending}
                className="rounded border border-border-hairline px-2 py-0.5 text-ink-secondary"
              >
                {uiText('Cancel')}
              </button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => applyDecision('approved', node.approveEvent)}
            className={cn('rounded-lg border px-2.5 py-1 font-medium', toneBadgeClass.success)}
          >
            {uiText('Approve')}
          </button>
          <button
            type="button"
            onClick={() => applyDecision('changes-requested', node.rejectEvent)}
            className={cn('rounded-lg border px-2.5 py-1 font-medium', toneBadgeClass.danger)}
          >
            {uiText('Request changes')}
          </button>
          <button
            type="button"
            onClick={() => applyDecision('on-hold', 'hold')}
            className={cn('rounded-lg border px-2.5 py-1 font-medium', toneBadgeClass.warning)}
          >
            {uiText('Hold')}
          </button>
        </div>
      </div>
    </Shell>
  )
}

function QuickFormView({ node }: { node: Extract<MdxUiDynamicNode, { kind: 'quick-form' }> }) {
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
  const { emit, status } = useSignalEmit(node.signal, node.event)
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    void emit(values)
  }
  return (
    <Shell
      title={node.title ?? uiText('Quick form')}
      right={
        submitted ? (
          <span className="text-micro font-medium text-status-success">
            {status ?? uiText('Submitted')}
          </span>
        ) : undefined
      }
    >
      <form onSubmit={handleSubmit} className="space-y-2.5 p-3.5 text-xs">
        {node.fields.map((field) =>
          field.kind === 'select' ? (
            <div key={field.name} className="block space-y-1">
              <span className="block font-medium text-ink-secondary">{field.label}</span>
              <Select
                value={values[field.name] || undefined}
                onValueChange={(nextValue) => setValues((v) => ({ ...v, [field.name]: nextValue }))}
              >
                <SelectTrigger className="w-full rounded-lg border border-border-hairline bg-surface-l2/50 px-2.5 py-1.5 text-xs text-ink-primary">
                  <SelectValue placeholder={field.placeholder ?? 'Select…'} />
                </SelectTrigger>
                <SelectContent>
                  {field.options
                    .filter((o) => o.length > 0)
                    .map((o) => (
                      <SelectItem key={o} value={o}>
                        {o}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <label key={field.name} className="block space-y-1">
              <span className="font-medium text-ink-secondary">{field.label}</span>
              {field.kind === 'toggle' ? (
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setValues((v) => ({
                        ...v,
                        [field.name]: v[field.name] === 'true' ? 'false' : 'true',
                      }))
                    }
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 font-medium',
                      values[field.name] === 'true'
                        ? toneBadgeClass.success
                        : toneBadgeClass.neutral,
                    )}
                  >
                    {values[field.name] === 'true' ? uiText('Enabled') : uiText('Disabled')}
                  </button>
                </div>
              ) : (
                <Input
                  type="text"
                  value={values[field.name] ?? ''}
                  placeholder={field.placeholder}
                  onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
                  className="h-8 w-full text-xs"
                />
              )}
            </label>
          ),
        )}
        <button
          type="submit"
          className={cn('rounded-lg border px-3 py-1 font-semibold', toneBadgeClass.info)}
        >
          {node.submitLabel}
        </button>
      </form>
    </Shell>
  )
}

export function MdxDynamicNodeView({
  node,
  renderChildren,
}: {
  node: MdxUiDynamicNode
  renderChildren: MdxChildrenRenderer
}) {
  switch (node.kind) {
    case 'poll':
      return <PollView node={node} />
    case 'ranker':
      return <RankerView node={node} />
    case 'option-picker':
      return <OptionPickerView node={node} />
    case 'pros-cons-voter':
      return <ProsConsVoterView node={node} />
    case 'confidence-slider':
      return <ConfidenceSliderView node={node} />
    case 'impact-estimator':
      return <ImpactEstimatorView node={node} />
    case 'scope-toggle':
      return <ScopeToggleView node={node} />
    case 'effort-sizer':
      return <EffortSizerView node={node} />
    case 'risk-slider':
      return <RiskSliderView node={node} />
    case 'budget-allocator':
      return <BudgetAllocatorView node={node} />
    case 'what-if':
      return <WhatIfView node={node} />
    case 'cost-calculator':
      return <CostCalculatorView node={node} />
    case 'latency-budget':
      return <LatencyBudgetView node={node} />
    case 'capacity-planner':
      return <CapacityPlannerView node={node} />
    case 'rollout-dial':
      return <RolloutDialView node={node} />
    case 'ab-test-calc':
      return <ABTestCalcView node={node} />
    case 'sla-calculator':
      return <SLACalculatorView node={node} />
    case 'unit-converter':
      return <UnitConverterView node={node} />
    case 'filterable-list':
      return <FilterableListView node={node} />
    case 'sortable-table':
      return <SortableTableView node={node} />
    case 'searchable-glossary':
      return <SearchableGlossaryView node={node} />
    case 'expandable-json':
      return <ExpandableJsonView node={node} />
    case 'diff-toggle':
      return <DiffToggleView node={node} />
    case 'variant-switch':
      return <VariantSwitchView node={node} renderChildren={renderChildren} />
    case 'inspect-drawer':
      return <InspectDrawerView node={node} renderChildren={renderChildren} />
    case 'comparison-slider':
      return <ComparisonSliderView node={node} />
    case 'interactive-checklist':
      return <InteractiveChecklistView node={node} />
    case 'guided-tour':
      return <GuidedTourView node={node} renderChildren={renderChildren} />
    case 'decision-wizard':
      return <DecisionWizardView node={node} />
    case 'quiz-card':
      return <QuizCardView node={node} />
    case 'spoiler':
      return <SpoilerView node={node} renderChildren={renderChildren} />
    case 'flashcard':
      return <FlashcardView node={node} />
    case 'state-simulator':
      return <StateSimulatorView node={node} />
    case 'playbook-runner':
      return <PlaybookRunnerView node={node} />
    case 'live-counter':
      return <LiveCounterView node={node} />
    case 'stopwatch':
      return <StopwatchView node={node} />
    case 'countdown':
      return <CountdownView node={node} />
    case 'live-toggle':
      return <LiveToggleView node={node} />
    case 'live-select':
      return <LiveSelectView node={node} />
    case 'live-range':
      return <LiveRangeView node={node} />
    case 'live-feed':
      return <LiveFeedView node={node} />
    case 'approval-gate':
      return <ApprovalGateView node={node} renderChildren={renderChildren} />
    case 'quick-form':
      return <QuickFormView node={node} />
  }
}
