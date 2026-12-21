import { createContext, useContext, useId, useState, type ReactNode } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Code2,
  Copy,
  Eye,
  FileCode2,
  Folder as FolderIcon,
  FolderOpen,
  GitCompareArrows,
  Globe,
  Info,
  MinusCircle,
  ShieldAlert,
  Sparkles,
  Terminal as TerminalIcon,
  XCircle,
} from 'lucide-react'
import type {
  MdxUiBlock,
  MdxUiCalloutVariant,
  MdxUiChecklistStatus,
  MdxUiFileTreeEntry,
  MdxUiFindingNode,
  MdxUiFindingSeverity,
  MdxUiGap,
  MdxUiHttpMethod,
  MdxUiLogLevel,
  MdxUiNode,
  MdxUiStepStatus,
  MdxUiTimelineStatus,
  MdxUiTone,
} from '@dovo/protocol'
import { cn } from '../../lib/utils'
import { FileTypeIcon } from '../../file-tree'

const MdxUiOpenFileContext = createContext<((path: string) => void) | undefined>(undefined)

const toneTextClass: Record<MdxUiTone, string> = {
  neutral: 'text-ink-primary',
  info: 'text-status-info',
  success: 'text-status-success',
  warning: 'text-status-warning',
  danger: 'text-status-danger',
}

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

const calloutBorderClass: Record<MdxUiCalloutVariant, string> = {
  info: 'border-l-status-info',
  note: 'border-l-ink-accent',
  success: 'border-l-status-success',
  warning: 'border-l-status-warning',
  danger: 'border-l-status-danger',
}

const calloutTitleClass: Record<MdxUiCalloutVariant, string> = {
  info: 'text-status-info',
  note: 'text-ink-accent',
  success: 'text-status-success',
  warning: 'text-status-warning',
  danger: 'text-status-danger',
}

const gapClass: Record<MdxUiGap, string> = {
  sm: 'gap-2',
  md: 'gap-3',
  lg: 'gap-4',
}

const gridColsClass: Record<1 | 2 | 3 | 4, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
}

const severityBadgeClass: Record<MdxUiFindingSeverity, string> = {
  critical: 'border-status-danger/40 bg-status-danger/15 text-status-danger',
  high: 'border-status-danger/25 bg-status-danger/10 text-status-danger',
  medium: 'border-status-warning/30 bg-status-warning/10 text-status-warning',
  low: 'border-status-info/25 bg-status-info/10 text-status-info',
  info: 'border-border-hairline bg-surface-l1 text-ink-secondary',
}

const severityBorderClass: Record<MdxUiFindingSeverity, string> = {
  critical: 'border-l-status-danger',
  high: 'border-l-status-danger',
  medium: 'border-l-status-warning',
  low: 'border-l-status-info',
  info: 'border-l-border-strong',
}

const httpMethodClass: Record<MdxUiHttpMethod, string> = {
  GET: 'border-status-info/30 bg-status-info/10 text-status-info',
  POST: 'border-status-success/30 bg-status-success/10 text-status-success',
  PUT: 'border-status-warning/30 bg-status-warning/10 text-status-warning',
  PATCH: 'border-status-warning/30 bg-status-warning/10 text-status-warning',
  DELETE: 'border-status-danger/30 bg-status-danger/10 text-status-danger',
  HEAD: 'border-border-hairline bg-surface-l1 text-ink-secondary',
  OPTIONS: 'border-border-hairline bg-surface-l1 text-ink-secondary',
}

const logLevelClass: Record<MdxUiLogLevel, string> = {
  debug: 'bg-surface-l1 text-ink-tertiary',
  info: 'bg-status-info/10 text-status-info',
  warn: 'bg-status-warning/15 text-status-warning',
  error: 'bg-status-danger/15 text-status-danger',
}

const toneStrokeColor: Record<MdxUiTone, string> = {
  neutral: 'var(--ink-secondary, #71717a)',
  info: 'var(--status-info, #0ea5e9)',
  success: 'var(--status-success, #22c55e)',
  warning: 'var(--status-warning, #f59e0b)',
  danger: 'var(--status-danger, #ef4444)',
}

