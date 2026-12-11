export type FlowNodeTone = 'default' | 'green' | 'red' | 'amber' | 'blue' | 'purple' | 'muted'

export interface FlowCard {
  title: string
  subtitle?: string
  badge?: string
  tone: FlowNodeTone
}

export interface FlowStep {
  readonly cards: readonly FlowCard[]
  readonly connectorLabel?: string
}

export interface FlowDiagram {
  readonly title?: string
  readonly steps: readonly FlowStep[]
}

const EXPLICIT_FLOW_LANGUAGES = new Set(['flow', 'diagram', 'flowchart-cards', 'card-flow'])
const AUTO_BOX_LANGUAGES = new Set([
  '',
  'text',
  'plaintext',
  'txt',
  'ascii',
  'box',
  ...EXPLICIT_FLOW_LANGUAGES,
])

const MAX_STEPS = 24
const MAX_CARDS_PER_STEP = 4

export function isExplicitFlowLanguage(language?: string): boolean {
  return EXPLICIT_FLOW_LANGUAGES.has((language ?? '').trim().toLowerCase())
}

export function canContainFlowDiagram(language?: string): boolean {
  return AUTO_BOX_LANGUAGES.has((language ?? '').trim().toLowerCase())
}

function normalizeTone(raw?: string): FlowNodeTone {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'green':
    case 'success':
    case 'ok':
    case 'pass':
    case 'passed':
    case 'positive':
    case 'emerald':
      return 'green'
    case 'red':
    case 'error':
    case 'danger':
    case 'fail':
    case 'failed':
    case 'negative':
    case 'destructive':
    case 'rose':
      return 'red'
    case 'amber':
    case 'yellow':
    case 'orange':
    case 'warn':
    case 'warning':
    case 'caution':
      return 'amber'
    case 'blue':
    case 'info':
    case 'accent':
    case 'primary':
    case 'cyan':
    case 'sky':
      return 'blue'
    case 'purple':
    case 'violet':
    case 'indigo':
      return 'purple'
    case 'muted':
    case 'neutral':
    case 'gray':
    case 'grey':
      return 'muted'
    default:
      return 'default'
  }
}

function extractLeadingTone(raw: string): { text: string; tone: FlowNodeTone } {
  const trimmed = raw.trim()
  const bracketMatch = /^\[([a-z]+)\]\s*(.+)$/i.exec(trimmed)
  if (bracketMatch) {
    const tone = normalizeTone(bracketMatch[1])
    if (tone !== 'default' || bracketMatch[1]!.toLowerCase() === 'default') {
      return { text: bracketMatch[2]!.trim(), tone }
    }
  }
  if (/^(?:✓|✅)\s*/.test(trimmed))
    return { text: trimmed.replace(/^(?:✓|✅)\s*/, ''), tone: 'green' }
  if (/^(?:✗|✘|❌)\s*/.test(trimmed))
    return { text: trimmed.replace(/^(?:✗|✘|❌)\s*/, ''), tone: 'red' }
  if (/^(?:⚠|⚠️)\s*/.test(trimmed))
    return { text: trimmed.replace(/^(?:⚠|⚠️)\s*/, ''), tone: 'amber' }
  return { text: trimmed, tone: 'default' }
}

function parseJsonCard(raw: unknown): FlowCard | null {
  if (typeof raw === 'string') {
    return parseInlineCardText(raw)
  }
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const rawTitle =
    typeof record.title === 'string'
      ? record.title
      : typeof record.label === 'string'
        ? record.label
        : typeof record.name === 'string'
          ? record.name
          : ''
  const title = rawTitle.trim()
  if (!title) return null
  const rawSubtitle =
    typeof record.subtitle === 'string'
      ? record.subtitle
      : typeof record.description === 'string'
        ? record.description
        : typeof record.detail === 'string'
          ? record.detail
          : ''
  const subtitle = rawSubtitle.trim() || undefined
  const badge =
    typeof record.badge === 'string' && record.badge.trim() ? record.badge.trim() : undefined
  const toneRaw =
    typeof record.tone === 'string'
      ? record.tone
      : typeof record.color === 'string'
        ? record.color
        : typeof record.variant === 'string'
          ? record.variant
          : undefined
  return {
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(badge ? { badge } : {}),
    tone: normalizeTone(toneRaw),
  }
}

