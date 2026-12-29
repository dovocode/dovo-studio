import { fromMarkdown } from 'mdast-util-from-markdown'
export type MarkdownPart = { kind: 'markdown' | 'mermaid'; text: string; offset: number }
/** Use Markdown's syntax tree so fences inside other code blocks stay literal. */
export function mermaidBlocks(text: string): MarkdownPart[] {
  const parts: MarkdownPart[] = []
  let offset = 0
  if (/(?:^|\n) {0,3}(?:`{3,}|~{3,})mermaid(?:\s|$)/i.test(text)) {
    for (const node of fromMarkdown(text).children) {
      if (node.type !== 'code' || node.lang?.toLowerCase() !== 'mermaid') continue
      const start = node.position?.start.offset,
        end = node.position?.end.offset
      if (start === undefined || end === undefined) continue
      const raw = text.slice(start, end)
      const opening = raw.match(/^ {0,3}(`{3,}|~{3,})/)
      const closing = raw
        .split('\n')
        .at(-1)
        ?.match(/^ {0,3}(`{3,}|~{3,})\s*$/)
      // An unclosed streaming fence must remain source until its closing line arrives.
      if (
        !opening ||
        !closing ||
        raw.indexOf('\n') === -1 ||
        opening[1][0] !== closing[1][0] ||
        closing[1].length < opening[1].length
      )
        continue
      if (start > offset) parts.push({ kind: 'markdown', text: text.slice(offset, start), offset })
      parts.push({ kind: 'mermaid', text: node.value, offset: start })
      offset = end
    }
  }
  if (offset < text.length || !parts.length)
    parts.push({ kind: 'markdown', text: text.slice(offset), offset })
  return parts
}

type PathCommand = { name: string; values: number[] }
const pathArguments: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
}

/** Undefined for path data outside the SVG grammar, so the caller can leave it unchanged. */
function pathCommands(data: string): PathCommand[] | undefined {
  const commands: PathCommand[] = []
  const scanner = /\s*,?\s*(?:([a-z])|([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?))/iy
  // Arc flags can touch the next number: "a5 5 0 0110 10".
  const flag = /\s*,?\s*([01])/y
  let command: PathCommand | undefined
  let position = 0
  while (data.slice(position).trim()) {
    const size = command ? pathArguments[command.name.toUpperCase()] : 0
    const index = command && size ? command.values.length % size : 0
    if (command?.name.toUpperCase() === 'A' && (index === 3 || index === 4)) {
      flag.lastIndex = position
      const match = flag.exec(data)
      if (!match) return
      command.values.push(Number(match[1]))
      position = flag.lastIndex
      continue
    }
    scanner.lastIndex = position
    const match = scanner.exec(data)
    if (!match) return
    position = scanner.lastIndex
    if (match[1]) {
      if (index !== 0 || pathArguments[match[1].toUpperCase()] === undefined) return
      command = { name: match[1], values: [] }
      commands.push(command)
    } else {
      if (!command || !size) return
      command.values.push(Number(match[2]))
    }
  }
  return commands
}

/** One circular arc as absolute cubic curves of at most a quarter turn. */
function arcCurves(
  [x1, y1]: readonly [number, number],
  [x2, y2]: readonly [number, number],
  requestedRadius: number,
  large: boolean,
  sweep: boolean,
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const distance = Math.hypot(dx, dy)
  // SVG grows a radius that is too small to reach the end point.
  const radius = Math.max(requestedRadius, distance / 2)
  const height = Math.sqrt(Math.max(0, radius * radius - (distance * distance) / 4))
  const side = large === sweep ? 1 : -1
  const centerX = (x1 + x2) / 2 + (side * height * dy) / distance
  const centerY = (y1 + y2) / 2 - (side * height * dx) / distance
  const start = Math.atan2(y1 - centerY, x1 - centerX)
  let turn = Math.atan2(y2 - centerY, x2 - centerX) - start
  if (sweep && turn < 0) turn += Math.PI * 2
  if (!sweep && turn > 0) turn -= Math.PI * 2
  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9))
  const step = turn / count
  const handle = (4 / 3) * Math.tan(step / 4) * radius
  return Array.from({ length: count }, (_, index) => {
    const from = start + step * index
    const to = from + step
    const endX = index === count - 1 ? x2 : centerX + radius * Math.cos(to)
    const endY = index === count - 1 ? y2 : centerY + radius * Math.sin(to)
    return [
      centerX + radius * Math.cos(from) - handle * Math.sin(from),
      centerY + radius * Math.sin(from) + handle * Math.cos(from),
      endX + handle * Math.sin(to),
      endY - handle * Math.cos(to),
      endX,
      endY,
    ]
  })
}
const pathNumber = (value: number) => String(Math.round(value * 1000) / 1000)

/** Replaces circular arcs in path data by the cubic curves that draw the same shape. */
export function circularArcsToCurves(data: string): string {
  const commands = /a/i.test(data) ? pathCommands(data) : undefined
  if (!commands) return data
  const output: string[] = []
  let current: [number, number] = [0, 0]
  let start: [number, number] = [0, 0]
  let afterArc = false
  let changed = false
  for (const { name, values } of commands) {
    const kind = name.toUpperCase()
    const relative = name !== kind
    if (kind === 'Z') {
      output.push(name)
      current = start
      afterArc = false
      continue
    }
    const size = pathArguments[kind]
    if (!values.length || values.length % size) return data
    for (let offset = 0; offset < values.length; offset += size) {
      const group = values.slice(offset, offset + size)
      const [baseX, baseY] = relative ? current : [0, 0]
      const end: [number, number] =
        kind === 'H'
          ? [baseX + group[0], current[1]]
          : kind === 'V'
            ? [current[0], baseY + group[0]]
            : [baseX + group[size - 2], baseY + group[size - 1]]
      const radius = Math.abs(group[0])
      const circular = kind === 'A' && radius > 0 && radius === Math.abs(group[1])
      if (circular && (end[0] !== current[0] || end[1] !== current[1])) {
        for (const curve of arcCurves(current, end, radius, group[3] === 1, group[4] === 1))
          output.push(`C${curve.map(pathNumber).join(' ')}`)
        afterArc = true
        changed = true
      } else if (kind === 'S' && afterArc) {
        // After an arc, S starts at the current point. After a curve it would mirror the curve.
        output.push(
          `C${[...current, baseX + group[0], baseY + group[1], baseX + group[2], baseY + group[3]]
            .map(pathNumber)
            .join(' ')}`,
        )
        afterArc = false
      } else {
        // Points after the first pair of a move command are lines.
        const drawn = kind === 'M' && offset > 0 ? (relative ? 'l' : 'L') : name
        output.push(`${drawn}${group.map(pathNumber).join(' ')}`)
        afterArc = false
      }
      if (kind === 'M' && offset === 0) start = end
      current = end
    }
  }
  return changed ? output.join('') : data
}

/**
 * react-native-svg 15 on Android stores one point for a circular arc and reads three when it
 * places a marker, which closes the app. Curves draw the same shape and store all three.
 */
export function androidSafeMarkers(svg: string): string {
  if (!/\bmarker(?:-(?:start|mid|end))?\s*[=:]/i.test(svg)) return svg
  return svg.replace(
    /(<path\b[^>]*?\sd\s*=\s*)(["'])([\s\S]*?)\2/gi,
    (_, before: string, quote: string, data: string) =>
      `${before}${quote}${circularArcsToCurves(data)}${quote}`,
  )
}
