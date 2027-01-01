import type {
  TerminalCursorStyle,
  TerminalRenderCell,
  TerminalRenderFrame,
  TerminalRenderOptions,
} from '../render-types'
import { FAINT, faintOpacity } from '../contrast'

export function drawCell(
  ctx: OffscreenCanvasRenderingContext2D,
  cell: TerminalRenderCell,
  x: number,
  y: number,
  options: TerminalRenderOptions,
  width: number,
): void {
  if (!(cell.flags & 32)) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, width, options.cellHeight)
    ctx.clip()
    ctx.fillStyle = cell.foreground
    ctx.font = `${cell.flags & 2 ? 'italic ' : ''}${cell.flags & 1 ? 'bold ' : ''}${options.fontSize}px ${options.fontFamily}`
    ctx.textBaseline = 'alphabetic'
    if (cell.flags & FAINT)
      ctx.globalAlpha = faintOpacity(cell.text, cell.foreground, cell.background)
    if (cell.text) ctx.fillText(cell.text, x, y + options.baseline)
    const thickness = Math.max(1, options.cellHeight / 16)
    if (cell.flags & 4) ctx.fillRect(x, y + options.cellHeight - thickness * 2, width, thickness)
    if (cell.flags & 8) ctx.fillRect(x, y + options.cellHeight / 2, width, thickness)
    ctx.restore()
  }
}

/** A one pixel box inside the given edges, which must already sit on device pixels. */
function drawOutline(
  ctx: OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  dpr: number,
): void {
  const line = Math.max(1, Math.round(dpr)) / dpr
  ctx.fillRect(x, y, width, line)
  ctx.fillRect(x, y + height - line, width, line)
  ctx.fillRect(x, y + line, line, height - line * 2)
  ctx.fillRect(x + width - line, y + line, line, height - line * 2)
}

export function drawCursor(
  ctx: OffscreenCanvasRenderingContext2D,
  frame: TerminalRenderFrame,
  options: TerminalRenderOptions,
  blockFilled = false,
): void {
  const { cursor } = frame
  if (
    !cursor.visible ||
    cursor.x < 0 ||
    cursor.y < 0 ||
    cursor.x >= frame.cols ||
    cursor.y >= frame.rows
  )
    return
  const x = cursor.x * options.cellWidth
  const y = cursor.y * options.cellHeight
  ctx.fillStyle = options.cursor
  const cell = frame.cells[cursor.y]?.[cursor.x]
  if (cursor.style === 'hollow') {
    const dpr = options.devicePixelRatio
    const snap = (value: number) => Math.round(value * dpr) / dpr
    const left = snap(x)
    const top = snap(y)
    const right = snap(x + options.cellWidth * Math.max(1, cell?.width ?? 1))
    const bottom = snap(y + options.cellHeight)
    drawOutline(ctx, left, top, right - left, bottom - top, dpr)
  } else if (cursor.style === 'block') {
    if (!blockFilled)
      ctx.fillRect(x, y, options.cellWidth * Math.max(1, cell?.width ?? 1), options.cellHeight)
    if (cell)
      drawCell(
        ctx,
        { ...cell, foreground: cell.background, flags: cell.flags & ~FAINT },
        x,
        y,
        options,
        options.cellWidth * Math.max(1, cell.width),
      )
  } else if (cursor.style === 'underline') {
    ctx.fillRect(
      x,
      y + options.cellHeight - Math.max(1, options.cellHeight / 10),
      options.cellWidth,
      Math.max(1, options.cellHeight / 10),
    )
  } else {
    ctx.fillRect(x, y, Math.max(1, options.cellWidth / 8), options.cellHeight)
  }
}

