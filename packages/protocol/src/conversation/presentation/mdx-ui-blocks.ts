/**
 * Safe declarative MDX-lite UI block parser for inline agent messages.
 *
 * Strictly zero JavaScript execution: parses only an explicit allowlist of
 * Dovo UI components with static literal attributes and nested declarative
 * children or plain Markdown text. Any script, event handler, arbitrary JS
 * expression, import/export, or unknown tag causes parsing to fail cleanly so
 * fenced `mdx` blocks fall back to syntax-highlighted code and inline prose
 * stays literal Markdown.
 */

import { diffArtifactRevisions } from '../wave4-helpers.js'

export type MdxUiTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export type MdxUiCalloutVariant = 'info' | 'success' | 'warning' | 'danger' | 'note'
export type MdxUiStepStatus = 'done' | 'active' | 'pending' | 'error'
export type MdxUiTimelineStatus = 'done' | 'active' | 'warning' | 'error' | 'pending'
export type MdxUiFindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info'
export type MdxUiChecklistStatus = 'pass' | 'fail' | 'skip' | 'pending'
export type MdxUiLogLevel = 'debug' | 'info' | 'warn' | 'error'
export type MdxUiHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
export type MdxUiGap = 'sm' | 'md' | 'lg'
export type MdxUiStatusDotKind = 'online' | 'active' | 'idle' | 'warning' | 'error' | 'offline'
export type MdxUiTestStatus = 'pass' | 'fail' | 'skip'
export type MdxUiChangeType = 'added' | 'changed' | 'fixed' | 'removed' | 'security'
export type MdxUiMilestoneStatus = 'done' | 'active' | 'planned' | 'blocked'

export type MdxUiNode =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'callout'
      readonly variant: MdxUiCalloutVariant
      readonly title?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'card'
      readonly title?: string
      readonly subtitle?: string
      readonly badge?: string
      readonly tone: MdxUiTone
      readonly href?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'metric'
      readonly label: string
      readonly value: string
      readonly delta?: string
      readonly caption?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'badge'
      readonly label: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'progress'
      readonly label?: string
      readonly value: number
      readonly max: number
      readonly caption?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'grid'
      readonly cols: 1 | 2 | 3 | 4
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'stack'
      readonly gap: MdxUiGap
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'row'
      readonly gap: MdxUiGap
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'tabs'
      readonly tabs: readonly MdxUiTab[]
    }
  | {
      readonly kind: 'details'
      readonly summary: string
      readonly open: boolean
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'steps'
      readonly steps: readonly MdxUiStep[]
    }
  | {
      readonly kind: 'key-value'
      readonly items: readonly MdxUiKeyValueItem[]
    }
  | {
      readonly kind: 'bar-chart'
      readonly title?: string
      readonly unit?: string
      readonly bars: readonly MdxUiBar[]
    }
  | {
      readonly kind: 'mermaid'
      readonly title?: string
      readonly caption?: string
      readonly chart: string
    }
  | {
      readonly kind: 'diff'
      readonly title?: string
      readonly lang?: string
      readonly added: number
      readonly removed: number
      readonly lines: readonly MdxUiDiffLine[]
      readonly raw: string
    }
  | {
      readonly kind: 'code-block'
      readonly title?: string
      readonly lang?: string
      readonly showLineNumbers: boolean
      readonly code: string
    }
  | {
      readonly kind: 'terminal'
      readonly title?: string
      readonly command?: string
      readonly exitCode?: number
      readonly output: string
    }
  | {
      readonly kind: 'timeline'
      readonly title?: string
      readonly events: readonly MdxUiTimelineEvent[]
    }
  | {
      readonly kind: 'file-tree'
      readonly title?: string
      readonly entries: readonly MdxUiFileTreeEntry[]
    }
  | {
      readonly kind: 'compare'
      readonly title?: string
      readonly options: readonly MdxUiCompareOption[]
    }
  | {
      readonly kind: 'table'
      readonly title?: string
      readonly headers: readonly string[]
      readonly rows: readonly (readonly string[])[]
    }
  | {
      readonly kind: 'finding'
      readonly severity: MdxUiFindingSeverity
      readonly title: string
      readonly file?: string
      readonly line?: number
      readonly endLine?: number
      readonly rule?: string
      readonly fix?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'review-list'
      readonly title?: string
      readonly findings: readonly MdxUiFindingNode[]
    }
  | {
      readonly kind: 'checklist'
      readonly title?: string
      readonly items: readonly MdxUiChecklistItem[]
    }
  | {
      readonly kind: 'http'
      readonly method: MdxUiHttpMethod
      readonly path: string
      readonly status?: number
      readonly duration?: string
      readonly title?: string
      readonly request?: string
      readonly response?: string
    }
  | {
      readonly kind: 'log'
      readonly title?: string
      readonly entries: readonly MdxUiLogEntry[]
    }
  | {
      readonly kind: 'sparkline'
      readonly label?: string
      readonly value?: string
      readonly delta?: string
      readonly unit?: string
      readonly tone: MdxUiTone
      readonly values: readonly number[]
    }
  | {
      readonly kind: 'donut-chart'
      readonly title?: string
      readonly centerLabel?: string
      readonly centerValue?: string
      readonly unit?: string
      readonly slices: readonly MdxUiDonutSlice[]
    }
  | {
      readonly kind: 'command'
      readonly title?: string
      readonly cwd?: string
      readonly shell?: string
      readonly variants: readonly MdxUiCommandVariant[]
    }
  | {
      readonly kind: 'file-ref'
      readonly path: string
      readonly line?: number
      readonly endLine?: number
      readonly label?: string
    }
  | {
      readonly kind: 'kbd'
      readonly keys: readonly string[]
      readonly label?: string
    }
  | {
      readonly kind: 'status-dot'
      readonly status: MdxUiStatusDotKind
      readonly label?: string
      readonly pulse: boolean
    }
  | {
      readonly kind: 'tag-list'
      readonly title?: string
      readonly tags: readonly MdxUiTagItem[]
    }
  | {
      readonly kind: 'rating'
      readonly value: number
      readonly max: number
      readonly label?: string
      readonly caption?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'avatar'
      readonly name: string
      readonly role?: string
      readonly initials: string
      readonly src?: string
      readonly status?: MdxUiStatusDotKind
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'link-card'
      readonly title: string
      readonly href: string
      readonly description?: string
      readonly domain?: string
      readonly badge?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'banner'
      readonly title: string
      readonly badge?: string
      readonly tone: MdxUiTone
      readonly href?: string
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'accordion'
      readonly title?: string
      readonly items: readonly MdxUiAccordionItem[]
    }
  | {
      readonly kind: 'quote'
      readonly author?: string
      readonly source?: string
      readonly href?: string
      readonly tone: MdxUiTone
      readonly children: readonly MdxUiNode[]
    }
  | {
      readonly kind: 'divider'
      readonly label?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'pros-cons'
      readonly title?: string
      readonly pros: readonly string[]
      readonly cons: readonly string[]
    }
  | {
      readonly kind: 'definition-list'
      readonly title?: string
      readonly items: readonly MdxUiDefinitionItem[]
    }
  | {
      readonly kind: 'test-results'
      readonly title?: string
      readonly passed: number
      readonly failed: number
      readonly skipped: number
      readonly duration?: string
      readonly cases: readonly MdxUiTestCase[]
    }
  | {
      readonly kind: 'env-vars'
      readonly title?: string
      readonly items: readonly MdxUiEnvVarItem[]
    }
  | {
      readonly kind: 'schema'
      readonly title?: string
      readonly kindLabel?: string
      readonly fields: readonly MdxUiSchemaField[]
    }
  | {
      readonly kind: 'changelog'
      readonly title?: string
      readonly date?: string
      readonly changes: readonly MdxUiChangeEntry[]
    }
  | {
      readonly kind: 'git-commit'
      readonly hash: string
      readonly message: string
      readonly author?: string
      readonly date?: string
      readonly branch?: string
      readonly files?: number
      readonly additions?: number
      readonly deletions?: number
    }
  | {
      readonly kind: 'gauge'
      readonly label: string
      readonly value: number
      readonly min: number
      readonly max: number
      readonly unit?: string
      readonly caption?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'heatmap'
      readonly title?: string
      readonly columns: readonly string[]
      readonly rows: readonly MdxUiHeatRow[]
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'roadmap'
      readonly title?: string
      readonly milestones: readonly MdxUiMilestone[]
    }

