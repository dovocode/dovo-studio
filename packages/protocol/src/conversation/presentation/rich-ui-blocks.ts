export interface SafeSvgDiagram {
  readonly svg: string
  readonly caption?: string
  readonly aspectRatio?: number
}

export interface RichCardItem {
  readonly title: string
  readonly url?: string
  readonly image?: string
  readonly price?: string
  readonly source?: string
  readonly description?: string
  readonly specs?: readonly string[]
  readonly ctaLabel?: string
  readonly ctaUrl?: string
  readonly badge?: string
  readonly rating?: string
}

export interface RichCardList {
  readonly title?: string
  readonly items: readonly RichCardItem[]
}

export interface InlineSourceCitation {
  readonly label: string
  readonly extraCount?: number
  readonly host?: string
}

const SVG_LANGUAGES = new Set(['svg', 'svg-diagram'])
const CARD_LANGUAGES = new Set(['cards', 'products', 'product', 'recommendations', 'items'])

const MAX_SVG_BYTES = 120_000
const MAX_CARDS = 20
const MAX_SPECS_PER_CARD = 12

export function isSvgBlockLanguage(language?: string): boolean {
  return SVG_LANGUAGES.has((language ?? '').trim().toLowerCase())
}

export function isRichCardLanguage(language?: string): boolean {
  return CARD_LANGUAGES.has((language ?? '').trim().toLowerCase())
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

function safeImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed
  }
  return safeHttpUrl(trimmed)
}

const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'title',
  'desc',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'textpath',
  'lineargradient',
  'radialgradient',
  'stop',
  'pattern',
  'clippath',
  'mask',
  'marker',
  'filter',
  'feblend',
  'fecolormatrix',
  'fecomponenttransfer',
  'fecomposite',
  'feconvolvematrix',
  'fediffuselighting',
  'fedisplacementmap',
  'fedropshadow',
  'feflood',
  'fefunca',
  'fefuncb',
  'fefuncg',
  'fefuncr',
  'fegaussianblur',
  'femerge',
  'femergenode',
  'femorphology',
  'feoffset',
  'fespecularlighting',
  'fetile',
  'feturbulence',
  'a',
  'style',
])

const SVG_TAG_CANONICAL: Record<string, string> = {
  textpath: 'textPath',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath',
  feblend: 'feBlend',
  fecolormatrix: 'feColorMatrix',
  fecomponenttransfer: 'feComponentTransfer',
  fecomposite: 'feComposite',
  feconvolvematrix: 'feConvolveMatrix',
  fediffuselighting: 'feDiffuseLighting',
  fedisplacementmap: 'feDisplacementMap',
  fedropshadow: 'feDropShadow',
  feflood: 'feFlood',
  fefunca: 'feFuncA',
  fefuncb: 'feFuncB',
  fefuncg: 'feFuncG',
  fefuncr: 'feFuncR',
  fegaussianblur: 'feGaussianBlur',
  femerge: 'feMerge',
  femergenode: 'feMergeNode',
  femorphology: 'feMorphology',
  feoffset: 'feOffset',
  fespecularlighting: 'feSpecularLighting',
  fetile: 'feTile',
  feturbulence: 'feTurbulence',
}

const FORBIDDEN_SVG_SUBTREE_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'audio',
  'video',
  'meta',
  'link',
  'base',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
  'handler',
  'listener',
  'image',
])