function MdxFileRefPill({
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
  const onOpenFile = useContext(MdxUiOpenFileContext)
  const loc = line !== undefined ? (endLine ? `:${line}-${endLine}` : `:${line}`) : ''
  const display = label ? `${label} (${path}${loc})` : `${path}${loc}`
  const cls =
    'inline-flex max-w-full items-center gap-1.5 rounded-md border border-border-hairline bg-surface-l1 px-2 py-0.5 font-mono text-[11px] text-ink-primary'
  if (onOpenFile) {
    return (
      <button
        type="button"
        onClick={() => onOpenFile(path)}
        title={`Open ${path}${loc}`}
        className={cn(
          cls,
          'cursor-pointer hover:border-ink-accent/40 hover:bg-control-hover hover:text-ink-accent',
        )}
      >
        <FileTypeIcon path={path} />
        <span className="truncate">{display}</span>
      </button>
    )
  }
  return (
    <span className={cls} title={`${path}${loc}`}>
      <FileTypeIcon path={path} />
      <span className="truncate">{display}</span>
    </span>
  )
}

function MdxFindingView({
  node,
  renderMarkdown,
}: {
  node: MdxUiFindingNode
  renderMarkdown?: (text: string) => ReactNode
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-border-hairline border-l-[3px] bg-surface-l2/75 p-3.5',
        severityBorderClass[node.severity],
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide leading-none',
            severityBadgeClass[node.severity],
          )}
        >
          <ShieldAlert className="size-3" aria-hidden="true" />
          {node.severity}
        </span>
        <span className="text-sm font-semibold text-ink-primary">{node.title}</span>
        {node.rule && (
          <span className="rounded bg-surface-l1 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-tertiary">
            {node.rule}
          </span>
        )}
      </div>
      {node.file && (
        <div className="mt-2">
          <MdxFileRefPill path={node.file} line={node.line} endLine={node.endLine} />
        </div>
      )}
      {node.children.length > 0 && (
        <div className="mt-2 space-y-1.5 text-xs leading-relaxed text-ink-secondary">
          {node.children.map((child, idx) => (
            <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
          ))}
        </div>
      )}
      {node.fix && (
        <div className="mt-2.5 rounded-lg border border-status-success/25 bg-status-success/10 px-2.5 py-1.5 text-xs text-ink-primary">
          <span className="mr-1.5 font-semibold text-status-success">Fix:</span>
          <span className="font-mono text-[11.5px]">{node.fix}</span>
        </div>
      )}
    </div>
  )
}

function MdxHttpNode({ node }: { node: Extract<MdxUiNode, { kind: 'http' }> }) {
  const [tab, setTab] = useState<'response' | 'request'>(node.response ? 'response' : 'request')
  const [copied, setCopied] = useState(false)
  const activePayload = tab === 'request' ? node.request : node.response
  const statusTone =
    node.status === undefined
      ? 'neutral'
      : node.status < 300
        ? 'success'
        : node.status < 400
          ? 'info'
          : node.status < 500
            ? 'warning'
            : 'danger'

  return (
    <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70">
      <div className="flex flex-wrap items-center gap-2 border-b border-border-hairline bg-surface-l1/75 px-3.5 py-2">
        <Globe className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
        <span
          className={cn(
            'rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-bold leading-none',
            httpMethodClass[node.method],
          )}
        >
          {node.method}
        </span>
        <code className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-ink-primary">
          {node.path}
        </code>
        {node.status !== undefined && (
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold leading-none tabular-nums',
              toneBadgeClass[statusTone],
            )}
          >
            {node.status}
          </span>
        )}
        {node.duration && (
          <span className="font-mono text-[11px] text-ink-tertiary tabular-nums">
            {node.duration}
          </span>
        )}
      </div>
      {(node.request || node.response) && (
        <div>
          <div className="flex items-center justify-between border-b border-border-hairline/70 px-3 py-1.5">
            <div className="flex items-center gap-1" role="tablist">
              {node.request && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'request'}
                  onClick={() => setTab('request')}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-[11px] font-medium',
                    tab === 'request'
                      ? 'bg-surface-l3 text-ink-primary ring-1 ring-border-hairline'
                      : 'text-ink-secondary hover:text-ink-primary',
                  )}
                >
                  Request
                </button>
              )}
              {node.response && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'response'}
                  onClick={() => setTab('response')}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-[11px] font-medium',
                    tab === 'response'
                      ? 'bg-surface-l3 text-ink-primary ring-1 ring-border-hairline'
                      : 'text-ink-secondary hover:text-ink-primary',
                  )}
                >
                  Response
                </button>
              )}
            </div>
            {activePayload && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(activePayload).then(() => {
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1400)
                  })
                }}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
              >
                {copied ? (
                  <Check className="size-3 text-status-success" />
                ) : (
                  <Copy className="size-3" />
                )}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            )}
          </div>
          {activePayload && (
            <pre className="m-0 max-h-64 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed text-ink-primary">
              <code>{activePayload}</code>
            </pre>
          )}
        </div>
      )}
    </section>
  )
}

