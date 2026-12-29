import type { WebContents } from 'electron'
import { Schema } from 'effect'
import { createRuntimeClient, snapshotSchema, type RuntimeConnection } from '@dovo/protocol'
import { sensitiveFields, sensitiveText } from './shadow-pair.js'
import { isDeepStrictEqual } from 'node:util'

// Runs in the trusted Studio document. Only text-only error alerts can supply pixels.
function alertRegion(fields: string, sensitive: RegExp) {
  const badge = document.querySelector('[data-shadow-pair="recording"]')
  const visibility = { opacityProperty: true, visibilityProperty: true }
  if (
    !document.hasFocus() ||
    document.hidden ||
    !badge?.checkVisibility(visibility) ||
    document.querySelector(fields)
  )
    return
  for (const alert of document.querySelectorAll<HTMLElement>('[role=alert]')) {
    if (
      !alert.matches('p, span, div') ||
      alert.childElementCount ||
      alert.isContentEditable ||
      !alert.checkVisibility(visibility) ||
      sensitive.test(alert.innerText)
    )
      continue
    const { x, y, width, height } = alert.getBoundingClientRect()
    if (
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      x + width > innerWidth ||
      y + height > innerHeight
    )
      continue
    if (document.elementFromPoint(x + width / 2, y + height / 2) !== alert) continue
    return {
      x: Math.ceil(x),
      y: Math.ceil(y),
      width: Math.floor(width) - 1,
      height: Math.floor(height) - 1,
      text: alert.innerText,
    }
  }
}

const size = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 2048 })),
)
const coordinate = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)
const region = Schema.Struct({
  x: coordinate,
  y: coordinate,
  width: size,
  height: size,
  text: Schema.String,
})

export async function readStudioAlert(
  contents: WebContents,
  local: () => Promise<RuntimeConnection>,
  signal: AbortSignal,
) {
  const readRegion = async () => {
    if (
      signal.aborted ||
      contents.isDestroyed() ||
      !contents.isFocused() ||
      contents.getZoomFactor() !== 1
    )
      return
    const result: unknown = await contents.executeJavaScriptInIsolatedWorld(1010, [
      {
        code:
          '(' +
          alertRegion.toString() +
          ')(' +
          JSON.stringify(sensitiveFields) +
          ',' +
          sensitiveText.toString() +
          ')',
      },
    ])
    if (Schema.is(region)(result) && result.text.trim() && !sensitiveText.test(result.text))
      return result
  }
  const initial = await readRegion()
  if (!initial) return
  const { address, token } = await local()
  const url = new URL(address)
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error('Shadow Pair needs a local runtime.')
  const client = createRuntimeClient({ address: url.origin, token })
  const snapshot = await client.request('/api/snapshot?scope=overview', undefined, snapshotSchema, {
    method: 'GET',
    signal,
  })
  if (!snapshot.launcherOcrSupported)
    throw new Error('Update the local runtime to use screen recognition.')
  const sameAlert = async () => isDeepStrictEqual(await readRegion(), initial) && !signal.aborted
  if (!(await sameAlert())) return
  const { x, y, width, height } = initial
  const frame = await contents.capturePage({ x, y, width, height })
  if (frame.isEmpty() || !(await sameAlert())) return
  const { text } = await client.request(
    '/api/desktop/ocr',
    { data: frame.toPNG().toString('base64') },
    Schema.Struct({ text: Schema.String }),
    { signal },
  )
  if (!signal.aborted && !sensitiveText.test(text)) return text
}