export function drawFrame(
  ctx: OffscreenCanvasRenderingContext2D,
  frame: TerminalRenderFrame,
  options: TerminalRenderOptions,
  width: number,
  height: number,
): void {
  const dpr = options.devicePixelRatio
  const defaultBg = options.background
  const defaultBgOpaque = opaqueColor(defaultBg)
  const cw = options.cellWidth
  const ch = options.cellHeight
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = defaultBg
  ctx.fillRect(0, 0, width, height)
  // Rasterize background boundaries consistently in device pixels. Adjacent
  // fractional fillRects otherwise blend their partially covered edge pixels.
  for (let y = 0; y < frame.rows; y++) {
    const row = frame.cells[y]
    if (!row) continue
    const top = Math.round(y * ch * dpr)
    const bottom = Math.round((y + 1) * ch * dpr)
    const rectHeight = bottom - top
    for (let x = 0; x < frame.cols; x++) {
      const cell = row[x]
      if (!cell || cell.width === 0) continue
      const bg = cell.background
      if (defaultBgOpaque && bg === defaultBg) continue
      const span = cell.width > 1 ? cell.width : 1
      let end = x + span
      if (opaqueColor(bg)) {
        while (end < frame.cols) {
          const next = row[end]
          if (!next || next.width === 0 || next.background !== bg) break
          end += next.width > 1 ? next.width : 1
        }
      }
      const left = Math.round(x * cw * dpr)
      const right = Math.round(end * cw * dpr)
      ctx.fillStyle = bg
      ctx.fillRect(left, top, right - left, rectHeight)
      x = end - 1
    }
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  for (let y = 0; y < frame.rows; y++) {
    const row = frame.cells[y]
    if (!row) continue
    const rowY = y * ch
    for (let x = 0; x < frame.cols; x++) {
      const cell = row[x]
      if (!cell || cell.width === 0 || blankCell(cell)) continue
      drawCell(ctx, cell, x * cw, rowY, options, cw * (cell.width > 1 ? cell.width : 1))
    }
  }
  drawCursor(ctx, frame, options)
}

// One pixel of padding separates tiles, including at fractional device scales.
export const ATLAS_SIZE = 1024
const MAX_PAGES = 8
export type AtlasPage = {
  canvas: OffscreenCanvas
  context: OffscreenCanvasRenderingContext2D
  dirty: { x: number; y: number; width: number; height: number } | undefined
}
type Tile = { page: AtlasPage; x: number; y: number; width: number; height: number }
// Consecutive batches address position/UV vertices in one reusable packed buffer.
export type Batch = { page: AtlasPage; offset: number; count: number; opaque: boolean }
export type AtlasScene = {
  batches: Batch[]
  vertices: Float32Array<ArrayBuffer>
  background: [number, number, number, number]
}

// Unknown CSS colors retain blending. These are the opaque forms emitted by the
// worker and common themes; alpha-bearing CSS is deliberately conservative.
const opaqueColors = new Map<string, boolean>()
function opaqueColor(color: string): boolean {
  const cached = opaqueColors.get(color)
  if (cached !== undefined) return cached
  const result =
    /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color) ||
    /^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/i.test(color)
  if (opaqueColors.size >= 1024) opaqueColors.clear()
  opaqueColors.set(color, result)
  return result
}

function blankCell(cell: TerminalRenderCell): boolean {
  return !!(cell.flags & 32) || (!(cell.flags & 12) && (cell.text === '' || cell.text === ' '))
}

function cursorTileKey(
  style: TerminalCursorStyle,
  span: number,
  cell: TerminalRenderCell | undefined,
  color: string,
): string {
  // The outline leaves the cell alone. The other styles bake the cell into their tile.
  if (style === 'hollow' || !cell) return `u\0${style}\0${span}\0${color}`
  return `u\0${style}\0${cell.text.length}:${cell.text}\0${cell.width}\0${cell.foreground}\0${cell.background}\0${cell.flags}\0${color}`
}

class AtlasFull extends Error {}

/** Packing is independent of canvas rendering so its bounded allocation can be tested. */
export class AtlasPacking {
  private x = 1
  private y = 1
  private rowHeight = 0
  constructor(readonly size: number) {}
  allocate(width: number, height: number): { x: number; y: number } | undefined {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width + 2 > this.size ||
      height + 2 > this.size
    )
      return undefined
    if (this.x + width + 1 > this.size) {
      this.x = 1
      this.y += this.rowHeight + 1
      this.rowHeight = 0
    }
    if (this.y + height + 1 > this.size) return undefined
    const result = { x: this.x, y: this.y }
    this.x += width + 1
    this.rowHeight = Math.max(this.rowHeight, height)
    return result
  }
}

