import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export type SavedWindowBounds = {
  x: number
  y: number
  width: number
  height: number
  maximized?: boolean
}

export type DisplayWorkArea = {
  x: number
  y: number
  width: number
  height: number
}

const DEFAULT_BOUNDS: SavedWindowBounds = {
  x: 0,
  y: 0,
  width: 1180,
  height: 760,
}

const MIN_WIDTH = 840
const MIN_HEIGHT = 560

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function parseWindowBounds(raw: unknown): SavedWindowBounds | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  if (
    !isFiniteNumber(record.x) ||
    !isFiniteNumber(record.y) ||
    !isFiniteNumber(record.width) ||
    !isFiniteNumber(record.height)
  ) {
    return undefined
  }
  if (record.width < 200 || record.height < 200 || record.width > 16384 || record.height > 16384) {
    return undefined
  }
  return {
    x: Math.round(record.x),
    y: Math.round(record.y),
    width: Math.round(record.width),
    height: Math.round(record.height),
    ...(record.maximized === true ? { maximized: true } : {}),
  }
}

function intersectionArea(a: DisplayWorkArea, b: DisplayWorkArea): number {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return xOverlap * yOverlap
}

/** Clamp saved window bounds so the window always opens visibly inside an attached display. */
export function clampWindowBounds(
  saved: SavedWindowBounds | undefined,
  displays: readonly DisplayWorkArea[],
  fallback: { width: number; height: number } = DEFAULT_BOUNDS,
): { x?: number; y?: number; width: number; height: number; maximized: boolean } {
  if (!saved || !displays.length) {
    return {
      width: Math.max(MIN_WIDTH, fallback.width),
      height: Math.max(MIN_HEIGHT, fallback.height),
      maximized: saved?.maximized === true,
    }
  }
  let target = displays[0]!
  let bestArea = -1
  for (const area of displays) {
    const overlap = intersectionArea(saved, area)
    if (overlap > bestArea) {
      bestArea = overlap
      target = area
    }
  }
  const maxWidth = Math.max(MIN_WIDTH, target.width)
  const maxHeight = Math.max(MIN_HEIGHT, target.height)
  const width = Math.min(Math.max(MIN_WIDTH, saved.width), maxWidth)
  const height = Math.min(Math.max(MIN_HEIGHT, saved.height), maxHeight)
  const minX = target.x
  const maxX = Math.max(minX, target.x + target.width - width)
  const minY = target.y
  const maxY = Math.max(minY, target.y + target.height - height)
  const x = Math.min(Math.max(saved.x, minX), maxX)
  const y = Math.min(Math.max(saved.y, minY), maxY)
  return {
    x,
    y,
    width,
    height,
    maximized: saved.maximized === true,
  }
}

export function readWindowBounds(userDataDir: string): SavedWindowBounds | undefined {
  const file = join(userDataDir, 'window-bounds.json')
  if (!existsSync(file)) return undefined
  try {
    return parseWindowBounds(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return undefined
  }
}

export function writeWindowBounds(userDataDir: string, bounds: SavedWindowBounds): void {
  const file = join(userDataDir, 'window-bounds.json')
  const suffix = randomUUID()
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(`${file}.${suffix}.tmp`, JSON.stringify(bounds, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    })
    renameSync(`${file}.${suffix}.tmp`, file)
  } catch {
    try {
      rmSync(`${file}.${suffix}.tmp`, { force: true })
    } catch {
      // Ignore cleanup failures.
    }
  }
}
