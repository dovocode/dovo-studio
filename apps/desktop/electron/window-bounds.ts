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

export const MAIN_WINDOW_MINIMUM = { width: 840, height: 560 }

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
  const areas = displays.filter((area) => area.width > 0 && area.height > 0)
  let target = areas[0]
  if (saved && target) {
    let bestArea = 0
    for (const area of areas) {
      const overlap = intersectionArea(saved, area)
      if (overlap > bestArea) {
        bestArea = overlap
        target = area
      }
    }
  }
  const size = target && saved ? saved : fallback
  const width = Math.min(Math.max(MAIN_WINDOW_MINIMUM.width, size.width), target?.width ?? Infinity)
  const height = Math.min(
    Math.max(MAIN_WINDOW_MINIMUM.height, size.height),
    target?.height ?? Infinity,
  )
  const bounds = { width, height, maximized: saved?.maximized === true }
  if (!saved || !target) return bounds
  return {
    ...bounds,
    x: Math.min(Math.max(saved.x, target.x), target.x + target.width - width),
    y: Math.min(Math.max(saved.y, target.y), target.y + target.height - height),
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