export type MdxUiFindingNode = Extract<MdxUiNode, { readonly kind: 'finding' }>

export interface MdxUiChecklistItem {
  readonly label: string
  readonly status: MdxUiChecklistStatus
  readonly note?: string
}

export interface MdxUiLogEntry {
  readonly level: MdxUiLogLevel
  readonly time?: string
  readonly source?: string
  readonly message: string
}

export interface MdxUiDonutSlice {
  readonly label: string
  readonly value: number
  readonly tone: MdxUiTone
}

export interface MdxUiCommandVariant {
  readonly label?: string
  readonly command: string
}

export interface MdxUiDiffLine {
  readonly kind: 'add' | 'remove' | 'context' | 'hunk'
  readonly text: string
  readonly oldLine?: number
  readonly newLine?: number
}

export interface MdxUiTimelineEvent {
  readonly time?: string
  readonly title: string
  readonly status: MdxUiTimelineStatus
  readonly children: readonly MdxUiNode[]
}

export type MdxUiFileTreeEntry =
  | {
      readonly kind: 'file'
      readonly name: string
      readonly badge?: string
      readonly tone: MdxUiTone
    }
  | {
      readonly kind: 'folder'
      readonly name: string
      readonly open: boolean
      readonly badge?: string
      readonly tone: MdxUiTone
      readonly children: readonly MdxUiFileTreeEntry[]
    }

export interface MdxUiCompareOption {
  readonly title: string
  readonly subtitle?: string
  readonly badge?: string
  readonly tone: MdxUiTone
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiTab {
  readonly label: string
  readonly badge?: string
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiStep {
  readonly title: string
  readonly status: MdxUiStepStatus
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiKeyValueItem {
  readonly label: string
  readonly value: string
}

export interface MdxUiBar {
  readonly label: string
  readonly value: number
  readonly caption?: string
  readonly tone: MdxUiTone
}

export interface MdxUiTagItem {
  readonly label: string
  readonly tone: MdxUiTone
}

export interface MdxUiAccordionItem {
  readonly title: string
  readonly badge?: string
  readonly open: boolean
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiDefinitionItem {
  readonly term: string
  readonly badge?: string
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiTestCase {
  readonly name: string
  readonly status: MdxUiTestStatus
  readonly duration?: string
  readonly error?: string
}

export interface MdxUiEnvVarItem {
  readonly name: string
  readonly value?: string
  readonly required: boolean
  readonly secret: boolean
  readonly description?: string
}

export interface MdxUiSchemaField {
  readonly name: string
  readonly type: string
  readonly required: boolean
  readonly defaultValue?: string
  readonly description?: string
}

export interface MdxUiChangeEntry {
  readonly type: MdxUiChangeType
  readonly scope?: string
  readonly text: string
}

export interface MdxUiHeatRow {
  readonly label: string
  readonly values: readonly number[]
}

export interface MdxUiMilestone {
  readonly title: string
  readonly date?: string
  readonly status: MdxUiMilestoneStatus
  readonly progress?: number
  readonly children: readonly MdxUiNode[]
}

export interface MdxUiBlock {
  readonly nodes: readonly MdxUiNode[]
}

export type MdxUiMarkdownSegment =
  | { readonly kind: 'markdown'; readonly text: string; readonly offset: number }
  | {
      readonly kind: 'mdx-ui'
      readonly block: MdxUiBlock
      readonly source: string
      readonly offset: number
    }

const MDX_UI_LANGUAGES = new Set(['mdx', 'mdx-ui', 'dovo-ui'])
const MAX_SOURCE_BYTES = 64_000
const MAX_DEPTH = 8
const MAX_NODES = 120

const TOP_LEVEL_TAGS = new Set([
  'Callout',
  'Card',
  'Metric',
  'Badge',
  'Progress',
  'Grid',
  'Stack',
  'Row',
  'Tabs',
  'Details',
  'Steps',
  'KeyValue',
  'BarChart',
  'Mermaid',
  'Diff',
  'CodeBlock',
  'Terminal',
  'Timeline',
  'FileTree',
  'Compare',
  'Table',
  'ReviewList',
  'Finding',
  'Checklist',
  'Http',
  'Endpoint',
  'Log',
  'Sparkline',
  'DonutChart',
  'Command',
  'FileRef',
  'Kbd',
  'StatusDot',
  'TagList',
  'Rating',
  'Avatar',
  'LinkCard',
  'Banner',
  'Accordion',
  'Quote',
  'Divider',
  'ProsCons',
  'DefinitionList',
  'TestResults',
  'EnvVars',
  'Schema',
  'Changelog',
  'GitCommit',
  'Gauge',
  'Heatmap',
  'Roadmap',
])

const ALL_ALLOWED_TAGS = new Set([
  ...TOP_LEVEL_TAGS,
  'Tab',
  'Step',
  'Item',
  'Bar',
  'Event',
  'Folder',
  'File',
  'Option',
  'TableRow',
  'CheckItem',
  'Request',
  'Response',
  'LogLine',
  'Slice',
  'Tag',
  'AccordionItem',
  'Pro',
  'Con',
  'Def',
  'TestCase',
  'Env',
  'Field',
  'Change',
  'HeatRow',
  'Milestone',
])

const RAW_TEXT_TAGS = new Set(['Mermaid', 'Diff', 'CodeBlock', 'Terminal', 'Request', 'Response'])

const TOP_LEVEL_TAG_HINT =
  /<(?:Callout|Card|Metric|Badge|Progress|Grid|Stack|Row|Tabs|Details|Steps|KeyValue|BarChart|Mermaid|Diff|CodeBlock|Terminal|Timeline|FileTree|Compare|Table|ReviewList|Finding|Checklist|Http|Endpoint|Log|Sparkline|DonutChart|Command|FileRef|Kbd|StatusDot|TagList|Rating|Avatar|LinkCard|Banner|Accordion|Quote|Divider|ProsCons|DefinitionList|TestResults|EnvVars|Schema|Changelog|GitCommit|Gauge|Heatmap|Roadmap)(?=[\s/>])/

const STATUS_DOT_KINDS = new Set<MdxUiStatusDotKind>([
  'online',
  'active',
  'idle',
  'warning',
  'error',
  'offline',
])
const TEST_STATUSES = new Set<MdxUiTestStatus>(['pass', 'fail', 'skip'])
const CHANGE_TYPES = new Set<MdxUiChangeType>(['added', 'changed', 'fixed', 'removed', 'security'])
const MILESTONE_STATUSES = new Set<MdxUiMilestoneStatus>(['done', 'active', 'planned', 'blocked'])

const TONES = new Set<MdxUiTone>(['neutral', 'info', 'success', 'warning', 'danger'])
const CALLOUT_VARIANTS = new Set<MdxUiCalloutVariant>([
  'info',
  'success',
  'warning',
  'danger',
  'note',
])
const STEP_STATUSES = new Set<MdxUiStepStatus>(['done', 'active', 'pending', 'error'])
const TIMELINE_STATUSES = new Set<MdxUiTimelineStatus>([
  'done',
  'active',
  'warning',
  'error',
  'pending',
])
const FINDING_SEVERITIES = new Set<MdxUiFindingSeverity>([
  'critical',
  'high',
  'medium',
  'low',
  'info',
])
const CHECKLIST_STATUSES = new Set<MdxUiChecklistStatus>(['pass', 'fail', 'skip', 'pending'])
const LOG_LEVELS = new Set<MdxUiLogLevel>(['debug', 'info', 'warn', 'error'])
const HTTP_METHODS = new Set<MdxUiHttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
])
const GAPS = new Set<MdxUiGap>(['sm', 'md', 'lg'])

export function isMdxUiBlockLanguage(language?: string): boolean {
  return MDX_UI_LANGUAGES.has((language ?? '').trim().toLowerCase())
}

type LiteralValue = string | number | boolean | readonly (string | number)[]

interface RawElement {
  readonly kind: 'element'
  readonly tag: string
  readonly attrs: Readonly<Record<string, LiteralValue>>
  readonly children: readonly RawNode[]
}

type RawNode = RawElement | { readonly kind: 'text'; readonly text: string }

function decodeEntities(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|#39|apos);/g, (entity) => {
    switch (entity) {
      case '&amp;':
        return '&'
      case '&lt;':
        return '<'
      case '&gt;':
        return '>'
      case '&quot;':
        return '"'
      case '&#39;':
      case '&apos;':
        return "'"
      default:
        return entity
    }
  })
}

function unescapeQuoted(raw: string): string {
  return raw.replace(/\\(["'\\nrt])/g, (_full, ch: string) => {
    switch (ch) {
      case 'n':
        return '\n'
      case 'r':
        return '\r'
      case 't':
        return '\t'
      default:
        return ch
    }
  })
}

function dedent(raw: string): string {
  const trimmed = raw.replace(/^\r?\n+/, '').replace(/\r?\n[ \t]*$/, '')
  if (!trimmed) return ''
  const lines = trimmed.split(/\r?\n/)
  let minIndent = Infinity
  for (const line of lines) {
    if (!line.trim()) continue
    const match = /^[ \t]*/.exec(line)
    if (match) minIndent = Math.min(minIndent, match[0].length)
  }
  if (!Number.isFinite(minIndent) || minIndent === 0) return trimmed.trim()
  return lines
    .map((line) => line.slice(minIndent))
    .join('\n')
    .trim()
}

function safeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString()
  } catch {
    return undefined
  }
  return undefined
}

