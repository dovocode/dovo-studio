/**
 * Pure, dependency-free SVG parser, sanitizer, ID-namespacer, and serializer for custom Dovo skins.
 * Guarantees zero script execution, zero inline CSS injection, and zero external URL fetches
 * while preserving rich vector paths, gradients, clipPaths, masks, currentColor, and skin CSS vars.
 */

export const maxCustomSkinSvgBytes = 24 * 1024
const MAX_SVG_NODES = 200
const MAX_SVG_DEPTH = 12

export type SafeSkinSvgChild = SafeSkinSvgNode | string

export type SafeSkinSvgNode = {
  tag: AllowedSvgTag
  attrs: Record<string, string>
  children: SafeSkinSvgChild[]
}

const allowedTagsByLower = new Map<string, AllowedSvgTag>([
  ['svg', 'svg'],
  ['g', 'g'],
  ['defs', 'defs'],
  ['lineargradient', 'linearGradient'],
  ['radialgradient', 'radialGradient'],
  ['stop', 'stop'],
  ['clippath', 'clipPath'],
  ['mask', 'mask'],
  ['path', 'path'],
  ['circle', 'circle'],
  ['ellipse', 'ellipse'],
  ['rect', 'rect'],
  ['line', 'line'],
  ['polyline', 'polyline'],
  ['polygon', 'polygon'],
  ['text', 'text'],
  ['tspan', 'tspan'],
])

export type AllowedSvgTag =
  | 'svg'
  | 'g'
  | 'defs'
  | 'linearGradient'
  | 'radialGradient'
  | 'stop'
  | 'clipPath'
  | 'mask'
  | 'path'
  | 'circle'
  | 'ellipse'
  | 'rect'
  | 'line'
  | 'polyline'
  | 'polygon'
  | 'text'
  | 'tspan'

const allowedAttrsByLower = new Map<string, string>([
  ['xmlns', 'xmlns'],
  ['viewbox', 'viewBox'],
  ['preserveaspectratio', 'preserveAspectRatio'],
  ['id', 'id'],
  ['d', 'd'],
  ['x', 'x'],
  ['y', 'y'],
  ['x1', 'x1'],
  ['y1', 'y1'],
  ['x2', 'x2'],
  ['y2', 'y2'],
  ['cx', 'cx'],
  ['cy', 'cy'],
  ['fx', 'fx'],
  ['fy', 'fy'],
  ['r', 'r'],
  ['rx', 'rx'],
  ['ry', 'ry'],
  ['width', 'width'],
  ['height', 'height'],
  ['points', 'points'],
  ['fill', 'fill'],
  ['fill-opacity', 'fill-opacity'],
  ['fill-rule', 'fill-rule'],
  ['stroke', 'stroke'],
  ['stroke-width', 'stroke-width'],
  ['stroke-linecap', 'stroke-linecap'],
  ['stroke-linejoin', 'stroke-linejoin'],
  ['stroke-dasharray', 'stroke-dasharray'],
  ['stroke-dashoffset', 'stroke-dashoffset'],
  ['stroke-opacity', 'stroke-opacity'],
  ['stroke-miterlimit', 'stroke-miterlimit'],
  ['opacity', 'opacity'],
  ['transform', 'transform'],
  ['offset', 'offset'],
  ['stop-color', 'stop-color'],
  ['stop-opacity', 'stop-opacity'],
  ['gradientunits', 'gradientUnits'],
  ['gradienttransform', 'gradientTransform'],
  ['spreadmethod', 'spreadMethod'],
  ['clip-path', 'clip-path'],
  ['clip-rule', 'clip-rule'],
  ['mask', 'mask'],
  ['vector-effect', 'vector-effect'],
  ['font-size', 'font-size'],
  ['font-family', 'font-family'],
  ['font-weight', 'font-weight'],
  ['text-anchor', 'text-anchor'],
  ['dominant-baseline', 'dominant-baseline'],
  ['letter-spacing', 'letter-spacing'],
  ['dx', 'dx'],
  ['dy', 'dy'],
])

const safeCssVarNames = new Set([
  '--skin-custom-accent',
  '--skin-custom-secondary',
  '--skin-custom-surface-tint',
  '--skin-custom-border',
  '--skin-custom-particle',
  '--skin-custom-rim',
  '--primary',
  '--border',
  '--foreground',
  '--background',
])