export class GlyphAtlas {
  readonly pages: AtlasPage[] = []
  private readonly cache = new Map<string, Tile>()
  private readonly packers: AtlasPacking[] = []
  private fontFamily = ''
  private fontSize = -1
  private cellWidth = -1
  private cellHeight = -1
  private baseline = -1
  private devicePixelRatio = -1
  private pageIndex = 0
  private vertices = new Float32Array(0)
  private backgroundColor = ''
  private background: [number, number, number, number] = [0, 0, 0, 1]
  private colorContext: OffscreenCanvasRenderingContext2D | undefined
  constructor(
    private readonly size = ATLAS_SIZE,
    private readonly maxPages = MAX_PAGES,
  ) {}
  reset(): void {
    this.pages.length = 0
    this.packers.length = 0
    this.cache.clear()
    this.pageIndex = 0
    this.vertices = new Float32Array(0)
    this.colorContext = undefined
    this.backgroundColor = ''
  }
  private recycle(): void {
    this.cache.clear()
    this.pageIndex = 0
    for (let i = 0; i < this.pages.length; i++) {
      const page = this.pages[i]
      page.context.clearRect(0, 0, this.size, this.size)
      page.dirty = { x: 0, y: 0, width: this.size, height: this.size }
      this.packers[i] = new AtlasPacking(this.size)
    }
  }
  private tile(
    key: string,
    width: number,
    height: number,
    dpr: number,
    draw: (context: OffscreenCanvasRenderingContext2D) => void,
  ): Tile {
    const cached = this.cache.get(key)
    if (cached) return cached
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width + 2 > this.size ||
      height + 2 > this.size
    )
      throw new Error('Terminal cell exceeds glyph atlas size')
    let index = this.pageIndex
    let position = this.packers[index]?.allocate(width, height)
    while (!position) {
      if (this.pages[index]) index++
      if (index >= this.maxPages) throw new AtlasFull('Terminal glyph atlas is full')
      if (!this.pages[index]) {
        const canvas = new OffscreenCanvas(this.size, this.size)
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Unable to create terminal glyph atlas')
        this.pages.push({ canvas, context, dirty: undefined })
        this.packers.push(new AtlasPacking(this.size))
      }
      position = this.packers[index].allocate(width, height)
    }
    this.pageIndex = index
    const page = this.pages[index]
    const { x, y } = position
    page.context.save()
    page.context.translate(x, y)
    page.context.scale(dpr, dpr)
    draw(page.context)
    page.context.restore()
    const previous = page.dirty
    const left = Math.min(x, previous?.x ?? x),
      top = Math.min(y, previous?.y ?? y)
    const right = Math.max(x + width, previous ? previous.x + previous.width : x + width)
    const bottom = Math.max(y + height, previous ? previous.y + previous.height : y + height)
    page.dirty = { x: left, y: top, width: right - left, height: bottom - top }
    const tile = { page, x, y, width, height }
    this.cache.set(key, tile)
    return tile
  }
  scene(
    frame: TerminalRenderFrame,
    options: TerminalRenderOptions,
    width: number,
    height: number,
  ): AtlasScene {
    if (
      options.fontFamily !== this.fontFamily ||
      options.fontSize !== this.fontSize ||
      options.cellWidth !== this.cellWidth ||
      options.cellHeight !== this.cellHeight ||
      options.baseline !== this.baseline ||
      options.devicePixelRatio !== this.devicePixelRatio
    ) {
      this.recycle()
      this.fontFamily = options.fontFamily
      this.fontSize = options.fontSize
      this.cellWidth = options.cellWidth
      this.cellHeight = options.cellHeight
      this.baseline = options.baseline
      this.devicePixelRatio = options.devicePixelRatio
    }
    try {
      return this.build(frame, options, width, height)
    } catch (error) {
      if (!(error instanceof AtlasFull)) throw error
      // Evict the entire cache between frames, then retry once. A viewport that
      // itself exceeds the bound fails explicitly instead of corrupting a batch.
      this.recycle()
      try {
        return this.build(frame, options, width, height)
      } catch (retry) {
        if (retry instanceof AtlasFull)
          throw new Error('Terminal viewport exceeds glyph atlas capacity')
        throw retry
      }
    }
  }
  private build(
    frame: TerminalRenderFrame,
    options: TerminalRenderOptions,
    width: number,
    height: number,
  ): AtlasScene {
    const batches: Batch[] = []
    const dpr = options.devicePixelRatio,
      cw = options.cellWidth,
      ch = options.cellHeight
    const pixelHeight = Math.max(1, Math.ceil(ch * dpr - 1e-6))
    const invSize = 1 / this.size
    const scaleX = (2 * dpr) / width
    const scaleY = (2 * dpr) / height
    let vertexCount = 0
    const quad = (t: Tile, x: number, y: number, w: number, h: number, opaque: boolean) => {
      // Keep consecutive runs in submission order, including overlapping wide
      // cells and the transparent cursor. Only adjacent compatible draws batch.
      let batch = batches[batches.length - 1]
      if (!batch || batch.page !== t.page || batch.opaque !== opaque) {
        batch = { page: t.page, offset: vertexCount, count: 0, opaque }
        batches.push(batch)
      }
      const offset = vertexCount * 4
      if (offset + 24 > this.vertices.length) {
        const grown = new Float32Array(Math.max(offset + 24, this.vertices.length * 2, 2048))
        grown.set(this.vertices)
        this.vertices = grown
      }
      const x1 = x * scaleX - 1,
        y1 = 1 - y * scaleY,
        x2 = (x + w) * scaleX - 1,
        y2 = 1 - (y + h) * scaleY
      // Solid tiles sample their pixel center even across long fractional runs;
      // interpolating all the way to their edge can sample the transparent gutter.
      const solid = t.width === 1 && t.height === 1
      const u1 = (t.x + (solid ? 0.5 : 0)) * invSize,
        v1 = (t.y + (solid ? 0.5 : 0)) * invSize,
        u2 = (t.x + (solid ? 0.5 : t.width)) * invSize,
        v2 = (t.y + (solid ? 0.5 : t.height)) * invSize
      // Expand directly into persistent storage. Software GPU drivers can make
      // tiny instanced strips more expensive than the extra vertex bandwidth.
      const vertices = this.vertices
      vertices[offset] = x1
      vertices[offset + 1] = y1
      vertices[offset + 2] = u1
      vertices[offset + 3] = v1
      vertices[offset + 4] = x2
      vertices[offset + 5] = y1
      vertices[offset + 6] = u2
      vertices[offset + 7] = v1
      vertices[offset + 8] = x1
      vertices[offset + 9] = y2
      vertices[offset + 10] = u1
      vertices[offset + 11] = v2
      vertices[offset + 12] = x1
      vertices[offset + 13] = y2
      vertices[offset + 14] = u1
      vertices[offset + 15] = v2
      vertices[offset + 16] = x2
      vertices[offset + 17] = y1
      vertices[offset + 18] = u2
      vertices[offset + 19] = v1
      vertices[offset + 20] = x2
      vertices[offset + 21] = y2
      vertices[offset + 22] = u2
      vertices[offset + 23] = v2
      vertexCount += 6
      batch.count += 6
    }
    if (this.backgroundColor !== options.background) {
      this.colorContext ??=
        new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }) ?? undefined
      const context = this.colorContext
      if (!context) throw new Error('Unable to resolve terminal background color')
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = options.background
      context.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
      // Match the previous background quad blended over the opaque black target.
      this.background = [(r * a) / 65025, (g * a) / 65025, (b * a) / 65025, 1]
      this.backgroundColor = options.background
    }
    const defaultBg = options.background
    const defaultBgOpaque = opaqueColor(defaultBg)
    const cache = this.cache
    const cols = frame.cols
    for (let y = 0; y < frame.rows; y++) {
      const row = frame.cells[y]
      if (!row) continue
      const rowY = y * ch
      let previousEnd = 0
      for (let x = 0; x < cols; x++) {
        const cell = row[x]
        if (!cell || cell.width === 0) continue
        const span = cell.width > 1 ? cell.width : 1
        const bg = cell.background
        const opaque = bg === defaultBg ? defaultBgOpaque : opaqueColor(bg)
        if (blankCell(cell)) {
          // A default blank needs no geometry unless it overwrites an earlier
          // overlapping wide cell. Transparent backgrounds must still composite.
          if (opaque && bg === defaultBg && previousEnd <= x) {
            previousEnd = x + span
            continue
          }
          let end = x + span
          if (opaque) {
            while (end < cols) {
              const next = row[end]
              if (!next || next.width === 0 || next.background !== bg || !blankCell(next)) break
              end += next.width > 1 ? next.width : 1
            }
          }
          const bgKey = `b\0${bg}`
          const t =
            cache.get(bgKey) ??
            this.tile(bgKey, 1, 1, dpr, (c) => {
              c.fillStyle = bg
              c.fillRect(0, 0, 1 / dpr, 1 / dpr)
            })
          quad(t, x * cw, rowY, (end - x) * cw, ch, opaque)
          previousEnd = Math.max(previousEnd, end)
          x = end - 1
          continue
        }
        const cellKey = `c\0${cell.text.length}:${cell.text}\0${span}\0${cell.foreground}\0${bg}\0${cell.flags}`
        let t = cache.get(cellKey)
        if (!t) {
          const w = Math.max(1, Math.ceil(cw * span * dpr - 1e-6))
          t = this.tile(cellKey, w, pixelHeight, dpr, (c) => {
            // Fill every tile pixel even for fractional glyph geometry.
            c.save()
            c.scale(1 / dpr, 1 / dpr)
            c.fillStyle = bg
            c.fillRect(0, 0, w, pixelHeight)
            c.restore()
            drawCell(c, cell, 0, 0, options, cw * span)
          })
        }
        quad(t, x * cw, rowY, cw * span, ch, opaque)
        previousEnd = Math.max(previousEnd, x + span)
      }
    }
    if (
      frame.cursor.visible &&
      frame.cursor.x >= 0 &&
      frame.cursor.y >= 0 &&
      frame.cursor.x < frame.cols &&
      frame.cursor.y < frame.rows
    ) {
      const cell = frame.cells[frame.cursor.y]?.[frame.cursor.x]
      const { style } = frame.cursor
      const span = style === 'block' || style === 'hollow' ? Math.max(1, cell?.width ?? 1) : 1
      const cursorWidth = Math.max(1, Math.ceil(cw * span * dpr - 1e-6))
      const cursorKey = cursorTileKey(style, span, cell, options.cursor)
      const t =
        cache.get(cursorKey) ??
        this.tile(cursorKey, cursorWidth, pixelHeight, dpr, (c) => {
          if (style === 'hollow') {
            // Draw to the tile's own edges. A fractional cell origin would blur the outline.
            c.fillStyle = options.cursor
            drawOutline(c, 0, 0, cursorWidth / dpr, pixelHeight / dpr, dpr)
            return
          }
          if (style === 'block') {
            c.save()
            c.scale(1 / dpr, 1 / dpr)
            c.fillStyle = options.cursor
            c.fillRect(0, 0, cursorWidth, pixelHeight)
            c.restore()
          }
          c.translate(-frame.cursor.x * cw, -frame.cursor.y * ch)
          drawCursor(c, frame, options, style === 'block')
        })
      quad(
        t,
        frame.cursor.x * cw,
        frame.cursor.y * ch,
        cw * span,
        ch,
        style === 'block' && opaqueColor(options.cursor),
      )
    }
    return {
      batches,
      vertices: this.vertices.subarray(0, vertexCount * 4),
      background: this.background,
    }
  }
}
