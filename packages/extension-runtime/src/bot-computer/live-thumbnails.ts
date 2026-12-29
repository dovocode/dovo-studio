import { useSyncExternalStore } from 'react'

/** Small stills of screens this person already opened. They stay in memory for this window
 * only, because a screen can show private content. */
export type LiveThumbnail = { image: string; takenAt: number }

const MAX_THUMBNAILS = 24
const thumbnails = new Map<string, LiveThumbnail>()
const listeners = new Set<() => void>()

export const liveThumbnailKey = (
  runtimeId: string | null | undefined,
  taskId: string,
  kind: 'browser' | 'devices' | 'desktop',
) => JSON.stringify([runtimeId ?? null, taskId, kind])

export function rememberLiveThumbnail(key: string, thumbnail: LiveThumbnail) {
  thumbnails.delete(key)
  thumbnails.set(key, thumbnail)
  const oldest = thumbnails.keys().next().value
  if (thumbnails.size > MAX_THUMBNAILS && oldest !== undefined) thumbnails.delete(oldest)
  for (const listener of listeners) listener()
}

export const readLiveThumbnail = (key: string) => thumbnails.get(key)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useLiveThumbnail(key: string) {
  return useSyncExternalStore(
    subscribe,
    () => readLiveThumbnail(key),
    () => undefined,
  )
}

/** Remember a screenshot that arrived as a data URL. */
export async function rememberScreenshot(key: string, dataUrl: string) {
  const picture = new Image()
  picture.src = dataUrl
  await picture.decode()
  const image = captureThumbnail(picture)
  if (image) rememberLiveThumbnail(key, { image, takenAt: Date.now() })
}

const THUMBNAIL_WIDTH = 320

/** Draw the current picture smaller. Returns nothing before the first frame. */
export function captureThumbnail(
  source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
): string | undefined {
  const width =
    source instanceof HTMLImageElement
      ? source.naturalWidth
      : source instanceof HTMLVideoElement
        ? source.videoWidth
        : source.width
  const height =
    source instanceof HTMLImageElement
      ? source.naturalHeight
      : source instanceof HTMLVideoElement
        ? source.videoHeight
        : source.height
  if (!width || !height) return undefined
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(THUMBNAIL_WIDTH, width)
  canvas.height = Math.round((canvas.width * height) / width)
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height)
  try {
    return canvas.toDataURL('image/jpeg', 0.7)
  } catch {
    // A cross-origin picture cannot be read back.
    return undefined
  }
}