const safeIdPattern = /^[a-zA-Z][\w:-]{0,63}$/
const forbiddenValuePattern =
  /(?:javascript:|vbscript:|data:|https?:|file:|\/\/|@import|expression\s*\(|behavior\s*:)/i
const localUrlPattern = /^url\(\s*#([a-zA-Z][\w:-]{0,63})\s*\)$/
const cssVarPattern =
  /^var\(\s*(--[a-z0-9-]+)(?:\s*,\s*(#(?:[\da-f]{3}|[\da-f]{6})|currentColor|none|transparent))?\s*\)$/i
const transformListPattern =
  /^(?:\s*(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[-+0-9.,\s]+\)\s*)+$/i
const viewBoxPattern =
  /^\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/

const xmlEntityMap: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase()
    if (Object.hasOwn(xmlEntityMap, lower)) return xmlEntityMap[lower]!
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16)
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10)
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    }
    return match
  })
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function escapeXmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function validateAttributeValue(name: string, rawValue: string): string {
  const value = decodeXmlEntities(rawValue).trim()
  if (!value) return value
  if (value.length > 12_000) throw new Error(`SVG attribute "${name}" is too long.`)
  if (forbiddenValuePattern.test(value)) {
    throw new Error(`SVG attribute "${name}" contains a disallowed URL or script token.`)
  }
  if (name === 'xmlns') {
    if (value !== 'http://www.w3.org/2000/svg') {
      throw new Error('SVG xmlns must be http://www.w3.org/2000/svg.')
    }
    return value
  }
  if (name === 'id') {
    if (!safeIdPattern.test(value)) {
      throw new Error(`SVG id "${value}" must start with a letter and use simple characters.`)
    }
    return value
  }
  if (name === 'viewBox') {
    const match = value.match(viewBoxPattern)
    if (!match || Number(match[3]) <= 0 || Number(match[4]) <= 0) {
      throw new Error('SVG viewBox must have four numbers with positive width and height.')
    }
    return `${match[1]} ${match[2]} ${match[3]} ${match[4]}`
  }
  if (name === 'transform' || name === 'gradientTransform') {
    if (!transformListPattern.test(value)) {
      throw new Error(`SVG ${name} uses an unsupported transform expression.`)
    }
    return value
  }
  if (name === 'clip-path' || name === 'mask') {
    if (value !== 'none' && !localUrlPattern.test(value)) {
      throw new Error(`SVG ${name} may only reference a local #id.`)
    }
    return value
  }
  if (value.toLowerCase().includes('url(')) {
    if (!localUrlPattern.test(value)) {
      throw new Error(`SVG attribute "${name}" may only use local url(#id) references.`)
    }
    return value
  }
  if (value.toLowerCase().includes('var(')) {
    const match = value.match(cssVarPattern)
    if (!match || !safeCssVarNames.has(match[1]!)) {
      throw new Error(
        `SVG attribute "${name}" may only reference supported --skin-custom-* CSS variables.`,
      )
    }
    return value
  }
  if (name === 'font-family') {
    if (/[;{}<>]/.test(value)) {
      throw new Error('SVG font-family contains disallowed characters.')
    }
    return value
  }
  return value
}

