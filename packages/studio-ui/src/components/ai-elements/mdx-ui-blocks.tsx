import { badgeLabel } from './mdx-badge-label'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { createContext, useContext, useId, useMemo, useState, type ReactNode } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Copy,
  FileCode2,
  Folder as FolderIcon,
  FolderOpen,
  GitCommitHorizontal,
  GitCompareArrows,
  Globe,
  Info,
  KeyRound,
  Lock,
  MinusCircle,
  Plus,
  Quote as QuoteIcon,
  ShieldAlert,
  Sparkles,
  Star,
  Terminal as TerminalIcon,
  XCircle,
} from 'lucide-react'
import {
  resolveMdxUiBlock,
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
import { copyTextToClipboard } from '../../clipboard'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { cn } from '../../lib/utils'
import { FileTypeIcon } from '../../file-tree'
import { MdxDynamicNodeView } from './mdx-dynamic-blocks'
import { MdxSignalsContext, type MdxSignalsRuntime } from './mdx-signals-context'
export { MdxSignalsContext, type MdxSignalsRuntime }

const MdxUiOpenFileContext = createContext<((path: string) => void) | undefined>(undefined)

const HAS_INLINE_MARKDOWN_RE = /[*_`~[\]]|<https?:\/\/|mailto:/i
const MDX_TABLE_LINK_RE = /\[([^\]]+)\]\([^)]+\)/g
const MDX_TABLE_CODE_RE = /`([^`]+)`/g
const MDX_TABLE_EMPHASIS_RE = /\*\*([^*]+)\*\*|~~([^~]+)~~/g

function visibleMdxTableCellLength(raw: string): number {
  return raw
    .replace(MDX_TABLE_LINK_RE, '$1')
    .replace(MDX_TABLE_CODE_RE, '$1')
    .replace(MDX_TABLE_EMPHASIS_RE, '$1$2')
    .trim().length
}

type MdxTableColumnTier = 'short' | 'medium' | 'wide' | 'prose'

function computeMdxTableColumnTiers(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): readonly (MdxTableColumnTier | undefined)[] {
  const colCount = Math.max(
    headers.length,
    rows.reduce((max, row) => Math.max(max, row.length), 0),
  )
  if (colCount < 3) {
    return Array.from({ length: colCount }, () => undefined)
  }
  const maxChars = new Array<number>(colCount).fill(0)
  for (let c = 0; c < colCount; c++) {
    maxChars[c] = visibleMdxTableCellLength(headers[c] ?? '')
  }
  for (const row of rows) {
    for (let c = 0; c < colCount; c++) {
      const len = visibleMdxTableCellLength(row[c] ?? '')
      if (len > maxChars[c]!) maxChars[c] = len
    }
  }
  return maxChars.map((chars): MdxTableColumnTier => {
    if (chars <= 8) return 'short'
    if (chars <= 16) return 'medium'
    if (chars <= 30) return 'wide'
    return 'prose'
  })
}

function MdxInlineMarkdown({
  text,
  renderMarkdown,
}: {
  text: string
  renderMarkdown?: (text: string) => ReactNode
}) {
  if (!renderMarkdown || !HAS_INLINE_MARKDOWN_RE.test(text)) {
    return <>{text}</>
  }
  return (
    <span className="inline [&_.studio-markdown]:inline [&_.studio-markdown]:space-y-0 [&_.studio-markdown_p]:m-0 [&_.studio-markdown_p]:inline">
      {renderMarkdown(text)}
    </span>
  )
}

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
    'inline-flex max-w-full items-center gap-1.5 rounded-md border border-border-hairline bg-surface-l1 px-2 py-0.5 font-mono text-micro text-ink-primary'
  if (onOpenFile) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => onOpenFile(path)}
            className={cn(
              cls,
              'cursor-pointer focus-visible:ring-2 focus-visible:ring-ring hover:border-ink-accent/40 hover:bg-control-hover hover:text-ink-accent',
            )}
          >
            <FileTypeIcon path={path} />
            <span className="truncate">{display}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{`Open ${path}${loc}`}</TooltipContent>
      </Tooltip>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cls}>
          <FileTypeIcon path={path} />
          <span className="truncate">{display}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{`${path}${loc}`}</TooltipContent>
    </Tooltip>
  )
}

function MdxFindingView({
  node,
  renderMarkdown,
}: {
  node: MdxUiFindingNode
  renderMarkdown?: (text: string) => ReactNode
}) {
  const uiText = useInterfaceText()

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
            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-semibold leading-none',
            severityBadgeClass[node.severity],
          )}
        >
          <ShieldAlert className="size-3" aria-hidden="true" />
          {node.severity}
        </span>
        <span className="text-sm font-semibold text-ink-primary">{node.title}</span>
        {node.rule && (
          <span className="rounded bg-surface-l1 px-1.5 py-0.5 font-mono text-micro text-ink-tertiary">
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
          <span className="mr-1.5 font-semibold text-status-success">{uiText('Fix:')}</span>
          <span className="font-mono text-xs">{node.fix}</span>
        </div>
      )}
    </div>
  )
}

function MdxHttpNode({ node }: { node: Extract<MdxUiNode, { kind: 'http' }> }) {
  const uiText = useInterfaceText()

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
            'rounded border px-1.5 py-0.5 font-mono text-micro font-bold leading-none',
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
              'rounded-full border px-2 py-0.5 font-mono text-micro font-semibold leading-none tabular-nums',
              toneBadgeClass[statusTone],
            )}
          >
            {node.status}
          </span>
        )}
        {node.duration && (
          <span className="font-mono text-micro text-ink-tertiary tabular-nums">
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
                    'rounded-md px-2 py-0.5 text-micro font-medium',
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
                    'rounded-md px-2 py-0.5 text-micro font-medium',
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
                  void copyTextToClipboard(activePayload).then(() => {
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1400)
                  })
                }}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-micro text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
              >
                {copied ? (
                  <Check className="size-3 text-status-success" />
                ) : (
                  <Copy className="size-3" />
                )}
                <span>{copied ? uiText('Copied') : uiText('Copy')}</span>
              </button>
            )}
          </div>
          {activePayload && (
            <pre className="m-0 overflow-x-auto p-3 font-mono text-xs leading-relaxed text-ink-primary">
              <code>{activePayload}</code>
            </pre>
          )}
        </div>
      )}
    </section>
  )
}

function MdxCommandNode({ node }: { node: Extract<MdxUiNode, { kind: 'command' }> }) {
  const uiText = useInterfaceText()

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
              <span className="truncate font-mono text-micro text-ink-tertiary">{node.cwd}</span>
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
                    'rounded-md px-2 py-0.5 text-micro font-medium',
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
            void copyTextToClipboard(current.command).then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1400)
            })
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border-hairline bg-surface-l1 px-2 py-1 text-micro font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
        >
          {copied ? <Check className="size-3 text-status-success" /> : <Copy className="size-3" />}
          <span>{copied ? uiText('Copied') : uiText('Copy')}</span>
        </button>
      </div>
    </section>
  )
}

