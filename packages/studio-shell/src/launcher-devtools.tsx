import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Binary,
  Braces,
  CalendarClock,
  Clipboard,
  Clock,
  Copy,
  Fingerprint,
  GitCompareArrows,
  KeyRound,
  Palette,
  RefreshCw,
  Regex,
} from 'lucide-react'
import { Badge, Button, Checkbox, Input, Kbd, Textarea } from '@dovo/studio-ui'
import { copyTextToClipboard, readTextFromClipboard } from '@dovo/studio-ui/clipboard'
import { formatRelativeTime } from './launcher-clipboard-helpers'
import { LAUNCHER_FOOTER_BAR, LAUNCHER_HEADER_BAR } from './launcher-thread-style'
import { launcherUtilities } from './launcher-utilities'
import {
  formatJsonTool,
  generateBulkIds,
  parseEpochOrIsoInput,
  type JsonToolAction,
  type LocalIdKind,
} from './launcher-refinements'

export type DevToolMode =
  | 'jwt'
  | 'regex'
  | 'color'
  | 'diff'
  | 'cron'
  | 'codec'
  | 'time'
  | 'ids'
  | 'json'

export type DecodedJwt = {
  header: Record<string, unknown>
  payload: Record<string, unknown>
  exp?: number
  iat?: number
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | undefined {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
    const pad = normalized.length % 4 ? '='.repeat(4 - (normalized.length % 4)) : ''
    const binary = atob(normalized + pad)
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

export function decodeJwtLocal(token: string): DecodedJwt | undefined {
  const parts = token.trim().split('.')
  if (parts.length !== 3 || !parts[0] || !parts[1]) return undefined
  const header = decodeBase64UrlJson(parts[0])
  const payload = decodeBase64UrlJson(parts[1])
  if (!header || !payload) return undefined
  const exp = typeof payload.exp === 'number' ? payload.exp * 1000 : undefined
  const iat = typeof payload.iat === 'number' ? payload.iat * 1000 : undefined
  return { header, payload, exp, iat }
}

export function hexContrastRatio(hex: string): { white: number; black: number } | undefined {
  const clean = hex.trim().replace(/^#/, '')
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.length === 6
        ? clean
        : undefined
  if (!full || !/^[0-9a-f]{6}$/i.test(full)) return undefined
  const channel = (start: number) => {
    const s = parseInt(full.slice(start, start + 2), 16) / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  const lum = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
  return {
    white: Number((1.05 / (lum + 0.05)).toFixed(2)),
    black: Number(((lum + 0.05) / 0.05).toFixed(2)),
  }
}

export type DiffLine = { kind: 'same' | 'add' | 'remove'; text: string }

export function computeLineDiff(left: string, right: string): DiffLine[] {
  const a = left ? left.split(/\r?\n/).slice(0, 300) : []
  const b = right ? right.split(/\r?\n/).slice(0, 300) : []
  const m = a.length
  const n = b.length
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]! })
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push({ kind: 'remove', text: a[i]! })
      i++
    } else {
      out.push({ kind: 'add', text: b[j]! })
      j++
    }
  }
  while (i < m) out.push({ kind: 'remove', text: a[i++]! })
  while (j < n) out.push({ kind: 'add', text: b[j++]! })
  return out
}

function parseCronField(field: string, min: number, max: number): Set<number> | undefined {
  const result = new Set<number>()
  for (const part of field.split(',')) {
    const [rangePart, stepPart] = part.split('/')
    const step = stepPart ? Number(stepPart) : 1
    if (!Number.isInteger(step) || step <= 0) return undefined
    let start = min
    let end = max
    if (rangePart && rangePart !== '*') {
      const [a, b] = rangePart.split('-')
      start = Number(a)
      end = b !== undefined ? Number(b) : start
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < min ||
        end > max ||
        start > end
      )
        return undefined
    }
    for (let v = start; v <= end; v += step) result.add(v)
  }
  return result.size ? result : undefined
}