/** Parse and validate a declarative SVG string into a safe AST. Throws on any unsafe markup. */
export function parseSafeSkinSvg(markup: string): SafeSkinSvgNode {
  if (typeof markup !== 'string') throw new Error('SVG must be a string.')
  const bytes = new TextEncoder().encode(markup).byteLength
  if (bytes > maxCustomSkinSvgBytes) {
    throw new Error(
      `Custom SVG must be smaller than ${Math.round(maxCustomSkinSvgBytes / 1024)} KB.`,
    )
  }
  if (/<!(?:doctype|entity)\b/i.test(markup)) {
    throw new Error('SVG DOCTYPE and ENTITY declarations are not allowed.')
  }
  // Strip optional XML declaration and comments safely before tokenizing.
  const cleaned = markup
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim()

  if (!cleaned.startsWith('<')) throw new Error('Custom SVG must start with an <svg> element.')

  const stack: SafeSkinSvgNode[] = []
  let root: SafeSkinSvgNode | null = null
  let nodeCount = 0
  let index = 0
  const length = cleaned.length

  while (index < length) {
    if (cleaned[index] === '<') {
      if (cleaned.startsWith('</', index)) {
        const closeEnd = cleaned.indexOf('>', index + 2)
        if (closeEnd === -1) throw new Error('Unclosed SVG closing tag.')
        const rawClosing = cleaned
          .slice(index + 2, closeEnd)
          .trim()
          .toLowerCase()
        const current = stack.pop()
        if (!current || current.tag.toLowerCase() !== rawClosing) {
          throw new Error(`Mismatched SVG closing tag </${rawClosing}>.`)
        }
        index = closeEnd + 1
        continue
      }

      // Opening or self-closing tag
      let cursor = index + 1
      while (cursor < length && /[\w:-]/.test(cleaned[cursor]!)) cursor++
      const rawTag = cleaned.slice(index + 1, cursor)
      const lowerTag = rawTag.toLowerCase()
      const canonicalTag = allowedTagsByLower.get(lowerTag)
      if (!canonicalTag) {
        throw new Error(`Unsupported or unsafe SVG element <${rawTag || '?'}>.`)
      }
      if (!root && canonicalTag !== 'svg') {
        throw new Error('Custom SVG root element must be <svg>.')
      }
      if (root && stack.length === 0) {
        throw new Error('Custom SVG must contain a single root <svg> element.')
      }
      if (stack.length >= MAX_SVG_DEPTH) {
        throw new Error('Custom SVG exceeds maximum nesting depth.')
      }
      nodeCount++
      if (nodeCount > MAX_SVG_NODES) {
        throw new Error(`Custom SVG exceeds maximum of ${MAX_SVG_NODES} elements.`)
      }

      const attrs: Record<string, string> = {}
      let selfClosing = false

      while (cursor < length) {
        while (cursor < length && /\s/.test(cleaned[cursor]!)) cursor++
        if (cursor >= length) throw new Error(`Unclosed SVG tag <${canonicalTag}>.`)
        if (cleaned[cursor] === '>') {
          cursor++
          break
        }
        if (cleaned[cursor] === '/' && cleaned[cursor + 1] === '>') {
          selfClosing = true
          cursor += 2
          break
        }
        const attrStart = cursor
        while (cursor < length && /[\w:-]/.test(cleaned[cursor]!)) cursor++
        const rawAttr = cleaned.slice(attrStart, cursor)
        if (!rawAttr) throw new Error(`Invalid attribute syntax in <${canonicalTag}>.`)
        while (cursor < length && /\s/.test(cleaned[cursor]!)) cursor++
        if (cleaned[cursor] !== '=') {
          throw new Error(`SVG attribute "${rawAttr}" must have a value.`)
        }
        cursor++
        while (cursor < length && /\s/.test(cleaned[cursor]!)) cursor++
        const quote = cleaned[cursor]
        if (quote !== '"' && quote !== "'") {
          throw new Error(`SVG attribute "${rawAttr}" must be quoted.`)
        }
        cursor++
        const valStart = cursor
        while (cursor < length && cleaned[cursor] !== quote) cursor++
        if (cursor >= length) throw new Error(`Unterminated value for SVG attribute "${rawAttr}".`)
        const rawValue = cleaned.slice(valStart, cursor)
        cursor++

        const lowerAttr = rawAttr.toLowerCase()
        if (lowerAttr.startsWith('on')) {
          throw new Error(`Event handler attribute "${rawAttr}" is not allowed in custom SVGs.`)
        }
        if (lowerAttr === 'style') {
          throw new Error(
            'Inline style attributes are not allowed in custom SVGs; use presentation attributes.',
          )
        }
        if (lowerAttr === 'href' || lowerAttr === 'xlink:href' || lowerAttr === 'xmlns:xlink') {
          throw new Error(
            `External reference attribute "${rawAttr}" is not allowed in custom SVGs.`,
          )
        }
        const canonicalAttr = allowedAttrsByLower.get(lowerAttr)
        if (!canonicalAttr) {
          // Silently ignore harmless editor metadata like data-name / aria-hidden / focusable / role.
          if (
            lowerAttr === 'aria-hidden' ||
            lowerAttr === 'focusable' ||
            lowerAttr === 'role' ||
            lowerAttr.startsWith('data-')
          ) {
            continue
          }
          throw new Error(`Unsupported SVG attribute "${rawAttr}".`)
        }
        // Special-case xmlns because it starts with http://
        if (canonicalAttr === 'xmlns') {
          const decoded = decodeXmlEntities(rawValue).trim()
          if (decoded !== 'http://www.w3.org/2000/svg') {
            throw new Error('SVG xmlns must be http://www.w3.org/2000/svg.')
          }
          attrs.xmlns = decoded
        } else {
          attrs[canonicalAttr] = validateAttributeValue(canonicalAttr, rawValue)
        }
      }

      const node: SafeSkinSvgNode = { tag: canonicalTag, attrs, children: [] }
      if (!root) {
        if (!node.attrs.viewBox) {
          const w = Number.parseFloat(node.attrs.width ?? '')
          const h = Number.parseFloat(node.attrs.height ?? '')
          node.attrs.viewBox =
            Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0
              ? `0 0 ${w} ${h}`
              : '0 0 24 24'
        }
        node.attrs.xmlns = 'http://www.w3.org/2000/svg'
        root = node
      } else {
        stack[stack.length - 1]!.children.push(node)
      }
      if (!selfClosing) stack.push(node)
      index = cursor
    } else {
      const nextTag = cleaned.indexOf('<', index)
      const rawText = cleaned.slice(index, nextTag === -1 ? length : nextTag)
      const parent = stack[stack.length - 1]
      if (parent && (parent.tag === 'text' || parent.tag === 'tspan')) {
        const decoded = decodeXmlEntities(rawText)
        if (decoded) parent.children.push(decoded)
      } else if (rawText.trim()) {
        throw new Error('Unexpected text outside <text> or <tspan> in custom SVG.')
      }
      index = nextTag === -1 ? length : nextTag
    }
  }

  if (stack.length > 0 || !root) {
    throw new Error('Unclosed element in custom SVG.')
  }
  return root
}

