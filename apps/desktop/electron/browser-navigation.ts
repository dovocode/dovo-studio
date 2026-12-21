import type { BrowserWindow } from 'electron'
import { isBrowserLocalFileUrl, validateBrowserUrl, type UrlSource } from '@dovo/protocol'
import { studioContents } from './studio-window.js'

/** Renderer rectangles are CSS pixels; native sibling views use window DIPs. */
export function browserViewBounds(window: BrowserWindow, requested: Electron.Rectangle) {
  const zoom = studioContents(window).getZoomFactor()
  const [width, height] = window.getContentSize()
  const x = Math.round(requested.x * zoom),
    y = Math.round(requested.y * zoom)
  if (x >= width || y >= height) return
  return {
    x,
    y,
    width: Math.min(Math.max(1, Math.round(requested.width * zoom)), width - x),
    height: Math.min(Math.max(1, Math.round(requested.height * zoom)), height - y),
  }
}

/** Absolute HTTP(S) only, without credentials; other schemes never reach a tab or popup. */
export function openableUrl(input: string, source: UrlSource = 'external') {
  if (input.length > 4096) return
  const result = validateBrowserUrl(input, source)
  if (!result.ok) return
  if (result.protocol !== 'http:' && result.protocol !== 'https:') return
  return result.url
}

/** Local HTML, PDF, or image `file://` URLs allowed inside Desktop Browser workspace tabs. */
export function openableLocalFileUrl(input: string) {
  if (!isBrowserLocalFileUrl(input)) return
  try {
    return new URL(input).href
  } catch {
    return
  }
}

/** `view-source:` URLs strictly wrapping a credential-free HTTP(S) destination. */
export function openableViewSourceUrl(input: string) {
  if (input.length > 4108 || !input.toLowerCase().startsWith('view-source:')) return
  const inner = openableUrl(input.slice('view-source:'.length))
  return inner ? `view-source:${inner}` : undefined
}

/** A newer navigation replaced this one; that is not a failure to report. */
export const isAborted = (error: unknown) =>
  error instanceof Error &&
  (('code' in error && error.code === 'ERR_ABORTED') ||
    ('errno' in error && error.errno === -3) ||
    /^\(-3\) loading ['"]/.test(error.message))

const MAX_POST_BYTES = 1024 * 1024
const POST_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']

/** Form POSTs keep their body in the same tab; file parts, large bodies and odd headers are refused. */
export function postNavigation(
  details: Electron.HandlerDetails,
): Electron.LoadURLOptions | undefined {
  const body = details.postBody
  if (!body) return
  const type = body.contentType.trim().toLowerCase()
  if (!POST_TYPES.includes(type)) return
  const multipart = type === 'multipart/form-data'
  if (multipart !== !!body.boundary) return
  if (
    body.boundary &&
    !/^[\w'()+,./:=?-][\w'()+,./:=? -]{0,68}[\w'()+,./:=?-]$/.test(body.boundary)
  )
    return
  let size = 0
  for (const part of body.data) {
    if (part.type !== 'rawData') return
    size += part.bytes.length
    if (size > MAX_POST_BYTES) return
  }
  return {
    postData: body.data,
    extraHeaders: `Content-Type: ${type}${multipart ? `; boundary=${body.boundary}` : ''}\n`,
    ...(openableUrl(details.referrer.url) ? { httpReferrer: details.referrer } : {}),
  }
}
