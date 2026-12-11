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

/**
 * Strictly sanitize inline SVG markup so untrusted/model-generated SVG diagrams can render safely
 * without script execution, event handlers, foreignObject HTML injection, or external CSS/JS URLs.
 */
export function sanitizeSvgMarkup(source: string): string | null {
  if (!source || source.length > MAX_SVG_BYTES) return null
  const start = source.search(/<svg\b/i)
  const endMatch = /<\/svg\s*>/i.exec(source)
  if (start < 0 || !endMatch || endMatch.index < start) return null
  let svg = source.slice(start, endMatch.index + endMatch[0].length).trim()

  // Strip dangerous container elements and their contents completely
  const forbiddenPairs = [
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
  ]
  for (const tag of forbiddenPairs) {
    svg = svg.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), '')
    svg = svg.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '')
  }

  // Strip animation elements targeting href/xlink:href
  svg = svg.replace(
    /<(?:animate|set)\b[^>]*attributeName\s*=\s*["'](?:xlink:)?href["'][^>]*\/?>/gi,
    '',
  )

  // Strip inline event handler attributes (on*)
  svg = svg.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')

  // Strip unsafe href / xlink:href / src URLs (allow internal fragment #id only)
  svg = svg.replace(
    /\s+(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (full, dbl?: string, sgl?: string) => {
      const value = (dbl ?? sgl ?? '').trim()
      return value.startsWith('#') ? full : ''
    },
  )
  svg = svg.replace(/\s+src\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')

  // Strip dangerous CSS url()/expression()/@import inside style attributes or <style> tags
  svg = svg.replace(/url\(\s*["']?(?!#)[^)]*\)/gi, 'none')
  svg = svg.replace(/expression\s*\([^)]*\)/gi, '')
  svg = svg.replace(/@import\b[^;]*;?/gi, '')

  // Ensure root <svg> has xmlns
  if (!/<svg\b[^>]*\bxmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"')
  }

  return svg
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