const ALLOWED_SVG_ATTRS = new Set([
  'xmlns',
  'xmlns:xlink',
  'viewbox',
  'preserveaspectratio',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'dx',
  'dy',
  'd',
  'points',
  'transform',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'word-spacing',
  'text-anchor',
  'dominant-baseline',
  'alignment-baseline',
  'text-decoration',
  'writing-mode',
  'direction',
  'id',
  'class',
  'role',
  'tabindex',
  'lang',
  'style',
  'href',
  'xlink:href',
  'clip-path',
  'clip-rule',
  'mask',
  'filter',
  'marker-start',
  'marker-mid',
  'marker-end',
  'markerwidth',
  'markerheight',
  'markerunits',
  'refx',
  'refy',
  'orient',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'fx',
  'fy',
  'fr',
  'patternunits',
  'patterncontentunits',
  'patterntransform',
  'maskunits',
  'maskcontentunits',
  'clippathunits',
  'filterunits',
  'primitiveunits',
  'in',
  'in2',
  'result',
  'mode',
  'type',
  'values',
  'operator',
  'k1',
  'k2',
  'k3',
  'k4',
  'stddeviation',
  'flood-color',
  'flood-opacity',
  'radius',
  'scale',
  'basefrequency',
  'numoctaves',
  'seed',
  'stitchtiles',
  'vector-effect',
  'shape-rendering',
  'text-rendering',
  'paint-order',
  'visibility',
  'display',
  'overflow',
  'startoffset',
  'method',
  'spacing',
  'side',
  'pathlength',
  'textlength',
  'lengthadjust',
])

const SVG_ATTR_CANONICAL: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  markerwidth: 'markerWidth',
  markerheight: 'markerHeight',
  markerunits: 'markerUnits',
  refx: 'refX',
  refy: 'refY',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  patternunits: 'patternUnits',
  patterncontentunits: 'patternContentUnits',
  patterntransform: 'patternTransform',
  maskunits: 'maskUnits',
  maskcontentunits: 'maskContentUnits',
  clippathunits: 'clipPathUnits',
  filterunits: 'filterUnits',
  primitiveunits: 'primitiveUnits',
  stddeviation: 'stdDeviation',
  basefrequency: 'baseFrequency',
  numoctaves: 'numOctaves',
  stitchtiles: 'stitchTiles',
  startoffset: 'startOffset',
  pathlength: 'pathLength',
  textlength: 'textLength',
  lengthadjust: 'lengthAdjust',
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi, (match, hex, dec, named) => {
    if (hex) {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    if (dec) {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    switch (String(named).toLowerCase()) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default:
        return match
    }
  })
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function sanitizeSvgCss(css: string): string {
  let cleaned = decodeHtmlEntities(css)
  cleaned = cleaned.replace(/\/\*[\s\S]*?\*\//g, '')
  cleaned = cleaned.replace(/<!--|-->/g, '')
  cleaned = cleaned.replace(/@import\b[^;{}]*;?/gi, '')
  cleaned = cleaned.replace(/expression\s*\([^)]*\)/gi, '')
  cleaned = cleaned.replace(/-moz-binding\s*:[^;{}]*/gi, '')
  cleaned = cleaned.replace(/behavior\s*:[^;{}]*/gi, '')
  cleaned = cleaned.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_, d, s, u) => {
    const raw = (d ?? s ?? u ?? '').trim()
    return /^#[A-Za-z0-9._:-]+$/.test(raw) ? `url(${raw})` : 'none'
  })
  return cleaned
}