/** Rewrite all `id` and `url(#id)` references inside a parsed SVG so slots never collide. */
export function scopeSafeSkinSvgIds(node: SafeSkinSvgNode, idPrefix: string): SafeSkinSvgNode {
  const safePrefix = idPrefix.replace(/[^a-zA-Z0-9_-]/g, '-')
  const rewrite = (current: SafeSkinSvgNode): SafeSkinSvgNode => {
    const attrs: Record<string, string> = {}
    for (const [key, value] of Object.entries(current.attrs)) {
      if (key === 'id') {
        attrs.id = `${safePrefix}-${value}`
      } else {
        const urlMatch = value.match(localUrlPattern)
        attrs[key] = urlMatch ? `url(#${safePrefix}-${urlMatch[1]})` : value
      }
    }
    return {
      tag: current.tag,
      attrs,
      children: current.children.map((child) =>
        typeof child === 'string' ? child : rewrite(child),
      ),
    }
  }
  return rewrite(node)
}

function resolveSvgTokenValue(value: string, tokenColors?: Record<string, string>): string {
  if (!tokenColors) return value
  if (value === 'currentColor' && tokenColors.currentColor) return tokenColors.currentColor
  const varMatch = value.match(cssVarPattern)
  if (varMatch) {
    const resolved = tokenColors[varMatch[1]!]
    if (resolved) return resolved
    if (varMatch[2]) return varMatch[2]
  }
  return value
}

/** Serialize a validated SVG AST into canonical, clean SVG markup. */
export function serializeSafeSkinSvg(
  node: SafeSkinSvgNode,
  tokenColors?: Record<string, string>,
): string {
  const attrText = Object.entries(node.attrs)
    .map(([key, value]) => `${key}="${escapeXmlAttr(resolveSvgTokenValue(value, tokenColors))}"`)
    .join(' ')
  const open = attrText ? `<${node.tag} ${attrText}>` : `<${node.tag}>`
  if (!node.children.length) {
    return attrText ? `<${node.tag} ${attrText}/>` : `<${node.tag}/>`
  }
  const inner = node.children
    .map((child) =>
      typeof child === 'string' ? escapeXmlText(child) : serializeSafeSkinSvg(child, tokenColors),
    )
    .join('')
  return `${open}${inner}</${node.tag}>`
}

