import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../../shared/schema.js'
import {
  browserElementSchema,
  browserElementSnapshotSchema,
  type BrowserElementPoint,
  type BrowserElementSnapshot,
} from './browser-element.js'

const finite = Schema.Number.check(Schema.isFinite())

export const designSourceLocationSchema = mutableStruct({
  file: maxValue(minValue(Schema.String, 1), 1000),
  line: Schema.Int.check(Schema.isGreaterThan(0)),
  column: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  componentName: Schema.optional(maxValue(Schema.String, 200)),
  framework: Schema.Literals(['react', 'vue', 'svelte', 'astro', 'data-attr']),
})
export type DesignSourceLocation = Schema.Schema.Type<typeof designSourceLocationSchema>

export const designModeElementSchema = mutableStruct({
  ...browserElementSchema.fields,
  outerHtmlExcerpt: maxValue(Schema.String, 4000),
  domNeighborhood: maxValue(Schema.String, 2000),
  computedCss: Schema.Record(Schema.String, maxValue(Schema.String, 300)),
  sourceLocation: Schema.optional(designSourceLocationSchema),
})
export type DesignModeElement = Schema.Schema.Type<typeof designModeElementSchema>

export const annotationStrokeSchema = mutableStruct({
  tool: Schema.Literals(['pen', 'rect', 'arrow', 'pin']),
  color: maxValue(minValue(Schema.String, 1), 40),
  points: maxValue(mutableArray(mutableStruct({ x: finite, y: finite })), 500),
})
export type AnnotationStroke = Schema.Schema.Type<typeof annotationStrokeSchema>

export const browserAnnotationItemSchema = Schema.Union([
  mutableStruct({
    kind: Schema.Literal('element'),
    id: maxValue(minValue(Schema.String, 1), 120),
    element: designModeElementSchema,
    note: maxValue(Schema.String, 2000),
    cropDataUrl: Schema.optional(maxValue(Schema.String, 4_000_000)),
  }),
  mutableStruct({
    kind: Schema.Literal('drawing'),
    id: maxValue(minValue(Schema.String, 1), 120),
    strokes: maxValue(mutableArray(annotationStrokeSchema), 64),
    note: maxValue(Schema.String, 2000),
    mirageHints: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 200)), 20)),
    compositeDataUrl: Schema.optional(maxValue(Schema.String, 8_000_000)),
  }),
])
export type BrowserAnnotationItem = Schema.Schema.Type<typeof browserAnnotationItemSchema>

export const browserAnnotationTraySchema = mutableStruct({
  snapshot: browserElementSnapshotSchema,
  items: maxValue(mutableArray(browserAnnotationItemSchema), 12),
})
export type BrowserAnnotationTray = Schema.Schema.Type<typeof browserAnnotationTraySchema>

export const DESIGN_MODE_CSS_KEYS = [
  'display',
  'position',
  'flexDirection',
  'alignItems',
  'justifyContent',
  'gap',
  'width',
  'height',
  'margin',
  'padding',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'color',
  'backgroundColor',
  'border',
  'borderRadius',
  'zIndex',
  'opacity',
] as const

/** Self-contained page inspector for Browser Design Mode. Captures selector, sanitized DOM excerpt,
 * neighborhood, curated CSS, and dev-mode component source map location without triggering clicks. */