function sanitizeSvgUrlRef(raw: string): string | null {
  const decoded = decodeHtmlEntities(raw)
    .replace(/[\u0000-\u0020]+/g, '')
    .trim()
  if (/^#[A-Za-z0-9._:-]+$/.test(decoded)) return decoded
  return null
}

function parseSvgAttributes(rawAttrs: string): Array<{ name: string; value: string }> {
  const result: Array<{ name: string; value: string }> = []
  let i = 0
  const len = rawAttrs.length
  while (i < len) {
    while (i < len && /\s/.test(rawAttrs[i]!)) i++
    if (i >= len || rawAttrs[i] === '/') break
    const nameStart = i
    while (i < len && !/[\s=/>]/.test(rawAttrs[i]!)) i++
    const name = rawAttrs.slice(nameStart, i)
    if (!name) {
      i++
      continue
    }
    while (i < len && /\s/.test(rawAttrs[i]!)) i++
    let value = ''
    if (i < len && rawAttrs[i] === '=') {
      i++
      while (i < len && /\s/.test(rawAttrs[i]!)) i++
      if (i < len && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
        const quote = rawAttrs[i]!
        i++
        const valStart = i
        while (i < len && rawAttrs[i] !== quote) i++
        value = rawAttrs.slice(valStart, i)
        if (i < len && rawAttrs[i] === quote) i++
      } else {
        const valStart = i
        while (i < len && !/[\s>]/.test(rawAttrs[i]!)) i++
        value = rawAttrs.slice(valStart, i)
      }
    }
    result.push({ name, value })
  }
  return result
}

function sanitizeSvgAttribute(
  rawName: string,
  rawValue: string,
): { name: string; value: string } | null {
  const lower = rawName.toLowerCase()
  if (lower.startsWith('on')) return null
  const isAria = /^aria-[a-z0-9-]+$/.test(lower)
  if (!isAria && !ALLOWED_SVG_ATTRS.has(lower)) return null

  const decoded = decodeHtmlEntities(rawValue).trim()
  if (lower === 'href' || lower === 'xlink:href') {
    const safe = sanitizeSvgUrlRef(decoded)
    return safe ? { name: lower, value: safe } : null
  }
  if (lower === 'xmlns') {
    return decoded === 'http://www.w3.org/2000/svg' ? { name: 'xmlns', value: decoded } : null
  }
  if (lower === 'xmlns:xlink') {
    return decoded === 'http://www.w3.org/1999/xlink'
      ? { name: 'xmlns:xlink', value: decoded }
      : null
  }
  if (lower === 'style') {
    const safeCss = sanitizeSvgCss(decoded).trim()
    return safeCss ? { name: 'style', value: safeCss } : null
  }
  if (
    lower === 'fill' ||
    lower === 'stroke' ||
    lower === 'clip-path' ||
    lower === 'mask' ||
    lower === 'filter' ||
    lower === 'marker-start' ||
    lower === 'marker-mid' ||
    lower === 'marker-end'
  ) {
    if (/url\s*\(/i.test(decoded)) {
      const safeCss = sanitizeSvgCss(decoded).trim()
      return safeCss ? { name: lower, value: safeCss } : null
    }
  }
  if (/(?:javascript|vbscript|data)\s*:/i.test(decoded.replace(/[\u0000-\u0020]+/g, ''))) {
    return null
  }
  const canonical = SVG_ATTR_CANONICAL[lower] ?? lower
  return { name: canonical, value: decoded }
}

function scanTagEnd(input: string, start: number): number {
  let quote: '"' | "'" | null = null
  for (let i = start; i < input.length; i++) {
    const ch = input[i]!
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i
    }
  }
  return -1
}

/**
 * Strictly sanitize inline SVG markup using a tag/attribute allowlist tokenizer so untrusted
 * or model-generated SVG diagrams render safely without script execution, event handlers,
 * foreignObject HTML injection, animations, or external URL/CSS fetches.
 */
export function sanitizeSvgMarkup(source: string): string | null {
  if (!source || source.length > MAX_SVG_BYTES) return null
  const start = source.search(/<svg\b/i)
  if (start < 0) return null
  const slice = source.slice(start)

  const out: string[] = []
  const openAllowedStack: string[] = []
  let skipSubtreeTag: string | null = null
  let skipDepth = 0
  let inStyleTag = false
  let rootSeen = false
  let rootClosed = false
  let i = 0

  while (i < slice.length && !rootClosed) {
    const lt = slice.indexOf('<', i)
    if (lt < 0) break

    if (lt > i && !skipSubtreeTag) {
      const text = slice.slice(i, lt)
      if (inStyleTag) {
        out.push(sanitizeSvgCss(text).replace(/[<>]/g, ''))
      } else {
        out.push(escapeXmlText(decodeHtmlEntities(text)))
      }
    }

    // Comments, CDATA, DOCTYPE, processing instructions
    if (slice.startsWith('<!--', lt)) {
      const end = slice.indexOf('-->', lt + 4)
      i = end < 0 ? slice.length : end + 3
      continue
    }
    if (slice.startsWith('<![CDATA[', lt)) {
      const end = slice.indexOf(']]>', lt + 9)
      if (!skipSubtreeTag && end > lt + 9) {
        const cdata = slice.slice(lt + 9, end)
        out.push(inStyleTag ? sanitizeSvgCss(cdata).replace(/[<>]/g, '') : escapeXmlText(cdata))
      }
      i = end < 0 ? slice.length : end + 3
      continue
    }
    if (slice[lt + 1] === '!' || slice[lt + 1] === '?') {
      const end = slice.indexOf('>', lt + 2)
      i = end < 0 ? slice.length : end + 1
      continue
    }

    const gt = scanTagEnd(slice, lt + 1)
    if (gt < 0) return null
    const rawInside = slice.slice(lt + 1, gt).trim()
    i = gt + 1

    if (!rawInside) continue
    const isClosing = rawInside.startsWith('/')
    const body = isClosing ? rawInside.slice(1).trim() : rawInside
    const isSelfClosing = !isClosing && body.endsWith('/')
    const cleanBody = isSelfClosing ? body.slice(0, -1).trim() : body
    const tagMatch = /^([A-Za-z][A-Za-z0-9:_-]*)([\s\S]*)$/.exec(cleanBody)
    if (!tagMatch) continue

    const lowerTag = tagMatch[1]!.toLowerCase()
    const rawAttrs = tagMatch[2] ?? ''

    if (skipSubtreeTag) {
      if (!isClosing && !isSelfClosing && lowerTag === skipSubtreeTag) {
        skipDepth++
      } else if (isClosing && lowerTag === skipSubtreeTag) {
        skipDepth--
        if (skipDepth <= 0) {
          skipSubtreeTag = null
          skipDepth = 0
        }
      }
      continue
    }

    if (isClosing) {
      if (!ALLOWED_SVG_TAGS.has(lowerTag)) continue
      const idx = openAllowedStack.lastIndexOf(lowerTag)
      if (idx < 0) continue
      while (openAllowedStack.length > idx) {
        const popped = openAllowedStack.pop()!
        if (popped === 'style') inStyleTag = false
        out.push(`</${SVG_TAG_CANONICAL[popped] ?? popped}>`)
        if (popped === 'svg' && openAllowedStack.length === 0) {
          rootClosed = true
        }
      }
      continue
    }

    if (FORBIDDEN_SVG_SUBTREE_TAGS.has(lowerTag)) {
      if (!isSelfClosing) {
        skipSubtreeTag = lowerTag
        skipDepth = 1
      }
      continue
    }

    if (!ALLOWED_SVG_TAGS.has(lowerTag)) continue
    if (!rootSeen) {
      if (lowerTag !== 'svg') return null
      rootSeen = true
    }

    const canonicalTag = SVG_TAG_CANONICAL[lowerTag] ?? lowerTag
    const parsedAttrs = parseSvgAttributes(rawAttrs)
    const safeAttrs: Array<{ name: string; value: string }> = []
    const seenAttrs = new Set<string>()
    for (const attr of parsedAttrs) {
      const safe = sanitizeSvgAttribute(attr.name, attr.value)
      if (!safe) continue
      const key = safe.name.toLowerCase()
      if (seenAttrs.has(key)) continue
      seenAttrs.add(key)
      safeAttrs.push(safe)
    }

    if (lowerTag === 'svg' && openAllowedStack.length === 0 && !seenAttrs.has('xmlns')) {
      safeAttrs.unshift({ name: 'xmlns', value: 'http://www.w3.org/2000/svg' })
    }

    const attrStr = safeAttrs.map((a) => ` ${a.name}="${escapeXmlAttr(a.value)}"`).join('')
    if (isSelfClosing) {
      out.push(`<${canonicalTag}${attrStr} />`)
      if (lowerTag === 'svg' && openAllowedStack.length === 0) {
        rootClosed = true
      }
    } else {
      out.push(`<${canonicalTag}${attrStr}>`)
      openAllowedStack.push(lowerTag)
      if (lowerTag === 'style') inStyleTag = true
    }
  }

  if (!rootSeen || !rootClosed) return null
  return out.join('').trim()
}

function extractSvgAspectRatio(svg: string): number | undefined {
  const viewBoxMatch =
    /\bviewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(svg)
  if (viewBoxMatch) {
    const w = Number(viewBoxMatch[1])
    const h = Number(viewBoxMatch[2])
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return w / h
  }
  const widthMatch = /<svg\b[^>]*\bwidth\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(svg)
  const heightMatch = /<svg\b[^>]*\bheight\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(svg)
  if (widthMatch && heightMatch) {
    const w = Number(widthMatch[1])
    const h = Number(heightMatch[1])
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return w / h
  }
  return undefined
}

function extractSvgCaption(source: string): string | undefined {
  const commentMatch = /<!--\s*caption:\s*(.+?)\s*-->/i.exec(source)
  if (commentMatch?.[1]?.trim()) return commentMatch[1].trim()
  const attrMatch = /<svg\b[^>]*\bdata-caption\s*=\s*["']([^"']+)["']/i.exec(source)
  if (attrMatch?.[1]?.trim()) return attrMatch[1].trim()
  return undefined
}

export function parseSvgDiagram(source: string, language?: string): SafeSvgDiagram | null {
  if (!isSvgBlockLanguage(language)) return null
  const svg = sanitizeSvgMarkup(source)
  if (!svg) return null
  const caption = extractSvgCaption(source)
  const aspectRatio = extractSvgAspectRatio(svg)
  return {
    svg,
    ...(caption ? { caption } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
  }
}

function normalizeCardObject(raw: unknown): RichCardItem | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const rawTitle =
    typeof record.title === 'string'
      ? record.title
      : typeof record.name === 'string'
        ? record.name
        : ''
  const title = rawTitle.trim()
  if (!title) return null

  const url = safeHttpUrl(record.url ?? record.href ?? record.link)
  const image = safeImageUrl(record.image ?? record.thumbnail ?? record.imageUrl ?? record.img)
  const price =
    typeof record.price === 'string' && record.price.trim()
      ? record.price.trim()
      : typeof record.price === 'number' && Number.isFinite(record.price)
        ? String(record.price)
        : undefined
  const sourceRaw =
    record.source ?? record.merchant ?? record.vendor ?? record.store ?? record.subtitle
  const source = typeof sourceRaw === 'string' && sourceRaw.trim() ? sourceRaw.trim() : undefined
  const descRaw = record.description ?? record.summary ?? record.note
  const description = typeof descRaw === 'string' && descRaw.trim() ? descRaw.trim() : undefined
  const rawSpecs = record.specs ?? record.bullets ?? record.features ?? record.highlights
  const specs = Array.isArray(rawSpecs)
    ? rawSpecs
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, MAX_SPECS_PER_CARD)
    : undefined

  const ctaObj =
    record.cta && typeof record.cta === 'object'
      ? (record.cta as Record<string, unknown>)
      : undefined
  const ctaLabelRaw = record.ctaLabel ?? record.actionLabel ?? ctaObj?.label
  const ctaLabel =
    typeof ctaLabelRaw === 'string' && ctaLabelRaw.trim() ? ctaLabelRaw.trim() : undefined
  const ctaUrl =
    safeHttpUrl(record.ctaUrl ?? record.actionUrl ?? ctaObj?.url) ?? (ctaLabel ? url : undefined)
  const badge =
    typeof record.badge === 'string' && record.badge.trim() ? record.badge.trim() : undefined
  const rating =
    typeof record.rating === 'string' && record.rating.trim()
      ? record.rating.trim()
      : typeof record.rating === 'number' && Number.isFinite(record.rating)
        ? `${record.rating}`
        : undefined

  return {
    title,
    ...(url ? { url } : {}),
    ...(image ? { image } : {}),
    ...(price ? { price } : {}),
    ...(source ? { source } : {}),
    ...(description ? { description } : {}),
    ...(specs?.length ? { specs } : {}),
    ...(ctaLabel ? { ctaLabel } : {}),
    ...(ctaUrl ? { ctaUrl } : {}),
    ...(badge ? { badge } : {}),
    ...(rating ? { rating } : {}),
  }
}