function parseJsonFlow(source: string): FlowDiagram | null {
  const trimmed = source.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  let title: string | undefined
  let rawSteps: unknown[]
  if (Array.isArray(parsed)) {
    rawSteps = parsed
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (typeof obj.title === 'string' && obj.title.trim()) title = obj.title.trim()
    const candidate = obj.steps ?? obj.rows ?? obj.nodes
    if (!Array.isArray(candidate)) return null
    rawSteps = candidate
  } else {
    return null
  }

  const steps: FlowStep[] = []
  for (const item of rawSteps.slice(0, MAX_STEPS)) {
    if (Array.isArray(item)) {
      const cards = item
        .slice(0, MAX_CARDS_PER_STEP)
        .map(parseJsonCard)
        .filter((card): card is FlowCard => card !== null)
      if (cards.length) steps.push({ cards })
      continue
    }
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>
      const branchList = record.branches ?? record.cards ?? record.columns ?? record.row
      const connectorLabel =
        typeof record.arrow === 'string' && record.arrow.trim()
          ? record.arrow.trim()
          : typeof record.connector === 'string' && record.connector.trim()
            ? record.connector.trim()
            : undefined
      if (Array.isArray(branchList)) {
        const cards = branchList
          .slice(0, MAX_CARDS_PER_STEP)
          .map(parseJsonCard)
          .filter((card): card is FlowCard => card !== null)
        if (cards.length) steps.push({ cards, ...(connectorLabel ? { connectorLabel } : {}) })
        continue
      }
      const card = parseJsonCard(record)
      if (card) steps.push({ cards: [card], ...(connectorLabel ? { connectorLabel } : {}) })
      continue
    }
    const card = parseJsonCard(item)
    if (card) steps.push({ cards: [card] })
  }

  if (steps.length === 0) return null
  return { ...(title ? { title } : {}), steps }
}

function parseInlineCardText(raw: string): FlowCard | null {
  const { text, tone } = extractLeadingTone(raw)
  if (!text) return null
  const sepIdx = text.indexOf('|')
  if (sepIdx >= 0) {
    const title = text.slice(0, sepIdx).trim()
    const subtitle = text.slice(sepIdx + 1).trim()
    if (!title) return null
    return { title, ...(subtitle ? { subtitle } : {}), tone }
  }
  return { title: text, tone }
}

const ARROW_LINE_RE = /^(?:->|=>|↓|▼|v|\|->|--+>|-->)(?:\s+(.*))?$/
const LABELED_ARROW_RE = /^--\s*(.+?)\s*-->$/

function parseArrowLine(line: string): { isArrow: boolean; label?: string } {
  const trimmed = line.trim()
  const labeled = LABELED_ARROW_RE.exec(trimmed)
  if (labeled) return { isArrow: true, label: labeled[1]?.trim() || undefined }
  const simple = ARROW_LINE_RE.exec(trimmed)
  if (simple) return { isArrow: true, label: simple[1]?.trim() || undefined }
  return { isArrow: false }
}

function parseDslFlow(source: string): FlowDiagram | null {
  const lines = source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())

  let title: string | undefined
  const steps: FlowStep[] = []
  let pendingConnector: string | undefined

  for (const line of lines) {
    if (!line) continue
    if (steps.length === 0 && !title && /^title:\s*(.+)$/i.test(line)) {
      title = line.replace(/^title:\s*/i, '').trim() || undefined
      continue
    }
    const arrow = parseArrowLine(line)
    if (arrow.isArrow) {
      pendingConnector = arrow.label ?? pendingConnector
      continue
    }
    const parts = line
      .split(/\s*\|\|\s*/)
      .map((part) => part.trim())
      .filter(Boolean)
    const cards = parts
      .slice(0, MAX_CARDS_PER_STEP)
      .map(parseInlineCardText)
      .filter((card): card is FlowCard => card !== null)
    if (!cards.length) continue
    steps.push({
      cards,
      ...(pendingConnector && steps.length > 0 ? { connectorLabel: pendingConnector } : {}),
    })
    pendingConnector = undefined
    if (steps.length >= MAX_STEPS) break
  }

  if (steps.length < 2 && !(steps.length === 1 && steps[0]!.cards.length >= 2)) return null
  return { ...(title ? { title } : {}), steps }
}

interface BoxSpan {
  start: number
  end: number
}

const TOP_BOX_RE = /(?:[┌╭╔][─═]+[┐╮╗]|\+[-=]{2,}\+)/g
const BOTTOM_BOX_RE = /(?:[└╰╚][─═]+[┘╯╝]|\+[-=]{2,}\+)/g

function findTopBoxes(line: string): BoxSpan[] {
  const spans: BoxSpan[] = []
  for (const match of line.matchAll(TOP_BOX_RE)) {
    const start = match.index ?? 0
    spans.push({ start, end: start + match[0].length })
  }
  if (!spans.length) return []
  // Ensure the rest of the line is whitespace only (no prose mixed with box border)
  const remainder = line.replace(TOP_BOX_RE, '').trim()
  if (remainder.length > 0) return []
  return spans
}