class Parser {
  private pos = 0
  private nodeCount = 0

  constructor(private readonly input: string) {}

  get offset(): number {
    return this.pos
  }

  private skipWhitespace(): void {
    while (this.pos < this.input.length && /\s/.test(this.input[this.pos]!)) {
      this.pos++
    }
  }

  private skipCommentsAndWhitespace(): boolean {
    while (this.pos < this.input.length) {
      this.skipWhitespace()
      if (this.input.startsWith('{/*', this.pos)) {
        const end = this.input.indexOf('*/}', this.pos + 3)
        if (end < 0) return false
        this.pos = end + 3
        continue
      }
      break
    }
    return true
  }

  parseSingleElement(depth = 0): RawElement | null {
    if (depth > MAX_DEPTH) return null
    if (++this.nodeCount > MAX_NODES) return null
    if (this.input[this.pos] !== '<') return null
    const tagMatch = /^<([A-Z][A-Za-z0-9]*)(?=[\s/>])/.exec(this.input.slice(this.pos))
    if (!tagMatch) return null
    const tag = tagMatch[1]!
    if (!ALL_ALLOWED_TAGS.has(tag)) return null
    this.pos += 1 + tag.length

    const attrs: Record<string, LiteralValue> = {}
    while (this.pos < this.input.length) {
      this.skipWhitespace()
      if (this.input.startsWith('/>', this.pos)) {
        this.pos += 2
        return { kind: 'element', tag, attrs, children: [] }
      }
      if (this.input[this.pos] === '>') {
        this.pos += 1
        break
      }
      const attrMatch = /^([a-zA-Z][a-zA-Z0-9_-]*)/.exec(this.input.slice(this.pos))
      if (!attrMatch) return null
      const attrName = attrMatch[1]!
      const lowerAttr = attrName.toLowerCase()
      if (
        lowerAttr.startsWith('on') ||
        lowerAttr === 'style' ||
        lowerAttr === 'dangerouslysetinnerhtml' ||
        lowerAttr === 'ref' ||
        lowerAttr === '__proto__' ||
        lowerAttr === 'constructor' ||
        lowerAttr === 'prototype'
      ) {
        return null
      }
      this.pos += attrName.length
      this.skipWhitespace()
      if (this.input[this.pos] !== '=') {
        attrs[attrName] = true
        continue
      }
      this.pos += 1
      this.skipWhitespace()
      const value = this.parseAttributeValue()
      if (value === undefined) return null
      attrs[attrName] = value
    }

    // Raw verbatim body tags (CodeBlock, Diff, Mermaid, Terminal) may contain literal
    // `<` / `>` (TypeScript generics, JSX, Mermaid arrows, diff hunks) without child tags.
    if (RAW_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`)
      const match = closeRe.exec(this.input.slice(this.pos))
      if (!match) return null
      const body = dedent(this.input.slice(this.pos, this.pos + match.index))
      this.pos += match.index + match[0].length
      return {
        kind: 'element',
        tag,
        attrs,
        children: body ? [{ kind: 'text', text: body }] : [],
      }
    }

    // Parse children until matching </Tag>
    const children: RawNode[] = []
    let textBuffer = ''
    const flushText = () => {
      const cleaned = dedent(textBuffer)
      textBuffer = ''
      if (cleaned) children.push({ kind: 'text', text: cleaned })
    }

    while (this.pos < this.input.length) {
      if (this.input.startsWith('</', this.pos)) {
        const closeMatch = /^<\/([A-Z][A-Za-z0-9]*)\s*>/.exec(this.input.slice(this.pos))
        if (!closeMatch || closeMatch[1] !== tag) return null
        flushText()
        this.pos += closeMatch[0].length
        return { kind: 'element', tag, attrs, children }
      }
      if (this.input.startsWith('{/*', this.pos)) {
        const end = this.input.indexOf('*/}', this.pos + 3)
        if (end < 0) return null
        this.pos = end + 3
        continue
      }
      if (this.input[this.pos] === '<') {
        const nextTag = /^<([A-Z][A-Za-z0-9]*)(?=[\s/>])/.exec(this.input.slice(this.pos))
        if (nextTag) {
          if (!ALL_ALLOWED_TAGS.has(nextTag[1]!)) return null
          flushText()
          const child = this.parseSingleElement(depth + 1)
          if (!child) return null
          children.push(child)
          continue
        }
        // Reject raw HTML tags like <script>, <iframe>, <img onerror=...>
        if (/^<[a-zA-Z!]/.test(this.input.slice(this.pos))) return null
      }
      textBuffer += this.input[this.pos]!
      this.pos++
    }
    // Unclosed tag
    return null
  }

  private parseAttributeValue(): LiteralValue | undefined {
    const ch = this.input[this.pos]
    if (ch === '"' || ch === "'") {
      return this.parseQuotedString(ch, true)
    }
    if (ch === '{') {
      this.pos += 1
      this.skipWhitespace()
      let val: LiteralValue | undefined
      const inner = this.input[this.pos]
      if (inner === '"' || inner === "'") {
        val = this.parseQuotedString(inner, false)
      } else if (inner === '[') {
        val = this.parseStaticArray()
      } else if (this.input.startsWith('true', this.pos)) {
        this.pos += 4
        val = true
      } else if (this.input.startsWith('false', this.pos)) {
        this.pos += 5
        val = false
      } else {
        const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?/.exec(this.input.slice(this.pos))
        if (numMatch) {
          const parsed = Number(numMatch[0])
          if (Number.isFinite(parsed)) {
            this.pos += numMatch[0].length
            val = parsed
          }
        }
      }
      if (val === undefined) return undefined
      this.skipWhitespace()
      if (this.input[this.pos] !== '}') return undefined
      this.pos += 1
      return val
    }
    return undefined
  }

  private parseStaticArray(): readonly (string | number)[] | undefined {
    if (this.input[this.pos] !== '[') return undefined
    this.pos += 1
    const items: (string | number)[] = []
    while (this.pos < this.input.length) {
      this.skipWhitespace()
      if (this.input[this.pos] === ']') {
        this.pos += 1
        return items
      }
      if (items.length >= 200) return undefined
      const ch = this.input[this.pos]
      let item: string | number | undefined
      if (ch === '"' || ch === "'") {
        item = this.parseQuotedString(ch, false)
      } else {
        const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?/.exec(this.input.slice(this.pos))
        if (numMatch) {
          const parsed = Number(numMatch[0])
          if (Number.isFinite(parsed)) {
            this.pos += numMatch[0].length
            item = parsed
          }
        }
      }
      if (item === undefined) return undefined
      items.push(item)
      this.skipWhitespace()
      if (this.input[this.pos] === ',') {
        this.pos += 1
        continue
      }
      if (this.input[this.pos] === ']') {
        this.pos += 1
        return items
      }
      return undefined
    }
    return undefined
  }

  private parseQuotedString(quote: '"' | "'", decodeHtml: boolean): string | undefined {
    this.pos += 1
    let raw = ''
    while (this.pos < this.input.length) {
      const ch = this.input[this.pos]!
      if (ch === '\\' && this.pos + 1 < this.input.length) {
        raw += ch + this.input[this.pos + 1]!
        this.pos += 2
        continue
      }
      if (ch === quote) {
        this.pos += 1
        const unescaped = unescapeQuoted(raw)
        return decodeHtml ? decodeEntities(unescaped) : unescaped
      }
      raw += ch
      this.pos += 1
    }
    return undefined
  }

  parseDocument(): RawNode[] | null {
    const nodes: RawNode[] = []
    while (this.pos < this.input.length) {
      if (!this.skipCommentsAndWhitespace()) return null
      if (this.pos >= this.input.length) break
      if (this.input[this.pos] !== '<') return null
      const el = this.parseSingleElement(0)
      if (!el) return null
      nodes.push(el)
    }
    return nodes
  }
}

function asString(value: LiteralValue | undefined): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number') return String(value)
  return undefined
}

function asNumber(value: LiteralValue | undefined): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value.trim())
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function asBoolean(value: LiteralValue | undefined, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

function asTone(value: LiteralValue | undefined, fallback: MdxUiTone = 'neutral'): MdxUiTone {
  const s = asString(value)?.toLowerCase()
  return s && TONES.has(s as MdxUiTone) ? (s as MdxUiTone) : fallback
}

function plainTextOf(children: readonly RawNode[]): string {
  const parts: string[] = []
  for (const child of children) {
    if (child.kind === 'text') parts.push(child.text)
    else parts.push(plainTextOf(child.children))
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function convertChildren(children: readonly RawNode[]): MdxUiNode[] | null {
  const result: MdxUiNode[] = []
  for (const child of children) {
    if (child.kind === 'text') {
      if (child.text) result.push(child)
    } else {
      const converted = convertElement(child)
      if (!converted) return null
      result.push(converted)
    }
  }
  return result
}

function asStringArray(value: LiteralValue | undefined): string[] | undefined {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean)
  }
  const s = asString(value)
  return s ? splitDelimitedCells(s) : undefined
}

function asNumberList(value: LiteralValue | undefined): number[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'number' ? item : Number(String(item).trim())))
      .filter((n) => Number.isFinite(n))
  }
  const s = asString(value)
  if (!s) return []
  return s
    .split(/[\s,|]+/)
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n))
}

function parseRawLogLines(raw: string): MdxUiLogEntry[] {
  const entries: MdxUiLogEntry[] = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const match =
      /^(?:(\d{2}:\d{2}:\d{2}(?:\.\d+)?|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)\s+)?\[?(DEBUG|INFO|WARN(?:ING)?|ERR(?:OR)?)\]?(?:\s+\[?([a-zA-Z0-9._/-]+)\]?:?)?\s+(.*)$/i.exec(
        trimmed,
      )
    if (match) {
      const rawLevel = match[2]!.toLowerCase()
      const level: MdxUiLogLevel = rawLevel.startsWith('err')
        ? 'error'
        : rawLevel.startsWith('warn')
          ? 'warn'
          : rawLevel.startsWith('debug')
            ? 'debug'
            : 'info'
      entries.push({
        level,
        time: match[1] || undefined,
        source: match[3] || undefined,
        message: match[4] ?? trimmed,
      })
    } else {
      entries.push({ level: 'info', message: trimmed })
    }
  }
  return entries
}

function splitDelimitedCells(raw: string): string[] {
  const delimiter = raw.includes('|') ? '|' : ','
  return raw
    .split(delimiter)
    .map((cell) => cell.trim())
    .filter((cell, index, arr) => cell.length > 0 || (index > 0 && index < arr.length - 1))
}

function parseUnifiedDiffLines(source: string): {
  lines: MdxUiDiffLine[]
  added: number
  removed: number
} {
  const lines: MdxUiDiffLine[] = []
  let added = 0
  let removed = 0
  let oldLine: number | undefined
  let newLine: number | undefined

  for (const rawLine of source.split(/\r?\n/)) {
    if (lines.length >= 300) break
    if (rawLine.startsWith('@@')) {
      const match = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(rawLine)
      if (match) {
        oldLine = Number(match[1])
        newLine = Number(match[2])
      }
      lines.push({ kind: 'hunk', text: rawLine })
    } else if (rawLine.startsWith('+++ ') || rawLine.startsWith('--- ')) {
      lines.push({ kind: 'hunk', text: rawLine })
    } else if (rawLine.startsWith('+')) {
      added++
      lines.push({ kind: 'add', text: rawLine.slice(1), newLine })
      if (newLine !== undefined) newLine++
    } else if (rawLine.startsWith('-')) {
      removed++
      lines.push({ kind: 'remove', text: rawLine.slice(1), oldLine })
      if (oldLine !== undefined) oldLine++
    } else {
      const text = rawLine.startsWith(' ') ? rawLine.slice(1) : rawLine
      lines.push({ kind: 'context', text, oldLine, newLine })
      if (oldLine !== undefined) oldLine++
      if (newLine !== undefined) newLine++
    }
  }
  return { lines, added, removed }
}

function convertFileTreeEntries(children: readonly RawNode[]): MdxUiFileTreeEntry[] | null {
  const entries: MdxUiFileTreeEntry[] = []
  for (const child of children) {
    if (child.kind === 'text') continue
    if (child.tag === 'File') {
      const name =
        asString(child.attrs.name ?? child.attrs.path) ?? (plainTextOf(child.children) || undefined)
      if (!name) return null
      entries.push({
        kind: 'file',
        name,
        badge: asString(child.attrs.badge ?? child.attrs.status),
        tone: asTone(child.attrs.tone),
      })
    } else if (child.tag === 'Folder') {
      const name = asString(child.attrs.name ?? child.attrs.path)
      if (!name) return null
      const nested = convertFileTreeEntries(child.children)
      if (!nested) return null
      entries.push({
        kind: 'folder',
        name,
        open: asBoolean(child.attrs.open, true),
        badge: asString(child.attrs.badge ?? child.attrs.status),
        tone: asTone(child.attrs.tone),
        children: nested,
      })
    } else {
      return null
    }
  }
  return entries
}

function convertElement(el: RawElement): MdxUiNode | null {
  switch (el.tag) {
    case 'Callout': {
      const rawVariant = asString(el.attrs.variant ?? el.attrs.tone)?.toLowerCase()
      const variant: MdxUiCalloutVariant =
        rawVariant && CALLOUT_VARIANTS.has(rawVariant as MdxUiCalloutVariant)
          ? (rawVariant as MdxUiCalloutVariant)
          : 'info'
      const children = convertChildren(el.children)
      if (!children) return null
      const title = asString(el.attrs.title)
      if (!title && children.length === 0) return null
      return { kind: 'callout', variant, title, children }
    }
    case 'Card': {
      const children = convertChildren(el.children)
      if (!children) return null
      const title = asString(el.attrs.title)
      const subtitle = asString(el.attrs.subtitle)
      const badge = asString(el.attrs.badge)
      const href = el.attrs.href !== undefined ? safeHttpUrl(el.attrs.href) : undefined
      if (el.attrs.href !== undefined && !href) return null
      if (!title && !subtitle && children.length === 0) return null
      return {
        kind: 'card',
        title,
        subtitle,
        badge,
        tone: asTone(el.attrs.tone),
        href,
        children,
      }
    }
    case 'Metric': {
      const label = asString(el.attrs.label)
      const value = asString(el.attrs.value) ?? (plainTextOf(el.children) || undefined)
      if (!label || !value) return null
      return {
        kind: 'metric',
        label,
        value,
        delta: asString(el.attrs.delta),
        caption: asString(el.attrs.caption),
        tone: asTone(el.attrs.tone),
      }
    }
    case 'Badge': {
      const label = asString(el.attrs.label) ?? (plainTextOf(el.children) || undefined)
      if (!label) return null
      return { kind: 'badge', label, tone: asTone(el.attrs.tone) }
    }
    case 'Progress': {
      const value = asNumber(el.attrs.value)
      const max = asNumber(el.attrs.max) ?? 100
      if (value === undefined || max <= 0) return null
      return {
        kind: 'progress',
        label: asString(el.attrs.label),
        value: Math.max(0, Math.min(max, value)),
        max,
        caption: asString(el.attrs.caption),
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'Grid': {
      const colsNum = Math.round(asNumber(el.attrs.cols) ?? 2)
      const cols = Math.max(1, Math.min(4, colsNum)) as 1 | 2 | 3 | 4
      const children = convertChildren(el.children)
      if (!children || children.length === 0) return null
      return { kind: 'grid', cols, children }
    }
    case 'Stack':
    case 'Row': {
      const rawGap = asString(el.attrs.gap)?.toLowerCase()
      const gap: MdxUiGap = rawGap && GAPS.has(rawGap as MdxUiGap) ? (rawGap as MdxUiGap) : 'md'
      const children = convertChildren(el.children)
      if (!children || children.length === 0) return null
      return { kind: el.tag === 'Stack' ? 'stack' : 'row', gap, children }
    }
    case 'Tabs': {
      const tabs: MdxUiTab[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Tab') return null
        const label = asString(child.attrs.label ?? child.attrs.title)
        if (!label) return null
        const tabChildren = convertChildren(child.children)
        if (!tabChildren) return null
        tabs.push({ label, badge: asString(child.attrs.badge), children: tabChildren })
      }
      if (tabs.length === 0) return null
      return { kind: 'tabs', tabs }
    }
    case 'Details': {
      const summary = asString(el.attrs.summary ?? el.attrs.title)
      if (!summary) return null
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'details',
        summary,
        open: asBoolean(el.attrs.open, false),
        children,
      }
    }
    case 'Steps': {
      const steps: MdxUiStep[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Step') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiStepStatus =
          rawStatus && STEP_STATUSES.has(rawStatus as MdxUiStepStatus)
            ? (rawStatus as MdxUiStepStatus)
            : 'done'
        const stepChildren = convertChildren(child.children)
        if (!stepChildren) return null
        steps.push({ title, status, children: stepChildren })
      }
      if (steps.length === 0) return null
      return { kind: 'steps', steps }
    }
    case 'KeyValue': {
      const items: MdxUiKeyValueItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.key)
        const value = asString(child.attrs.value) ?? (plainTextOf(child.children) || undefined)
        if (!label || !value) return null
        items.push({ label, value })
      }
      if (items.length === 0) return null
      return { kind: 'key-value', items }
    }
    case 'BarChart': {
      const bars: MdxUiBar[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Bar') return null
        const label = asString(child.attrs.label)
        const value = asNumber(child.attrs.value)
        if (!label || value === undefined || value < 0) return null
        bars.push({
          label,
          value,
          caption: asString(child.attrs.caption),
          tone: asTone(child.attrs.tone, 'info'),
        })
      }
      if (bars.length === 0) return null
      return {
        kind: 'bar-chart',
        title: asString(el.attrs.title),
        unit: asString(el.attrs.unit),
        bars,
      }
    }
    case 'Mermaid': {
      const chart =
        asString(el.attrs.chart) ??
        el.children
          .filter((child): child is { kind: 'text'; text: string } => child.kind === 'text')
          .map((child) => child.text)
          .join('\n')
          .trim()
      if (!chart) return null
      return {
        kind: 'mermaid',
        title: asString(el.attrs.title),
        caption: asString(el.attrs.caption),
        chart,
      }
    }
    case 'CodeBlock': {
      const code =
        asString(el.attrs.code) ??
        el.children
          .filter((child): child is { kind: 'text'; text: string } => child.kind === 'text')
          .map((child) => child.text)
          .join('\n')
      if (!code) return null
      return {
        kind: 'code-block',
        title: asString(el.attrs.title ?? el.attrs.filename),
        lang: asString(el.attrs.lang ?? el.attrs.language),
        showLineNumbers: asBoolean(el.attrs.showLineNumbers ?? el.attrs.lineNumbers, false),
        code,
      }
    }
    case 'Terminal': {
      const output =
        asString(el.attrs.output) ??
        el.children
          .filter((child): child is { kind: 'text'; text: string } => child.kind === 'text')
          .map((child) => child.text)
          .join('\n')
      const command = asString(el.attrs.command ?? el.attrs.cmd)
      const exitCode = asNumber(el.attrs.exitCode ?? el.attrs.status)
      if (!output && !command) return null
      return {
        kind: 'terminal',
        title: asString(el.attrs.title),
        command,
        exitCode: exitCode !== undefined ? Math.trunc(exitCode) : undefined,
        output,
      }
    }
    case 'Diff': {
      const before = typeof el.attrs.before === 'string' ? el.attrs.before : undefined
      const after = typeof el.attrs.after === 'string' ? el.attrs.after : undefined
      const rawBody = el.children
        .filter((child): child is { kind: 'text'; text: string } => child.kind === 'text')
        .map((child) => child.text)
        .join('\n')
      if (before !== undefined && after !== undefined) {
        const computed = diffArtifactRevisions(before, after, 300)
        const lines: MdxUiDiffLine[] = computed.lines.map((line) => ({
          kind: line.kind,
          text: line.line,
          oldLine: line.oldLine,
          newLine: line.newLine,
        }))
        const raw = lines
          .map((line) =>
            line.kind === 'add'
              ? `+${line.text}`
              : line.kind === 'remove'
                ? `-${line.text}`
                : ` ${line.text}`,
          )
          .join('\n')
        return {
          kind: 'diff',
          title: asString(el.attrs.title ?? el.attrs.filename),
          lang: asString(el.attrs.lang ?? el.attrs.language),
          added: computed.added,
          removed: computed.removed,
          lines,
          raw,
        }
      }
      if (!rawBody) return null
      const parsed = parseUnifiedDiffLines(rawBody)
      if (parsed.lines.length === 0) return null
      return {
        kind: 'diff',
        title: asString(el.attrs.title ?? el.attrs.filename),
        lang: asString(el.attrs.lang ?? el.attrs.language),
        added: parsed.added,
        removed: parsed.removed,
        lines: parsed.lines,
        raw: rawBody,
      }
    }
    case 'Timeline': {
      const events: MdxUiTimelineEvent[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Event') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiTimelineStatus =
          rawStatus && TIMELINE_STATUSES.has(rawStatus as MdxUiTimelineStatus)
            ? (rawStatus as MdxUiTimelineStatus)
            : 'done'
        const eventChildren = convertChildren(child.children)
        if (!eventChildren) return null
        events.push({
          time: asString(child.attrs.time ?? child.attrs.date),
          title,
          status,
          children: eventChildren,
        })
      }
      if (events.length === 0) return null
      return { kind: 'timeline', title: asString(el.attrs.title), events }
    }
    case 'FileTree': {
      const entries = convertFileTreeEntries(el.children)
      if (!entries || entries.length === 0) return null
      return { kind: 'file-tree', title: asString(el.attrs.title), entries }
    }
    case 'Compare': {
      const options: MdxUiCompareOption[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Option') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const optionChildren = convertChildren(child.children)
        if (!optionChildren) return null
        options.push({
          title,
          subtitle: asString(child.attrs.subtitle),
          badge: asString(child.attrs.badge),
          tone: asTone(child.attrs.tone),
          children: optionChildren,
        })
      }
      if (options.length === 0) return null
      return { kind: 'compare', title: asString(el.attrs.title), options }
    }
    case 'Table': {
      const headers = asStringArray(el.attrs.headers ?? el.attrs.columns) ?? []
      const rows: string[][] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'TableRow') return null
        const cells =
          asStringArray(child.attrs.values ?? child.attrs.cells) ??
          splitDelimitedCells(plainTextOf(child.children))
        if (cells.length === 0) return null
        rows.push(cells)
      }
      if (headers.length === 0 && rows.length === 0) return null
      return { kind: 'table', title: asString(el.attrs.title), headers, rows }
    }
    case 'Finding': {
      const title = asString(el.attrs.title ?? el.attrs.label)
      if (!title) return null
      const rawSeverity = asString(el.attrs.severity ?? el.attrs.level)?.toLowerCase()
      const severity: MdxUiFindingSeverity =
        rawSeverity && FINDING_SEVERITIES.has(rawSeverity as MdxUiFindingSeverity)
          ? (rawSeverity as MdxUiFindingSeverity)
          : 'info'
      const line = asNumber(el.attrs.line)
      const endLine = asNumber(el.attrs.endLine)
      const children = convertChildren(el.children)
      if (!children) return null
      return {
        kind: 'finding',
        severity,
        title,
        file: asString(el.attrs.file ?? el.attrs.path),
        line: line !== undefined && line >= 1 ? Math.trunc(line) : undefined,
        endLine: endLine !== undefined && endLine >= 1 ? Math.trunc(endLine) : undefined,
        rule: asString(el.attrs.rule ?? el.attrs.category),
        fix: asString(el.attrs.fix),
        children,
      }
    }
    case 'ReviewList': {
      const findings: MdxUiFindingNode[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Finding') return null
        const converted = convertElement(child)
        if (!converted || converted.kind !== 'finding') return null
        findings.push(converted)
      }
      if (findings.length === 0) return null
      return { kind: 'review-list', title: asString(el.attrs.title), findings }
    }
    case 'Checklist': {
      const items: MdxUiChecklistItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'CheckItem' && child.tag !== 'Item') return null
        const label =
          asString(child.attrs.label ?? child.attrs.title) ?? plainTextOf(child.children)
        if (!label) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        let status: MdxUiChecklistStatus = 'pending'
        if (rawStatus && CHECKLIST_STATUSES.has(rawStatus as MdxUiChecklistStatus)) {
          status = rawStatus as MdxUiChecklistStatus
        } else if (child.attrs.checked !== undefined) {
          status = asBoolean(child.attrs.checked) ? 'pass' : 'pending'
        }
        const note =
          asString(child.attrs.note) ??
          (child.attrs.label || child.attrs.title
            ? plainTextOf(child.children) || undefined
            : undefined)
        items.push({ label, status, note })
      }
      if (items.length === 0) return null
      return { kind: 'checklist', title: asString(el.attrs.title), items }
    }
    case 'Http':
    case 'Endpoint': {
      const rawMethod = (asString(el.attrs.method) ?? 'GET').toUpperCase()
      const method: MdxUiHttpMethod = HTTP_METHODS.has(rawMethod as MdxUiHttpMethod)
        ? (rawMethod as MdxUiHttpMethod)
        : 'GET'
      const path = asString(el.attrs.path ?? el.attrs.url)
      if (!path) return null
      const status = asNumber(el.attrs.status)
      let request = asString(el.attrs.request)
      let response = asString(el.attrs.response)
      const fallbackTexts: string[] = []
      for (const child of el.children) {
        if (child.kind === 'text') {
          if (child.text) fallbackTexts.push(child.text)
          continue
        }
        if (child.tag === 'Request') {
          request = child.children
            .filter((c): c is { kind: 'text'; text: string } => c.kind === 'text')
            .map((c) => c.text)
            .join('\n')
        } else if (child.tag === 'Response') {
          response = child.children
            .filter((c): c is { kind: 'text'; text: string } => c.kind === 'text')
            .map((c) => c.text)
            .join('\n')
        } else {
          return null
        }
      }
      if (!response && fallbackTexts.length > 0) response = fallbackTexts.join('\n')
      return {
        kind: 'http',
        method,
        path,
        status: status !== undefined ? Math.trunc(status) : undefined,
        duration: asString(el.attrs.duration),
        title: asString(el.attrs.title),
        request: request || undefined,
        response: response || undefined,
      }
    }
    case 'Log': {
      const entries: MdxUiLogEntry[] = []
      for (const child of el.children) {
        if (child.kind === 'text') {
          entries.push(...parseRawLogLines(child.text))
          continue
        }
        if (child.tag !== 'LogLine') return null
        const rawLevel = asString(child.attrs.level)?.toLowerCase()
        const level: MdxUiLogLevel =
          rawLevel && LOG_LEVELS.has(rawLevel as MdxUiLogLevel)
            ? (rawLevel as MdxUiLogLevel)
            : 'info'
        const message = asString(child.attrs.message) ?? plainTextOf(child.children)
        if (!message) return null
        entries.push({
          level,
          time: asString(child.attrs.time ?? child.attrs.timestamp),
          source: asString(child.attrs.source ?? child.attrs.tag),
          message,
        })
      }
      if (entries.length === 0) return null
      return { kind: 'log', title: asString(el.attrs.title), entries }
    }
    case 'Sparkline': {
      const values = asNumberList(el.attrs.values ?? el.attrs.data)
      if (values.length < 2) return null
      return {
        kind: 'sparkline',
        label: asString(el.attrs.label ?? el.attrs.title),
        value: asString(el.attrs.value),
        delta: asString(el.attrs.delta),
        unit: asString(el.attrs.unit),
        tone: asTone(el.attrs.tone, 'info'),
        values,
      }
    }
    case 'DonutChart': {
      const slices: MdxUiDonutSlice[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Slice' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.title)
        const value = asNumber(child.attrs.value)
        if (!label || value === undefined || value < 0) return null
        slices.push({ label, value, tone: asTone(child.attrs.tone, 'info') })
      }
      if (slices.length === 0) return null
      return {
        kind: 'donut-chart',
        title: asString(el.attrs.title),
        centerLabel: asString(el.attrs.centerLabel),
        centerValue: asString(el.attrs.centerValue),
        unit: asString(el.attrs.unit),
        slices,
      }
    }
    case 'Command': {
      const variants: MdxUiCommandVariant[] = []
      const direct = asString(el.attrs.command ?? el.attrs.cmd)
      if (direct) variants.push({ label: asString(el.attrs.label), command: direct })
      for (const child of el.children) {
        if (child.kind === 'text') {
          if (child.text && variants.length === 0) variants.push({ command: child.text })
          continue
        }
        if (child.tag === 'Tab') {
          const label = asString(child.attrs.label ?? child.attrs.title)
          const command =
            asString(child.attrs.command ?? child.attrs.cmd) ?? plainTextOf(child.children)
          if (!label || !command) return null
          variants.push({ label, command })
        } else {
          return null
        }
      }
      if (variants.length === 0) return null
      return {
        kind: 'command',
        title: asString(el.attrs.title),
        cwd: asString(el.attrs.cwd),
        shell: asString(el.attrs.shell),
        variants,
      }
    }
    case 'FileRef': {
      const path = asString(el.attrs.path ?? el.attrs.file)
      if (!path || /[\r\n\0]/.test(path)) return null
      const line = asNumber(el.attrs.line)
      const endLine = asNumber(el.attrs.endLine)
      return {
        kind: 'file-ref',
        path,
        line: line !== undefined && line >= 1 ? Math.trunc(line) : undefined,
        endLine: endLine !== undefined && endLine >= 1 ? Math.trunc(endLine) : undefined,
        label: asString(el.attrs.label),
      }
    }
    case 'Kbd': {
      const fromArray = Array.isArray(el.attrs.keys)
        ? el.attrs.keys.map((item) => String(item).trim()).filter(Boolean)
        : undefined
      const rawText =
        asString(el.attrs.keys ?? el.attrs.shortcut ?? el.attrs.key) ??
        (plainTextOf(el.children) || undefined)
      const keys =
        fromArray && fromArray.length > 0
          ? fromArray
          : rawText
            ? rawText
                .split(/\s*\+\s*/)
                .map((part) => part.trim())
                .filter(Boolean)
            : []
      if (keys.length === 0) return null
      return { kind: 'kbd', keys, label: asString(el.attrs.label) }
    }
    case 'StatusDot': {
      const rawStatus = asString(el.attrs.status ?? el.attrs.state)?.toLowerCase()
      const status: MdxUiStatusDotKind =
        rawStatus && STATUS_DOT_KINDS.has(rawStatus as MdxUiStatusDotKind)
          ? (rawStatus as MdxUiStatusDotKind)
          : 'online'
      const label = asString(el.attrs.label) ?? (plainTextOf(el.children) || undefined)
      return {
        kind: 'status-dot',
        status,
        label,
        pulse: asBoolean(el.attrs.pulse, status === 'online' || status === 'active'),
      }
    }
    case 'TagList': {
      const tags: MdxUiTagItem[] = []
      const directItems = asStringArray(el.attrs.items ?? el.attrs.tags)
      const defaultTone = asTone(el.attrs.tone)
      if (directItems) {
        for (const label of directItems) tags.push({ label, tone: defaultTone })
      }
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Tag' && child.tag !== 'Badge' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label) ?? (plainTextOf(child.children) || undefined)
        if (!label) return null
        tags.push({ label, tone: asTone(child.attrs.tone, defaultTone) })
      }
      if (tags.length === 0) return null
      return { kind: 'tag-list', title: asString(el.attrs.title), tags }
    }
    case 'Rating': {
      const value = asNumber(el.attrs.value)
      const max = Math.max(1, Math.min(10, Math.round(asNumber(el.attrs.max) ?? 5)))
      if (value === undefined) return null
      return {
        kind: 'rating',
        value: Math.max(0, Math.min(max, value)),
        max,
        label: asString(el.attrs.label),
        caption: asString(el.attrs.caption),
        tone: asTone(el.attrs.tone, 'warning'),
      }
    }
    case 'Avatar': {
      const name =
        asString(el.attrs.name ?? el.attrs.label) ?? (plainTextOf(el.children) || undefined)
      if (!name) return null
      const src = el.attrs.src !== undefined ? safeHttpUrl(el.attrs.src) : undefined
      if (el.attrs.src !== undefined && !src) return null
      const rawStatus = asString(el.attrs.status)?.toLowerCase()
      const status: MdxUiStatusDotKind | undefined =
        rawStatus && STATUS_DOT_KINDS.has(rawStatus as MdxUiStatusDotKind)
          ? (rawStatus as MdxUiStatusDotKind)
          : undefined
      const fallbackInitials = name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('')
      return {
        kind: 'avatar',
        name,
        role: asString(el.attrs.role ?? el.attrs.subtitle),
        initials: (asString(el.attrs.initials) ?? fallbackInitials).slice(0, 3) || '?',
        src,
        status,
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'LinkCard': {
      const href = safeHttpUrl(el.attrs.href ?? el.attrs.url)
      if (!href) return null
      const title = asString(el.attrs.title ?? el.attrs.label)
      if (!title) return null
      let domain = asString(el.attrs.domain)
      if (!domain) {
        try {
          domain = new URL(href).hostname.replace(/^www\./, '')
        } catch {
          domain = undefined
        }
      }
      const description =
        asString(el.attrs.description ?? el.attrs.subtitle) ??
        (plainTextOf(el.children) || undefined)
      return {
        kind: 'link-card',
        title,
        href,
        description,
        domain,
        badge: asString(el.attrs.badge),
        tone: asTone(el.attrs.tone),
      }
    }
    case 'Banner': {
      const title = asString(el.attrs.title)
      const children = convertChildren(el.children)
      if (!children) return null
      const href = el.attrs.href !== undefined ? safeHttpUrl(el.attrs.href) : undefined
      if (el.attrs.href !== undefined && !href) return null
      if (!title && children.length === 0) return null
      return {
        kind: 'banner',
        title: title ?? 'Notice',
        badge: asString(el.attrs.badge),
        tone: asTone(el.attrs.tone ?? el.attrs.variant, 'info'),
        href,
        children,
      }
    }
    case 'Accordion': {
      const items: MdxUiAccordionItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'AccordionItem' && child.tag !== 'Item' && child.tag !== 'Details')
          return null
        const title = asString(child.attrs.title ?? child.attrs.summary ?? child.attrs.label)
        if (!title) return null
        const itemChildren = convertChildren(child.children)
        if (!itemChildren) return null
        items.push({
          title,
          badge: asString(child.attrs.badge),
          open: asBoolean(child.attrs.open, false),
          children: itemChildren,
        })
      }
      if (items.length === 0) return null
      return { kind: 'accordion', title: asString(el.attrs.title), items }
    }
    case 'Quote': {
      const children = convertChildren(el.children)
      if (!children || children.length === 0) return null
      const href = el.attrs.href !== undefined ? safeHttpUrl(el.attrs.href) : undefined
      if (el.attrs.href !== undefined && !href) return null
      return {
        kind: 'quote',
        author: asString(el.attrs.author ?? el.attrs.cite),
        source: asString(el.attrs.source),
        href,
        tone: asTone(el.attrs.tone),
        children,
      }
    }
    case 'Divider': {
      return {
        kind: 'divider',
        label: asString(el.attrs.label) ?? (plainTextOf(el.children) || undefined),
        tone: asTone(el.attrs.tone),
      }
    }
    case 'ProsCons': {
      const pros = [...(asStringArray(el.attrs.pros) ?? [])]
      const cons = [...(asStringArray(el.attrs.cons) ?? [])]
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag === 'Pro') {
          const text =
            asString(child.attrs.label ?? child.attrs.text) ?? plainTextOf(child.children)
          if (!text) return null
          pros.push(text)
        } else if (child.tag === 'Con') {
          const text =
            asString(child.attrs.label ?? child.attrs.text) ?? plainTextOf(child.children)
          if (!text) return null
          cons.push(text)
        } else {
          return null
        }
      }
      if (pros.length === 0 && cons.length === 0) return null
      return { kind: 'pros-cons', title: asString(el.attrs.title), pros, cons }
    }
    case 'DefinitionList': {
      const items: MdxUiDefinitionItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Def' && child.tag !== 'Item') return null
        const term = asString(child.attrs.term ?? child.attrs.label ?? child.attrs.title)
        if (!term) return null
        const defChildren = convertChildren(child.children)
        if (!defChildren) return null
        const directValue = asString(child.attrs.description ?? child.attrs.value)
        const resolvedChildren =
          defChildren.length > 0
            ? defChildren
            : directValue
              ? [{ kind: 'text' as const, text: directValue }]
              : []
        if (resolvedChildren.length === 0) return null
        items.push({ term, badge: asString(child.attrs.badge), children: resolvedChildren })
      }
      if (items.length === 0) return null
      return { kind: 'definition-list', title: asString(el.attrs.title), items }
    }
    case 'TestResults': {
      const cases: MdxUiTestCase[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'TestCase' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.label ?? child.attrs.title)
        if (!name) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiTestStatus =
          rawStatus && TEST_STATUSES.has(rawStatus as MdxUiTestStatus)
            ? (rawStatus as MdxUiTestStatus)
            : 'pass'
        cases.push({
          name,
          status,
          duration: asString(child.attrs.duration),
          error: asString(child.attrs.error) ?? (plainTextOf(child.children) || undefined),
        })
      }
      const passedAttr = asNumber(el.attrs.passed)
      const failedAttr = asNumber(el.attrs.failed)
      const skippedAttr = asNumber(el.attrs.skipped)
      const passed =
        passedAttr !== undefined
          ? Math.max(0, Math.trunc(passedAttr))
          : cases.filter((c) => c.status === 'pass').length
      const failed =
        failedAttr !== undefined
          ? Math.max(0, Math.trunc(failedAttr))
          : cases.filter((c) => c.status === 'fail').length
      const skipped =
        skippedAttr !== undefined
          ? Math.max(0, Math.trunc(skippedAttr))
          : cases.filter((c) => c.status === 'skip').length
      if (passed + failed + skipped === 0 && cases.length === 0) return null
      return {
        kind: 'test-results',
        title: asString(el.attrs.title),
        passed,
        failed,
        skipped,
        duration: asString(el.attrs.duration),
        cases,
      }
    }
    case 'EnvVars': {
      const items: MdxUiEnvVarItem[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Env' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.key)
        if (!name) return null
        const description =
          asString(child.attrs.description) ?? (plainTextOf(child.children) || undefined)
        items.push({
          name,
          value: asString(child.attrs.value ?? child.attrs.default),
          required: asBoolean(child.attrs.required, false),
          secret: asBoolean(child.attrs.secret, false),
          description,
        })
      }
      if (items.length === 0) return null
      return { kind: 'env-vars', title: asString(el.attrs.title), items }
    }
    case 'Schema': {
      const fields: MdxUiSchemaField[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Field' && child.tag !== 'Item') return null
        const name = asString(child.attrs.name ?? child.attrs.key)
        const type = asString(child.attrs.type)
        if (!name || !type) return null
        const description =
          asString(child.attrs.description) ?? (plainTextOf(child.children) || undefined)
        fields.push({
          name,
          type,
          required: asBoolean(child.attrs.required, false),
          defaultValue: asString(child.attrs.default ?? child.attrs.defaultValue),
          description,
        })
      }
      if (fields.length === 0) return null
      return {
        kind: 'schema',
        title: asString(el.attrs.title ?? el.attrs.name),
        kindLabel: asString(el.attrs.kind),
        fields,
      }
    }
    case 'Changelog': {
      const changes: MdxUiChangeEntry[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Change' && child.tag !== 'Item') return null
        const rawType = asString(child.attrs.type ?? child.attrs.kind)?.toLowerCase()
        const type: MdxUiChangeType =
          rawType && CHANGE_TYPES.has(rawType as MdxUiChangeType)
            ? (rawType as MdxUiChangeType)
            : 'changed'
        const text =
          asString(child.attrs.text ?? child.attrs.title ?? child.attrs.label) ??
          plainTextOf(child.children)
        if (!text) return null
        changes.push({ type, scope: asString(child.attrs.scope), text })
      }
      if (changes.length === 0) return null
      return {
        kind: 'changelog',
        title: asString(el.attrs.title ?? el.attrs.version),
        date: asString(el.attrs.date),
        changes,
      }
    }
    case 'GitCommit': {
      const hash = asString(el.attrs.hash ?? el.attrs.sha)
      const message =
        asString(el.attrs.message ?? el.attrs.title) ?? (plainTextOf(el.children) || undefined)
      if (!hash || !message) return null
      const files = asNumber(el.attrs.files)
      const additions = asNumber(el.attrs.additions ?? el.attrs.added)
      const deletions = asNumber(el.attrs.deletions ?? el.attrs.removed)
      return {
        kind: 'git-commit',
        hash: hash.slice(0, 40),
        message,
        author: asString(el.attrs.author),
        date: asString(el.attrs.date),
        branch: asString(el.attrs.branch),
        files: files !== undefined ? Math.max(0, Math.trunc(files)) : undefined,
        additions: additions !== undefined ? Math.max(0, Math.trunc(additions)) : undefined,
        deletions: deletions !== undefined ? Math.max(0, Math.trunc(deletions)) : undefined,
      }
    }
    case 'Gauge': {
      const label = asString(el.attrs.label ?? el.attrs.title)
      const value = asNumber(el.attrs.value)
      const min = asNumber(el.attrs.min) ?? 0
      const max = asNumber(el.attrs.max) ?? 100
      if (!label || value === undefined || max <= min) return null
      return {
        kind: 'gauge',
        label,
        value: Math.max(min, Math.min(max, value)),
        min,
        max,
        unit: asString(el.attrs.unit),
        caption: asString(el.attrs.caption),
        tone: asTone(el.attrs.tone, 'info'),
      }
    }
    case 'Heatmap': {
      const columns = asStringArray(el.attrs.columns ?? el.attrs.cols) ?? []
      const rows: MdxUiHeatRow[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'HeatRow' && child.tag !== 'Row' && child.tag !== 'Item') return null
        const label = asString(child.attrs.label ?? child.attrs.title) ?? ''
        const values = asNumberList(child.attrs.values)
        if (values.length === 0) return null
        rows.push({ label, values })
      }
      if (rows.length === 0) return null
      return {
        kind: 'heatmap',
        title: asString(el.attrs.title),
        columns,
        rows,
        tone: asTone(el.attrs.tone, 'success'),
      }
    }
    case 'Roadmap': {
      const milestones: MdxUiMilestone[] = []
      for (const child of el.children) {
        if (child.kind === 'text') continue
        if (child.tag !== 'Milestone' && child.tag !== 'Item') return null
        const title = asString(child.attrs.title ?? child.attrs.label)
        if (!title) return null
        const rawStatus = asString(child.attrs.status)?.toLowerCase()
        const status: MdxUiMilestoneStatus =
          rawStatus && MILESTONE_STATUSES.has(rawStatus as MdxUiMilestoneStatus)
            ? (rawStatus as MdxUiMilestoneStatus)
            : 'planned'
        const progress = asNumber(child.attrs.progress)
        const msChildren = convertChildren(child.children)
        if (!msChildren) return null
        milestones.push({
          title,
          date: asString(child.attrs.date),
          status,
          progress:
            progress !== undefined ? Math.max(0, Math.min(100, Math.round(progress))) : undefined,
          children: msChildren,
        })
      }
      if (milestones.length === 0) return null
      return { kind: 'roadmap', title: asString(el.attrs.title), milestones }
    }
    default:
      return null
  }
}

/**
 * Parse a fenced `mdx` / `mdx-ui` / `dovo-ui` block into a safe declarative UI tree.
 * Returns `null` if the block uses imports, exports, JS expressions, or unknown tags so
 * ordinary MDX code examples render cleanly as syntax-highlighted code.
 */
export function parseMdxUiBlock(source: string): MdxUiBlock | null {
  if (!source || source.length > MAX_SOURCE_BYTES) return null
  const trimmed = source.trim()
  if (!trimmed.startsWith('<') && !trimmed.startsWith('{/*')) return null
  const parser = new Parser(trimmed)
  const raw = parser.parseDocument()
  if (!raw || raw.length === 0) return null
  const nodes: MdxUiNode[] = []
  for (const item of raw) {
    if (item.kind !== 'element' || !TOP_LEVEL_TAGS.has(item.tag)) return null
    const converted = convertElement(item)
    if (!converted) return null
    nodes.push(converted)
  }
  return nodes.length > 0 ? { nodes } : null
}

/**
 * Split Markdown text containing standalone top-level declarative Dovo UI tags
 * (outside code fences) into alternating Markdown and MdxUi segments.
 * Incomplete or malformed tags stay literal Markdown so streaming never drops content.
 */
export function splitMdxUiMarkdown(text: string): MdxUiMarkdownSegment[] {
  if (!text || text.length > MAX_SOURCE_BYTES * 8 || !TOP_LEVEL_TAG_HINT.test(text)) {
    return [{ kind: 'markdown', text, offset: 0 }]
  }

  const segments: MdxUiMarkdownSegment[] = []
  let markdownStart = 0
  let cursor = 0
  let fenceChar: '`' | '~' | null = null
  let fenceLength = 0

  const pushMarkdown = (end: number) => {
    if (end > markdownStart) {
      segments.push({
        kind: 'markdown',
        text: text.slice(markdownStart, end),
        offset: markdownStart,
      })
    }
  }

  while (cursor < text.length) {
    const lineEndIdx = text.indexOf('\n', cursor)
    const nextLine = lineEndIdx < 0 ? text.length : lineEndIdx + 1
    const line = text.slice(cursor, lineEndIdx < 0 ? text.length : lineEndIdx)

    // Track fenced code blocks so JSX tags inside code blocks are never parsed.
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]!
      const ch = marker[0] as '`' | '~'
      if (!fenceChar) {
        fenceChar = ch
        fenceLength = marker.length
      } else if (
        fenceChar === ch &&
        marker.length >= fenceLength &&
        line.slice(fenceMatch[0].length).trim() === ''
      ) {
        fenceChar = null
        fenceLength = 0
      }
      cursor = nextLine
      continue
    }

    if (!fenceChar) {
      const backtickLead = /^ {0,3}(`{1,2})(?!`)[ \t]*(<[A-Z][A-Za-z0-9]*(?=[\s/>]))/.exec(line)
      if (backtickLead) {
        const ticks = backtickLead[1]!
        const tag = backtickLead[2]!.slice(1)
        if (TOP_LEVEL_TAGS.has(tag)) {
          const tagStart = cursor + line.indexOf(backtickLead[2]!)
          const slice = text.slice(tagStart)
          const parser = new Parser(slice)
          const raw = parser.parseSingleElement(0)
          if (raw) {
            const consumedEnd = tagStart + parser.offset
            const afterClose = text.slice(consumedEnd)
            const closeRe = new RegExp(`^[ \\t]*${ticks}(?!\`)[ \\t]*(?:\\r?\\n|$)`)
            const trailMatch = closeRe.exec(afterClose)
            if (trailMatch) {
              const converted = convertElement(raw)
              if (converted) {
                pushMarkdown(cursor)
                const rawSource = text.slice(tagStart, consumedEnd)
                segments.push({
                  kind: 'mdx-ui',
                  block: { nodes: [converted] },
                  source: rawSource,
                  offset: cursor,
                })
                cursor = consumedEnd + trailMatch[0].length
                markdownStart = cursor
                continue
              }
            }
          }
        }
      }
      const lead = /^ {0,3}(<[A-Z][A-Za-z0-9]*(?=[\s/>]))/.exec(line)
      if (lead) {
        const tag = lead[1]!.slice(1)
        if (TOP_LEVEL_TAGS.has(tag)) {
          const startPos = cursor + line.indexOf('<')
          const slice = text.slice(startPos)
          const parser = new Parser(slice)
          const raw = parser.parseSingleElement(0)
          if (raw) {
            const consumedEnd = startPos + parser.offset
            // Ensure the closing tag ends cleanly on its line (only optional trailing whitespace).
            const afterClose = text.slice(consumedEnd)
            const trailMatch = /^[ \t]*(?:\r?\n|$)/.exec(afterClose)
            if (trailMatch) {
              const converted = convertElement(raw)
              if (converted) {
                pushMarkdown(cursor)
                const rawSource = text.slice(startPos, consumedEnd)
                segments.push({
                  kind: 'mdx-ui',
                  block: { nodes: [converted] },
                  source: rawSource,
                  offset: startPos,
                })
                cursor = consumedEnd + trailMatch[0].length
                markdownStart = cursor
                continue
              }
            }
          }
        }
      }
    }

    cursor = nextLine
  }

  pushMarkdown(text.length)
  return segments.length > 0 ? segments : [{ kind: 'markdown', text, offset: 0 }]
}