function parseJsonCardList(source: string): RichCardList | null {
  const trimmed = source.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  let title: string | undefined
  let rawItems: unknown[]
  if (Array.isArray(parsed)) {
    rawItems = parsed
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (typeof obj.title === 'string' && obj.title.trim()) title = obj.title.trim()
    const candidate = obj.items ?? obj.cards ?? obj.products ?? obj.recommendations
    if (Array.isArray(candidate)) {
      rawItems = candidate
    } else if (typeof obj.title === 'string' || typeof obj.name === 'string') {
      rawItems = [obj]
      title = undefined
    } else {
      return null
    }
  } else {
    return null
  }
  const items = rawItems
    .slice(0, MAX_CARDS)
    .map(normalizeCardObject)
    .filter((item): item is RichCardItem => item !== null)
  if (!items.length) return null
  return { ...(title ? { title } : {}), items }
}

function parseKeyValueCardList(source: string): RichCardList | null {
  const chunks = source
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*---\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
  if (!chunks.length) return null

  const items: RichCardItem[] = []
  for (const chunk of chunks.slice(0, MAX_CARDS)) {
    const record: Record<string, unknown> = {}
    const specs: string[] = []
    for (const rawLine of chunk.split('\n')) {
      const line = rawLine.trim()
      if (!line) continue
      if (/^[-*•]\s+/.test(line)) {
        specs.push(line.replace(/^[-*•]\s+/, '').trim())
        continue
      }
      const match = /^([a-zA-Z][\w-]*):\s*(.+)$/.exec(line)
      if (match) {
        const key = match[1]!.toLowerCase()
        const value = match[2]!.trim()
        if (key === 'spec' || key === 'bullet' || key === 'feature') {
          specs.push(value)
        } else if (key === 'cta') {
          const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(value)
          if (linkMatch) {
            record.ctaLabel = linkMatch[1]!.trim()
            record.ctaUrl = linkMatch[2]!.trim()
          } else {
            record.ctaLabel = value
          }
        } else {
          record[key] = value
        }
      }
    }
    if (specs.length) record.specs = specs
    const card = normalizeCardObject(record)
    if (card) items.push(card)
  }
  if (!items.length) return null
  return { items }
}