/** Validate and return canonical sanitized SVG markup. */
export function sanitizeCustomSkinSvg(markup: string): string {
  return serializeSafeSkinSvg(parseSafeSkinSvg(markup))
}

/** Convert sanitized SVG markup into a CSS `url("data:image/svg+xml,...")` value with live palette tokens resolved. */
export function skinSvgToCssDataUrl(
  markup: string,
  tokenColors?: Record<string, string>,
): string | null {
  try {
    const parsed = parseSafeSkinSvg(markup)
    const serialized = serializeSafeSkinSvg(parsed, tokenColors)
    const encoded = encodeURIComponent(serialized)
      .replaceAll("'", '%27')
      .replaceAll('"', '%22')
      .replaceAll('(', '%28')
      .replaceAll(')', '%29')
    return `url("data:image/svg+xml,${encoded}")`
  } catch {
    return null
  }
}

/** Map canonical SVG attribute names to React DOM prop names for zero-innerHTML rendering. */
export function svgAttrsToReactProps(attrs: Record<string, string>): Record<string, string> {
  const props: Record<string, string> = {}
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'xmlns') continue
    const camel = key.includes('-')
      ? key.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
      : key
    props[camel] = value
  }
  return props
}

export type CustomSkinSvgSlot =
  | 'brandIcon'
  | 'topBanner'
  | 'corner'
  | 'composerTop'
  | 'windowBottom'
  | 'particle'
  | 'pattern'
  | 'watermark'
  | 'divider'

export type CustomSkinSvgTemplate = {
  id: string
  name: string
  slot: CustomSkinSvgSlot
  svg: string
}