function ChecklistIcon({ status }: { status: MdxUiChecklistStatus }) {
  const uiText = useInterfaceText()
  switch (status) {
    case 'pass':
      return (
        <CheckCircle2
          className="mt-0.5 size-4 shrink-0 text-status-success"
          role="img"
          aria-label={uiText('Passed')}
        />
      )
    case 'fail':
      return (
        <XCircle
          className="mt-0.5 size-4 shrink-0 text-status-danger"
          role="img"
          aria-label={uiText('Failed')}
        />
      )
    case 'skip':
      return (
        <MinusCircle
          className="mt-0.5 size-4 shrink-0 text-ink-tertiary"
          role="img"
          aria-label={uiText('Skipped')}
        />
      )
    default:
      return (
        <Circle
          className="mt-0.5 size-4 shrink-0 text-ink-tertiary"
          role="img"
          aria-label={uiText('Pending')}
        />
      )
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
        {node.label && <div className="text-micro font-medium text-ink-tertiary">{node.label}</div>}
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
                <span className="text-micro text-ink-tertiary">{node.centerLabel}</span>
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
  const uiText = useInterfaceText()
  switch (status) {
    case 'done':
      return (
        <span
          role="img"
          aria-label={uiText('Done')}
          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-status-success/35 bg-status-success/15 text-status-success"
        >
          <Check className="size-3" strokeWidth={2.5} />
        </span>
      )
    case 'error':
      return (
        <span
          role="img"
          aria-label={uiText('Failed')}
          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-status-danger/35 bg-status-danger/15 text-status-danger"
        >
          <AlertCircle className="size-3" strokeWidth={2.5} />
        </span>
      )
    case 'active':
      return (
        <span
          role="img"
          aria-label={uiText('In progress')}
          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-status-info/40 bg-status-info/15 text-status-info"
        >
          <span className="size-2 rounded-full bg-current" />
        </span>
      )
    default:
      return (
        <span
          role="img"
          aria-label={uiText('Pending')}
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
    <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70">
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
                <span className="rounded-full bg-surface-l2 px-1.5 py-px text-micro font-semibold tabular-nums text-ink-tertiary">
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
        className="min-w-0 space-y-2.5 p-3.5"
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
    <div className="min-w-0 max-w-full rounded-xl border border-border-hairline bg-surface-l2/60">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-ink-primary hover:bg-control-hover/60"
      >
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 text-ink-tertiary motion-safe:transition-transform',
            open ? 'rotate-90' : 'rtl:rotate-180',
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
  const uiText = useInterfaceText()

  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        void copyTextToClipboard(text).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
      className="inline-flex h-6 items-center gap-1 rounded-md border border-border-hairline bg-surface-l3 px-2 text-micro font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
    >
      {copied ? (
        <Check className="size-3 text-status-success" aria-hidden="true" />
      ) : (
        <Copy className="size-3" aria-hidden="true" />
      )}
      <span>{copied ? uiText('Copied') : uiText('Copy')}</span>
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
              'rounded-full border px-1.5 py-px font-sans text-micro font-medium leading-none',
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
            open ? 'rotate-90' : 'rtl:rotate-180',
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
              'rounded-full border px-1.5 py-px font-sans text-micro font-medium leading-none',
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

function MdxChildren({
  nodes,
  renderMarkdown,
}: {
  nodes: readonly MdxUiNode[]
  renderMarkdown?: (text: string) => ReactNode
}) {
  return (
    <>
      {nodes.map((child, idx) => (
        <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
      ))}
    </>
  )
}

function MdxNodeView({
  node,
  renderMarkdown,
}: {
  node: MdxUiNode
  renderMarkdown?: (text: string) => ReactNode
}) {
  const uiText = useInterfaceText()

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
        <section
          data-mdx-card
          className="min-w-0 max-w-full rounded-xl border border-border-hairline bg-surface-l2/75 p-3.5"
        >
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
                    'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-micro font-medium leading-none',
                    toneBadgeClass[node.tone === 'neutral' ? 'info' : node.tone],
                  )}
                >
                  {node.badge}
                </span>
              )}
            </div>
          )}
          {node.children.length > 0 && (
            <div className="min-w-0 space-y-2">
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
          <div className="text-micro font-medium text-ink-tertiary">{node.label}</div>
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
                'h-full w-full origin-left rounded-full transition-transform motion-reduce:transition-none',
                toneBarClass[node.tone],
              )}
              style={{ transform: `scaleX(${pct / 100})` }}
            />
          </div>
          {node.caption && <div className="mt-1.5 text-xs text-ink-secondary">{node.caption}</div>}
        </div>
      )
    }

    case 'grid':
      return (
        <div
          data-mdx-grid
          className={cn('grid min-w-0 gap-3 [&>*]:min-w-0', gridColsClass[node.cols])}
        >
          {node.children.map((child, idx) => (
            <MdxNodeView key={idx} node={child} renderMarkdown={renderMarkdown} />
          ))}
        </div>
      )

    case 'stack':
      return (
        <div className={cn('flex min-w-0 flex-col', gapClass[node.gap])}>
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
              className="flex flex-wrap items-center justify-between gap-4 px-3.5 py-2 text-xs"
            >
              <dt className="text-ink-secondary">{item.label}</dt>
              <dd className="m-0 flex flex-wrap items-center justify-end gap-1.5 text-right font-semibold tabular-nums text-ink-primary">
                {item.children && item.children.length > 0 ? (
                  <MdxChildren nodes={item.children} renderMarkdown={renderMarkdown} />
                ) : (
                  <MdxInlineMarkdown text={item.value} renderMarkdown={renderMarkdown} />
                )}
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
                    <div className="mt-0.5 text-micro text-ink-tertiary">{bar.caption}</div>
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
              <span className="shrink-0 font-mono text-micro font-semibold text-status-success">
                +{node.added}
              </span>
              <span className="shrink-0 font-mono text-micro font-semibold text-status-danger">
                -{node.removed}
              </span>
            </div>
            <MdxCodeCopyButton text={node.raw} label="Copy diff" />
          </div>
          <div className="overflow-x-auto py-1 font-mono text-xs leading-relaxed">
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
              <span className="truncate font-mono">
                {node.title ?? node.lang ?? uiText('Code')}
              </span>
              {node.lang && node.title && (
                <span className="rounded-full border border-border-hairline bg-surface-l2 px-2 py-px font-sans text-micro font-medium text-ink-tertiary">
                  {node.lang}
                </span>
              )}
            </div>
            <MdxCodeCopyButton text={node.code} label={uiText('Copy code')} />
          </div>
          {!node.showLineNumbers && renderMarkdown ? (
            <div className="[&_.studio-markdown]:m-0 [&_pre]:m-0 [&_pre]:rounded-none [&_pre]:border-0">
              {renderMarkdown(fenced)}
            </div>
          ) : (
            <pre className="m-0 overflow-x-auto p-3 font-mono text-xs leading-relaxed text-ink-primary">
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
                {node.command ? `$ ${node.command}` : (node.title ?? uiText('Terminal'))}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {node.exitCode !== undefined && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-px text-micro font-semibold tabular-nums',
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
          <pre className="m-0 overflow-x-auto p-3 font-mono text-xs leading-relaxed text-ink-primary/90">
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
                      <span className="font-mono text-micro text-ink-tertiary">{event.time}</span>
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
                className="min-w-0 rounded-xl border border-border-hairline bg-surface-l2/75 p-3.5"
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
                        'shrink-0 rounded-full border px-2 py-0.5 text-micro font-medium leading-none',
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

    case 'table': {
      const colTiers = computeMdxTableColumnTiers(node.headers, node.rows)
      return (
        <div data-chat-wide-surface="table" className="min-w-0 max-w-full">
          <section
            data-chat-wide-table-inner
            className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l2/70"
          >
            {node.title && (
              <div className="border-b border-border-hairline bg-surface-l1/75 px-3.5 py-2 text-xs font-semibold text-ink-primary">
                {node.title}
              </div>
            )}
            <div
              data-mdx-table-scroll
              className="w-full min-w-0 overflow-x-auto overscroll-x-contain"
            >
              <table className="m-0 w-full min-w-full border-collapse text-left text-xs">
                {node.headers.length > 0 && (
                  <thead>
                    <tr className="border-b border-border-hairline bg-surface-l1/60">
                      {node.headers.map((header, idx) => (
                        <th
                          key={idx}
                          className="whitespace-nowrap px-3.5 py-2 font-semibold text-ink-secondary"
                        >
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
                          data-mdx-col={colTiers[cIdx]}
                          className="px-3.5 py-2 align-top text-ink-primary first:font-medium tabular-nums"
                        >
                          <MdxInlineMarkdown text={cell} renderMarkdown={renderMarkdown} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )
    }

    case 'finding':
      return <MdxFindingView node={node} renderMarkdown={renderMarkdown} />

    case 'review-list':
      return (
        <section className="space-y-2.5">
          {node.title && (
            <div className="flex items-center justify-between gap-2">
              <h4 className="m-0 text-xs font-semibold text-ink-primary">{node.title}</h4>
              <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-0.5 text-micro font-medium tabular-nums text-ink-secondary">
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
              {node.title ?? uiText('Checklist')}
            </span>
            <span className="font-mono text-micro text-ink-tertiary tabular-nums">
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
                    <MdxInlineMarkdown text={item.label} renderMarkdown={renderMarkdown} />
                  </div>
                  {item.children && item.children.length > 0 ? (
                    <div className="mt-1 space-y-1.5 text-xs text-ink-secondary">
                      <MdxChildren nodes={item.children} renderMarkdown={renderMarkdown} />
                    </div>
                  ) : (
                    item.note && (
                      <div className="mt-0.5 text-xs text-ink-secondary">
                        <MdxInlineMarkdown text={item.note} renderMarkdown={renderMarkdown} />
                      </div>
                    )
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
          <div className="divide-y divide-border-hairline/60 font-mono text-xs">
            {node.entries.map((entry, idx) => (
              <div key={idx} className="flex items-baseline gap-2 px-3 py-1.5">
                {entry.time && (
                  <span className="shrink-0 text-micro text-ink-tertiary tabular-nums">
                    {entry.time}
                  </span>
                )}
                <span
                  className={cn(
                    'shrink-0 rounded px-1.5 py-px text-micro font-semibold',
                    logLevelClass[entry.level],
                  )}
                >
                  {badgeLabel(entry.level)}
                </span>
                {entry.source && (
                  <span className="shrink-0 text-micro font-medium text-ink-secondary">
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

    case 'kbd':
      return (
        <span className="inline-flex flex-wrap items-center gap-1 align-middle">
          {node.keys.map((key, idx) => (
            <span key={idx} className="inline-flex items-center gap-1">
              {idx > 0 && <span className="text-micro text-ink-tertiary">+</span>}
              <kbd className="inline-flex min-w-5 items-center justify-center rounded border border-border-hairline bg-surface-l2 px-1.5 py-0.5 font-mono text-micro font-medium text-ink-primary shadow-[0_1px_0_var(--border-hairline)]">
                {key}
              </kbd>
            </span>
          ))}
          {node.label && <span className="ml-1 text-xs text-ink-secondary">{node.label}</span>}
        </span>
      )

    case 'status-dot': {
      const dotClass: Record<MdxUiStatusDotKind, string> = {
        online: 'bg-status-success',
        active: 'bg-status-info',
        idle: 'bg-ink-tertiary',
        warning: 'bg-status-warning',
        error: 'bg-status-danger',
        offline: 'bg-ink-tertiary/60',
      }
      return (
        <span className="inline-flex items-center gap-1.5 align-middle text-xs font-medium text-ink-primary">
          <span className="relative inline-flex size-2 shrink-0">
            {node.pulse && (
              <span
                className={cn(
                  'absolute inline-flex inset-[-3px] rounded-full opacity-20',
                  dotClass[node.status],
                )}
              />
            )}
            <span
              className={cn('relative inline-flex size-2 rounded-full', dotClass[node.status])}
            />
          </span>
          <span>{node.label ?? badgeLabel(node.status)}</span>
        </span>
      )
    }

    case 'tag-list':
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
          {node.title && (
            <span className="mr-0.5 text-micro font-medium text-ink-secondary">{node.title}:</span>
          )}
          {node.tags.map((tag, idx) => (
            <span
              key={idx}
              className={cn(
                'inline-flex items-center rounded-md border px-2 py-0.5 text-micro font-medium',
                toneBadgeClass[tag.tone],
              )}
            >
              {tag.label}
            </span>
          ))}
        </span>
      )

    case 'rating': {
      const fullStars = Math.round(node.value)
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5 align-middle text-xs">
          {node.label && <span className="font-medium text-ink-primary">{node.label}</span>}
          <span
            className="inline-flex items-center gap-0.5"
            aria-label={`${node.value} out of ${node.max}`}
          >
            {Array.from({ length: node.max }, (_, idx) => (
              <Star
                key={idx}
                className={cn(
                  'size-3.5',
                  idx < fullStars
                    ? cn('fill-current', toneTextClass[node.tone])
                    : 'text-ink-tertiary/35',
                )}
                aria-hidden="true"
              />
            ))}
          </span>
          <span className="font-mono text-micro tabular-nums text-ink-secondary">
            {node.value}/{node.max}
          </span>
          {node.caption && <span className="text-micro text-ink-tertiary">{node.caption}</span>}
        </span>
      )
    }

    case 'avatar': {
      const statusDot: Record<MdxUiStatusDotKind, string> = {
        online: 'bg-status-success',
        active: 'bg-status-info',
        idle: 'bg-ink-tertiary',
        warning: 'bg-status-warning',
        error: 'bg-status-danger',
        offline: 'bg-ink-tertiary/60',
      }
      return (
        <span className="inline-flex items-center gap-2 rounded-full border border-border-hairline bg-surface-l1 py-0.5 pl-1 pr-2.5 align-middle">
          <span
            className={cn(
              'relative inline-flex size-6 shrink-0 items-center justify-center rounded-full border text-micro font-semibold',
              toneBadgeClass[node.tone],
            )}
          >
            {node.src ? (
              <img src={node.src} alt={node.name} className="size-full rounded-full object-cover" />
            ) : (
              node.initials
            )}
            {node.status && (
              <span
                className={cn(
                  'absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-surface-l1',
                  statusDot[node.status],
                )}
              />
            )}
          </span>
          <span className="inline-flex flex-col leading-tight">
            <span className="text-xs font-medium text-ink-primary">{node.name}</span>
            {node.role && <span className="text-micro text-ink-tertiary">{node.role}</span>}
          </span>
        </span>
      )
    }

    case 'link-card':
      return (
        <a
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          className="group/link flex items-start justify-between gap-3 rounded-xl border border-border-hairline bg-surface-l1 p-3.5 no-underline transition-colors hover:border-border-strong hover:bg-surface-l2/70"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-control font-semibold text-ink-primary group-hover/link:text-ink-accent">
                {node.title}
              </span>
              {node.badge && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-micro font-medium',
                    toneBadgeClass[node.tone],
                  )}
                >
                  {node.badge}
                </span>
              )}
            </div>
            {node.description && (
              <p className="m-0 text-xs leading-relaxed text-ink-secondary">{node.description}</p>
            )}
            {node.domain && (
              <div className="flex items-center gap-1.5 text-micro text-ink-tertiary">
                <Globe className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate font-mono">{node.domain}</span>
              </div>
            )}
          </div>
          <ArrowUpRight
            className="mt-0.5 size-4 shrink-0 text-ink-tertiary transition-transform group-hover/link:translate-x-0.5 group-hover/link:-translate-y-0.5 group-hover/link:text-ink-primary"
            aria-hidden="true"
          />
        </a>
      )

    case 'banner': {
      const bannerBorder: Record<MdxUiTone, string> = {
        neutral: 'border-border-hairline bg-surface-l2/80',
        info: 'border-status-info/30 bg-status-info/10',
        success: 'border-status-success/30 bg-status-success/10',
        warning: 'border-status-warning/30 bg-status-warning/10',
        danger: 'border-status-danger/30 bg-status-danger/10',
      }
      const content = (
        <div
          className={cn(
            'flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3',
            bannerBorder[node.tone],
          )}
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('text-sm font-semibold', toneTextClass[node.tone])}>
                {node.title}
              </span>
              {node.badge && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-micro font-semibold',
                    toneBadgeClass[node.tone],
                  )}
                >
                  {node.badge}
                </span>
              )}
            </div>
            {node.children.length > 0 && (
              <div className="space-y-1.5 text-control leading-relaxed text-ink-primary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
            )}
          </div>
          {node.href && (
            <ArrowUpRight
              className="mt-0.5 size-4 shrink-0 text-ink-secondary"
              aria-hidden="true"
            />
          )}
        </div>
      )
      return node.href ? (
        <a
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          className="block no-underline"
        >
          {content}
        </a>
      ) : (
        content
      )
    }

    case 'accordion':
      return <MdxAccordionNode node={node} renderMarkdown={renderMarkdown} />

    case 'quote': {
      const quoteBorder: Record<MdxUiTone, string> = {
        neutral: 'border-l-border-strong',
        info: 'border-l-status-info',
        success: 'border-l-status-success',
        warning: 'border-l-status-warning',
        danger: 'border-l-status-danger',
      }
      return (
        <blockquote
          className={cn(
            'm-0 rounded-r-xl border border-border-hairline border-l-[3px] bg-surface-l1/90 px-4 py-3',
            quoteBorder[node.tone],
          )}
        >
          <div className="flex items-start gap-2.5">
            <QuoteIcon className="mt-0.5 size-4 shrink-0 text-ink-tertiary/70" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="space-y-1.5 text-control italic leading-relaxed text-ink-primary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
              {(node.author || node.source) && (
                <footer className="flex flex-wrap items-center gap-1.5 text-xs not-italic text-ink-secondary">
                  {node.author && (
                    <span className="font-medium text-ink-primary">{node.author}</span>
                  )}
                  {node.source &&
                    (node.href ? (
                      <a
                        href={node.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-ink-tertiary underline hover:text-ink-primary"
                      >
                        {node.source}
                      </a>
                    ) : (
                      <span className="text-ink-tertiary">· {node.source}</span>
                    ))}
                </footer>
              )}
            </div>
          </div>
        </blockquote>
      )
    }

    case 'divider':
      return (
        <div role="separator" className="my-2 flex items-center gap-3">
          <div className="h-px flex-1 bg-border-hairline" />
          {node.label && (
            <span
              className={cn(
                'shrink-0 text-micro font-medium',
                node.tone === 'neutral' ? 'text-ink-tertiary' : toneTextClass[node.tone],
              )}
            >
              {node.label}
            </span>
          )}
          {node.label && <div className="h-px flex-1 bg-border-hairline" />}
        </div>
      )

    case 'pros-cons':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="grid grid-cols-1 divide-y divide-border-hairline sm:grid-cols-2 sm:divide-x sm:divide-y-0">
            <div className="space-y-2 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-status-success">
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Pros ({node.pros.length})</span>
              </div>
              <ul className="m-0 space-y-1.5 pl-0 list-none text-xs leading-relaxed text-ink-primary">
                {node.pros.map((item, idx) => {
                  const richNodes = node.proNodes?.[idx]
                  return (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2
                        className="mt-0.5 size-3.5 shrink-0 text-status-success"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        {richNodes && richNodes.length > 0 ? (
                          <MdxChildren nodes={richNodes} renderMarkdown={renderMarkdown} />
                        ) : (
                          <MdxInlineMarkdown text={item} renderMarkdown={renderMarkdown} />
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
            <div className="space-y-2 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-status-danger">
                <MinusCircle className="size-3.5" aria-hidden="true" />
                <span>Cons ({node.cons.length})</span>
              </div>
              <ul className="m-0 space-y-1.5 pl-0 list-none text-xs leading-relaxed text-ink-primary">
                {node.cons.map((item, idx) => {
                  const richNodes = node.conNodes?.[idx]
                  return (
                    <li key={idx} className="flex items-start gap-2">
                      <XCircle
                        className="mt-0.5 size-3.5 shrink-0 text-status-danger"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        {richNodes && richNodes.length > 0 ? (
                          <MdxChildren nodes={richNodes} renderMarkdown={renderMarkdown} />
                        ) : (
                          <MdxInlineMarkdown text={item} renderMarkdown={renderMarkdown} />
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        </section>
      )

    case 'definition-list':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <dl className="m-0 divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5">
                <dt className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-primary">
                  <span>{item.term}</span>
                  {item.badge && (
                    <span className="rounded-full border border-border-hairline bg-surface-l2 px-1.5 py-px text-micro font-medium text-ink-secondary">
                      {item.badge}
                    </span>
                  )}
                </dt>
                <dd className="m-0 text-xs leading-relaxed text-ink-secondary">
                  <MdxChildren nodes={item.children} renderMarkdown={renderMarkdown} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )

    case 'test-results': {
      const total = Math.max(1, node.passed + node.failed + node.skipped)
      const passPct = (node.passed / total) * 100
      const failPct = (node.failed / total) * 100
      const skipPct = (node.skipped / total) * 100
      const caseIcon: Record<MdxUiTestStatus, ReactNode> = {
        pass: <CheckCircle2 className="size-3.5 shrink-0 text-status-success" aria-hidden="true" />,
        fail: <XCircle className="size-3.5 shrink-0 text-status-danger" aria-hidden="true" />,
        skip: <MinusCircle className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />,
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2">
            <span className="text-xs font-semibold text-ink-primary">
              {node.title ?? 'Test results'}
            </span>
            <div className="flex flex-wrap items-center gap-2 text-micro font-medium tabular-nums">
              <span className="text-status-success">{node.passed} passed</span>
              {node.failed > 0 && <span className="text-status-danger">{node.failed} failed</span>}
              {node.skipped > 0 && (
                <span className="text-ink-tertiary">{node.skipped} skipped</span>
              )}
              {node.duration && (
                <span className="font-mono text-ink-tertiary">{node.duration}</span>
              )}
            </div>
          </div>
          <div className="px-3.5 py-2.5">
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-l2">
              {passPct > 0 && (
                <div className="bg-status-success" style={{ width: `${passPct}%` }} />
              )}
              {failPct > 0 && <div className="bg-status-danger" style={{ width: `${failPct}%` }} />}
              {skipPct > 0 && (
                <div className="bg-ink-tertiary/40" style={{ width: `${skipPct}%` }} />
              )}
            </div>
          </div>
          {node.cases.length > 0 && (
            <div className="divide-y divide-border-hairline border-t border-border-hairline">
              {node.cases.map((tc, idx) => (
                <div key={idx} className="space-y-1 px-3.5 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {caseIcon[tc.status]}
                      <span className="truncate font-mono text-xs text-ink-primary">{tc.name}</span>
                    </div>
                    {tc.duration && (
                      <span className="shrink-0 font-mono text-micro tabular-nums text-ink-tertiary">
                        {tc.duration}
                      </span>
                    )}
                  </div>
                  {tc.error && (
                    <pre className="m-0 whitespace-pre-wrap break-words rounded-md bg-status-danger/10 px-2.5 py-1.5 font-mono text-micro text-status-danger">
                      {tc.error}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )
    }

    case 'env-vars':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex items-center gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
            <KeyRound className="size-3.5 text-ink-secondary" aria-hidden="true" />
            <span>{node.title ?? 'Environment variables'}</span>
          </div>
          <div className="divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <code className="font-mono text-xs font-semibold text-ink-primary">
                      {item.name}
                    </code>
                    {item.required && (
                      <span className="rounded-full border border-status-warning/30 bg-status-warning/10 px-1.5 py-px text-micro font-medium text-status-warning">
                        required
                      </span>
                    )}
                    {item.secret && (
                      <span className="inline-flex items-center gap-0.5 rounded-full border border-border-hairline bg-surface-l2 px-1.5 py-px text-micro font-medium text-ink-secondary">
                        <Lock className="size-2.5" aria-hidden="true" />
                        secret
                      </span>
                    )}
                  </div>
                  {item.value !== undefined && (
                    <code className="rounded bg-surface-l2 px-1.5 py-0.5 font-mono text-micro text-ink-secondary">
                      {item.secret ? '••••••••' : item.value}
                    </code>
                  )}
                </div>
                {item.description && (
                  <p className="m-0 text-xs text-ink-secondary">{item.description}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'schema':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {(node.title || node.kindLabel) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2">
              <span className="font-mono text-xs font-semibold text-ink-primary">
                {node.title ?? 'Schema'}
              </span>
              {node.kindLabel && (
                <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-px font-mono text-micro text-ink-secondary">
                  {node.kindLabel}
                </span>
              )}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.fields.map((field, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <code className="font-mono text-xs font-semibold text-ink-primary">
                      {field.name}
                      {field.required ? '' : '?'}
                    </code>
                    <code className="rounded bg-status-info/10 px-1.5 py-px font-mono text-micro text-status-info">
                      {field.type}
                    </code>
                    {field.required && (
                      <span className="text-micro font-medium text-status-warning">required</span>
                    )}
                  </div>
                  {field.defaultValue !== undefined && (
                    <span className="font-mono text-micro text-ink-tertiary">
                      = {field.defaultValue}
                    </span>
                  )}
                </div>
                {field.description && (
                  <p className="m-0 text-xs text-ink-secondary">{field.description}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'changelog': {
      const changeBadge: Record<MdxUiChangeType, string> = {
        added: 'border-status-success/30 bg-status-success/10 text-status-success',
        changed: 'border-status-info/30 bg-status-info/10 text-status-info',
        fixed: 'border-status-warning/30 bg-status-warning/10 text-status-warning',
        removed: 'border-status-danger/30 bg-status-danger/10 text-status-danger',
        security: 'border-status-danger/40 bg-status-danger/15 text-status-danger',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {(node.title || node.date) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2">
              <span className="text-xs font-semibold text-ink-primary">
                {node.title ?? 'Changelog'}
              </span>
              {node.date && (
                <span className="font-mono text-micro text-ink-tertiary">{node.date}</span>
              )}
            </div>
          )}
          <ul className="m-0 divide-y divide-border-hairline p-0 list-none">
            {node.changes.map((entry, idx) => (
              <li key={idx} className="flex items-start gap-2.5 px-3.5 py-2 text-xs">
                <span
                  className={cn(
                    'mt-px shrink-0 rounded border px-1.5 py-px text-micro font-semibold',
                    changeBadge[entry.type],
                  )}
                >
                  {badgeLabel(entry.type)}
                </span>
                <div className="min-w-0 flex-1 space-y-1 leading-relaxed text-ink-primary">
                  {entry.scope && (
                    <strong className="mr-1 font-mono text-micro font-semibold text-ink-secondary">
                      {entry.scope}:
                    </strong>
                  )}
                  {entry.children && entry.children.length > 0 ? (
                    <MdxChildren nodes={entry.children} renderMarkdown={renderMarkdown} />
                  ) : (
                    <MdxInlineMarkdown text={entry.text} renderMarkdown={renderMarkdown} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )
    }

    case 'git-commit':
      return (
        <div className="rounded-xl border border-border-hairline bg-surface-l1 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <GitCommitHorizontal
                className="size-4 shrink-0 text-status-info"
                aria-hidden="true"
              />
              <code className="rounded bg-surface-l2 px-1.5 py-0.5 font-mono text-micro font-semibold text-ink-primary">
                {node.hash.slice(0, 9)}
              </code>
              {node.branch && (
                <span className="rounded-full border border-status-info/25 bg-status-info/10 px-2 py-px font-mono text-micro text-status-info">
                  {node.branch}
                </span>
              )}
            </div>
            {(node.files !== undefined ||
              node.additions !== undefined ||
              node.deletions !== undefined) && (
              <div className="flex items-center gap-2 font-mono text-micro tabular-nums">
                {node.files !== undefined && (
                  <span className="text-ink-tertiary">{node.files} files</span>
                )}
                {node.additions !== undefined && (
                  <span className="text-status-success">+{node.additions}</span>
                )}
                {node.deletions !== undefined && (
                  <span className="text-status-danger">-{node.deletions}</span>
                )}
              </div>
            )}
          </div>
          <p className="mt-2 mb-0 text-control font-medium text-ink-primary">{node.message}</p>
          {(node.author || node.date) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-micro text-ink-tertiary">
              {node.author && <span>{node.author}</span>}
              {node.author && node.date && <span>·</span>}
              {node.date && <span>{node.date}</span>}
            </div>
          )}
        </div>
      )

    case 'gauge': {
      const ratio = (node.value - node.min) / Math.max(1e-9, node.max - node.min)
      const pct = Math.max(0, Math.min(1, ratio))
      const radius = 36
      const circumference = Math.PI * radius
      const offset = circumference * (1 - pct)
      const strokeTone: Record<MdxUiTone, string> = {
        neutral: 'text-ink-secondary',
        info: 'text-status-info',
        success: 'text-status-success',
        warning: 'text-status-warning',
        danger: 'text-status-danger',
      }
      return (
        <div className="flex items-center gap-4 rounded-xl border border-border-hairline bg-surface-l1 p-3.5">
          <svg
            viewBox="0 0 92 54"
            className="h-14 w-24 shrink-0"
            role="img"
            aria-label={`${node.label}: ${node.value}${node.unit ?? ''}`}
          >
            <path
              d="M 10 46 A 36 36 0 0 1 82 46"
              fill="none"
              stroke="currentColor"
              strokeWidth="8"
              strokeLinecap="round"
              className="text-surface-l2"
            />
            <path
              d="M 10 46 A 36 36 0 0 1 82 46"
              fill="none"
              stroke="currentColor"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={offset}
              className={strokeTone[node.tone]}
            />
            <text
              x="46"
              y="44"
              textAnchor="middle"
              className="fill-current text-control font-bold text-ink-primary"
            >
              {node.value}
              {node.unit ?? ''}
            </text>
          </svg>
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-semibold text-ink-primary">{node.label}</div>
            <div className="font-mono text-micro tabular-nums text-ink-tertiary">
              Range {node.min}–{node.max}
              {node.unit ?? ''}
            </div>
            {node.caption && <div className="text-xs text-ink-secondary">{node.caption}</div>}
          </div>
        </div>
      )
    }

    case 'heatmap': {
      const allVals = node.rows.flatMap((row) => row.values)
      const maxVal = Math.max(1, ...allVals)
      const heatTone: Record<MdxUiTone, string> = {
        neutral: 'bg-ink-secondary',
        info: 'bg-status-info',
        success: 'bg-status-success',
        warning: 'bg-status-warning',
        danger: 'bg-status-danger',
      }
      return (
        <section className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div
            data-mdx-table-scroll
            className="w-full min-w-0 overflow-x-auto overscroll-x-contain p-3.5"
          >
            <div className="inline-grid gap-1.5">
              {node.columns.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="w-14 shrink-0" />
                  {node.columns.map((col, idx) => (
                    <span
                      key={idx}
                      className="w-7 text-center font-mono text-micro text-ink-tertiary"
                    >
                      {col}
                    </span>
                  ))}
                </div>
              )}
              {node.rows.map((row, rIdx) => (
                <div key={rIdx} className="flex items-center gap-1.5">
                  <span className="w-14 shrink-0 truncate text-right font-mono text-micro text-ink-secondary">
                    {row.label}
                  </span>
                  {row.values.map((val, cIdx) => {
                    const intensity = val <= 0 ? 0.08 : 0.2 + 0.8 * Math.min(1, val / maxVal)
                    return (
                      <Tooltip key={cIdx}>
                        <TooltipTrigger asChild>
                          <span
                            className={cn(
                              'inline-flex h-6 w-7 items-center justify-center rounded font-mono text-micro tabular-nums text-ink-primary',
                              heatTone[node.tone],
                            )}
                            style={{ opacity: intensity }}
                          >
                            {val}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          {`${row.label} ${node.columns[cIdx] ?? cIdx + 1}: ${val}`}
                        </TooltipContent>
                      </Tooltip>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>
      )
    }

    case 'roadmap': {
      const msBadge: Record<MdxUiMilestoneStatus, string> = {
        done: toneBadgeClass.success,
        active: toneBadgeClass.info,
        planned: toneBadgeClass.neutral,
        blocked: toneBadgeClass.danger,
      }
      const msBar: Record<MdxUiMilestoneStatus, string> = {
        done: toneBarClass.success,
        active: toneBarClass.info,
        planned: toneBarClass.neutral,
        blocked: toneBarClass.danger,
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.milestones.map((ms, idx) => (
              <div key={idx} className="space-y-1.5 px-3.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-control font-semibold text-ink-primary">{ms.title}</span>
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold capitalize',
                        msBadge[ms.status],
                      )}
                    >
                      {ms.status}
                    </span>
                  </div>
                  {ms.date && (
                    <span className="font-mono text-micro text-ink-tertiary">{ms.date}</span>
                  )}
                </div>
                {ms.progress !== undefined && (
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-l2">
                      <div
                        className={cn('h-full rounded-full', msBar[ms.status])}
                        style={{ width: `${ms.progress}%` }}
                      />
                    </div>
                    <span className="font-mono text-micro tabular-nums text-ink-tertiary">
                      {ms.progress}%
                    </span>
                  </div>
                )}
                {ms.children.length > 0 && (
                  <div className="space-y-1 text-xs leading-relaxed text-ink-secondary">
                    <MdxChildren nodes={ms.children} renderMarkdown={renderMarkdown} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'pill':
      return (
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
            toneBadgeClass[node.tone],
          )}
        >
          <span>{node.label}</span>
          {node.value && (
            <span className="border-l border-current/20 pl-1.5 font-mono text-micro opacity-85">
              {node.value}
            </span>
          )}
        </span>
      )

    case 'copy-text':
      return <MdxCopyTextNode node={node} />

    case 'timestamp':
      return (
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs',
            toneBadgeClass[node.tone],
          )}
        >
          {node.label && <span className="font-medium opacity-80">{node.label}</span>}
          <time className="font-mono text-xs tabular-nums">{node.value}</time>
          {node.timezone && (
            <span className="font-mono text-micro opacity-70">{node.timezone}</span>
          )}
          {node.relative && <span className="text-micro opacity-75">({node.relative})</span>}
        </span>
      )

    case 'breadcrumb':
      return (
        <nav aria-label="Breadcrumb" className="inline-flex flex-wrap items-center gap-1 text-xs">
          {node.items.map((item, idx) => {
            const isLast = idx === node.items.length - 1
            return (
              <span key={idx} className="inline-flex items-center gap-1">
                {idx > 0 && (
                  <ChevronRight
                    className="size-3 text-ink-tertiary rtl:rotate-180"
                    aria-hidden="true"
                  />
                )}
                {item.href && !isLast ? (
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded px-1 py-0.5 text-ink-secondary no-underline hover:bg-surface-l2 hover:text-ink-primary"
                  >
                    {item.label}
                  </a>
                ) : (
                  <span
                    className={cn(
                      'rounded px-1 py-0.5',
                      isLast ? 'font-semibold text-ink-primary' : 'text-ink-secondary',
                    )}
                  >
                    {item.label}
                  </span>
                )}
              </span>
            )
          })}
        </nav>
      )

    case 'color-swatch':
      return (
        <span className="inline-flex items-center gap-2 rounded-lg border border-border-hairline bg-surface-l1 px-2.5 py-1.5 text-xs">
          <span
            className="size-5 shrink-0 rounded-md border border-border-strong/40 shadow-2xs"
            style={{ backgroundColor: node.hex }}
            aria-hidden="true"
          />
          <span className="flex flex-wrap items-baseline gap-1.5">
            {node.name && <span className="font-semibold text-ink-primary">{node.name}</span>}
            <code className="font-mono text-micro text-ink-secondary">{node.hex}</code>
            {node.token && (
              <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro text-ink-tertiary">
                {node.token}
              </span>
            )}
            {node.contrast && (
              <span className="text-micro text-ink-tertiary">AA {node.contrast}</span>
            )}
            {node.usage && <span className="text-ink-secondary">· {node.usage}</span>}
          </span>
        </span>
      )

    case 'pipeline': {
      const stageBadge: Record<string, string> = {
        pass: toneBadgeClass.success,
        fail: toneBadgeClass.danger,
        running: toneBadgeClass.info,
        pending: toneBadgeClass.neutral,
        skipped: toneBadgeClass.neutral,
      }
      const stageGlyph: Record<string, string> = {
        pass: '✓',
        fail: '✕',
        running: '◉',
        pending: '○',
        skipped: '-',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {(node.title || node.status || node.duration) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
              <span className="font-semibold text-ink-primary">
                {node.title ?? uiText('Pipeline')}
              </span>
              <div className="flex items-center gap-2">
                {node.duration && (
                  <span className="font-mono text-micro text-ink-tertiary">{node.duration}</span>
                )}
                {node.status && (
                  <span
                    className={cn(
                      'rounded-full border px-2 py-px text-micro font-semibold',
                      stageBadge[node.status],
                    )}
                  >
                    {badgeLabel(node.status)}
                  </span>
                )}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-stretch gap-2 p-3">
            {node.stages.map((stage, idx) => (
              <div key={idx} className="flex items-center gap-2">
                {idx > 0 && (
                  <ChevronRight
                    className="size-3.5 shrink-0 text-ink-tertiary rtl:rotate-180"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-[110px] rounded-lg border border-border-hairline bg-surface-l2/40 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink-primary">{stage.name}</span>
                    <span
                      className={cn(
                        'rounded-full border px-1.5 py-px font-mono text-micro font-semibold',
                        stageBadge[stage.status],
                      )}
                    >
                      {stageGlyph[stage.status]}
                    </span>
                  </div>
                  {(stage.duration || stage.detail) && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-micro text-ink-secondary">
                      {stage.duration && <span className="font-mono">{stage.duration}</span>}
                      {stage.detail && <span>{stage.detail}</span>}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'service-status': {
      const healthTone: Record<string, MdxUiTone> = {
        operational: 'success',
        degraded: 'warning',
        outage: 'danger',
        maintenance: 'info',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.services.map((svc, idx) => {
              const tone = healthTone[svc.status] ?? 'neutral'
              return (
                <div
                  key={idx}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn('size-2 rounded-full', toneBarClass[tone])}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-ink-primary">{svc.name}</span>
                    {svc.region && (
                      <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro text-ink-tertiary">
                        {svc.region}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5">
                    {svc.latency && (
                      <span className="font-mono text-micro text-ink-secondary">{svc.latency}</span>
                    )}
                    {svc.uptime && (
                      <span className="font-mono text-micro text-ink-tertiary">{svc.uptime}</span>
                    )}
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold capitalize',
                        toneBadgeClass[tone],
                      )}
                    >
                      {svc.status}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )
    }

    case 'alert-rule': {
      const statusTone: Record<string, MdxUiTone> = {
        firing: 'danger',
        active: 'info',
        silenced: 'neutral',
        ok: 'success',
      }
      const sevTone: Record<string, MdxUiTone> = {
        critical: 'danger',
        high: 'danger',
        medium: 'warning',
        low: 'info',
        info: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-ink-primary">{node.name}</span>
              <span
                className={cn(
                  'rounded-full border px-2 py-px text-micro font-semibold',
                  toneBadgeClass[sevTone[node.severity] ?? 'warning'],
                )}
              >
                {badgeLabel(node.severity)}
              </span>
            </div>
            <span
              className={cn(
                'rounded-full border px-2 py-px text-micro font-semibold',
                toneBadgeClass[statusTone[node.status] ?? 'info'],
              )}
            >
              {badgeLabel(node.status)}
            </span>
          </div>
          <div className="space-y-2 p-3.5 text-xs">
            <pre className="m-0 overflow-x-auto rounded-lg border border-border-hairline bg-surface-l2/70 px-3 py-2 font-mono text-xs text-ink-primary">
              {node.condition}
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-2 text-ink-secondary">
              <div className="flex flex-wrap items-center gap-3">
                {node.threshold && (
                  <span>
                    Threshold:{' '}
                    <strong className="font-mono text-ink-primary">{node.threshold}</strong>
                  </span>
                )}
                {node.window && (
                  <span>
                    Window: <strong className="font-mono text-ink-primary">{node.window}</strong>
                  </span>
                )}
              </div>
              {node.runbookHref && (
                <a
                  href={node.runbookHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-ink-accent no-underline hover:underline"
                >
                  {uiText('Runbook')}
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </section>
      )
    }

    case 'dependency-list': {
      const depTone: Record<string, MdxUiTone> = {
        ok: 'success',
        outdated: 'warning',
        vulnerable: 'danger',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.items.map((dep, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono font-semibold text-ink-primary">{dep.name}</code>
                  <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro text-ink-tertiary">
                    {dep.kind}
                  </span>
                  {dep.license && (
                    <span className="text-micro text-ink-tertiary">{dep.license}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-ink-secondary">
                    {dep.version}
                    {dep.latest && dep.latest !== dep.version ? ` → ${dep.latest}` : ''}
                  </span>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-px text-micro font-semibold capitalize',
                      toneBadgeClass[depTone[dep.status] ?? 'neutral'],
                    )}
                  >
                    {dep.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'permission-matrix':
      return (
        <section className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div
            data-mdx-table-scroll
            className="w-full min-w-0 overflow-x-auto overscroll-x-contain"
          >
            <table className="m-0 w-full min-w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border-hairline bg-surface-l2/40">
                  <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-ink-secondary">
                    {uiText('Role')}
                  </th>
                  {node.columns.map((col, idx) => (
                    <th
                      key={idx}
                      className="whitespace-nowrap px-3 py-2 text-center font-semibold text-ink-secondary"
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {node.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    <td className="px-3 py-2 font-medium text-ink-primary">{row.role}</td>
                    {node.columns.map((_, cIdx) => {
                      const raw = (row.permissions[cIdx] ?? '').trim().toLowerCase()
                      const allowed = ['yes', 'true', 'allow', '✓', '1', 'full'].includes(raw)
                      const denied = ['no', 'false', 'deny', '✕', '0', 'none', '-'].includes(raw)
                      return (
                        <td key={cIdx} className="px-3 py-2 text-center font-mono">
                          {allowed ? (
                            <span className="font-semibold text-status-success">✓</span>
                          ) : denied ? (
                            <span className="text-ink-tertiary">-</span>
                          ) : (
                            <span className="rounded bg-surface-l2 px-1.5 py-px text-micro text-ink-secondary">
                              {row.permissions[cIdx] ?? '-'}
                            </span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )

    case 'benchmark': {
      const maxValue = Math.max(...node.rows.map((r) => Math.max(r.value, r.baseline ?? 0)), 1)
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
              <span className="font-semibold text-ink-primary">{node.title}</span>
              <span className="text-micro text-ink-tertiary">
                {node.lowerIsBetter ? 'Lower is better' : 'Higher is better'}
              </span>
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.rows.map((row, idx) => {
              const unit = row.unit ?? node.unit ?? ''
              const pct = Math.max(4, Math.min(100, Math.round((row.value / maxValue) * 100)))
              const deltaPct =
                row.baseline && row.baseline !== 0
                  ? Math.round(((row.value - row.baseline) / row.baseline) * 100)
                  : undefined
              const improved =
                deltaPct !== undefined
                  ? node.lowerIsBetter
                    ? deltaPct < 0
                    : deltaPct > 0
                  : undefined
              return (
                <div key={idx} className="space-y-1.5 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-ink-primary">{row.name}</span>
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <span className="font-semibold text-ink-primary">
                        {row.value}
                        {unit ? ` ${unit}` : ''}
                      </span>
                      {deltaPct !== undefined && (
                        <span
                          className={cn(
                            'rounded-full border px-1.5 py-px text-micro font-semibold',
                            improved ? toneBadgeClass.success : toneBadgeClass.danger,
                          )}
                        >
                          {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-l2">
                    <div
                      className={cn('h-full rounded-full', toneBarClass[row.tone])}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )
    }

    case 'trace': {
      const spanColor: Record<string, string> = {
        ok: 'bg-status-info',
        slow: 'bg-status-warning',
        error: 'bg-status-danger',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">{node.title ?? uiText('Trace')}</span>
            <span className="font-mono text-micro tabular-nums text-ink-tertiary">
              {node.totalMs} ms total
            </span>
          </div>
          <div className="divide-y divide-border-hairline">
            {node.spans.map((span, idx) => {
              const leftPct = Math.min(98, (span.startMs / node.totalMs) * 100)
              const widthPct = Math.max(
                2,
                Math.min(100 - leftPct, (span.durationMs / node.totalMs) * 100),
              )
              return (
                <div
                  key={idx}
                  className="grid grid-cols-[minmax(120px,1fr)_minmax(140px,1.5fr)_64px] items-center gap-2 px-3.5 py-2 text-xs"
                >
                  <div className="min-w-0 truncate" style={{ paddingLeft: `${span.depth * 12}px` }}>
                    <span className="font-medium text-ink-primary">{span.name}</span>
                    {span.service && (
                      <span className="ml-1.5 text-micro text-ink-tertiary">{span.service}</span>
                    )}
                  </div>
                  <div className="relative h-2.5 overflow-hidden rounded-full bg-surface-l2">
                    <div
                      className={cn('absolute top-0 bottom-0 rounded-full', spanColor[span.status])}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    />
                  </div>
                  <span className="text-right font-mono text-micro tabular-nums text-ink-secondary">
                    {span.durationMs}ms
                  </span>
                </div>
              )
            })}
          </div>
        </section>
      )
    }

    case 'sql-query':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-ink-primary">
                {node.title ?? uiText('SQL Query')}
              </span>
              {node.dialect && (
                <span className="rounded bg-surface-l1 px-1.5 py-px font-mono text-micro uppercase text-ink-secondary">
                  {node.dialect}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 font-mono text-micro text-ink-tertiary">
              {node.duration && <span>{node.duration}</span>}
              {node.rows !== undefined && <span>{node.rows} rows</span>}
            </div>
          </div>
          <pre className="m-0 overflow-x-auto bg-surface-l2/40 p-3.5 font-mono text-xs leading-relaxed text-ink-primary">
            <code>{node.query}</code>
          </pre>
          {node.plan && (
            <div className="border-t border-border-hairline bg-surface-l1 px-3.5 py-2 text-xs text-ink-secondary">
              <span className="font-semibold text-ink-primary">Plan: </span>
              <span className="font-mono text-xs">{node.plan}</span>
            </div>
          )}
        </section>
      )

    case 'vulnerability': {
      const sevTone: Record<string, MdxUiTone> = {
        critical: 'danger',
        high: 'danger',
        medium: 'warning',
        low: 'info',
        info: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  'rounded-full border px-2 py-px text-micro font-semibold',
                  toneBadgeClass[sevTone[node.severity] ?? 'danger'],
                )}
              >
                {badgeLabel(node.severity)}
              </span>
              <code className="font-mono font-semibold text-ink-primary">{node.id}</code>
              {node.cvss !== undefined && (
                <span className="font-mono text-micro text-ink-secondary">
                  CVSS {node.cvss.toFixed(1)}
                </span>
              )}
            </div>
            {node.href && (
              <a
                href={node.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-micro font-medium text-ink-accent no-underline hover:underline"
              >
                {uiText('Advisory')}
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </a>
            )}
          </div>
          <div className="space-y-2 p-3.5 text-xs">
            <div className="text-sm font-semibold text-ink-primary">{node.title}</div>
            {(node.pkg || node.fixedIn) && (
              <div className="flex flex-wrap items-center gap-3 text-ink-secondary">
                {node.pkg && (
                  <span>
                    Package: <code className="font-mono text-ink-primary">{node.pkg}</code>
                  </span>
                )}
                {node.fixedIn && (
                  <span>
                    Fixed in: <code className="font-mono text-status-success">{node.fixedIn}</code>
                  </span>
                )}
              </div>
            )}
            {node.children.length > 0 && (
              <div className="space-y-1 text-ink-secondary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
            )}
          </div>
        </section>
      )
    }

    case 'migration': {
      const migTone: Record<string, MdxUiTone> = {
        applied: 'success',
        pending: 'info',
        'rolled-back': 'warning',
        failed: 'danger',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.steps.map((step, idx) => (
              <div key={idx} className="space-y-1.5 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro text-ink-tertiary">
                      {step.order ?? String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="font-semibold text-ink-primary">{step.title}</span>
                    {!step.reversible && (
                      <span
                        className={cn(
                          'rounded-full border px-1.5 py-px text-micro font-semibold',
                          toneBadgeClass.warning,
                        )}
                      >
                        irreversible
                      </span>
                    )}
                  </div>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-px text-micro font-semibold',
                      toneBadgeClass[migTone[step.status] ?? 'neutral'],
                    )}
                  >
                    {step.status}
                  </span>
                </div>
                {step.children.length > 0 && (
                  <div className="pl-7 text-ink-secondary">
                    <MdxChildren nodes={step.children} renderMarkdown={renderMarkdown} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'stat-row':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="grid grid-cols-2 divide-x divide-y divide-border-hairline sm:grid-cols-4 sm:divide-y-0">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-0.5 px-3.5 py-2.5">
                <div className="text-micro text-ink-tertiary">{item.label}</div>
                <div
                  className={cn('text-base font-semibold tabular-nums', toneTextClass[item.tone])}
                >
                  {item.value}
                </div>
                {item.delta && (
                  <div className="font-mono text-micro text-ink-secondary">{item.delta}</div>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'stacked-bar': {
      const total = node.segments.reduce((sum, s) => sum + s.value, 0) || 1
      return (
        <section className="space-y-2.5 rounded-xl border border-border-hairline bg-surface-l1 p-3.5">
          {node.title && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-ink-primary">{node.title}</span>
              <span className="font-mono text-micro text-ink-tertiary">
                {total}
                {node.unit ? ` ${node.unit}` : ''}
              </span>
            </div>
          )}
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-l2">
            {node.segments.map((seg, idx) => (
              <Tooltip key={idx}>
                <TooltipTrigger asChild>
                  <div
                    className={cn('h-full', toneBarClass[seg.tone])}
                    style={{ width: `${(seg.value / total) * 100}%` }}
                  />
                </TooltipTrigger>
                <TooltipContent>
                  {`${seg.label}: ${seg.value}${node.unit ? ` ${node.unit}` : ''}`}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {node.segments.map((seg, idx) => (
              <span key={idx} className="inline-flex items-center gap-1.5 text-ink-secondary">
                <span
                  className={cn('size-2 rounded-full', toneBarClass[seg.tone])}
                  aria-hidden="true"
                />
                <span className="font-medium text-ink-primary">{seg.label}</span>
                <span className="font-mono text-micro tabular-nums">
                  {seg.value}
                  {node.unit ? ` ${node.unit}` : ''} ({Math.round((seg.value / total) * 100)}%)
                </span>
              </span>
            ))}
          </div>
        </section>
      )
    }

    case 'funnel': {
      const top = Math.max(node.steps[0]?.value ?? 1, ...node.steps.map((s) => s.value), 1)
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="space-y-2 p-3.5 text-xs">
            {node.steps.map((step, idx) => {
              const pct = Math.max(6, Math.round((step.value / top) * 100))
              return (
                <div key={idx} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink-primary">{step.label}</span>
                    <span className="font-mono text-micro tabular-nums text-ink-secondary">
                      {step.value}
                      {node.unit ? ` ${node.unit}` : ''} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-l2">
                    <div
                      className={cn('mx-auto h-full rounded-full', toneBarClass[step.tone])}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {step.note && <div className="text-micro text-ink-tertiary">{step.note}</div>}
                </div>
              )
            })}
          </div>
        </section>
      )
    }

    case 'scorecard': {
      const totalScore = node.rows.reduce((sum, r) => sum + r.score, 0)
      const totalMax = node.rows.reduce((sum, r) => sum + r.max, 0) || 1
      const totalPct = Math.round((totalScore / totalMax) * 100)
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">
              {node.title ?? uiText('Scorecard')}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-micro tabular-nums text-ink-secondary">
                {totalPct}%
              </span>
              {node.grade && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-px text-micro font-bold',
                    toneBadgeClass.success,
                  )}
                >
                  {node.grade}
                </span>
              )}
            </div>
          </div>
          <div className="divide-y divide-border-hairline">
            {node.rows.map((row, idx) => {
              const pct = Math.round((row.score / row.max) * 100)
              return (
                <div key={idx} className="space-y-1.5 px-3.5 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-ink-primary">{row.label}</span>
                      {row.weight && (
                        <span className="text-micro text-ink-tertiary">{row.weight}</span>
                      )}
                    </div>
                    <span className="font-mono text-micro tabular-nums text-ink-secondary">
                      {row.score} / {row.max}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-l2">
                    <div
                      className={cn('h-full rounded-full', toneBarClass[row.tone])}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )
    }

    case 'matrix':
      return (
        <section className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div
            data-mdx-table-scroll
            className="w-full min-w-0 overflow-x-auto overscroll-x-contain"
          >
            <table className="m-0 w-full min-w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border-hairline bg-surface-l2/40">
                  <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-ink-tertiary" />
                  {node.cols.map((col, idx) => (
                    <th
                      key={idx}
                      className="whitespace-nowrap px-3 py-2 text-center font-semibold text-ink-secondary"
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {node.rows.map((rowLabel, rIdx) => (
                  <tr key={rIdx}>
                    <td className="px-3 py-2 font-medium text-ink-primary">{rowLabel}</td>
                    {node.cols.map((_, cIdx) => {
                      const matches = node.cells.filter(
                        (cell) => cell.row === rIdx && cell.col === cIdx,
                      )
                      return (
                        <td key={cIdx} className="px-2.5 py-2 text-center">
                          <div className="flex flex-wrap justify-center gap-1">
                            {matches.length > 0 ? (
                              matches.map((cell, mIdx) => (
                                <span
                                  key={mIdx}
                                  className={cn(
                                    'rounded-md border px-2 py-0.5 text-micro font-medium',
                                    toneBadgeClass[cell.tone],
                                  )}
                                >
                                  {cell.label}
                                </span>
                              ))
                            ) : (
                              <span className="text-ink-tertiary">-</span>
                            )}
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )

    case 'kanban':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-3">
            {node.columns.map((col, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-lg border border-border-hairline bg-surface-l2/40 p-2.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className={cn('font-semibold', toneTextClass[col.tone])}>{col.title}</span>
                  <span className="rounded-full bg-surface-l1 px-1.5 py-px font-mono text-micro text-ink-tertiary">
                    {col.cards.length}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {col.cards.map((card, cIdx) => (
                    <div
                      key={cIdx}
                      className="space-y-1 rounded-lg border border-border-hairline bg-surface-l1 p-2 text-xs"
                    >
                      <div className="font-medium text-ink-primary">
                        <MdxInlineMarkdown text={card.title} renderMarkdown={renderMarkdown} />
                      </div>
                      {card.children && card.children.length > 0 && (
                        <div className="space-y-1 text-ink-secondary">
                          <MdxChildren nodes={card.children} renderMarkdown={renderMarkdown} />
                        </div>
                      )}
                      {(card.tag || card.assignee || card.priority) && (
                        <div className="flex flex-wrap items-center gap-1.5 text-micro text-ink-tertiary">
                          {card.tag && (
                            <span
                              className={cn(
                                'rounded-full border px-1.5 py-px font-medium',
                                toneBadgeClass[card.tone],
                              )}
                            >
                              {card.tag}
                            </span>
                          )}
                          {card.priority && <span className="font-mono">{card.priority}</span>}
                          {card.assignee && <span>@{card.assignee}</span>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )

    case 'decision-record': {
      const adrTone: Record<string, MdxUiTone> = {
        accepted: 'success',
        proposed: 'info',
        deprecated: 'warning',
        superseded: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {node.id && (
                <code className="rounded bg-surface-l1 px-1.5 py-px font-mono text-micro font-semibold text-ink-secondary">
                  {node.id}
                </code>
              )}
              <span className="font-semibold text-ink-primary">{node.title}</span>
            </div>
            <div className="flex items-center gap-2">
              {node.owner && <span className="text-ink-tertiary">{node.owner}</span>}
              {node.date && (
                <span className="font-mono text-micro text-ink-tertiary">{node.date}</span>
              )}
              <span
                className={cn(
                  'rounded-full border px-2 py-px text-micro font-semibold capitalize',
                  toneBadgeClass[adrTone[node.status] ?? 'info'],
                )}
              >
                {node.status}
              </span>
            </div>
          </div>
          <div className="space-y-2.5 p-3.5 text-xs">
            {node.context && (
              <div>
                <div className="font-semibold text-ink-secondary">{uiText('Context')}</div>
                <div className="mt-0.5 text-ink-primary">{node.context}</div>
              </div>
            )}
            {node.decision && (
              <div>
                <div className="font-semibold text-ink-secondary">Decision</div>
                <div className="mt-0.5 text-ink-primary">{node.decision}</div>
              </div>
            )}
            {node.consequences && (
              <div>
                <div className="font-semibold text-ink-secondary">Consequences</div>
                <div className="mt-0.5 text-ink-primary">{node.consequences}</div>
              </div>
            )}
            {node.children.length > 0 && (
              <div className="space-y-1 text-ink-primary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
            )}
          </div>
        </section>
      )
    }

    case 'release-notes': {
      const itemTone: Record<string, MdxUiTone> = {
        feature: 'info',
        fix: 'success',
        breaking: 'danger',
        perf: 'success',
        security: 'warning',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-mono font-semibold text-ink-primary">{node.version}</span>
              {node.channel && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-px text-micro font-semibold',
                    toneBadgeClass.info,
                  )}
                >
                  {node.channel}
                </span>
              )}
            </div>
            {node.date && (
              <span className="font-mono text-micro text-ink-tertiary">{node.date}</span>
            )}
          </div>
          <div className="divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'rounded-full border px-2 py-px text-micro font-semibold',
                      toneBadgeClass[itemTone[item.kind] ?? 'neutral'],
                    )}
                  >
                    {badgeLabel(item.kind)}
                  </span>
                  <span className="font-medium text-ink-primary">
                    <MdxInlineMarkdown text={item.title} renderMarkdown={renderMarkdown} />
                  </span>
                  {item.pr && (
                    <span className="font-mono text-micro text-ink-tertiary">{item.pr}</span>
                  )}
                </div>
                {item.children && item.children.length > 0 ? (
                  <div className="space-y-1 text-ink-secondary">
                    <MdxChildren nodes={item.children} renderMarkdown={renderMarkdown} />
                  </div>
                ) : (
                  item.detail && (
                    <div className="text-ink-secondary">
                      <MdxInlineMarkdown text={item.detail} renderMarkdown={renderMarkdown} />
                    </div>
                  )
                )}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'issue-card': {
      const stateTone: Record<string, MdxUiTone> = {
        open: 'success',
        'in-progress': 'info',
        closed: 'neutral',
        merged: 'info',
      }
      return (
        <section className="space-y-2 rounded-xl border border-border-hairline bg-surface-l1 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <code className="font-mono font-semibold text-ink-secondary">{node.key}</code>
              <span
                className={cn(
                  'rounded-full border px-2 py-px text-micro font-semibold capitalize',
                  toneBadgeClass[stateTone[node.state] ?? 'neutral'],
                )}
              >
                {node.state}
              </span>
              {node.priority && (
                <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro text-ink-secondary">
                  {node.priority}
                </span>
              )}
            </div>
            {node.href && (
              <a
                href={node.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-ink-accent no-underline hover:underline"
              >
                {uiText('Open')}
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </a>
            )}
          </div>
          <div className="text-sm font-semibold text-ink-primary">{node.title}</div>
          {node.children.length > 0 && (
            <div className="text-ink-secondary">
              <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
            </div>
          )}
          {(node.assignee || node.labels.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {node.assignee && (
                <span className="text-micro text-ink-tertiary">@{node.assignee}</span>
              )}
              {node.labels.map((label, idx) => (
                <span
                  key={idx}
                  className="rounded-full border border-border-hairline bg-surface-l2 px-2 py-px text-micro text-ink-secondary"
                >
                  {label}
                </span>
              ))}
            </div>
          )}
        </section>
      )
    }

    case 'pull-request': {
      const prTone: Record<string, MdxUiTone> = {
        open: 'success',
        merged: 'info',
        closed: 'danger',
        draft: 'neutral',
      }
      return (
        <section className="space-y-2 rounded-xl border border-border-hairline bg-surface-l1 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  'rounded-full border px-2 py-px text-micro font-semibold capitalize',
                  toneBadgeClass[prTone[node.state] ?? 'neutral'],
                )}
              >
                {node.state}
              </span>
              <code className="font-mono font-semibold text-ink-secondary">
                {node.number.startsWith('#') ? node.number : `#${node.number}`}
              </code>
              {node.author && <span className="text-ink-tertiary">by {node.author}</span>}
            </div>
            <div className="flex items-center gap-2 font-mono text-micro">
              {node.additions !== undefined && (
                <span className="text-status-success">+{node.additions}</span>
              )}
              {node.deletions !== undefined && (
                <span className="text-status-danger">-{node.deletions}</span>
              )}
              {node.checks && (
                <span className="rounded bg-surface-l2 px-1.5 py-px text-micro text-ink-secondary">
                  {node.checks}
                </span>
              )}
              {node.href && (
                <a
                  href={node.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-ink-accent no-underline hover:underline"
                >
                  PR
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
          <div className="text-sm font-semibold text-ink-primary">{node.title}</div>
          {(node.sourceBranch || node.targetBranch) && (
            <div className="font-mono text-micro text-ink-tertiary">
              {node.sourceBranch ?? 'head'} → {node.targetBranch ?? 'main'}
            </div>
          )}
          {node.children.length > 0 && (
            <div className="text-ink-secondary">
              <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
            </div>
          )}
        </section>
      )
    }

    case 'empty-state':
      return (
        <section className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong/70 bg-surface-l1/70 px-6 py-7 text-center">
          {node.badge && (
            <span
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-micro font-semibold',
                toneBadgeClass[node.tone],
              )}
            >
              {node.badge}
            </span>
          )}
          <div className="text-sm font-semibold text-ink-primary">{node.title}</div>
          {node.children && node.children.length > 0 ? (
            <div className="max-w-md space-y-2 text-xs leading-relaxed text-ink-secondary">
              <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
            </div>
          ) : (
            node.description && (
              <p className="m-0 max-w-md text-xs leading-relaxed text-ink-secondary">
                <MdxInlineMarkdown text={node.description} renderMarkdown={renderMarkdown} />
              </p>
            )
          )}
          {node.actionLabel &&
            (node.href ? (
              <a
                href={node.href}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center gap-1 rounded-lg border border-border-hairline bg-surface-l2 px-3 py-1.5 text-xs font-medium text-ink-primary no-underline hover:bg-control-hover"
              >
                {node.actionLabel}
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </a>
            ) : (
              <span className="mt-1 rounded-lg border border-border-hairline bg-surface-l2 px-3 py-1.5 text-xs font-medium text-ink-secondary">
                {node.actionLabel}
              </span>
            ))}
        </section>
      )

    case 'feature-grid':
      return (
        <section className="space-y-2.5">
          {node.title && <div className="text-xs font-semibold text-ink-primary">{node.title}</div>}
          <div
            className={cn(
              'grid grid-cols-1 gap-2.5',
              node.cols === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2',
            )}
          >
            {node.items.map((item, idx) => (
              <div
                key={idx}
                className="space-y-1.5 rounded-xl border border-border-hairline bg-surface-l1 p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">{item.title}</span>
                  {item.badge && (
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[item.tone],
                      )}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                {item.children.length > 0 && (
                  <div className="text-ink-secondary">
                    <MdxChildren nodes={item.children} renderMarkdown={renderMarkdown} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'pricing-table':
      return (
        <section className="space-y-2.5">
          {node.title && <div className="text-xs font-semibold text-ink-primary">{node.title}</div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {node.plans.map((plan, idx) => (
              <div
                key={idx}
                className={cn(
                  'space-y-3 rounded-xl border p-4 text-xs',
                  plan.highlighted
                    ? 'border-ink-accent/60 bg-surface-l2/60'
                    : 'border-border-hairline bg-surface-l1',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-ink-primary">{plan.name}</span>
                  {plan.badge && (
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        plan.highlighted ? toneBadgeClass.info : toneBadgeClass.neutral,
                      )}
                    >
                      {plan.badge}
                    </span>
                  )}
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-xl font-bold tabular-nums text-ink-primary">
                    {plan.price}
                  </span>
                  {plan.period && <span className="text-ink-tertiary">/{plan.period}</span>}
                </div>
                {plan.features.length > 0 && (
                  <ul className="m-0 list-none space-y-1.5 p-0 text-ink-secondary">
                    {plan.features.map((feat, fIdx) => (
                      <li key={fIdx} className="flex items-start gap-1.5">
                        <span className="text-status-success">✓</span>
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'api-param-list':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.params.map((param, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono font-semibold text-ink-primary">{param.name}</code>
                  <code className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro text-ink-secondary">
                    {param.type}
                  </code>
                  {param.location && (
                    <span className="rounded-full border border-border-hairline px-1.5 py-px font-mono text-micro text-ink-tertiary">
                      {badgeLabel(param.location)}
                    </span>
                  )}
                  {param.required && (
                    <span className="text-micro font-semibold text-status-warning">required</span>
                  )}
                  {param.defaultValue && (
                    <span className="font-mono text-micro text-ink-tertiary">
                      default: {param.defaultValue}
                    </span>
                  )}
                </div>
                {param.description && <div className="text-ink-secondary">{param.description}</div>}
              </div>
            ))}
          </div>
        </section>
      )

    case 'keyboard-shortcuts':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.shortcuts.map((item, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="text-ink-primary">{item.action}</span>
                  {item.scope && (
                    <span className="rounded bg-surface-l2 px-1.5 py-px text-micro text-ink-tertiary">
                      {item.scope}
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1">
                  {item.keys.map((key, kIdx) => (
                    <kbd
                      key={kIdx}
                      className="rounded border border-border-strong/60 bg-surface-l2 px-1.5 py-0.5 font-mono text-micro font-semibold text-ink-primary shadow-2xs"
                    >
                      {key}
                    </kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </section>
      )

    case 'slot': {
      const hasLiveNodes = Boolean(node.resolvedChildren && node.resolvedChildren.length > 0)
      return (
        <div
          data-mdx-slot={node.name}
          data-mdx-slot-rev={node.liveRevision}
          className="min-w-0 space-y-2"
        >
          {hasLiveNodes ? (
            <MdxChildren nodes={node.resolvedChildren!} renderMarkdown={renderMarkdown} />
          ) : node.resolvedText !== undefined ? (
            <span className="text-control leading-relaxed text-ink-primary">
              {node.resolvedText}
            </span>
          ) : node.children.length > 0 ? (
            <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
          ) : node.fallback ? (
            <span className="text-xs text-ink-secondary">{node.fallback}</span>
          ) : null}
        </div>
      )
    }

    case 'signal-action':
      return <MdxSignalActionNode node={node} />

    case 'idea-card': {
      const stageTone: Record<typeof node.stage, MdxUiTone> = {
        spark: 'info',
        exploring: 'neutral',
        recommended: 'success',
        validated: 'success',
        parked: 'warning',
      }
      const impactTone: Record<'high' | 'medium' | 'low', MdxUiTone> = {
        high: 'success',
        medium: 'info',
        low: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="space-y-2.5 p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles className="size-3.5 shrink-0 text-status-info" aria-hidden="true" />
                  <h4 className="m-0 text-sm font-semibold text-ink-primary">{node.title}</h4>
                </div>
                {node.summary && (
                  <p className="m-0 text-xs leading-relaxed text-ink-secondary">{node.summary}</p>
                )}
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full border px-2 py-0.5 text-micro font-semibold',
                  toneBadgeClass[stageTone[node.stage]],
                )}
              >
                {node.stage}
              </span>
            </div>
            {(node.impact || node.effort || node.confidence || node.audience) && (
              <div className="flex flex-wrap items-center gap-1.5 text-micro">
                {node.impact && (
                  <span
                    className={cn(
                      'rounded-md border px-2 py-0.5 font-medium',
                      toneBadgeClass[impactTone[node.impact]],
                    )}
                  >
                    Impact: {node.impact}
                  </span>
                )}
                {node.effort && (
                  <span className="rounded-md border border-border-hairline bg-surface-l2 px-2 py-0.5 font-medium text-ink-secondary">
                    Effort: {node.effort.toUpperCase()}
                  </span>
                )}
                {node.confidence && (
                  <span className="rounded-md border border-border-hairline bg-surface-l2 px-2 py-0.5 font-medium text-ink-secondary">
                    Confidence: {node.confidence}
                  </span>
                )}
                {node.audience && (
                  <span className="rounded-md border border-border-hairline bg-surface-l2 px-2 py-0.5 text-ink-secondary">
                    For: {node.audience}
                  </span>
                )}
              </div>
            )}
            {node.children.length > 0 && (
              <div className="space-y-1.5 text-control leading-relaxed text-ink-primary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
            )}
          </div>
          {node.nextStep && (
            <div className="border-t border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs text-ink-secondary">
              <span className="font-semibold text-ink-primary">{uiText('Next step:')}</span>{' '}
              {node.nextStep}
            </div>
          )}
        </section>
      )
    }

    case 'feasibility': {
      const verdictTone: Record<typeof node.verdict, MdxUiTone> = {
        feasible: 'success',
        conditional: 'warning',
        risky: 'danger',
        blocked: 'danger',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2">
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-semibold text-ink-primary">
                {node.title ?? uiText('Feasibility')}
              </div>
              {node.summary && <div className="text-xs text-ink-secondary">{node.summary}</div>}
            </div>
            <div className="flex items-center gap-1.5">
              {node.effort && (
                <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-0.5 text-micro font-semibold text-ink-secondary">
                  {uiText('Effort')} {node.effort.toUpperCase()}
                </span>
              )}
              <span
                className={cn(
                  'rounded-full border px-2 py-0.5 text-micro font-semibold',
                  toneBadgeClass[verdictTone[node.verdict]],
                )}
              >
                {node.verdict}
              </span>
            </div>
          </div>
          <div className="divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-1.5 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">{item.dimension}</span>
                  <div className="flex items-center gap-1.5">
                    {item.effort && (
                      <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro uppercase text-ink-tertiary">
                        {item.effort}
                      </span>
                    )}
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[verdictTone[item.verdict]],
                      )}
                    >
                      {badgeLabel(item.verdict)}
                    </span>
                  </div>
                </div>
                {item.detail && <div className="text-ink-secondary">{item.detail}</div>}
                {item.mitigation && (
                  <div className="rounded-lg border border-status-info/25 bg-status-info/10 px-2.5 py-1.5 text-xs text-ink-primary">
                    <span className="font-semibold text-status-info">{uiText('Mitigation:')}</span>{' '}
                    {item.mitigation}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'scope-fence': {
      const cols = [
        node.inScope.length > 0
          ? { label: 'In scope (v1)', items: node.inScope, tone: 'success' as const, mark: '+' }
          : null,
        node.outOfScope.length > 0
          ? {
              label: 'Out of scope / Non-goals',
              items: node.outOfScope,
              tone: 'danger' as const,
              mark: '−',
            }
          : null,
        node.later.length > 0
          ? { label: 'Later / Stretch', items: node.later, tone: 'info' as const, mark: '→' }
          : null,
      ].filter((col): col is NonNullable<typeof col> => col !== null)
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div
            className={cn(
              'grid grid-cols-1 divide-y divide-border-hairline sm:divide-x sm:divide-y-0',
              cols.length === 3 ? 'sm:grid-cols-3' : cols.length === 2 ? 'sm:grid-cols-2' : '',
            )}
          >
            {cols.map((col) => (
              <div key={col.label} className="space-y-2 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className={cn('text-micro font-semibold', toneTextClass[col.tone])}>
                    {col.label}
                  </span>
                  <span className="text-micro tabular-nums text-ink-tertiary">
                    {col.items.length}
                  </span>
                </div>
                <ul className="m-0 list-none space-y-1.5 p-0 text-ink-primary">
                  {col.items.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2 leading-relaxed">
                      <span
                        className={cn('shrink-0 font-mono font-bold', toneTextClass[col.tone])}
                        aria-hidden="true"
                      >
                        {col.mark}
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'assumption-list': {
      const statusTone: Record<(typeof node.items)[number]['status'], MdxUiTone> = {
        unvalidated: 'warning',
        validating: 'info',
        validated: 'success',
        invalidated: 'danger',
      }
      const riskTone: Record<'high' | 'medium' | 'low', MdxUiTone> = {
        high: 'danger',
        medium: 'warning',
        low: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
            {node.title ?? uiText('Assumptions')}
          </div>
          <div className="divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-1.5 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={cn(
                      'rounded-full border px-2 py-px text-micro font-semibold',
                      toneBadgeClass[statusTone[item.status]],
                    )}
                  >
                    {badgeLabel(item.status)}
                  </span>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-px text-micro font-semibold',
                      toneBadgeClass[riskTone[item.risk]],
                    )}
                  >
                    {badgeLabel(item.risk)} risk
                  </span>
                  {item.owner && (
                    <span className="text-micro text-ink-tertiary">
                      {uiText('Owner:')} {item.owner}
                    </span>
                  )}
                </div>
                <div className="font-medium leading-relaxed text-ink-primary">{item.statement}</div>
                {item.test && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-semibold text-ink-primary">Validation test:</span>{' '}
                    {item.test}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'hypothesis': {
      const statusTone: Record<typeof node.status, MdxUiTone> = {
        draft: 'neutral',
        proposed: 'info',
        testing: 'warning',
        proven: 'success',
        disproven: 'danger',
      }
      const rows = [
        node.belief ? { label: 'We believe', text: node.belief } : null,
        node.change ? { label: 'If we', text: node.change } : null,
        node.outcome ? { label: 'Then', text: node.outcome } : null,
        node.metric ? { label: 'Measured by', text: node.metric } : null,
      ].filter((r): r is { label: string; text: string } => r !== null)
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2">
            <span className="text-xs font-semibold text-ink-primary">
              {node.title ?? uiText('Hypothesis')}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {node.confidence && (
                <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-px text-micro font-medium text-ink-secondary">
                  Confidence: {node.confidence}
                </span>
              )}
              {node.effort && (
                <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-px text-micro font-medium text-ink-secondary">
                  Effort: {node.effort.toUpperCase()}
                </span>
              )}
              <span
                className={cn(
                  'rounded-full border px-2 py-px text-micro font-semibold',
                  toneBadgeClass[statusTone[node.status]],
                )}
              >
                {badgeLabel(node.status)}
              </span>
            </div>
          </div>
          <div className="space-y-2 p-3.5 text-xs">
            {rows.map((row) => (
              <div key={row.label} className="grid grid-cols-1 gap-1 sm:grid-cols-[96px_1fr]">
                <span className="text-micro font-semibold text-ink-tertiary">{row.label}</span>
                <span className="leading-relaxed text-ink-primary">{row.text}</span>
              </div>
            ))}
            {node.children.length > 0 && (
              <div className="pt-1 text-ink-secondary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
            )}
            {node.killCriteria && (
              <div className="rounded-lg border border-status-warning/30 bg-status-warning/10 px-2.5 py-1.5 text-xs text-ink-primary">
                <span className="font-semibold text-status-warning">Stop / Kill criteria:</span>{' '}
                {node.killCriteria}
              </div>
            )}
          </div>
        </section>
      )
    }

    case 'open-questions': {
      const statusTone: Record<(typeof node.items)[number]['status'], MdxUiTone> = {
        open: 'info',
        answered: 'success',
        deferred: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
            <span>{node.title ?? uiText('Open questions')}</span>
            <span className="text-micro font-normal tabular-nums text-ink-tertiary">
              {node.items.length}
            </span>
          </div>
          <div className="divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-2 px-3.5 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.blocking && (
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass.danger,
                      )}
                    >
                      {uiText('Blocking')}
                    </span>
                  )}
                  <span
                    className={cn(
                      'rounded-full border px-2 py-px text-micro font-semibold',
                      toneBadgeClass[statusTone[item.status]],
                    )}
                  >
                    {badgeLabel(item.status)}
                  </span>
                  {item.owner && (
                    <span className="text-micro text-ink-tertiary">
                      {uiText('Owner:')} {item.owner}
                    </span>
                  )}
                </div>
                <div className="font-semibold leading-snug text-ink-primary">{item.question}</div>
                {item.children.length > 0 && (
                  <div className="text-ink-secondary">
                    <MdxChildren nodes={item.children} renderMarkdown={renderMarkdown} />
                  </div>
                )}
                {item.options.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.options.map((opt, oIdx) => (
                      <span
                        key={oIdx}
                        className={cn(
                          'rounded-md border px-2 py-0.5 text-micro',
                          item.defaultOption === opt
                            ? 'border-status-info/40 bg-status-info/10 font-medium text-status-info'
                            : 'border-border-hairline bg-surface-l2 text-ink-secondary',
                        )}
                      >
                        {opt}
                        {item.defaultOption === opt ? ' (default)' : ''}
                      </span>
                    ))}
                  </div>
                )}
                {item.defaultOption && !item.options.includes(item.defaultOption) && (
                  <div className="text-micro text-ink-tertiary">
                    Default if unanswered:{' '}
                    <span className="font-medium text-ink-primary">{item.defaultOption}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'tradeoff-matrix': {
      const hasWeights = node.rows.some((row) => Boolean(row.weight))
      return (
        <section className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              <span>{node.title}</span>
              {node.recommended && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-px text-micro font-semibold',
                    toneBadgeClass.success,
                  )}
                >
                  Recommended: {node.recommended}
                </span>
              )}
            </div>
          )}
          <div
            data-mdx-table-scroll
            className="w-full min-w-0 overflow-x-auto overscroll-x-contain"
          >
            <table className="w-full min-w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border-hairline bg-surface-l2/40 text-micro text-ink-tertiary">
                  <th className="whitespace-nowrap px-3 py-2 font-semibold">Criterion</th>
                  {hasWeights && (
                    <th className="whitespace-nowrap px-3 py-2 font-semibold">Weight</th>
                  )}
                  {node.options.map((opt) => {
                    const isRec = node.recommended === opt
                    return (
                      <th
                        key={opt}
                        className={cn(
                          'whitespace-nowrap px-3 py-2 font-semibold',
                          isRec && 'bg-status-success/10 text-status-success',
                        )}
                      >
                        {opt}
                        {isRec ? ' ★' : ''}
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {node.rows.map((row, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2 font-medium text-ink-primary">{row.criterion}</td>
                    {hasWeights && (
                      <td className="px-3 py-2 text-micro text-ink-tertiary">
                        {row.weight ?? '-'}
                      </td>
                    )}
                    {node.options.map((opt, colIdx) => {
                      const val = row.values[colIdx] ?? '-'
                      const isWinner = row.winner === opt
                      const isRec = node.recommended === opt
                      return (
                        <td
                          key={opt}
                          className={cn(
                            'px-3 py-2 text-ink-secondary',
                            isRec && 'bg-status-success/5',
                            isWinner && 'font-semibold text-ink-primary',
                          )}
                        >
                          {val}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )
    }

    case 'user-journey':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
            <span>{node.title ?? uiText('User journey')}</span>
            {node.persona && (
              <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-px text-micro font-medium text-ink-secondary">
                {node.persona}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2.5 p-3 sm:grid-cols-2 lg:grid-cols-3">
            {node.stages.map((stage, idx) => (
              <div
                key={idx}
                className="flex flex-col gap-2 rounded-lg border border-border-hairline bg-surface-l2/40 p-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border-hairline bg-surface-l1 text-micro font-semibold tabular-nums text-ink-secondary">
                      {idx + 1}
                    </span>
                    <span className="font-semibold text-ink-primary">{stage.stage}</span>
                  </div>
                  {stage.touchpoint && (
                    <span
                      className={cn(
                        'shrink-0 rounded-full border px-1.5 py-px text-micro font-medium',
                        toneBadgeClass[stage.tone],
                      )}
                    >
                      {stage.touchpoint}
                    </span>
                  )}
                </div>
                {stage.actor && (
                  <div className="text-micro text-ink-tertiary">
                    {uiText('Actor:')} {stage.actor}
                  </div>
                )}
                {stage.pain && (
                  <div className="rounded-md border border-status-warning/25 bg-status-warning/10 px-2 py-1 text-xs text-ink-primary">
                    <span className="font-semibold text-status-warning">Pain:</span> {stage.pain}
                  </div>
                )}
                {stage.opportunity && (
                  <div className="rounded-md border border-status-info/25 bg-status-info/10 px-2 py-1 text-xs text-ink-primary">
                    <span className="font-semibold text-status-info">Idea:</span>{' '}
                    {stage.opportunity}
                  </div>
                )}
                {stage.outcome && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-semibold text-status-success">Outcome:</span>{' '}
                    {stage.outcome}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'priority-map': {
      const quadrants: Array<{
        key: (typeof node.items)[number]['quadrant']
        label: string
        subtitle: string
        tone: MdxUiTone
      }> = [
        {
          key: 'quick-wins',
          label: 'Quick wins',
          subtitle: 'High impact · Low effort',
          tone: 'success',
        },
        {
          key: 'big-bets',
          label: 'Big bets',
          subtitle: 'High impact · High effort',
          tone: 'info',
        },
        {
          key: 'fill-ins',
          label: 'Fill-ins',
          subtitle: 'Low impact · Low effort',
          tone: 'neutral',
        },
        {
          key: 'defer',
          label: 'Defer / Avoid',
          subtitle: 'Low impact · High effort',
          tone: 'warning',
        },
      ]
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="grid grid-cols-1 gap-2.5 p-3 sm:grid-cols-2">
            {quadrants.map((q) => {
              const qItems = node.items.filter((item) => item.quadrant === q.key)
              return (
                <div
                  key={q.key}
                  className="space-y-2 rounded-lg border border-border-hairline bg-surface-l2/40 p-3 text-xs"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={cn('font-semibold', toneTextClass[q.tone])}>{q.label}</span>
                    <span className="text-micro text-ink-tertiary">{q.subtitle}</span>
                  </div>
                  {qItems.length === 0 ? (
                    <div className="text-micro italic text-ink-tertiary">{uiText('None')}</div>
                  ) : (
                    <ul className="m-0 list-none space-y-1.5 p-0">
                      {qItems.map((item, idx) => (
                        <li
                          key={idx}
                          className="rounded-md border border-border-hairline bg-surface-l1 px-2.5 py-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-medium text-ink-primary">
                              {item.recommended ? '★ ' : ''}
                              {item.title}
                            </span>
                            {item.tag && (
                              <span
                                className={cn(
                                  'rounded-full border px-1.5 py-px text-micro font-medium',
                                  toneBadgeClass[q.tone],
                                )}
                              >
                                {item.tag}
                              </span>
                            )}
                          </div>
                          {item.note && (
                            <div className="mt-0.5 text-micro text-ink-secondary">{item.note}</div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )
    }

    case 'concept-shift':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-2 p-3.5 text-xs">
                {item.area && <div className="font-semibold text-ink-primary">{item.area}</div>}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-border-hairline border-l-[3px] border-l-status-warning bg-surface-l2/40 p-2.5">
                    <div className="mb-1 text-micro font-semibold text-ink-tertiary">
                      {node.beforeLabel}
                    </div>
                    <div className="leading-relaxed text-ink-secondary">{item.before}</div>
                  </div>
                  <div className="rounded-lg border border-border-hairline border-l-[3px] border-l-status-success bg-status-success/5 p-2.5">
                    <div className="mb-1 text-micro font-semibold text-status-success">
                      {node.afterLabel}
                    </div>
                    <div className="leading-relaxed text-ink-primary">{item.after}</div>
                  </div>
                </div>
                {item.impact && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-semibold text-ink-primary">Why it matters:</span>{' '}
                    {item.impact}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'wireframe': {
      const topRegions = node.regions.filter((r) => r.area === 'header' || r.area === 'banner')
      const sidebarRegions = node.regions.filter((r) => r.area === 'sidebar')
      const mainRegions = node.regions.filter((r) => r.area === 'main')
      const asideRegions = node.regions.filter((r) => r.area === 'aside')
      const bottomRegions = node.regions.filter((r) => r.area === 'footer' || r.area === 'actions')
      const renderZone = (region: (typeof node.regions)[number], key: string) => (
        <div
          key={key}
          className={cn(
            'space-y-1.5 rounded-lg border border-dashed p-2.5 text-xs',
            region.tone === 'neutral'
              ? 'border-border-strong/70 bg-surface-l2/45'
              : toneBadgeClass[region.tone],
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-mono text-micro font-semibold text-ink-primary">
              {region.label}
            </span>
            <div className="flex items-center gap-1">
              {region.badge && (
                <span className="rounded border border-border-hairline bg-surface-l1 px-1.5 py-px text-micro text-ink-secondary">
                  {region.badge}
                </span>
              )}
              <span className="font-mono text-micro text-ink-tertiary">
                {badgeLabel(region.area)}
              </span>
            </div>
          </div>
          {region.note && <div className="text-micro text-ink-secondary">{region.note}</div>}
          {region.items.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {region.items.map((item, iIdx) => (
                <span
                  key={iIdx}
                  className="rounded border border-border-hairline bg-surface-l1/90 px-2 py-0.5 text-micro text-ink-primary"
                >
                  {item}
                </span>
              ))}
            </div>
          )}
        </div>
      )
      const middleCols =
        node.device === 'mobile'
          ? 'grid-cols-1'
          : sidebarRegions.length > 0 && asideRegions.length > 0
            ? 'grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]'
            : sidebarRegions.length > 0
              ? 'grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)]'
              : asideRegions.length > 0
                ? 'grid-cols-1 sm:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)]'
                : 'grid-cols-1'
      return (
        <figure
          className={cn(
            'm-0 overflow-hidden rounded-xl border border-border-hairline bg-surface-l1',
            node.device === 'mobile' && 'mx-auto max-w-xs',
            node.device === 'modal' && 'mx-auto max-w-lg shadow-sm',
            node.device === 'panel' && 'max-w-md',
          )}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/70 px-3 py-1.5">
            <div className="flex items-center gap-2">
              {node.device === 'desktop' && (
                <span className="inline-flex items-center gap-1" aria-hidden="true">
                  <span className="size-2 rounded-full bg-border-strong" />
                  <span className="size-2 rounded-full bg-border-strong" />
                  <span className="size-2 rounded-full bg-border-strong" />
                </span>
              )}
              <span className="text-xs font-semibold text-ink-primary">
                {node.title ?? uiText('Wireframe')}
              </span>
            </div>
            <span className="rounded bg-surface-l1 px-1.5 py-px font-mono text-micro text-ink-tertiary">
              {badgeLabel(node.device)}
            </span>
          </div>
          <div className="space-y-2 p-3">
            {topRegions.map((r, i) => renderZone(r, `top-${i}`))}
            {(sidebarRegions.length > 0 || mainRegions.length > 0 || asideRegions.length > 0) && (
              <div className={cn('grid gap-2', middleCols)}>
                {sidebarRegions.length > 0 && (
                  <div className="space-y-2">
                    {sidebarRegions.map((r, i) => renderZone(r, `side-${i}`))}
                  </div>
                )}
                {mainRegions.length > 0 && (
                  <div className="space-y-2">
                    {mainRegions.map((r, i) => renderZone(r, `main-${i}`))}
                  </div>
                )}
                {asideRegions.length > 0 && (
                  <div className="space-y-2">
                    {asideRegions.map((r, i) => renderZone(r, `aside-${i}`))}
                  </div>
                )}
              </div>
            )}
            {bottomRegions.map((r, i) => renderZone(r, `bot-${i}`))}
          </div>
          {node.caption && (
            <figcaption className="border-t border-border-hairline bg-surface-l2/40 px-3 py-1.5 text-micro text-ink-tertiary">
              {node.caption}
            </figcaption>
          )}
        </figure>
      )
    }

    case 'problem-frame': {
      const urgencyTone: Record<string, MdxUiTone> = {
        high: 'danger',
        medium: 'warning',
        low: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">{node.title}</span>
            <span
              className={cn(
                'rounded-full border px-2 py-px text-micro font-semibold',
                toneBadgeClass[urgencyTone[node.urgency] ?? 'warning'],
              )}
            >
              {badgeLabel(node.urgency)} urgency
            </span>
          </div>
          <div className="space-y-2.5 p-3.5 text-xs">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {node.who && (
                <div className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2.5">
                  <div className="mb-0.5 text-micro font-semibold text-ink-tertiary">Affected</div>
                  <div className="text-ink-primary">{node.who}</div>
                </div>
              )}
              {node.problem && (
                <div className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2.5">
                  <div className="mb-0.5 text-micro font-semibold text-ink-tertiary">Problem</div>
                  <div className="text-ink-primary">{node.problem}</div>
                </div>
              )}
              {node.rootCause && (
                <div className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2.5">
                  <div className="mb-0.5 text-micro font-semibold text-ink-tertiary">
                    Root cause
                  </div>
                  <div className="text-ink-primary">{node.rootCause}</div>
                </div>
              )}
              {node.costOfInaction && (
                <div className="rounded-lg border border-status-warning/25 bg-status-warning/10 p-2.5">
                  <div className="mb-0.5 text-micro font-semibold text-status-warning">
                    Cost of inaction
                  </div>
                  <div className="text-ink-primary">{node.costOfInaction}</div>
                </div>
              )}
            </div>
            {node.evidence && (
              <div className="text-xs text-ink-secondary">
                <span className="font-semibold text-ink-primary">{uiText('Evidence:')}</span>{' '}
                {node.evidence}
              </div>
            )}
            {node.children.length > 0 && (
              <div className="space-y-1.5 text-control leading-relaxed text-ink-primary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
            )}
          </div>
        </section>
      )
    }

    case 'persona':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  'inline-flex size-6 items-center justify-center rounded-full border text-micro font-semibold uppercase',
                  toneBadgeClass[node.tone],
                )}
              >
                {node.name.slice(0, 2)}
              </span>
              <span className="font-semibold text-ink-primary">{node.name}</span>
              {node.role && <span className="text-ink-tertiary">· {node.role}</span>}
            </div>
            {node.context && (
              <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-px text-micro text-ink-secondary">
                {node.context}
              </span>
            )}
          </div>
          <div className="space-y-2.5 p-3.5 text-xs">
            {node.quote && (
              <blockquote className="m-0 border-l-2 border-border-strong pl-2.5 italic text-ink-secondary">
                “{node.quote}”
              </blockquote>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {node.goal && (
                <div className="rounded-lg border border-status-success/25 bg-status-success/5 p-2.5">
                  <div className="mb-0.5 text-micro font-semibold text-status-success">
                    {uiText('Goal')}
                  </div>
                  <div className="text-ink-primary">{node.goal}</div>
                </div>
              )}
              {node.pain && (
                <div className="rounded-lg border border-status-warning/25 bg-status-warning/10 p-2.5">
                  <div className="mb-0.5 text-micro font-semibold text-status-warning">
                    Friction
                  </div>
                  <div className="text-ink-primary">{node.pain}</div>
                </div>
              )}
            </div>
            {node.needs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-micro font-semibold text-ink-tertiary">
                  {uiText('Needs:')}
                </span>
                {node.needs.map((need, idx) => (
                  <span
                    key={idx}
                    className="rounded-full border border-border-hairline bg-surface-l2 px-2 py-0.5 text-micro text-ink-primary"
                  >
                    {need}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
      )

    case 'scenario':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">{node.title}</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {node.actor && (
                <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-px text-micro text-ink-secondary">
                  {node.actor}
                </span>
              )}
              {node.outcome && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-px text-micro font-semibold',
                    toneBadgeClass[node.tone],
                  )}
                >
                  {node.outcome}
                </span>
              )}
            </div>
          </div>
          <div className="space-y-2 p-3.5 text-xs">
            <dl className="m-0 space-y-1.5">
              {node.given && (
                <div className="grid grid-cols-[64px_1fr] gap-2">
                  <dt className="font-mono text-micro font-semibold text-ink-tertiary">Given</dt>
                  <dd className="m-0 text-ink-primary">{node.given}</dd>
                </div>
              )}
              {node.when && (
                <div className="grid grid-cols-[64px_1fr] gap-2">
                  <dt className="font-mono text-micro font-semibold text-status-info">
                    {uiText('When')}
                  </dt>
                  <dd className="m-0 text-ink-primary">{node.when}</dd>
                </div>
              )}
              {node.then && (
                <div className="grid grid-cols-[64px_1fr] gap-2">
                  <dt className="font-mono text-micro font-semibold text-status-success">
                    {uiText('Then')}
                  </dt>
                  <dd className="m-0 text-ink-primary">{node.then}</dd>
                </div>
              )}
            </dl>
            {node.edgeCase && (
              <div className="rounded-md border border-status-warning/25 bg-status-warning/10 px-2.5 py-1.5 text-xs text-ink-primary">
                <span className="font-semibold text-status-warning">{uiText('Edge case:')}</span>{' '}
                {node.edgeCase}
              </div>
            )}
            {node.children.length > 0 && (
              <div className="space-y-1.5 text-control leading-relaxed text-ink-primary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
            )}
          </div>
        </section>
      )

    case 'decision-tree':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="space-y-2.5 p-3.5 text-xs">
            <div className="rounded-lg border border-border-strong/60 bg-surface-l2/60 px-3 py-2 font-semibold text-ink-primary">
              {node.root}
            </div>
            <div className="space-y-1.5 border-l-2 border-border-hairline pl-3">
              {node.branches.map((branch, idx) => (
                <div
                  key={idx}
                  className={cn(
                    'space-y-1 rounded-lg border p-2.5',
                    branch.recommended
                      ? 'border-status-success/40 bg-status-success/5'
                      : 'border-border-hairline bg-surface-l2/30',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-ink-primary">If {branch.condition}</span>
                    <div className="flex items-center gap-1.5">
                      {branch.recommended && (
                        <span
                          className={cn(
                            'rounded-full border px-2 py-px text-micro font-semibold',
                            toneBadgeClass.success,
                          )}
                        >
                          {uiText('Recommended')}
                        </span>
                      )}
                      <span
                        className={cn(
                          'rounded-full border px-2 py-px text-micro font-semibold',
                          toneBadgeClass[branch.tone],
                        )}
                      >
                        → {branch.outcome}
                      </span>
                    </div>
                  </div>
                  {branch.action && (
                    <div className="text-xs text-ink-secondary">
                      <span className="font-semibold text-ink-primary">Next:</span> {branch.action}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )

    case 'non-goals':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
            <span>{node.title ?? uiText('Non-goals')}</span>
            <span className="rounded-full border border-border-hairline bg-surface-l1 px-2 py-px font-mono text-micro text-ink-tertiary">
              {node.items.length} excluded
            </span>
          </div>
          <div className="divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex items-start gap-2">
                  <span
                    className="mt-0.5 font-mono text-micro font-bold text-status-danger"
                    aria-hidden="true"
                  >
                    ✕
                  </span>
                  <span className="font-medium text-ink-primary">{item.item}</span>
                </div>
                {item.reason && (
                  <div className="pl-5 text-xs text-ink-secondary">{item.reason}</div>
                )}
                {item.revisitWhen && (
                  <div className="pl-5 text-micro text-ink-tertiary">
                    <span className="font-semibold text-ink-secondary">
                      {uiText('Revisit when:')}
                    </span>{' '}
                    {item.revisitWhen}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'risk-register': {
      const lvlTone: Record<string, MdxUiTone> = {
        high: 'danger',
        medium: 'warning',
        low: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.items.map((item, idx) => (
              <div key={idx} className="space-y-1.5 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">{item.risk}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[lvlTone[item.likelihood] ?? 'warning'],
                      )}
                    >
                      L: {item.likelihood}
                    </span>
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[lvlTone[item.impact] ?? 'warning'],
                      )}
                    >
                      I: {item.impact}
                    </span>
                    {item.owner && (
                      <span className="text-micro text-ink-tertiary">{item.owner}</span>
                    )}
                  </div>
                </div>
                {item.mitigation && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-semibold text-ink-primary">{uiText('Mitigation:')}</span>{' '}
                    {item.mitigation}
                  </div>
                )}
                {item.fallback && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-semibold text-status-warning">{uiText('Fallback:')}</span>{' '}
                    {item.fallback}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'tracer-bullet':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">{node.title}</span>
            {node.effort && (
              <span className="rounded bg-surface-l1 px-1.5 py-px font-mono text-micro text-ink-secondary">
                {uiText('Effort')} {node.effort.toUpperCase()}
              </span>
            )}
          </div>
          <div className="space-y-2.5 p-3.5 text-xs">
            {node.goal && <div className="text-control text-ink-primary">{node.goal}</div>}
            {node.layers.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-micro font-semibold text-ink-tertiary">Path:</span>
                {node.layers.map((layer, idx) => (
                  <span key={idx} className="inline-flex items-center gap-1.5">
                    <span className="rounded-md border border-status-info/30 bg-status-info/10 px-2 py-0.5 font-mono text-micro font-medium text-ink-primary">
                      {layer}
                    </span>
                    {idx < node.layers.length - 1 && (
                      <span className="text-ink-tertiary" aria-hidden="true">
                        →
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {node.proves && (
                <div className="rounded-lg border border-status-success/25 bg-status-success/5 p-2.5">
                  <div className="mb-0.5 text-micro font-semibold text-status-success">Proves</div>
                  <div className="text-ink-primary">{node.proves}</div>
                </div>
              )}
              {node.demo && (
                <div className="rounded-lg border border-border-hairline bg-surface-l2/40 p-2.5">
                  <div className="mb-0.5 text-micro font-semibold text-ink-tertiary">Demo</div>
                  <div className="text-ink-primary">{node.demo}</div>
                </div>
              )}
            </div>
            {node.cuts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-micro font-semibold text-ink-tertiary">Stubbed / cut:</span>
                {node.cuts.map((cut, idx) => (
                  <span
                    key={idx}
                    className="rounded-full border border-border-hairline bg-surface-l2 px-2 py-0.5 text-micro text-ink-secondary"
                  >
                    {cut}
                  </span>
                ))}
              </div>
            )}
            {node.exitCriteria && (
              <div className="text-xs text-ink-secondary">
                <span className="font-semibold text-ink-primary">{uiText('Exit criteria:')}</span>{' '}
                {node.exitCriteria}
              </div>
            )}
            {node.children.length > 0 && (
              <div className="space-y-1.5 text-control leading-relaxed text-ink-primary">
                <MdxChildren nodes={node.children} renderMarkdown={renderMarkdown} />
              </div>
            )}
          </div>
        </section>
      )

    case 'slice-plan': {
      const sliceTone: Record<string, MdxUiTone> = {
        now: 'success',
        next: 'info',
        later: 'warning',
        optional: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.slices.map((slice, idx) => (
              <div key={idx} className="space-y-1.5 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro font-semibold text-ink-secondary">
                      {slice.slice}
                    </span>
                    <span className="font-semibold text-ink-primary">{slice.title}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {slice.effort && (
                      <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro uppercase text-ink-secondary">
                        {slice.effort}
                      </span>
                    )}
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[sliceTone[slice.status] ?? 'info'],
                      )}
                    >
                      {badgeLabel(slice.status)}
                    </span>
                  </div>
                </div>
                {slice.value && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-semibold text-ink-primary">Value:</span> {slice.value}
                  </div>
                )}
                {slice.verification && (
                  <div className="text-xs text-ink-secondary">
                    <span className="font-semibold text-status-success">{uiText('Verify:')}</span>{' '}
                    {slice.verification}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'system-flow':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.hops.map((hop, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border-hairline bg-surface-l2 font-mono text-micro text-ink-tertiary">
                    {idx + 1}
                  </span>
                  <span className="rounded-md border border-border-hairline bg-surface-l2/60 px-2 py-0.5 font-mono text-micro font-semibold text-ink-primary">
                    {hop.from}
                  </span>
                  <span className="text-ink-tertiary" aria-hidden="true">
                    →
                  </span>
                  <span className="rounded-md border border-border-hairline bg-surface-l2/60 px-2 py-0.5 font-mono text-micro font-semibold text-ink-primary">
                    {hop.to}
                  </span>
                  {hop.protocol && (
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px font-mono text-micro font-semibold',
                        toneBadgeClass[hop.tone],
                      )}
                    >
                      {hop.protocol}
                    </span>
                  )}
                  {hop.label && <span className="font-medium text-ink-primary">{hop.label}</span>}
                </div>
                {(hop.data || hop.note) && (
                  <div className="pl-7 text-xs text-ink-secondary">
                    {hop.data && (
                      <span>
                        <span className="font-semibold text-ink-primary">Payload:</span>{' '}
                        <code className="font-mono text-micro">{hop.data}</code>
                      </span>
                    )}
                    {hop.data && hop.note && <span> · </span>}
                    {hop.note && <span>{hop.note}</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )

    case 'blast-radius': {
      const impactTone: Record<string, MdxUiTone> = {
        high: 'danger',
        medium: 'warning',
        low: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">
              {node.title ?? uiText('Blast radius')}
            </span>
            <span
              className={cn(
                'rounded-full border px-2 py-px text-micro font-semibold',
                toneBadgeClass[impactTone[node.risk] ?? 'warning'],
              )}
            >
              {badgeLabel(node.risk)} risk
            </span>
          </div>
          <div className="divide-y divide-border-hairline">
            {node.surfaces.map((surface, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">{surface.surface}</span>
                  <div className="flex items-center gap-1.5">
                    {surface.compat && (
                      <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro text-ink-secondary">
                        {surface.compat}
                      </span>
                    )}
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[impactTone[surface.impact] ?? 'warning'],
                      )}
                    >
                      {badgeLabel(surface.impact)}
                    </span>
                  </div>
                </div>
                {surface.change && (
                  <div className="text-xs text-ink-secondary">{surface.change}</div>
                )}
              </div>
            ))}
          </div>
          {node.rollback && (
            <div className="border-t border-border-hairline bg-surface-l2/40 px-3.5 py-2 text-xs text-ink-secondary">
              <span className="font-semibold text-ink-primary">{uiText('Rollback:')}</span>{' '}
              {node.rollback}
            </div>
          )}
        </section>
      )
    }

    case 'dependency-map': {
      const kindTone: Record<string, MdxUiTone> = {
        requires: 'info',
        blocks: 'danger',
        unlocks: 'success',
        external: 'warning',
      }
      const statusTone: Record<string, MdxUiTone> = {
        ready: 'success',
        pending: 'warning',
        blocked: 'danger',
        unknown: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div className="divide-y divide-border-hairline">
            {node.links.map((link, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[kindTone[link.kind] ?? 'info'],
                      )}
                    >
                      {badgeLabel(link.kind)}
                    </span>
                    <span className="font-semibold text-ink-primary">{link.item}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {link.owner && (
                      <span className="text-micro text-ink-tertiary">{link.owner}</span>
                    )}
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[statusTone[link.status] ?? 'neutral'],
                      )}
                    >
                      {badgeLabel(link.status)}
                    </span>
                  </div>
                </div>
                {link.note && <div className="text-xs text-ink-secondary">{link.note}</div>}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'success-criteria':
      return (
        <section className="min-w-0 max-w-full overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          {node.title && (
            <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
              {node.title}
            </div>
          )}
          <div
            data-mdx-table-scroll
            className="w-full min-w-0 overflow-x-auto overscroll-x-contain"
          >
            <table className="m-0 w-full min-w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border-hairline bg-surface-l2/40 text-left text-micro text-ink-tertiary">
                  <th className="whitespace-nowrap px-3 py-2 font-semibold">{uiText('Metric')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-semibold">
                    {uiText('Baseline')}
                  </th>
                  <th className="whitespace-nowrap px-3 py-2 font-semibold">{uiText('Target')}</th>
                  <th className="whitespace-nowrap px-3 py-2 font-semibold">Measurement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {node.items.map((item, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2 font-medium text-ink-primary">
                      <span>{item.metric}</span>
                      {item.mustHave && (
                        <span
                          className={cn(
                            'ml-1.5 rounded-full border px-1.5 py-px text-micro font-semibold',
                            toneBadgeClass.info,
                          )}
                        >
                          Must-have
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-ink-secondary">
                      {item.baseline ?? '-'}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs font-semibold text-status-success">
                      {item.target}
                    </td>
                    <td className="px-3 py-2 text-ink-secondary">{item.method ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )

    case 'rollout-plan': {
      const phaseTone: Record<string, MdxUiTone> = {
        ready: 'info',
        active: 'success',
        planned: 'neutral',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">
              {node.title ?? uiText('Rollout plan')}
            </span>
            {node.flag && (
              <code className="rounded border border-border-hairline bg-surface-l1 px-2 py-px font-mono text-micro text-ink-secondary">
                flag: {node.flag}
              </code>
            )}
          </div>
          <div className="divide-y divide-border-hairline">
            {node.phases.map((phase, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex size-5 items-center justify-center rounded-full border border-border-hairline bg-surface-l2 font-mono text-micro text-ink-tertiary">
                      {idx + 1}
                    </span>
                    <span className="font-semibold text-ink-primary">{phase.phase}</span>
                    {phase.audience && (
                      <span className="text-micro text-ink-secondary">· {phase.audience}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {phase.duration && (
                      <span className="font-mono text-micro text-ink-tertiary">
                        {phase.duration}
                      </span>
                    )}
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px text-micro font-semibold',
                        toneBadgeClass[phaseTone[phase.status] ?? 'neutral'],
                      )}
                    >
                      {badgeLabel(phase.status)}
                    </span>
                  </div>
                </div>
                {phase.gate && (
                  <div className="pl-7 text-xs text-ink-secondary">
                    <span className="font-semibold text-ink-primary">{uiText('Gate:')}</span>{' '}
                    {phase.gate}
                  </div>
                )}
              </div>
            ))}
          </div>
          {node.rollback && (
            <div className="border-t border-border-hairline bg-surface-l2/40 px-3.5 py-2 text-xs text-ink-secondary">
              <span className="font-semibold text-status-warning">{uiText('Rollback:')}</span>{' '}
              {node.rollback}
            </div>
          )}
        </section>
      )
    }

    case 'effort-breakdown': {
      const confTone: Record<string, MdxUiTone> = {
        high: 'success',
        medium: 'warning',
        low: 'danger',
      }
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">
              {node.title ?? uiText('Effort breakdown')}
            </span>
            <div className="flex items-center gap-1.5">
              {node.total && (
                <span className="rounded bg-surface-l1 px-2 py-px font-mono text-micro font-semibold text-ink-primary">
                  {node.total}
                </span>
              )}
              {node.confidence && (
                <span
                  className={cn(
                    'rounded-full border px-2 py-px text-micro font-semibold',
                    toneBadgeClass[confTone[node.confidence] ?? 'warning'],
                  )}
                >
                  {badgeLabel(node.confidence)} confidence
                </span>
              )}
            </div>
          </div>
          <div className="divide-y divide-border-hairline">
            {node.tasks.map((task, idx) => (
              <div key={idx} className="space-y-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-ink-primary">{task.area}</span>
                  <div className="flex items-center gap-1.5">
                    {task.owner && (
                      <span className="text-micro text-ink-tertiary">{task.owner}</span>
                    )}
                    {task.size && (
                      <span className="rounded bg-surface-l2 px-1.5 py-px font-mono text-micro uppercase text-ink-secondary">
                        {task.size}
                      </span>
                    )}
                    {task.estimate && (
                      <span className="font-mono text-micro font-semibold text-ink-primary">
                        {task.estimate}
                      </span>
                    )}
                  </div>
                </div>
                {task.note && <div className="text-xs text-ink-secondary">{task.note}</div>}
              </div>
            ))}
          </div>
        </section>
      )
    }

    case 'state-flow':
      return (
        <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
            <span className="font-semibold text-ink-primary">
              {node.title ?? uiText('State flow')}
            </span>
            {node.initial && (
              <span className="font-mono text-micro text-ink-tertiary">
                start: <strong className="text-ink-primary">{node.initial}</strong>
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3">
            {node.states.map((st, idx) => {
              const isInitial = node.initial === st.state
              return (
                <div
                  key={idx}
                  className="space-y-1.5 rounded-lg border border-border-hairline bg-surface-l2/40 p-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span
                      className={cn(
                        'rounded-full border px-2 py-px font-mono text-micro font-semibold',
                        toneBadgeClass[st.tone],
                      )}
                    >
                      {st.state}
                    </span>
                    <div className="flex items-center gap-1">
                      {isInitial && (
                        <span className="rounded bg-surface-l1 px-1.5 py-px text-micro font-semibold text-ink-secondary">
                          {uiText('Start')}
                        </span>
                      )}
                      {st.terminal && (
                        <span className="rounded bg-surface-l1 px-1.5 py-px text-micro font-semibold text-ink-tertiary">
                          End
                        </span>
                      )}
                    </div>
                  </div>
                  {st.description && (
                    <div className="text-xs text-ink-secondary">{st.description}</div>
                  )}
                  {st.transitions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-micro text-ink-tertiary">→</span>
                      {st.transitions.map((next, nIdx) => (
                        <span
                          key={nIdx}
                          className="rounded border border-border-hairline bg-surface-l1 px-1.5 py-px font-mono text-micro text-ink-primary"
                        >
                          {next}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )

    default:
      return (
        <MdxDynamicNodeView
          node={node}
          renderChildren={(children) => (
            <MdxChildren nodes={children} renderMarkdown={renderMarkdown} />
          )}
        />
      )
  }
}

function MdxSignalActionNode({ node }: { node: Extract<MdxUiNode, { kind: 'signal-action' }> }) {
  const uiText = useInterfaceText()

  const runtime = useContext(MdxSignalsContext)
  const [busy, setBusy] = useState(false)
  const [pendingConfirm, setPendingConfirm] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null,
  )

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
        setPendingConfirm(res.summary ?? `Run "${node.event}" on ${node.signal}?`)
        return
      }
      setPendingConfirm(null)
      setFeedback({ tone: 'success', text: 'Done' })
      window.setTimeout(() => setFeedback(null), 2000)
    } catch (error) {
      setPendingConfirm(null)
      setFeedback({
        tone: 'danger',
        text: error instanceof Error ? error.message : 'Action failed',
      })
    } finally {
      setBusy(false)
    }
  }

  const handlePress = () => {
    if (disabled) return
    if (node.confirm && !pendingConfirm) {
      setPendingConfirm(`Confirm "${node.label}"?`)
      return
    }
    void run(false)
  }

  return (
    <span
      data-mdx-signal-action={`${node.signal}:${node.event}`}
      className="inline-flex flex-wrap items-center gap-1.5 align-middle"
    >
      {pendingConfirm ? (
        <span className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-status-warning/35 bg-status-warning/10 px-2.5 py-1 text-xs text-ink-primary">
          <span className="max-w-64 truncate">{pendingConfirm}</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(true)}
            className="rounded bg-ink-primary px-2 py-0.5 text-micro font-medium text-surface-l1 hover:opacity-90 disabled:opacity-50"
          >
            {busy ? uiText('Running…') : uiText('Confirm')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setPendingConfirm(null)}
            className="rounded border border-border-hairline px-2 py-0.5 text-micro font-medium text-ink-secondary hover:bg-control-hover"
          >
            {uiText('Cancel')}
          </button>
        </span>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              onClick={handlePress}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium motion-safe:transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                toneBadgeClass[node.tone],
                'hover:brightness-105',
              )}
            >
              <span>{busy ? uiText('Running…') : node.label}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {!runtime?.supported
              ? 'Live MDX signals require a newer runtime'
              : `${node.signal} → ${node.event}`}
          </TooltipContent>
        </Tooltip>
      )}
      {feedback && (
        <span
          role="status"
          className={cn(
            'text-micro font-medium',
            feedback.tone === 'success' ? 'text-status-success' : 'text-status-danger',
          )}
        >
          {feedback.text}
        </span>
      )}
    </span>
  )
}

function MdxCopyTextNode({ node }: { node: Extract<MdxUiNode, { kind: 'copy-text' }> }) {
  const uiText = useInterfaceText()

  const [copied, setCopied] = useState(false)
  const display = node.masked ? '••••••••' : node.value
  const handleCopy = () => {
    void copyTextToClipboard(node.value).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border-hairline bg-surface-l1 px-2.5 py-1 text-xs">
      {node.label && <span className="font-medium text-ink-secondary">{node.label}</span>}
      <span className={cn('truncate text-ink-primary', node.monospace && 'font-mono text-xs')}>
        {display}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={copied ? uiText('Copied') : 'Copy text'}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded hover:bg-control-hover text-ink-secondary hover:text-ink-primary"
      >
        {copied ? (
          <Check className="size-3 text-status-success" aria-hidden="true" />
        ) : (
          <Copy className="size-3" aria-hidden="true" />
        )}
      </button>
    </span>
  )
}

function MdxAccordionNode({
  node,
  renderMarkdown,
}: {
  node: Extract<MdxUiNode, { kind: 'accordion' }>
  renderMarkdown?: (text: string) => ReactNode
}) {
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
    <section className="overflow-hidden rounded-xl border border-border-hairline bg-surface-l1">
      {node.title && (
        <div className="border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs font-semibold text-ink-primary">
          {node.title}
        </div>
      )}
      <div className="divide-y divide-border-hairline">
        {node.items.map((item, idx) => {
          const isOpen = openIndices.has(idx)
          return (
            <div key={idx}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggle(idx)}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-control font-medium text-ink-primary hover:bg-surface-l2/50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ChevronRight
                    className={cn(
                      'size-3.5 shrink-0 text-ink-tertiary transition-transform',
                      isOpen ? 'rotate-90' : 'rtl:rotate-180',
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.title}</span>
                </span>
                {item.badge && (
                  <span className="shrink-0 rounded-full border border-border-hairline bg-surface-l2 px-2 py-px text-micro text-ink-secondary">
                    {item.badge}
                  </span>
                )}
              </button>
              {isOpen && (
                <div className="space-y-2 border-t border-border-hairline bg-surface-l2/20 px-3.5 py-3 text-control leading-relaxed text-ink-primary">
                  <MdxChildren nodes={item.children} renderMarkdown={renderMarkdown} />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

const INLINE_FRIENDLY_NODE_KINDS = new Set<MdxUiNode['kind']>([
  'badge',
  'file-ref',
  'kbd',
  'status-dot',
  'rating',
  'avatar',
  'tag-list',
  'pill',
  'copy-text',
  'timestamp',
  'color-swatch',
  'breadcrumb',
  'signal-action',
])

export function MdxUiBlockView({
  block,
  source: _source,
  renderMarkdown,
  onOpenFile,
  mdxSignals,
  className,
  inline = false,
}: {
  block: MdxUiBlock
  source: string
  renderMarkdown?: (text: string) => ReactNode
  onOpenFile?: (path: string) => void
  mdxSignals?: MdxSignalsRuntime
  className?: string
  inline?: boolean
}) {
  const inheritedSignals = useContext(MdxSignalsContext)
  const effectiveSignals = mdxSignals ?? inheritedSignals
  const resolvedBlock = useMemo(
    () => resolveMdxUiBlock(block, effectiveSignals?.signals),
    [block, effectiveSignals?.signals],
  )

  if (inline) {
    const isPhrasingOnly = resolvedBlock.nodes.every((node) =>
      INLINE_FRIENDLY_NODE_KINDS.has(node.kind),
    )
    return (
      <MdxSignalsContext.Provider value={effectiveSignals}>
        <MdxUiOpenFileContext.Provider value={onOpenFile}>
          <span
            data-mdx-ui-block
            data-mdx-ui-inline
            className={cn(
              'not-prose',
              isPhrasingOnly
                ? 'inline-flex max-w-full flex-wrap items-center gap-1.5 align-middle'
                : 'my-2 block w-full min-w-0 space-y-2',
              className,
            )}
          >
            {resolvedBlock.nodes.map((node, index) => (
              <MdxNodeView key={index} node={node} renderMarkdown={renderMarkdown} />
            ))}
          </span>
        </MdxUiOpenFileContext.Provider>
      </MdxSignalsContext.Provider>
    )
  }

  return (
    <div data-mdx-ui-block className={cn('not-prose my-3 min-w-0 max-w-full', className)}>
      <MdxSignalsContext.Provider value={effectiveSignals}>
        <MdxUiOpenFileContext.Provider value={onOpenFile}>
          <div className="min-w-0 space-y-3">
            {resolvedBlock.nodes.map((node, index) => (
              <MdxNodeView key={index} node={node} renderMarkdown={renderMarkdown} />
            ))}
          </div>
        </MdxUiOpenFileContext.Provider>
      </MdxSignalsContext.Provider>
    </div>
  )
}