function MdxCommandNode({ node }: { node: Extract<MdxUiNode, { kind: 'command' }> }) {
  const [active, setActive] = useState(0)
  const [copied, setCopied] = useState(false)
  const current = node.variants[Math.min(active, node.variants.length - 1)]!

  return (
    <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/75">
      {(node.title || node.cwd || node.variants.length > 1) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l1/75 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <TerminalIcon className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
            {node.title && (
              <span className="truncate text-xs font-semibold text-ink-primary">{node.title}</span>
            )}
            {node.cwd && (
              <span className="truncate font-mono text-[11px] text-ink-tertiary">{node.cwd}</span>
            )}
          </div>
          {node.variants.length > 1 && (
            <div className="flex items-center gap-1" role="tablist">
              {node.variants.map((variant, idx) => (
                <button
                  key={`${variant.label ?? idx}-${idx}`}
                  type="button"
                  role="tab"
                  aria-selected={idx === active}
                  onClick={() => setActive(idx)}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-[11px] font-medium',
                    idx === active
                      ? 'bg-surface-l3 text-ink-primary ring-1 ring-border-hairline'
                      : 'text-ink-secondary hover:text-ink-primary',
                  )}
                >
                  {variant.label ?? `Option ${idx + 1}`}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="flex items-center gap-2 px-3.5 py-2.5">
        <span className="select-none font-mono text-xs text-ink-tertiary">$</span>
        <pre className="m-0 min-w-0 flex-1 overflow-x-auto font-mono text-xs text-ink-primary">
          <code>{current.command}</code>
        </pre>
        <button
          type="button"
          aria-label="Copy command"
          onClick={() => {
            void navigator.clipboard?.writeText(current.command).then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1400)
            })
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border-hairline bg-surface-l1 px-2 py-1 text-[11px] font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
        >
          {copied ? <Check className="size-3 text-status-success" /> : <Copy className="size-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
    </section>
  )
}

function ChecklistIcon({ status }: { status: MdxUiChecklistStatus }) {
  switch (status) {
    case 'pass':
      return (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-status-success" aria-hidden="true" />
      )
    case 'fail':
      return <XCircle className="mt-0.5 size-4 shrink-0 text-status-danger" aria-hidden="true" />
    case 'skip':
      return <MinusCircle className="mt-0.5 size-4 shrink-0 text-ink-tertiary" aria-hidden="true" />
    default:
      return <Circle className="mt-0.5 size-4 shrink-0 text-ink-tertiary" aria-hidden="true" />
  }
}

function MdxSparklineNode({ node }: { node: Extract<MdxUiNode, { kind: 'sparkline' }> }) {
  const width = 180
  const height = 44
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
  const stroke = toneStrokeColor[node.tone]
  const latest =
    node.value ?? `${node.values[node.values.length - 1]}${node.unit ? ` ${node.unit}` : ''}`
  const lastPoint = points[points.length - 1]!

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-hairline bg-surface-l2/75 px-3.5 py-2.5">
      <div className="min-w-0">
        {node.label && (
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-tertiary">
            {node.label}
          </div>
        )}
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="text-lg font-semibold tabular-nums text-ink-primary">{latest}</span>
          {node.delta && (
            <span className={cn('text-xs font-medium tabular-nums', toneTextClass[node.tone])}>
              {node.delta}
            </span>
          )}
        </div>
      </div>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="shrink-0 overflow-visible"
        role="img"
        aria-label={node.label ? `${node.label} trend` : 'Sparkline chart'}
      >
        <polygon points={area} fill={stroke} fillOpacity="0.14" />
        <polyline
          points={line}
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={lastPoint.x} cy={lastPoint.y} r="3" fill={stroke} />
      </svg>
    </div>
  )
}

function MdxDonutChartNode({ node }: { node: Extract<MdxUiNode, { kind: 'donut-chart' }> }) {
  const total = node.slices.reduce((sum, s) => sum + s.value, 0) || 1
  const size = 112
  const radius = 40
  const circumference = 2 * Math.PI * radius
  let cumulative = 0

  return (
    <section className="rounded-xl border border-border-hairline bg-surface-l2/75 p-3.5">
      {node.title && (
        <div className="mb-3 text-xs font-semibold text-ink-primary">{node.title}</div>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <div className="relative size-28 shrink-0">
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            className="-rotate-90"
            role="img"
            aria-label={node.title ?? 'Donut chart'}
          >
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="var(--border-hairline, rgba(128,128,128,0.2))"
              strokeWidth="12"
            />
            {node.slices.map((slice, idx) => {
              const frac = slice.value / total
              const dash = frac * circumference
              const offset = -cumulative * circumference
              cumulative += frac
              return (
                <circle
                  key={`${slice.label}-${idx}`}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={toneStrokeColor[slice.tone]}
                  strokeWidth="12"
                  strokeDasharray={`${dash} ${circumference - dash}`}
                  strokeDashoffset={offset}
                />
              )
            })}
          </svg>
          {(node.centerValue || node.centerLabel) && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              {node.centerValue && (
                <span className="text-base font-semibold leading-tight tabular-nums text-ink-primary">
                  {node.centerValue}
                </span>
              )}
              {node.centerLabel && (
                <span className="text-[10px] text-ink-tertiary">{node.centerLabel}</span>
              )}
            </div>
          )}
        </div>
        <ul className="m-0 min-w-[160px] flex-1 list-none space-y-1.5 p-0">
          {node.slices.map((slice, idx) => {
            const pct = Math.round((slice.value / total) * 100)
            return (
              <li
                key={`${slice.label}-${idx}`}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="flex min-w-0 items-center gap-2 text-ink-secondary">
                  <span
                    className={cn('size-2.5 shrink-0 rounded-full', toneBarClass[slice.tone])}
                    aria-hidden="true"
                  />
                  <span className="truncate">{slice.label}</span>
                </span>
                <span className="shrink-0 font-medium tabular-nums text-ink-primary">
                  {slice.value}
                  {node.unit ? ` ${node.unit}` : ''}{' '}
                  <span className="text-ink-tertiary">({pct}%)</span>
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

function CalloutIcon({ variant }: { variant: MdxUiCalloutVariant }) {
  const cls = cn('mt-0.5 size-4 shrink-0', calloutTitleClass[variant])
  switch (variant) {
    case 'success':
      return <CheckCircle2 className={cls} aria-hidden="true" />
    case 'warning':
      return <AlertTriangle className={cls} aria-hidden="true" />
    case 'danger':
      return <AlertCircle className={cls} aria-hidden="true" />
    case 'note':
      return <Sparkles className={cls} aria-hidden="true" />
    default:
      return <Info className={cls} aria-hidden="true" />
  }
}

function StepIcon({ status }: { status: MdxUiStepStatus }) {
  switch (status) {
    case 'done':
      return (
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-status-success/35 bg-status-success/15 text-status-success"
        >
          <Check className="size-3" strokeWidth={2.5} />
        </span>
      )
    case 'error':
      return (
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-status-danger/35 bg-status-danger/15 text-status-danger"
        >
          <AlertCircle className="size-3" strokeWidth={2.5} />
        </span>
      )
    case 'active':
      return (
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-status-info/40 bg-status-info/15 text-status-info"
        >
          <span className="size-2 rounded-full bg-current" />
        </span>
      )
    default:
      return (
        <span
          aria-hidden="true"
          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border-hairline bg-surface-l2 text-ink-tertiary"
        >
          <Circle className="size-2.5" />
        </span>
      )
  }
}

function MdxTabsNode({
  node,
  renderMarkdown,
}: {
  node: Extract<MdxUiNode, { kind: 'tabs' }>
  renderMarkdown?: (text: string) => ReactNode
}) {
  const baseId = useId()
  const [active, setActive] = useState(0)
  const current = node.tabs[active] ?? node.tabs[0]
  if (!current) return null

  return (
    <div className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70">
      <div
        role="tablist"
        className="flex flex-wrap items-center gap-1 border-b border-border-hairline bg-surface-l1/75 px-2 py-1.5"
      >
        {node.tabs.map((tab, index) => {
          const selected = index === active
          return (
            <button
              key={`${tab.label}-${index}`}
              type="button"
              role="tab"
              id={`${baseId}-tab-${index}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${index}`}
              onClick={() => setActive(index)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium motion-safe:transition-colors',
                selected
                  ? 'bg-surface-l3 text-ink-primary shadow-2xs ring-1 ring-border-hairline'
                  : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
              )}
            >
              <span>{tab.label}</span>
              {tab.badge && (
                <span className="rounded-full bg-surface-l2 px-1.5 py-px text-[10px] font-semibold tabular-nums text-ink-tertiary">
                  {tab.badge}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-panel-${active}`}
        aria-labelledby={`${baseId}-tab-${active}`}
        className="space-y-2.5 p-3.5"
      >
        {current.children.map((child, idx) => (
          <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
        ))}
      </div>
    </div>
  )
}

function MdxDetailsNode({
  node,
  renderMarkdown,
}: {
  node: Extract<MdxUiNode, { kind: 'details' }>
  renderMarkdown?: (text: string) => ReactNode
}) {
  const [open, setOpen] = useState(node.open)
  return (
    <div className="rounded-xl border border-border-hairline bg-surface-l2/60">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-ink-primary hover:bg-control-hover/60"
      >
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 text-ink-tertiary motion-safe:transition-transform',
            open && 'rotate-90',
          )}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">{node.summary}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-border-hairline px-3.5 py-3">
          {node.children.map((child, idx) => (
            <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
          ))}
        </div>
      )}
    </div>
  )
}

const timelineDotClass: Record<MdxUiTimelineStatus, string> = {
  done: 'bg-status-success',
  active: 'bg-status-info',
  warning: 'bg-status-warning',
  error: 'bg-status-danger',
  pending: 'bg-ink-tertiary',
}

function MdxCodeCopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
      className="inline-flex h-6 items-center gap-1 rounded-md border border-border-hairline bg-surface-l3 px-2 text-[11px] font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
    >
      {copied ? (
        <Check className="size-3 text-status-success" aria-hidden="true" />
      ) : (
        <Copy className="size-3" aria-hidden="true" />
      )}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  )
}

function MdxFileTreeEntryView({ entry }: { entry: MdxUiFileTreeEntry }) {
  const [open, setOpen] = useState(entry.kind === 'folder' ? entry.open : false)
  if (entry.kind === 'file') {
    return (
      <li className="flex items-center gap-2 py-0.5 font-mono text-xs text-ink-primary">
        <FileCode2 className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
        <span className="truncate">{entry.name}</span>
        {entry.badge && (
          <span
            className={cn(
              'rounded-full border px-1.5 py-px font-sans text-[10px] font-medium leading-none',
              toneBadgeClass[entry.tone],
            )}
          >
            {entry.badge}
          </span>
        )}
      </li>
    )
  }
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-1.5 py-0.5 text-left font-mono text-xs font-semibold text-ink-primary hover:text-ink-accent"
      >
        <ChevronRight
          className={cn(
            'size-3 shrink-0 text-ink-tertiary motion-safe:transition-transform',
            open && 'rotate-90',
          )}
          aria-hidden="true"
        />
        {open ? (
          <FolderOpen className="size-3.5 shrink-0 text-status-warning" aria-hidden="true" />
        ) : (
          <FolderIcon className="size-3.5 shrink-0 text-status-warning" aria-hidden="true" />
        )}
        <span className="truncate">{entry.name}</span>
        {entry.badge && (
          <span
            className={cn(
              'rounded-full border px-1.5 py-px font-sans text-[10px] font-medium leading-none',
              toneBadgeClass[entry.tone],
            )}
          >
            {entry.badge}
          </span>
        )}
      </button>
      {open && entry.children.length > 0 && (
        <ul className="m-0 ml-2.5 list-none border-l border-border-hairline pl-3 pt-0.5">
          {entry.children.map((child, idx) => (
            <MdxFileTreeEntryView key={`${child.name}-${idx}`} entry={child} />
          ))}
        </ul>
      )}
    </li>
  )
}

function MdxNodeView({
  node,
  renderMarkdown,
}: {
  node: MdxUiNode
  renderMarkdown?: (text: string) => ReactNode
}) {
  switch (node.kind) {
    case 'text':
      return renderMarkdown ? (
        <div className="text-sm leading-relaxed text-ink-primary/90 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
          {renderMarkdown(node.text)}
        </div>
      ) : (
        <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed text-ink-primary/90">
          {node.text}
        </p>
      )

    case 'callout':
      return (
        <aside
          className={cn(
            'flex items-start gap-2.5 rounded-xl border border-border-hairline border-l-[3px] bg-surface-l2/75 px-3.5 py-3',
            calloutBorderClass[node.variant],
          )}
        >
          <CalloutIcon variant={node.variant} />
          <div className="min-w-0 flex-1 space-y-1">
            {node.title && (
              <div className={cn('text-xs font-semibold', calloutTitleClass[node.variant])}>
                {node.title}
              </div>
            )}
            <div className="space-y-2">
              {node.children.map((child, idx) => (
                <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
              ))}
            </div>
          </div>
        </aside>
      )

    case 'card':
      return (
        <section className="rounded-xl border border-border-hairline bg-surface-l2/75 p-3.5">
          {(node.title || node.subtitle || node.badge) && (
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                {node.title &&
                  (node.href ? (
                    <a
                      href={node.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sm font-semibold text-ink-primary underline decoration-ink-tertiary decoration-dotted underline-offset-4 hover:decoration-ink-primary hover:decoration-solid"
                    >
                      <span>{node.title}</span>
                      <ArrowUpRight className="size-3.5 shrink-0 text-ink-secondary" />
                    </a>
                  ) : (
                    <h4 className="m-0 text-sm font-semibold text-ink-primary">{node.title}</h4>
                  ))}
                {node.subtitle && (
                  <p className="m-0 mt-0.5 text-xs text-ink-secondary">{node.subtitle}</p>
                )}
              </div>
              {node.badge && (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium leading-none',
                    toneBadgeClass[node.tone === 'neutral' ? 'info' : node.tone],
                  )}
                >
                  {node.badge}
                </span>
              )}
            </div>
          )}
          {node.children.length > 0 && (
            <div className="space-y-2">
              {node.children.map((child, idx) => (
                <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
              ))}
            </div>
          )}
        </section>
      )

    case 'metric':
      return (
        <div className="rounded-xl border border-border-hairline bg-surface-l2/75 px-3.5 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-tertiary">
            {node.label}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            <span className="text-xl font-bold tabular-nums tracking-tight text-ink-primary">
              {node.value}
            </span>
            {node.delta && (
              <span
                className={cn(
                  'text-xs font-semibold tabular-nums',
                  toneTextClass[node.tone === 'neutral' ? 'info' : node.tone],
                )}
              >
                {node.delta}
              </span>
            )}
          </div>
          {node.caption && <div className="mt-1 text-xs text-ink-secondary">{node.caption}</div>}
        </div>
      )

    case 'badge':
      return (
        <span
          className={cn(
            'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium leading-tight',
            toneBadgeClass[node.tone],
          )}
        >
          {node.label}
        </span>
      )

    case 'progress': {
      const pct = Math.round((node.value / node.max) * 100)
      return (
        <div className="rounded-xl border border-border-hairline bg-surface-l2/75 px-3.5 py-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-ink-primary">{node.label ?? 'Progress'}</span>
            <span className="font-semibold tabular-nums text-ink-secondary">{pct}%</span>
          </div>
          <div
            role="progressbar"
            aria-label={node.label ?? 'Progress'}
            aria-valuenow={node.value}
            aria-valuemin={0}
            aria-valuemax={node.max}
            className="h-2 w-full overflow-hidden rounded-full bg-surface-l1"
          >
            <div
              className={cn(
                'h-full rounded-full motion-safe:transition-[width]',
                toneBarClass[node.tone],
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
          {node.caption && <div className="mt-1.5 text-xs text-ink-secondary">{node.caption}</div>}
        </div>
      )
    }

    case 'grid':
      return (
        <div className={cn('grid gap-3', gridColsClass[node.cols])}>
          {node.children.map((child, idx) => (
            <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
          ))}
        </div>
      )

    case 'stack':
      return (
        <div className={cn('flex flex-col', gapClass[node.gap])}>
          {node.children.map((child, idx) => (
            <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
          ))}
        </div>
      )

    case 'row':
      return (
        <div className={cn('flex flex-wrap items-center', gapClass[node.gap])}>
          {node.children.map((child, idx) => (
            <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
          ))}
        </div>
      )

    case 'tabs':
      return <MdxTabsNode node={node} renderMarkdown={renderMarkdown} />

    case 'details':
      return <MdxDetailsNode node={node} renderMarkdown={renderMarkdown} />

    case 'steps':
      return (
        <ol className="m-0 list-none space-y-2.5 rounded-xl border border-border-hairline bg-surface-l2/60 p-3.5">
          {node.steps.map((step, idx) => (
            <li key={`${step.title}-${idx}`} className="flex items-start gap-2.5">
              <StepIcon status={step.status} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-xs font-semibold text-ink-primary">{step.title}</div>
                {step.children.map((child, childIdx) => (
                  <MdxNodeView key={childIdx} node={child} renderMarkdown={renderMarkdown} />
                ))}
              </div>
            </li>
          ))}
        </ol>
      )

    case 'key-value':
      return (
        <dl className="m-0 divide-y divide-border-hairline overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/60">
          {node.items.map((item, idx) => (
            <div
              key={`${item.label}-${idx}`}
              className="flex items-baseline justify-between gap-4 px-3.5 py-2 text-xs"
            >
              <dt className="text-ink-secondary">{item.label}</dt>
              <dd className="m-0 text-right font-semibold tabular-nums text-ink-primary">
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      )

    case 'bar-chart': {
      const maxVal = node.bars.reduce((m, bar) => Math.max(m, bar.value), 0) || 1
      return (
        <section className="rounded-xl border border-border-hairline bg-surface-l2/75 p-3.5">
          {node.title && (
            <h4 className="m-0 mb-2.5 text-xs font-semibold text-ink-primary">{node.title}</h4>
          )}
          <div className="space-y-2.5">
            {node.bars.map((bar, idx) => {
              const widthPct = Math.max(0, Math.min(100, (bar.value / maxVal) * 100))
              return (
                <div key={`${bar.label}-${idx}`}>
                  <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate text-ink-secondary">{bar.label}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-ink-primary">
                      {bar.value}
                      {node.unit ? ` ${node.unit}` : ''}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-l1">
                    <div
                      className={cn('h-full rounded-full', toneBarClass[bar.tone])}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  {bar.caption && (
                    <div className="mt-0.5 text-[11px] text-ink-tertiary">{bar.caption}</div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )
    }

    case 'mermaid': {
      const fenced = `\`\`\`mermaid\n${node.chart}\n\`\`\``
      return (
        <figure className="m-0 overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l1/75 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="p-3">
            {renderMarkdown ? (
              renderMarkdown(fenced)
            ) : (
              <pre className="m-0 overflow-auto font-mono text-xs text-ink-secondary">
                <code>{node.chart}</code>
              </pre>
            )}
          </div>
          {node.caption && (
            <figcaption className="border-t border-border-hairline px-3.5 py-2 text-xs text-ink-secondary">
              {node.caption}
            </figcaption>
          )}
        </figure>
      )
    }

    case 'diff':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/75">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l1/80 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-ink-primary">
              <GitCompareArrows
                className="size-3.5 shrink-0 text-ink-tertiary"
                aria-hidden="true"
              />
              <span className="truncate font-mono">{node.title ?? 'Diff'}</span>
              <span className="shrink-0 font-mono text-[11px] font-semibold text-status-success">
                +{node.added}
              </span>
              <span className="shrink-0 font-mono text-[11px] font-semibold text-status-danger">
                -{node.removed}
              </span>
            </div>
            <MdxCodeCopyButton text={node.raw} label="Copy diff" />
          </div>
          <div className="max-h-96 overflow-auto py-1 font-mono text-xs leading-relaxed">
            {node.lines.map((line, idx) => (
              <div
                key={idx}
                className={cn(
                  'flex gap-2 px-3 whitespace-pre',
                  line.kind === 'add' && 'bg-status-success/12 text-ink-primary',
                  line.kind === 'remove' && 'bg-status-danger/12 text-ink-primary',
                  line.kind === 'hunk' && 'bg-status-info/10 font-semibold text-status-info',
                  line.kind === 'context' && 'text-ink-secondary',
                )}
              >
                <span className="w-4 shrink-0 select-none text-right opacity-70">
                  {line.kind === 'add'
                    ? '+'
                    : line.kind === 'remove'
                      ? '-'
                      : line.kind === 'hunk'
                        ? '@@'
                        : ' '}
                </span>
                <span className="min-w-0 flex-1">{line.text}</span>
              </div>
            ))}
          </div>
        </section>
      )

    case 'code-block': {
      const codeLines = node.code.split(/\r?\n/)
      const fenced = `\`\`\`${node.lang ?? ''}\n${node.code}\n\`\`\``
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/75">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l1/80 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-ink-primary">
              <FileCode2 className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
              <span className="truncate font-mono">{node.title ?? node.lang ?? 'Code'}</span>
              {node.lang && node.title && (
                <span className="rounded-full border border-border-hairline bg-surface-l2 px-2 py-px font-sans text-[10px] font-medium text-ink-tertiary">
                  {node.lang}
                </span>
              )}
            </div>
            <MdxCodeCopyButton text={node.code} label="Copy code" />
          </div>
          {!node.showLineNumbers && renderMarkdown ? (
            <div className="[&_.studio-markdown]:m-0 [&_pre]:m-0 [&_pre]:rounded-none [&_pre]:border-0">
              {renderMarkdown(fenced)}
            </div>
          ) : (
            <pre className="m-0 max-h-96 overflow-auto p-3 font-mono text-xs leading-relaxed text-ink-primary">
              {codeLines.map((line, idx) => (
                <div key={idx} className="flex gap-3">
                  {node.showLineNumbers && (
                    <span className="w-7 shrink-0 select-none text-right tabular-nums text-ink-tertiary">
                      {idx + 1}
                    </span>
                  )}
                  <span className="whitespace-pre">{line}</span>
                </div>
              ))}
            </pre>
          )}
        </section>
      )
    }

    case 'terminal':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/90 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 font-mono text-xs font-medium text-ink-primary">
              <TerminalIcon className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
              <span className="truncate">
                {node.command ? `$ ${node.command}` : (node.title ?? 'Terminal')}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {node.exitCode !== undefined && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-px text-[10.5px] font-semibold tabular-nums',
                    toneBadgeClass[node.exitCode === 0 ? 'success' : 'danger'],
                  )}
                >
                  exit {node.exitCode}
                </span>
              )}
              <MdxCodeCopyButton
                text={node.output || node.command || ''}
                label="Copy terminal output"
              />
            </div>
          </div>
          <pre className="m-0 max-h-80 overflow-auto p-3 font-mono text-xs leading-relaxed text-ink-primary/90">
            <code>{node.output || '(no output)'}</code>
          </pre>
        </section>
      )

    case 'timeline':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l1/75 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <ol className="m-0 list-none space-y-3 p-3.5">
            {node.events.map((event, idx) => (
              <li key={`${event.title}-${idx}`} className="relative flex items-start gap-3">
                {idx < node.events.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="absolute left-[4.5px] top-4 bottom-[-14px] w-px bg-border-hairline"
                  />
                )}
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-1.5 size-2.5 shrink-0 rounded-full',
                    timelineDotClass[event.status],
                  )}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-xs font-semibold text-ink-primary">{event.title}</span>
                    {event.time && (
                      <span className="font-mono text-[11px] text-ink-tertiary">{event.time}</span>
                    )}
                  </div>
                  {event.children.map((child, childIdx) => (
                    <MdxNodeView key={childIdx} node={child} renderMarkdown={renderMarkdown} />
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )

    case 'file-tree':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l1/75 px-3.5 py-2 font-mono text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <ul className="m-0 list-none space-y-0.5 p-3">
            {node.entries.map((entry, idx) => (
              <MdxFileTreeEntryView key={`${entry.name}-${idx}`} entry={entry} />
            ))}
          </ul>
        </section>
      )

    case 'compare':
      return (
        <section className="space-y-2">
          {node.title && (
            <h4 className="m-0 text-xs font-semibold text-ink-primary">{node.title}</h4>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {node.options.map((opt, idx) => (
              <div
                key={`${opt.title}-${idx}`}
                className="rounded-xl border border-border-hairline bg-surface-l2/75 p-3.5"
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-ink-primary">{opt.title}</div>
                    {opt.subtitle && (
                      <div className="mt-0.5 text-xs text-ink-secondary">{opt.subtitle}</div>
                    )}
                  </div>
                  {opt.badge && (
                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-medium leading-none',
                        toneBadgeClass[opt.tone === 'neutral' ? 'info' : opt.tone],
                      )}
                    >
                      {opt.badge}
                    </span>
                  )}
                </div>
                <div className="space-y-2">
                  {opt.children.map((child, childIdx) => (
                    <MdxNodeView key={childIdx} node={child} renderMarkdown={renderMarkdown} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )

    case 'table':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l1/75 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="m-0 w-full border-collapse text-left text-xs">
              {node.headers.length > 0 && (
                <thead>
                  <tr className="border-b border-border-hairline bg-surface-l1/60">
                    {node.headers.map((header, idx) => (
                      <th key={idx} className="px-3.5 py-2 font-semibold text-ink-secondary">
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
              )}
              <tbody className="divide-y divide-border-hairline">
                {node.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-control-hover/40">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className="px-3.5 py-2 text-ink-primary first:font-medium tabular-nums"
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )

    case 'finding':
      return <MdxFindingView node={node} renderMarkdown={renderMarkdown} />

    case 'review-list':
      return (
        <section className="space-y-2.5">
          {node.title && (
            <div className="flex items-center justify-between gap-2">
              <h4 className="m-0 text-xs font-semibold text-ink-primary">{node.title}</h4>
              <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-ink-secondary">
                {node.findings.length} {node.findings.length === 1 ? 'finding' : 'findings'}
              </span>
            </div>
          )}
          <div className="space-y-2">
            {node.findings.map((finding, idx) => (
              <MdxFindingView key={idx} node={finding} renderMarkdown={renderMarkdown} />
            ))}
          </div>
        </section>
      )

    case 'checklist': {
      const passed = node.items.filter((item) => item.status === 'pass').length
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l1/75 px-3.5 py-2">
            <span className="text-xs font-semibold text-ink-primary">
              {node.title ?? 'Checklist'}
            </span>
            <span className="font-mono text-[11px] text-ink-tertiary tabular-nums">
              {passed}/{node.items.length}
            </span>
          </div>
          <ul className="m-0 divide-y divide-border-hairline list-none p-0">
            {node.items.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5 px-3.5 py-2">
                <ChecklistIcon status={item.status} />
                <div className="min-w-0 flex-1">
                  <div
                    className={cn(
                      'text-xs font-medium',
                      item.status === 'skip'
                        ? 'text-ink-tertiary line-through'
                        : 'text-ink-primary',
                    )}
                  >
                    {item.label}
                  </div>
                  {item.note && (
                    <div className="mt-0.5 text-[11.5px] text-ink-secondary">{item.note}</div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )
    }

    case 'http':
      return <MdxHttpNode node={node} />

    case 'log':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/75">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l1/75 px-3.5 py-2 font-mono text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="max-h-72 overflow-auto divide-y divide-border-hairline/60 font-mono text-[11.5px]">
            {node.entries.map((entry, idx) => (
              <div key={idx} className="flex items-baseline gap-2 px-3 py-1.5">
                {entry.time && (
                  <span className="shrink-0 text-[10.5px] text-ink-tertiary tabular-nums">
                    {entry.time}
                  </span>
                )}
                <span
                  className={cn(
                    'shrink-0 rounded px-1.5 py-px text-[10px] font-semibold uppercase',
                    logLevelClass[entry.level],
                  )}
                >
                  {entry.level}
                </span>
                {entry.source && (
                  <span className="shrink-0 text-[11px] font-medium text-ink-secondary">
                    {entry.source}
                  </span>
                )}
                <span className="min-w-0 flex-1 break-words text-ink-primary">{entry.message}</span>
              </div>
            ))}
          </div>
        </section>
      )

    case 'sparkline':
      return <MdxSparklineNode node={node} />

    case 'donut-chart':
      return <MdxDonutChartNode node={node} />

    case 'command':
      return <MdxCommandNode node={node} />

    case 'file-ref':
      return (
        <MdxFileRefPill
          path={node.path}
          line={node.line}
          endLine={node.endLine}
          label={node.label}
        />
      )
  }
}

export function MdxUiBlockView({
  block,
  source,
  renderMarkdown,
  onOpenFile,
  className,
}: {
  block: MdxUiBlock
  source: string
  renderMarkdown?: (text: string) => ReactNode
  onOpenFile?: (path: string) => void
  className?: string
}) {
  const [showSource, setShowSource] = useState(false)
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    void navigator.clipboard?.writeText(source).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <div
      data-mdx-ui-block
      className={cn('group/mdx-ui not-prose relative my-3 min-w-0', className)}
    >
      <div className="absolute right-2 top-2 z-10 flex items-center gap-1 opacity-0 motion-safe:transition-opacity group-hover/mdx-ui:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          aria-label={showSource ? 'Show rendered MDX UI' : 'Show MDX source'}
          title={showSource ? 'Show rendered UI' : 'View MDX source'}
          onClick={() => setShowSource((value) => !value)}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-border-hairline bg-surface-l3/95 px-2 text-[11px] font-medium text-ink-secondary backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
        >
          {showSource ? (
            <>
              <Eye className="size-3" aria-hidden="true" />
              <span>Preview</span>
            </>
          ) : (
            <>
              <Code2 className="size-3" aria-hidden="true" />
              <span>MDX</span>
            </>
          )}
        </button>
        <button
          type="button"
          aria-label="Copy MDX source"
          title="Copy MDX"
          onClick={handleCopy}
          className="inline-flex size-6 items-center justify-center rounded-md border border-border-hairline bg-surface-l3/95 text-ink-secondary backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
        >
          {copied ? (
            <Check className="size-3 text-status-success" aria-hidden="true" />
          ) : (
            <Copy className="size-3" aria-hidden="true" />
          )}
        </button>
      </div>

      {showSource ? (
        <pre className="m-0 max-h-96 overflow-auto rounded-xl border border-border-hairline bg-surface-l2/80 p-3.5 font-mono text-xs leading-relaxed text-ink-secondary">
          <code>{source}</code>
        </pre>
      ) : (
        <MdxUiOpenFileContext.Provider value={onOpenFile}>
          <div className="space-y-3">
            {block.nodes.map((node, index) => (
              <MdxNodeView key={index} node={node} renderMarkdown={renderMarkdown} />
            ))}
          </div>
        </MdxUiOpenFileContext.Provider>
      )}
    </div>
  )
}
