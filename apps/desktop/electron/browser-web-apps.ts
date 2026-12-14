import { app, type WebContents } from 'electron'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import {
  browserContactOrigin,
  decode,
  isPrivateBrowserProfile,
  type BrowserWebApp,
} from '@dovo/protocol'
import { retainBrowserDebugger } from './browser-cdp.js'

const apps = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    url: Schema.String,
    profileId: Schema.String,
    manifestId: Schema.optional(Schema.String),
  }),
)
function path() {
  return join(app.getPath('userData'), 'browser-web-apps.json')
}
function load() {
  try {
    return decode(apps, JSON.parse(readFileSync(path(), 'utf8')))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw new Error('Could not read installed web apps. No entries were changed.')
  }
}
function save(rows: typeof apps.Type) {
  writeFileSync(path() + '.new', JSON.stringify(rows), { mode: 0o600 })
  renameSync(path() + '.new', path())
}
export function webApps(profileId: string) {
  if (isPrivateBrowserProfile(profileId)) throw new Error('Choose a regular profile.')
  return load()
    .filter((row) => row.profileId === profileId && browserContactOrigin(row.url))
    .map(({ profileId: _profile, ...app }) => app)
}
let updating = false
export async function changeWebApp(
  profileId: string,
  operation: 'install' | 'remove',
  entry: BrowserWebApp,
  apply?: () => Promise<void>,
) {
  const { url, manifestId } = entry
  if (isPrivateBrowserProfile(profileId) || !browserContactOrigin(url))
    throw new Error('Choose a secure web app in a regular profile.')
  if (updating) throw new Error('Another web app change is in progress.')
  const current = load()
  const rows = current.filter(
    (row) =>
      row.profileId !== profileId ||
      (manifestId ? row.manifestId !== manifestId : row.manifestId || row.url !== url),
  )
  if (operation === 'install') {
    if (rows.length >= 100) throw new Error('Remove a web app before installing more than 100.')
    rows.push({ profileId, url, name: entry.name, manifestId })
  } else if (
    !current.some(
      (row) =>
        row.profileId === profileId &&
        row.url === url &&
        row.name === entry.name &&
        row.manifestId === manifestId,
    )
  ) {
    throw new Error('The saved app changed. Review it again.')
  }
  updating = true
  try {
    await apply?.()
    save(rows)
    return webApps(profileId)
  } finally {
    updating = false
  }
}
export function manifestApp(page: string, manifest: string, data: unknown): BrowserWebApp {
  const origin = browserContactOrigin(page)
  if (
    !origin ||
    !manifest ||
    browserContactOrigin(manifest) !== origin ||
    !data ||
    typeof data !== 'object'
  )
    throw new Error('This page has no same-origin secure web app manifest.')
  const { name, short_name, start_url, display, id } = decode(
    Schema.Struct({
      name: Schema.optional(Schema.String),
      short_name: Schema.optional(Schema.String),
      start_url: Schema.optional(Schema.String),
      display: Schema.optional(Schema.String),
      id: Schema.optional(Schema.String),
    }),
    data,
  )
  const title = (short_name || name)?.trim()
  if (
    !title ||
    title.length > 100 ||
    /[\p{Cc}\p{Cf}]/u.test(title) ||
    !start_url ||
    !['minimal-ui', 'standalone', 'fullscreen', 'window-controls-overlay'].includes(display ?? '')
  )
    throw new Error('The manifest needs a name, a start URL and a standalone display mode.')
  const url = new URL(start_url, manifest)
  if (url.origin !== origin || browserContactOrigin(url.href) !== origin || url.href.length > 4096)
    throw new Error('The web app must start on this site.')
  const identity = new URL(id || url.href, origin)
  identity.hash = ''
  if (browserContactOrigin(identity.href) !== origin || identity.href.length > 4096)
    throw new Error('The app identity must stay on this site.')
  return { name: title, url: url.href, manifestId: identity.href }
}
export async function inspectWebApp(contents: WebContents) {
  const page = contents.getURL()
  const release = retainBrowserDebugger(contents.debugger)
  try {
    const reply: unknown = await contents.debugger.sendCommand('Page.getAppManifest')
    const { url, data } = decode(
      Schema.Struct({ url: Schema.String, data: Schema.optional(Schema.String) }),
      reply,
    )
    if (!data || data.length > 524288) throw new Error('No supported web app manifest was found.')
    if (contents.isDestroyed() || page !== contents.getURL())
      throw new Error('The page changed. Review the app again.')
    return manifestApp(page, url, JSON.parse(data))
  } finally {
    release()
  }
}