/** Curated, ready-to-use SVG templates that adapt automatically to any custom skin's palette. */
export const customSkinSvgTemplates: readonly CustomSkinSvgTemplate[] = [
  {
    id: 'brand-lotus',
    name: 'Lotus emblem',
    slot: 'brandIcon',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 3C9.5 7 9.5 11.5 12 15.5C14.5 11.5 14.5 7 12 3Z" fill="var(--skin-custom-accent)" opacity="0.88"/><path d="M12 15.5C8 14.5 5 11.5 4 7.5C7.5 8.5 10.2 11 12 15.5Z" fill="var(--skin-custom-secondary)" opacity="0.72"/><path d="M12 15.5C16 14.5 19 11.5 20 7.5C16.5 8.5 13.8 11 12 15.5Z" fill="var(--skin-custom-secondary)" opacity="0.72"/><path d="M5 18.5C8.5 17 15.5 17 19 18.5" stroke="var(--skin-custom-rim)" stroke-width="1.6" stroke-linecap="round"/></svg>',
  },
  {
    id: 'brand-origami',
    name: 'Origami prism',
    slot: 'brandIcon',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><polygon points="12,2 21,9 12,22 3,9" stroke="var(--skin-custom-accent)" stroke-width="1.6" fill="var(--skin-custom-accent)" fill-opacity="0.16"/><polyline points="3,9 12,12 21,9" stroke="var(--skin-custom-rim)" stroke-width="1.3"/><line x1="12" y1="2" x2="12" y2="22" stroke="var(--skin-custom-secondary)" stroke-width="1.2" opacity="0.8"/></svg>',
  },
  {
    id: 'brand-seal',
    name: 'Studio seal',
    slot: 'brandIcon',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" rx="4" stroke="var(--skin-custom-accent)" stroke-width="1.7" fill="var(--skin-custom-accent)" fill-opacity="0.12"/><circle cx="12" cy="12" r="4.5" stroke="var(--skin-custom-rim)" stroke-width="1.5"/><circle cx="12" cy="12" r="1.5" fill="var(--skin-custom-accent)"/></svg>',
  },
  {
    id: 'banner-lanterns',
    name: 'Lantern string',
    slot: 'topBanner',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 32" preserveAspectRatio="none" fill="none"><path d="M0 4Q150 22 300 6T600 6T900 6T1200 6" stroke="var(--skin-custom-border)" stroke-width="1.2" opacity="0.7"/><circle cx="150" cy="18" r="5" fill="var(--skin-custom-accent)" opacity="0.72"/><circle cx="450" cy="18" r="5" fill="var(--skin-custom-secondary)" opacity="0.72"/><circle cx="750" cy="18" r="5" fill="var(--skin-custom-accent)" opacity="0.72"/><circle cx="1050" cy="18" r="5" fill="var(--skin-custom-secondary)" opacity="0.72"/></svg>',
  },
  {
    id: 'banner-circuit',
    name: 'Circuit trace',
    slot: 'topBanner',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 24" preserveAspectRatio="none" fill="none"><path d="M0 4H180L196 14H340L352 4H640L656 16H820L836 4H1200" stroke="var(--skin-custom-accent)" stroke-width="1.3" opacity="0.55"/><circle cx="196" cy="14" r="2.6" fill="var(--skin-custom-rim)"/><circle cx="656" cy="16" r="2.6" fill="var(--skin-custom-accent)"/><circle cx="820" cy="16" r="2.6" fill="var(--skin-custom-secondary)"/></svg>',
  },
  {
    id: 'corner-botanical',
    name: 'Sakura branch',
    slot: 'corner',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120" fill="none"><path d="M2 10C34 14 68 30 98 58M32 18C54 12 78 14 102 24M58 34C68 50 74 68 76 86" stroke="var(--skin-custom-border)" stroke-width="1.6" stroke-linecap="round"/><circle cx="98" cy="58" r="5.5" fill="var(--skin-custom-accent)" opacity="0.65"/><circle cx="102" cy="24" r="4.5" fill="var(--skin-custom-particle)" opacity="0.7"/><circle cx="76" cy="86" r="4" fill="var(--skin-custom-secondary)" opacity="0.6"/><circle cx="62" cy="22" r="3" fill="var(--skin-custom-rim)" opacity="0.7"/></svg>',
  },
  {
    id: 'corner-reticle',
    name: 'Drafting bracket',
    slot: 'corner',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" fill="none"><path d="M10 64V10H64M18 42V18H42" stroke="var(--skin-custom-accent)" stroke-width="1.5" opacity="0.65"/><path d="M74 10H98M10 74V98" stroke="var(--skin-custom-secondary)" stroke-width="1" stroke-dasharray="4 4" opacity="0.5"/><circle cx="18" cy="18" r="2.2" fill="var(--skin-custom-rim)"/></svg>',
  },
  {
    id: 'composer-crown',
    name: 'Crystal ridge',
    slot: 'composerTop',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 18" preserveAspectRatio="none" fill="none"><defs><linearGradient id="cr" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="var(--skin-custom-secondary)" stop-opacity="0"/><stop offset="25%" stop-color="var(--skin-custom-accent)" stop-opacity="0.72"/><stop offset="50%" stop-color="var(--skin-custom-rim)" stop-opacity="0.95"/><stop offset="75%" stop-color="var(--skin-custom-secondary)" stop-opacity="0.72"/><stop offset="100%" stop-color="var(--skin-custom-accent)" stop-opacity="0"/></linearGradient></defs><path d="M8 14L48 11L96 6L144 10L200 3L256 10L304 6L352 11L392 14" stroke="url(#cr)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  },
  {
    id: 'composer-vines',
    name: 'Botanical vine',
    slot: 'composerTop',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 18" preserveAspectRatio="none" fill="none"><path d="M12 13C72 7 132 15 200 9C268 3 328 15 388 11" stroke="var(--skin-custom-accent)" stroke-width="1.6" stroke-linecap="round" opacity="0.8"/><ellipse cx="110" cy="8" rx="6" ry="2.6" transform="rotate(-18 110 8)" fill="var(--skin-custom-particle)" opacity="0.82"/><ellipse cx="200" cy="6" rx="7" ry="2.8" fill="var(--skin-custom-rim)" opacity="0.85"/><ellipse cx="290" cy="9" rx="6" ry="2.6" transform="rotate(16 290 9)" fill="var(--skin-custom-secondary)" opacity="0.82"/></svg>',
  },
  {
    id: 'bottom-skyline',
    name: 'Cyber skyline',
    slot: 'windowBottom',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 88" preserveAspectRatio="none" fill="none"><path d="M0 88V62H56V42H96V56H150V28H198V58H264V36H316V62H410V22H458V52H540V40H612V64H720V26H774V54H860V34H918V60H1020V18H1076V48H1164V38H1232V62H1318V32H1376V54H1440V88H0Z" fill="var(--skin-custom-surface-tint)" opacity="0.45"/><path d="M0 62H56V42H96V56H150V28H198V58H264V36H316V62H410V22H458V52H540V40H612V64H720V26H774V54H860V34H918V60H1020V18H1076V48H1164V38H1232V62H1318V32H1376V54H1440" stroke="var(--skin-custom-accent)" stroke-width="1.4" opacity="0.5"/></svg>',
  },
  {
    id: 'bottom-dunes',
    name: 'Layered dunes',
    slot: 'windowBottom',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 84" preserveAspectRatio="none" fill="none"><path d="M0 84V52C220 26 420 68 680 44C940 20 1180 62 1440 42V84H0Z" fill="var(--skin-custom-secondary)" opacity="0.22"/><path d="M0 84V64C260 44 520 78 820 58C1080 40 1280 70 1440 56V84H0Z" fill="var(--skin-custom-accent)" opacity="0.24"/><path d="M0 64C260 44 520 78 820 58C1080 40 1280 70 1440 56" stroke="var(--skin-custom-rim)" stroke-width="1.5" opacity="0.55"/></svg>',
  },
  {
    id: 'particle-sakura',
    name: 'Sakura petal',
    slot: 'particle',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 2C15.5 5 18 9.2 17 14C16.2 18 13.6 20.5 12 22C10.4 20.5 7.8 18 7 14C6 9.2 8.5 5 12 2Z" fill="var(--skin-custom-particle)" opacity="0.9"/><path d="M12 4V16" stroke="var(--skin-custom-rim)" stroke-width="1" opacity="0.55"/></svg>',
  },
  {
    id: 'particle-sparkle',
    name: 'Four-point star',
    slot: 'particle',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 1L14.6 9.4L23 12L14.6 14.6L12 23L9.4 14.6L1 12L9.4 9.4L12 1Z" fill="var(--skin-custom-particle)"/></svg>',
  },
  {
    id: 'particle-leaf',
    name: 'Maple leaf',
    slot: 'particle',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 2L14.2 7.5L19.5 6.2L16.5 11.2L21 13.5L15.4 15.6L16 19.5L12 17.2L8 19.5L8.6 15.6L3 13.5L7.5 11.2L4.5 6.2L9.8 7.5L12 2Z" fill="var(--skin-custom-particle)"/><line x1="12" y1="17" x2="12" y2="22" stroke="var(--skin-custom-accent)" stroke-width="1.4" stroke-linecap="round"/></svg>',
  },
  {
    id: 'pattern-seigaiha',
    name: 'Seigaiha waves',
    slot: 'pattern',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 24" fill="none"><path d="M0 24A24 24 0 0 1 48 24M8 24A16 16 0 0 1 40 24M16 24A8 8 0 0 1 32 24" stroke="var(--skin-custom-accent)" stroke-width="1" opacity="0.8"/></svg>',
  },
  {
    id: 'pattern-isometric',
    name: 'Isometric cubes',
    slot: 'pattern',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 46" fill="none"><path d="M20 0L40 11.5V34.5L20 46L0 34.5V11.5L20 0ZM20 23L40 11.5M20 23L0 11.5M20 23V46" stroke="var(--skin-custom-accent)" stroke-width="0.9" opacity="0.75"/></svg>',
  },
  {
    id: 'brand-orbit',
    name: 'Orbital core',
    slot: 'brandIcon',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-28 12 12)" stroke="var(--skin-custom-accent)" stroke-width="1.4"/><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(28 12 12)" stroke="var(--skin-custom-secondary)" stroke-width="1.4" opacity="0.8"/><circle cx="12" cy="12" r="2.4" fill="var(--skin-custom-rim)"/></svg>',
  },
  {
    id: 'brand-crt',
    name: 'Phosphor prompt',
    slot: 'brandIcon',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><rect x="2.5" y="4" width="19" height="16" rx="2.5" stroke="var(--skin-custom-accent)" stroke-width="1.6" fill="var(--skin-custom-accent)" fill-opacity="0.12"/><polyline points="7,9.5 10.5,12 7,14.5" stroke="var(--skin-custom-rim)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><line x1="12.5" y1="14.5" x2="17" y2="14.5" stroke="var(--skin-custom-accent)" stroke-width="1.8" stroke-linecap="round"/></svg>',
  },
  {
    id: 'bottom-mountains',
    name: 'Alpine peaks',
    slot: 'windowBottom',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 90" preserveAspectRatio="none" fill="none"><path d="M0 90V58L140 24L270 54L430 16L610 58L790 22L970 56L1140 18L1300 48L1440 32V90H0Z" fill="var(--skin-custom-secondary)" opacity="0.22"/><path d="M0 90V72L190 42L360 70L560 34L740 68L920 38L1110 72L1290 40L1440 62V90H0Z" fill="var(--skin-custom-accent)" opacity="0.24"/><path d="M0 72L190 42L360 70L560 34L740 68L920 38L1110 72L1290 40L1440 62" stroke="var(--skin-custom-rim)" stroke-width="1.3" opacity="0.5"/></svg>',
  },
  {
    id: 'watermark-compass',
    name: 'Compass rose',
    slot: 'watermark',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" fill="none"><circle cx="100" cy="100" r="82" stroke="var(--skin-custom-accent)" stroke-width="1.4" stroke-dasharray="4 6"/><circle cx="100" cy="100" r="56" stroke="var(--skin-custom-secondary)" stroke-width="1"/><polygon points="100,14 114,86 186,100 114,114 100,186 86,114 14,100 86,86" stroke="var(--skin-custom-accent)" stroke-width="1.5" fill="var(--skin-custom-accent)" fill-opacity="0.12"/><circle cx="100" cy="100" r="7" fill="var(--skin-custom-rim)"/></svg>',
  },
  {
    id: 'watermark-crest',
    name: 'Atelier crest',
    slot: 'watermark',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" fill="none"><rect x="28" y="28" width="144" height="144" rx="18" transform="rotate(45 100 100)" stroke="var(--skin-custom-accent)" stroke-width="1.6"/><rect x="44" y="44" width="112" height="112" rx="12" stroke="var(--skin-custom-secondary)" stroke-width="1.2" opacity="0.75"/><circle cx="100" cy="100" r="24" stroke="var(--skin-custom-rim)" stroke-width="1.4"/><circle cx="100" cy="100" r="6" fill="var(--skin-custom-accent)"/></svg>',
  },
  {
    id: 'watermark-hex',
    name: 'Hex core',
    slot: 'watermark',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" fill="none"><polygon points="100,14 174,57 174,143 100,186 26,143 26,57" stroke="var(--skin-custom-accent)" stroke-width="1.6" fill="var(--skin-custom-accent)" fill-opacity="0.08"/><polygon points="100,42 150,71 150,129 100,158 50,129 50,71" stroke="var(--skin-custom-secondary)" stroke-width="1.3"/><line x1="100" y1="14" x2="100" y2="186" stroke="var(--skin-custom-rim)" stroke-width="0.9" opacity="0.5"/><line x1="26" y1="57" x2="174" y2="143" stroke="var(--skin-custom-rim)" stroke-width="0.9" opacity="0.5"/><line x1="174" y1="57" x2="26" y2="143" stroke="var(--skin-custom-rim)" stroke-width="0.9" opacity="0.5"/></svg>',
  },
  {
    id: 'divider-filigree',
    name: 'Editorial filigree',
    slot: 'divider',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 16" preserveAspectRatio="none" fill="none"><line x1="12" y1="8" x2="262" y2="8" stroke="var(--skin-custom-border)" stroke-width="1"/><line x1="338" y1="8" x2="588" y2="8" stroke="var(--skin-custom-border)" stroke-width="1"/><polygon points="300,2 312,8 300,14 288,8" stroke="var(--skin-custom-accent)" stroke-width="1.3" fill="var(--skin-custom-accent)" fill-opacity="0.22"/><circle cx="274" cy="8" r="2" fill="var(--skin-custom-secondary)"/><circle cx="326" cy="8" r="2" fill="var(--skin-custom-secondary)"/></svg>',
  },
  {
    id: 'divider-pulse',
    name: 'Signal pulse',
    slot: 'divider',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 16" preserveAspectRatio="none" fill="none"><polyline points="0,8 220,8 242,8 256,3 274,13 292,2 310,14 328,5 344,8 600,8" stroke="var(--skin-custom-accent)" stroke-width="1.4" stroke-linejoin="round" opacity="0.8"/></svg>',
  },
]