function isMatchingBottomLine(line: string, expected: readonly BoxSpan[]): boolean {
  const spans: BoxSpan[] = []
  for (const match of line.matchAll(BOTTOM_BOX_RE)) {
    const start = match.index ?? 0
    spans.push({ start, end: start + match[0].length })
  }
  if (spans.length !== expected.length) return false
  const remainder = line.replace(BOTTOM_BOX_RE, '').trim()
  if (remainder.length > 0) return false
  return spans.every(
    (span, index) =>
      Math.abs(span.start - expected[index]!.start) <= 1 &&
      Math.abs(span.end - expected[index]!.end) <= 1,
  )
}

function isBoxConnectorLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true
  return /^[│┃║|↓▼▾▽vV┌┐└┘├┤┬┴┼─═╭╮╰╯+\-\s]+$/.test(trimmed)
}

function hasConnectorCue(lines: readonly string[]): boolean {
  return lines.some((line) => /[↓▼▾▽│┃║|┬┴]|\bv\b/i.test(line))
}

function parseAsciiBoxFlow(source: string): FlowDiagram | null {
  const rawLines = source.replace(/\r\n?/g, '\n').split('\n')
  // Strip leading/trailing blank lines
  while (rawLines.length && !rawLines[0]!.trim()) rawLines.shift()
  while (rawLines.length && !rawLines.at(-1)!.trim()) rawLines.pop()
  if (rawLines.length < 5) return null

  // If the entire diagram is wrapped in an outer frame box, unwrap it once
  const firstSpans = findTopBoxes(rawLines[0]!)
  let lines = rawLines
  if (
    firstSpans.length === 1 &&
    rawLines.length >= 7 &&
    isMatchingBottomLine(rawLines.at(-1)!, firstSpans)
  ) {
    const outer = firstSpans[0]!
    const inner = rawLines.slice(1, -1)
    const allWrapped = inner.every((line) => {
      if (!line.trim()) return true
      const left = line[outer.start]
      const right = line[outer.end - 1]
      return (
        (left === '│' || left === '║' || left === '|') &&
        (right === '│' || right === '║' || right === '|')
      )
    })
    if (allWrapped) {
      const stripped = inner.map((line) => line.slice(outer.start + 1, outer.end - 1))
      if (stripped.some((line) => findTopBoxes(line).length > 0)) {
        lines = stripped
      }
    }
  }

  const steps: FlowStep[] = []
  let index = 0
  let betweenLines: string[] = []
  let connectorCount = 0

  while (index < lines.length) {
    const spans = findTopBoxes(lines[index]!)
    if (!spans.length) {
      if (steps.length > 0) {
        if (!isBoxConnectorLine(lines[index]!)) return null
        betweenLines.push(lines[index]!)
      } else if (lines[index]!.trim()) {
        return null
      }
      index++
      continue
    }

    if (steps.length > 0 && hasConnectorCue(betweenLines)) {
      connectorCount++
    }
    betweenLines = []

    // Collect interior lines until matching bottom border
    const interior: string[] = []
    let closed = false
    index++
    while (index < lines.length) {
      if (isMatchingBottomLine(lines[index]!, spans)) {
        closed = true
        index++
        break
      }
      interior.push(lines[index]!)
      index++
    }
    if (!closed || interior.length === 0) return null

    const cards: FlowCard[] = []
    for (const span of spans.slice(0, MAX_CARDS_PER_STEP)) {
      const boxLines: string[] = []
      for (const row of interior) {
        const slice = row.slice(span.start, span.end)
        const trimmed = slice.trim()
        if (!trimmed) continue
        // Strip side borders
        const innerText = trimmed
          .replace(/^[│┃║|]/, '')
          .replace(/[│┃║|]$/, '')
          .trim()
        if (innerText) boxLines.push(innerText)
      }
      if (!boxLines.length) return null
      const first = extractLeadingTone(boxLines[0]!)
      const subtitle = boxLines.slice(1).join(' · ').trim() || undefined
      cards.push({
        title: first.text,
        ...(subtitle ? { subtitle } : {}),
        tone: first.tone,
      })
    }

    if (!cards.length) return null
    steps.push({ cards })
    if (steps.length >= MAX_STEPS) break
  }

  // Require at least 2 stacked box steps connected by arrow/connector cues
  if (steps.length < 2 || connectorCount === 0) return null
  return { steps }
}

/** Parse a fenced block into a structured FlowDiagram, or return null if it is regular code. */
export function parseFlowDiagram(source: string, language?: string): FlowDiagram | null {
  const lang = (language ?? '').trim().toLowerCase()
  if (!canContainFlowDiagram(lang)) return null
  if (!source.trim()) return null

  if (isExplicitFlowLanguage(lang)) {
    return parseJsonFlow(source) ?? parseAsciiBoxFlow(source) ?? parseDslFlow(source)
  }

  // For unlabeled / text / ascii blocks, only upgrade genuine multi-step box-drawing flowcharts.
  return parseAsciiBoxFlow(source)
}