export function parseRichCardList(source: string, language?: string): RichCardList | null {
  if (!isRichCardLanguage(language)) return null
  if (!source.trim()) return null
  return parseJsonCardList(source) ?? parseKeyValueCardList(source)
}

/**
 * Parse inline web-source citation links such as `[source: Ubiquiti Store +1](https://store.ui.com)`
 * or `[cite: WLAN-Shop24.de](https://...)` into a compact pill badge descriptor.
 */
export function parseSourceCitationLink(label: string, href?: string): InlineSourceCitation | null {
  const match = /^(?:source|cite):\s*(.+)$/i.exec(label.trim())
  if (!match) return null
  let text = match[1]!.trim()
  if (!text) return null
  let extraCount: number | undefined
  const plusMatch = /^(.*?)\s+\+(\d+)$/.exec(text)
  if (plusMatch && plusMatch[1]!.trim()) {
    text = plusMatch[1]!.trim()
    extraCount = Number(plusMatch[2])
  }
  let host: string | undefined
  const safeHref = safeHttpUrl(href)
  if (safeHref) {
    try {
      host = new URL(safeHref).hostname.replace(/^www\./, '')
    } catch {
      host = undefined
    }
  }
  return {
    label: text,
    ...(extraCount ? { extraCount } : {}),
    ...(host ? { host } : {}),
  }
}