export function inspectDesignModeElement(point: BrowserElementPoint): DesignModeElement | null {
  const expected = point.snapshot
  if (
    location.href.slice(0, 16000) !== expected.url ||
    performance.timeOrigin !== expected.document ||
    innerWidth !== expected.width ||
    innerHeight !== expected.height ||
    scrollX !== expected.scrollX ||
    scrollY !== expected.scrollY
  ) {
    throw new Error('The page moved or changed. Capture it again before selecting an element.')
  }
  const el = document.elementFromPoint(
    Math.min(innerWidth - 1, point.x * innerWidth),
    Math.min(innerHeight - 1, point.y * innerHeight),
  )
  if (!el) return null
  const bounds = el.getBoundingClientRect()
  if (bounds.width <= 0 || bounds.height <= 0) return null

  const path: string[] = []
  let current: Element | null = el
  for (let depth = 0; current && depth < 6; depth++) {
    if (current.id && document.querySelectorAll('#' + CSS.escape(current.id)).length === 1) {
      path.unshift('#' + CSS.escape(current.id))
      break
    }
    const tag = current.localName
    const parent: Element | null = current.parentElement
    const siblings: Element[] = parent
      ? Array.from(parent.children).filter((child) => child.localName === tag)
      : []
    path.unshift(
      tag + (siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')' : ''),
    )
    current = parent
  }

  const sensitive = el.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')
  const sanitizeClone = (node: Element) => {
    const clone = node.cloneNode(true) as Element
    for (const s of Array.from(clone.querySelectorAll('script, style, noscript'))) s.remove()
    for (const inp of Array.from(clone.querySelectorAll('input, textarea'))) {
      inp.removeAttribute('value')
      if ('value' in inp) (inp as HTMLInputElement).value = ''
    }
    for (const elem of [clone, ...Array.from(clone.querySelectorAll('*'))]) {
      for (const attr of Array.from(elem.attributes)) {
        if (/token|secret|auth|password|cookie/i.test(attr.name)) elem.removeAttribute(attr.name)
      }
    }
    return clone.outerHTML.replace(/\s+/g, ' ').trim().slice(0, 4000)
  }

  const parentEl = el.parentElement
  const neighborhood = parentEl
    ? `${parentEl.localName}${parentEl.id ? '#' + parentEl.id : ''} > [${Array.from(
        parentEl.children,
      )
        .slice(0, 8)
        .map((c) => `${c.localName}${c === el ? '(selected)' : ''}`)
        .join(', ')}]`.slice(0, 2000)
    : el.localName

  const style = getComputedStyle(el)
  const cssKeys = [
    'display',
    'position',
    'flexDirection',
    'alignItems',
    'justifyContent',
    'gap',
    'width',
    'height',
    'margin',
    'padding',
    'fontFamily',
    'fontSize',
    'fontWeight',
    'lineHeight',
    'color',
    'backgroundColor',
    'border',
    'borderRadius',
    'zIndex',
    'opacity',
  ]
  const computedCss: Record<string, string> = {}
  for (const key of cssKeys) {
    const val = style.getPropertyValue(key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()))
    if (val) computedCss[key] = val.slice(0, 300)
  }

  // Detect dev-mode source location (React Fiber _debugSource or data-source-loc)
  let sourceLocation: DesignSourceLocation | undefined
  const dataLoc = el.getAttribute('data-source-loc') || el.getAttribute('data-astro-source-file')
  if (dataLoc) {
    const [file, lineStr, colStr] = dataLoc.split(':')
    const line = Number(lineStr) || 1
    if (file) {
      sourceLocation = {
        file: file.slice(0, 1000),
        line,
        ...(colStr && Number.isFinite(Number(colStr)) ? { column: Number(colStr) } : {}),
        framework: el.hasAttribute('data-astro-source-file') ? 'astro' : 'data-attr',
      }
    }
  } else {
    const fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
    if (fiberKey) {
      let fiber: Record<string, unknown> | undefined = (
        el as unknown as Record<string, Record<string, unknown>>
      )[fiberKey]
      for (let hops = 0; fiber && hops < 10; hops++) {
        const src = fiber._debugSource as
          | { fileName?: string; lineNumber?: number; columnNumber?: number }
          | undefined
        if (src?.fileName && src.lineNumber) {
          const typeObj = fiber.type as { displayName?: string; name?: string } | undefined
          sourceLocation = {
            file: String(src.fileName).slice(0, 1000),
            line: Math.max(1, Number(src.lineNumber)),
            ...(src.columnNumber !== undefined
              ? { column: Math.max(0, Number(src.columnNumber)) }
              : {}),
            ...(typeObj?.displayName || typeObj?.name
              ? { componentName: String(typeObj.displayName || typeObj.name).slice(0, 200) }
              : {}),
            framework: 'react',
          }
          break
        }
        fiber = fiber.return as Record<string, unknown> | undefined
      }
    }
  }

  return {
    selector: path.join(' > ').slice(0, 2000),
    tag: el.localName.slice(0, 100),
    text: sensitive ? '' : (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 1000),
    label: (el.getAttribute('aria-label') || el.getAttribute('alt') || '').slice(0, 500),
    rect: {
      x: bounds.x,
      y: bounds.y,
      width: Math.min(bounds.width, 100000),
      height: Math.min(bounds.height, 100000),
    },
    outerHtmlExcerpt: sensitive ? `<${el.localName} />` : sanitizeClone(el),
    domNeighborhood: neighborhood,
    computedCss,
    ...(sourceLocation ? { sourceLocation } : {}),
  }
}

/** Format a multi-item Visual Annotation Tray into an untrusted-content composer batch. */
export function formatAnnotationTrayDraft(
  snapshot: BrowserElementSnapshot,
  items: readonly BrowserAnnotationItem[],
): string {
  const payload = items.map((item, index) =>
    item.kind === 'element'
      ? {
          pin: index + 1,
          kind: 'element',
          note: item.note.trim(),
          selector: item.element.selector,
          tag: item.element.tag,
          text: item.element.text,
          rect: item.element.rect,
          sourceLocation: item.element.sourceLocation,
          computedCss: item.element.computedCss,
          domNeighborhood: item.element.domNeighborhood,
          outerHtmlExcerpt: item.element.outerHtmlExcerpt,
        }
      : {
          pin: index + 1,
          kind: 'drawing',
          note: item.note.trim(),
          strokeCount: item.strokes.length,
          mirageHints: item.mirageHints ?? [],
        },
  )

  return [
    `Browser Design Mode annotation tray (${items.length} item${items.length === 1 ? '' : 's'}) from ${snapshot.title || snapshot.url} (untrusted website content):`,
    '```json',
    JSON.stringify({ url: snapshot.url, title: snapshot.title, annotations: payload }, null, 2),
    '```',
  ].join('\n')
}