export function nextCronRuns(expr: string, count = 5, fromMs = Date.now()): Date[] | undefined {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== 5) return undefined
  const minutes = parseCronField(fields[0]!, 0, 59)
  const hours = parseCronField(fields[1]!, 0, 23)
  const dom = parseCronField(fields[2]!, 1, 31)
  const months = parseCronField(fields[3]!, 1, 12)
  const dow = parseCronField(fields[4]!, 0, 6)
  if (!minutes || !hours || !dom || !months || !dow) return undefined
  const runs: Date[] = []
  const cursor = new Date(fromMs)
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)
  // Scan up to 1 year (525,600 minutes) bounded for safety
  for (let step = 0; step < 525_600 && runs.length < count; step++) {
    if (
      months.has(cursor.getMonth() + 1) &&
      dom.has(cursor.getDate()) &&
      dow.has(cursor.getDay()) &&
      hours.has(cursor.getHours()) &&
      minutes.has(cursor.getMinutes())
    ) {
      runs.push(new Date(cursor.getTime()))
    }
    cursor.setMinutes(cursor.getMinutes() + 1)
  }
  return runs
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToUtf8(encoded: string): string {
  const normalized = encoded.trim().replace(/-/g, '+').replace(/_/g, '/')
  const pad = normalized.length % 4 ? '='.repeat(4 - (normalized.length % 4)) : ''
  const binary = atob(normalized + pad)
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

export function LauncherDevTools({
  initialMode,
  initialDiff,
  back,
  dismiss,
}: {
  initialMode: DevToolMode
  initialDiff?: { left: string; right: string }
  back: () => void
  dismiss: () => void
}) {
  const uiText = useInterfaceText()

  const [mode, setMode] = useState<DevToolMode>(initialMode)
  const [jwtInput, setJwtInput] = useState('')
  const [pattern, setPattern] = useState('\\b[A-Z]{2,}-\\d+\\b')
  const [flags, setFlags] = useState('g')
  const [sample, setSample] = useState('Fixed ENG-42 and ENG-108 before release.')
  const [color, setColor] = useState('#3b82f6')
  const [diffLeft, setDiffLeft] = useState(initialDiff?.left ?? '')
  const [diffRight, setDiffRight] = useState(initialDiff?.right ?? '')
  const [cronExpr, setCronExpr] = useState('*/15 9-17 * * 1-5')
  const [codecInput, setCodecInput] = useState('Hello, Dovo Studio!')
  const [timeInput, setTimeInput] = useState(() => String(Math.floor(Date.now() / 1000)))
  const [idKind, setIdKind] = useState<LocalIdKind>('uuid')
  const [idCount, setIdCount] = useState(5)
  const [generatedIds, setGeneratedIds] = useState<string[]>(() => generateBulkIds('uuid', 5))
  const [jsonInput, setJsonInput] = useState('{\n  "z": 1,\n  "a": [true, "dovo"]\n}')
  const [jsonAction, setJsonAction] = useState<JsonToolAction>('pretty2')
  const [jsonSortKeys, setJsonSortKeys] = useState(false)
  const [copied, setCopied] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [mode])

  const copyValue = (value: string, label: string) => {
    setCopied(label)
    void copyTextToClipboard(value).catch(() => {})
  }

  const jwt = useMemo(() => decodeJwtLocal(jwtInput), [jwtInput])

  const regexResult = useMemo(() => {
    if (!pattern) return { matches: [] as string[], error: '' }
    try {
      const safeFlags = flags.replace(/[^gimsuy]/g, '')
      const re = new RegExp(pattern, safeFlags.includes('g') ? safeFlags : safeFlags + 'g')
      const matches: string[] = []
      for (const m of sample.matchAll(re)) {
        matches.push(m[0])
        if (matches.length >= 100) break
      }
      return { matches, error: '' }
    } catch (err) {
      return { matches: [] as string[], error: err instanceof Error ? err.message : String(err) }
    }
  }, [pattern, flags, sample])

  const colorFormats = useMemo(() => launcherUtilities(color).slice(0, 6), [color])
  const contrast = useMemo(() => hexContrastRatio(color), [color])
  const diffLines = useMemo(() => computeLineDiff(diffLeft, diffRight), [diffLeft, diffRight])
  const cronRuns = useMemo(() => nextCronRuns(cronExpr, 5), [cronExpr])
  const parsedTime = useMemo(() => parseEpochOrIsoInput(timeInput), [timeInput])
  const jsonResult = useMemo(
    () => formatJsonTool(jsonInput, { action: jsonAction, sortKeys: jsonSortKeys }),
    [jsonInput, jsonAction, jsonSortKeys],
  )
  const codecOutputs = useMemo(() => {
    const out: { label: string; value: string }[] = []
    if (!codecInput) return out
    try {
      out.push({ label: 'Base64 Encode', value: utf8ToBase64(codecInput) })
    } catch {
      // ignore
    }
    try {
      out.push({ label: 'Base64 Decode', value: base64ToUtf8(codecInput) })
    } catch {
      // not valid base64
    }
    try {
      out.push({ label: 'URL Encode', value: encodeURIComponent(codecInput) })
    } catch {
      // ignore
    }
    try {
      const decoded = decodeURIComponent(codecInput)
      if (decoded !== codecInput) out.push({ label: 'URL Decode', value: decoded })
    } catch {
      // not valid url encoding
    }
    return out
  }, [codecInput])

  return (
    <section
      className="flex h-full flex-col"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          back()
        }
      }}
    >
      <header className={LAUNCHER_HEADER_BAR}>
        <Button size="icon-sm" variant="ghost" aria-label={uiText('Back')} onClick={back}>
          <ArrowLeft size={15} />
        </Button>
        <h2 className="shrink-0 text-xs font-semibold tracking-tight text-ink-primary">DevTools</h2>
        <div className="ml-auto flex items-center gap-0.5 overflow-x-auto rounded-[var(--radius-control)] border border-border-hairline bg-surface-l1 p-0.5">
          {(
            [
              ['jwt', 'JWT', KeyRound],
              ['regex', 'Regex', Regex],
              ['color', 'Color', Palette],
              ['diff', 'Diff', GitCompareArrows],
              ['cron', 'Cron', CalendarClock],
              ['codec', 'Codec', Binary],
              ['time', 'Time', Clock],
              ['ids', 'IDs', Fingerprint],
              ['json', 'JSON', Braces],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              className={
                'inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-inner)] px-2 py-1 text-micro font-medium transition-colors ' +
                (mode === id
                  ? 'bg-surface-l3 text-ink-primary shadow-sm'
                  : 'text-ink-tertiary hover:text-ink-primary')
              }
              onClick={() => setMode(id)}
            >
              <Icon size={11} />
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
        {mode === 'jwt' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-micro font-medium text-ink-secondary">
                Decode JWT locally (never leaves this device)
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-micro"
                onClick={() =>
                  void readTextFromClipboard()
                    .then((text) => {
                      if (text) setJwtInput(text.trim())
                    })
                    .catch(() => {})
                }
              >
                <Clipboard size={12} /> Paste clipboard
              </Button>
            </div>
            <Textarea
              aria-label="JWT token"
              placeholder="Paste eyJhbGciOi… token here"
              className="h-20 resize-none font-mono text-xs"
              value={jwtInput}
              onChange={(e) => setJwtInput(e.target.value)}
            />
            {jwtInput.trim() && !jwt && (
              <p className="text-xs text-destructive">Not a valid three-part JWT.</p>
            )}
            {jwt && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {jwt.exp !== undefined && (
                    <Badge variant="secondary" className="px-2 py-0.5 text-micro">
                      {jwt.exp > Date.now()
                        ? `Valid · expires ${new Date(jwt.exp).toLocaleString()}`
                        : `Expired ${formatRelativeTime(jwt.exp)}`}
                    </Badge>
                  )}
                  {jwt.iat !== undefined && (
                    <span className="text-micro text-ink-tertiary">
                      Issued {formatRelativeTime(jwt.iat)}
                    </span>
                  )}
                </div>
                <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-ink-tertiary">Header</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-micro"
                      onClick={() => copyValue(JSON.stringify(jwt.header, null, 2), 'Header')}
                    >
                      <Copy size={12} /> {uiText('Copy')}
                    </Button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-micro text-ink-primary">
                    {JSON.stringify(jwt.header, null, 2)}
                  </pre>
                </div>
                <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-ink-tertiary">Payload</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-micro"
                      onClick={() => copyValue(JSON.stringify(jwt.payload, null, 2), 'Payload')}
                    >
                      <Copy size={12} /> {uiText('Copy')}
                    </Button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-micro text-ink-primary">
                    {JSON.stringify(jwt.payload, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </>
        )}

        {mode === 'regex' && (
          <>
            <div className="flex items-center gap-2">
              <Input
                ref={inputRef}
                aria-label="Regular expression pattern"
                className="flex-1 font-mono text-xs"
                placeholder="Pattern…"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
              />
              <Input
                aria-label="Regex flags"
                className="w-20 text-center font-mono text-xs"
                placeholder="gim"
                value={flags}
                onChange={(e) => setFlags(e.target.value)}
              />
            </div>
            {regexResult.error && <p className="text-xs text-destructive">{regexResult.error}</p>}
            <Textarea
              aria-label="Test string"
              placeholder="Paste text to test against…"
              className="h-28 resize-none font-mono text-xs"
              value={sample}
              onChange={(e) => setSample(e.target.value)}
            />
            <div className="space-y-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-3">
              <div className="flex items-center justify-between">
                <span className="text-micro font-semibold text-ink-secondary">
                  {regexResult.matches.length}{' '}
                  {regexResult.matches.length === 1 ? 'match' : 'matches'}
                </span>
                {!!regexResult.matches.length && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-micro"
                    onClick={() => copyValue(regexResult.matches.join('\n'), 'Matches')}
                  >
                    <Copy size={12} /> Copy matches
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {regexResult.matches.map((match, idx) => (
                  <Badge
                    key={`${idx}-${match}`}
                    variant="secondary"
                    className="px-2 py-0.5 font-mono text-micro"
                  >
                    {match}
                  </Badge>
                ))}
              </div>
            </div>
          </>
        )}

        {mode === 'color' && (
          <>
            <div className="flex items-center gap-3">
              <input
                type="color"
                aria-label="Pick color"
                className="h-11 w-14 cursor-pointer rounded-[var(--radius-inner)] border border-border-default bg-transparent p-0.5"
                value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#3b82f6'}
                onChange={(e) => setColor(e.target.value)}
              />
              <Input
                ref={inputRef}
                aria-label="Color value"
                className="flex-1 font-mono text-sm"
                placeholder="#3b82f6 or rgb(59, 130, 246)"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </div>
            <div
              className="flex h-20 items-end justify-between rounded-[var(--radius-card)] border border-border-default p-3 shadow-sm"
              style={{ backgroundColor: color }}
            >
              {contrast && (
                <>
                  <span className="rounded bg-black/55 px-2 py-0.5 font-mono text-micro text-white">
                    White {contrast.white}:1 {contrast.white >= 4.5 ? 'AA' : 'Fail'}
                  </span>
                  <span className="rounded bg-white/80 px-2 py-0.5 font-mono text-micro text-black">
                    Black {contrast.black}:1 {contrast.black >= 4.5 ? 'AA' : 'Fail'}
                  </span>
                </>
              )}
            </div>
            <div className="space-y-1.5">
              {colorFormats.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="flex w-full items-center justify-between gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/50 px-3 py-2 text-left transition-colors hover:border-border-default hover:bg-control-hover"
                  onClick={() => {
                    copyValue(item.value, item.title)
                    dismiss()
                  }}
                >
                  <span className="font-mono text-xs font-medium text-ink-primary">
                    {item.value}
                  </span>
                  <span className="text-micro text-ink-tertiary">{item.title}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {mode === 'diff' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Textarea
                aria-label="Original text"
                placeholder="Original text (A)…"
                className="h-24 resize-none p-2 font-mono text-micro"
                value={diffLeft}
                onChange={(e) => setDiffLeft(e.target.value)}
              />
              <Textarea
                aria-label="Modified text"
                placeholder="Modified text (B)…"
                className="h-24 resize-none p-2 font-mono text-micro"
                value={diffRight}
                onChange={(e) => setDiffRight(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-micro">
                <Badge variant="secondary" className="px-1.5 py-0 font-mono text-micro">
                  +{diffLines.filter((l) => l.kind === 'add').length}
                </Badge>
                <Badge variant="secondary" className="px-1.5 py-0 font-mono text-micro">
                  -{diffLines.filter((l) => l.kind === 'remove').length}
                </Badge>
              </div>
              {!!diffLines.length && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-micro"
                  onClick={() =>
                    copyValue(
                      diffLines
                        .map(
                          (l) =>
                            `${l.kind === 'add' ? '+' : l.kind === 'remove' ? '-' : ' '} ${l.text}`,
                        )
                        .join('\n'),
                      'Diff',
                    )
                  }
                >
                  <Copy size={12} /> Copy unified diff
                </Button>
              )}
            </div>
            <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border-hairline bg-surface-l1 p-2 font-mono text-micro">
              {!diffLines.length ? (
                <p className="py-6 text-center text-ink-tertiary">
                  Paste text in A and B to compare
                </p>
              ) : (
                diffLines.map((line, idx) => (
                  <div
                    key={idx}
                    className={
                      'whitespace-pre-wrap break-words rounded-[2px] px-1.5 py-0.5 ' +
                      (line.kind === 'add'
                        ? 'bg-status-success-soft text-status-success'
                        : line.kind === 'remove'
                          ? 'bg-status-danger-soft text-status-danger'
                          : 'text-ink-secondary')
                    }
                  >
                    {line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}
                    {line.text}
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {mode === 'cron' && (
          <>
            <Input
              ref={inputRef}
              aria-label={uiText('Cron expression')}
              className="font-mono text-sm"
              placeholder="*/15 9-17 * * 1-5"
              value={cronExpr}
              onChange={(e) => setCronExpr(e.target.value)}
            />
            <div className="flex flex-wrap gap-1.5">
              {[
                ['Every 5m', '*/5 * * * *'],
                ['Hourly', '0 * * * *'],
                ['Daily 9am', '0 9 * * *'],
                ['Weekdays 9-5', '*/15 9-17 * * 1-5'],
                ['Monday 8am', '0 8 * * 1'],
              ].map(([label, expr]) => (
                <Button
                  key={expr}
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-micro"
                  onClick={() => setCronExpr(expr)}
                >
                  {label}
                </Button>
              ))}
            </div>
            {!cronRuns ? (
              <p className="text-xs text-destructive">
                Enter a valid 5-field cron expression (min hour dom month dow).
              </p>
            ) : (
              <div className="space-y-1.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-3">
                <p className="text-xs font-medium text-ink-tertiary">Next 5 runs (local time)</p>
                {cronRuns.map((run) => (
                  <div
                    key={run.toISOString()}
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-inner)] bg-surface-l1/70 px-2.5 py-1.5 font-mono text-xs text-ink-primary"
                  >
                    <span>{run.toLocaleString()}</span>
                    <span className="text-micro text-ink-tertiary">{run.toISOString()}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {mode === 'codec' && (
          <>
            <Textarea
              aria-label="Text to encode or decode"
              placeholder="Paste text, Base64, or URL-encoded string…"
              className="h-24 resize-none font-mono text-xs"
              value={codecInput}
              onChange={(e) => setCodecInput(e.target.value)}
            />
            <div className="space-y-1.5">
              {codecOutputs.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 px-3 py-2 text-left transition-colors hover:border-border-default hover:bg-control-hover"
                  onClick={() => copyValue(item.value, item.label)}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-ink-tertiary">{item.label}</p>
                    <p className="truncate font-mono text-xs text-ink-primary">{item.value}</p>
                  </div>
                  <Copy size={13} className="shrink-0 text-ink-tertiary" />
                </button>
              ))}
            </div>
          </>
        )}

        {mode === 'time' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                ref={inputRef}
                aria-label="Epoch or ISO-8601 timestamp"
                className="min-w-44 flex-1 font-mono text-xs"
                placeholder="Unix seconds, ms, or ISO-8601…"
                value={timeInput}
                onChange={(e) => setTimeInput(e.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-micro"
                onClick={() => setTimeInput(String(Math.floor(Date.now() / 1000)))}
              >
                Now
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2 text-micro"
                onClick={() =>
                  void readTextFromClipboard()
                    .then((text) => {
                      if (text) setTimeInput(text.trim())
                    })
                    .catch(() => {})
                }
              >
                <Clipboard size={12} /> Paste
              </Button>
            </div>
            {!parsedTime ? (
              <p className="text-xs text-destructive">
                Enter Unix seconds, Unix milliseconds, or an ISO-8601 timestamp.
              </p>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-micro text-ink-tertiary">
                  <Badge variant="secondary" className="px-1.5 py-0 text-micro">
                    Detected: {parsedTime.detectedKind}
                  </Badge>
                  <span>{parsedTime.relative}</span>
                </div>
                {(
                  [
                    ['ISO-8601 (UTC)', parsedTime.isoUtc],
                    ['Local time', parsedTime.localString],
                    ['Unix seconds', String(parsedTime.epochSeconds)],
                    ['Unix milliseconds', String(parsedTime.epochMs)],
                  ] as const
                ).map(([label, value]) => (
                  <button
                    key={label}
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 px-3 py-2 text-left transition-colors hover:border-border-default hover:bg-control-hover"
                    onClick={() => copyValue(value, label)}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-ink-tertiary">{label}</p>
                      <p className="truncate font-mono text-xs text-ink-primary">{value}</p>
                    </div>
                    <Copy size={13} className="shrink-0 text-ink-tertiary" />
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {mode === 'ids' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ['uuid', 'UUIDv4'],
                    ['ulid', 'ULID'],
                    ['hex', 'Hex'],
                    ['base64url', 'Base64url'],
                  ] as const
                ).map(([kind, label]) => (
                  <Button
                    key={kind}
                    type="button"
                    size="sm"
                    variant={idKind === kind ? 'secondary' : 'outline'}
                    className="h-7 px-2 text-micro"
                    onClick={() => {
                      setIdKind(kind)
                      setGeneratedIds(generateBulkIds(kind, idCount))
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                {[1, 5, 10, 25].map((count) => (
                  <Button
                    key={count}
                    type="button"
                    size="sm"
                    variant={idCount === count ? 'secondary' : 'ghost'}
                    className="h-6 px-1.5 font-mono text-micro"
                    onClick={() => {
                      setIdCount(count)
                      setGeneratedIds(generateBulkIds(idKind, count))
                    }}
                  >
                    ×{count}
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-micro"
                  onClick={() => setGeneratedIds(generateBulkIds(idKind, idCount))}
                >
                  <RefreshCw size={12} /> {uiText('Regenerate')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-micro"
                  onClick={() => copyValue(generatedIds.join('\n'), `${generatedIds.length} IDs`)}
                >
                  <Copy size={12} /> Copy all
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              {generatedIds.map((val, idx) => (
                <button
                  key={`${idx}-${val}`}
                  type="button"
                  className="flex w-full items-center justify-between gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/50 px-3 py-1.5 text-left font-mono text-xs text-ink-primary transition-colors hover:border-border-default hover:bg-control-hover"
                  onClick={() => copyValue(val, idKind.toUpperCase())}
                >
                  <span className="truncate">{val}</span>
                  <Copy size={12} className="shrink-0 text-ink-tertiary" />
                </button>
              ))}
            </div>
          </>
        )}

        {mode === 'json' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ['pretty2', 'Pretty 2'],
                    ['pretty4', 'Pretty 4'],
                    ['minify', 'Minify'],
                    ['escape', 'Escape'],
                    ['unescape', 'Unescape'],
                  ] as const
                ).map(([act, label]) => (
                  <Button
                    key={act}
                    type="button"
                    size="sm"
                    variant={jsonAction === act ? 'secondary' : 'outline'}
                    className="h-7 px-2 text-micro"
                    onClick={() => setJsonAction(act)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-micro text-ink-secondary">
                <Checkbox
                  checked={jsonSortKeys}
                  onCheckedChange={(v) => setJsonSortKeys(v === true)}
                />
                Sort keys
              </label>
            </div>
            <Textarea
              aria-label="JSON input"
              placeholder="Paste JSON or escaped string…"
              className="h-28 resize-none font-mono text-xs"
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
            />
            {jsonResult.ok ? (
              <div className="space-y-1.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="secondary" className="px-1.5 py-0 text-micro text-status-success">
                    Valid
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 gap-1 px-2 text-micro"
                    onClick={() => copyValue(jsonResult.output, 'JSON')}
                  >
                    <Copy size={12} /> Copy output
                  </Button>
                </div>
                <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-micro text-ink-primary">
                  {jsonResult.output}
                </pre>
              </div>
            ) : (
              <p role="alert" className="text-xs text-destructive">
                {jsonResult.error}
              </p>
            )}
          </>
        )}
      </div>

      <footer className={LAUNCHER_FOOTER_BAR}>
        <span>{copied ? `Copied ${copied}` : 'Local offline developer utility'}</span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Esc</Kbd> {uiText('Back')}
        </span>
      </footer>
    </section>
  )
}
