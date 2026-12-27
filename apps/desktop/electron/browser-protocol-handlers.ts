import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Schema } from 'effect'
import {
  decode,
  type BrowserProtocolHandler,
  type BrowserProtocolHandlerRequest,
} from '@dovo/protocol'
import { readBrowserProfileStore } from './browser-profile-store.js'

const handlerSchema = Schema.Struct({
  scheme: Schema.String,
  urlTemplate: Schema.String,
  origin: Schema.String,
  title: Schema.optional(Schema.String),
})
const handlerListSchema = Schema.Array(handlerSchema)

const ALLOWED_SAFE_SCHEMES = new Set([
  'mailto',
  'tel',
  'webcal',
  'irc',
  'ircs',
  'news',
  'nntp',
  'sms',
  'smsto',
  'xmpp',
  'geo',
  'magnet',
])

export function normalizeProtocolScheme(raw: string): string | undefined {
  const scheme = raw.trim().toLowerCase().replace(/:$/, '')
  if (!scheme || scheme.length > 64) return undefined
  if (ALLOWED_SAFE_SCHEMES.has(scheme)) return scheme
  if (/^web\+[a-z][a-z0-9+.-]{0,58}$/.test(scheme)) return scheme
  return undefined
}

export function validateProtocolHandlerTemplate(
  pageUrl: string,
  rawScheme: string,
  rawTemplate: string,
): { scheme: string; urlTemplate: string; origin: string } | undefined {
  const scheme = normalizeProtocolScheme(rawScheme)
  if (!scheme) return undefined
  let pageOrigin: URL
  let resolved: URL
  try {
    pageOrigin = new URL(pageUrl)
    resolved = new URL(rawTemplate, pageOrigin)
  } catch {
    return undefined
  }
  const localhost =
    pageOrigin.hostname === 'localhost' ||
    pageOrigin.hostname === '127.0.0.1' ||
    pageOrigin.hostname === '[::1]'
  if (pageOrigin.protocol !== 'https:' && !(pageOrigin.protocol === 'http:' && localhost))
    return undefined
  if (resolved.origin !== pageOrigin.origin) return undefined
  if (!resolved.href.includes('%s')) return undefined
  return { scheme, urlTemplate: resolved.href, origin: pageOrigin.origin }
}

export function expandProtocolHandlerUrl(
  handler: BrowserProtocolHandler,
  targetUrl: string,
): string | undefined {
  try {
    const parsed = new URL(targetUrl)
    const scheme = normalizeProtocolScheme(parsed.protocol)
    if (!scheme || scheme !== handler.scheme) return undefined
    const expanded = handler.urlTemplate.replace('%s', encodeURIComponent(targetUrl))
    const finalUrl = new URL(expanded)
    if (finalUrl.origin !== handler.origin) return undefined
    if (!['http:', 'https:'].includes(finalUrl.protocol)) return undefined
    return finalUrl.href
  } catch {
    return undefined
  }
}

type PendingProtocolRequest = BrowserProtocolHandlerRequest & { windowId: number }

export function createBrowserProtocolHandlerStore(rootDir: string) {
  const cache = new Map<string, BrowserProtocolHandler[]>()
  const pending = new Map<string, PendingProtocolRequest>()
  const filePath = (profileId: string) => join(rootDir, `${profileId}.json`)

  const saveFile = (profileId: string, items: BrowserProtocolHandler[]) => {
    const target = filePath(profileId)
    mkdirSync(dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, JSON.stringify(items, null, 2), { mode: 0o600 })
    renameSync(tmp, target)
  }

  const list = (profileId: string): BrowserProtocolHandler[] => {
    const cached = cache.get(profileId)
    if (cached) return [...cached]
    const loaded =
      readBrowserProfileStore(
        filePath(profileId),
        (raw) => [...decode(handlerListSchema, raw)],
        () => [] as BrowserProtocolHandler[],
        (items) => saveFile(profileId, items),
      ) ?? []
    cache.set(profileId, loaded)
    return [...loaded]
  }

  const upsert = (profileId: string, handler: BrowserProtocolHandler): BrowserProtocolHandler[] => {
    const existing = list(profileId).filter((item) => item.scheme !== handler.scheme)
    const next = [...existing, handler]
    cache.set(profileId, next)
    saveFile(profileId, next)
    return [...next]
  }

  const remove = (profileId: string, rawScheme: string): BrowserProtocolHandler[] => {
    const scheme = normalizeProtocolScheme(rawScheme) ?? rawScheme.trim().toLowerCase()
    const next = list(profileId).filter((item) => item.scheme !== scheme)
    cache.set(profileId, next)
    saveFile(profileId, next)
    return [...next]
  }

  const requestRegistration = (params: {
    windowId: number
    key: string
    profileId: string
    pageUrl: string
    scheme: string
    urlTemplate: string
    title?: string
  }): BrowserProtocolHandlerRequest | undefined => {
    const validated = validateProtocolHandlerTemplate(
      params.pageUrl,
      params.scheme,
      params.urlTemplate,
    )
    if (!validated) return undefined
    // If already registered with the exact same template, no need to re-prompt.
    if (
      list(params.profileId).some(
        (item) => item.scheme === validated.scheme && item.urlTemplate === validated.urlTemplate,
      )
    )
      return undefined
    // Dedupe pending prompt for the same tab + scheme.
    for (const existing of pending.values()) {
      if (
        existing.windowId === params.windowId &&
        existing.key === params.key &&
        existing.scheme === validated.scheme
      )
        return {
          id: existing.id,
          key: existing.key,
          profileId: existing.profileId,
          scheme: existing.scheme,
          urlTemplate: existing.urlTemplate,
          origin: existing.origin,
          ...(existing.title ? { title: existing.title } : {}),
        }
    }
    const id = randomUUID()
    const entry: PendingProtocolRequest = {
      id,
      windowId: params.windowId,
      key: params.key,
      profileId: params.profileId,
      scheme: validated.scheme,
      urlTemplate: validated.urlTemplate,
      origin: validated.origin,
      ...(params.title?.trim() ? { title: params.title.trim().slice(0, 120) } : {}),
    }
    pending.set(id, entry)
    return {
      id: entry.id,
      key: entry.key,
      profileId: entry.profileId,
      scheme: entry.scheme,
      urlTemplate: entry.urlTemplate,
      origin: entry.origin,
      ...(entry.title ? { title: entry.title } : {}),
    }
  }

  const respondRegistration = (
    id: string,
    allow: boolean,
  ): BrowserProtocolHandler[] | undefined => {
    const request = pending.get(id)
    if (!request) return undefined
    pending.delete(id)
    if (!allow) return list(request.profileId)
    return upsert(request.profileId, {
      scheme: request.scheme,
      urlTemplate: request.urlTemplate,
      origin: request.origin,
      ...(request.title ? { title: request.title } : {}),
    })
  }

  const listPending = (windowId: number): BrowserProtocolHandlerRequest[] =>
    [...pending.values()]
      .filter((item) => item.windowId === windowId)
      .map(({ windowId: _windowId, ...rest }) => rest)

  const clearForTab = (windowId: number, key: string) => {
    for (const [id, item] of pending) {
      if (item.windowId === windowId && item.key === key) pending.delete(id)
    }
  }

  const clearForWindow = (windowId: number) => {
    for (const [id, item] of pending) {
      if (item.windowId === windowId) pending.delete(id)
    }
  }

  const resolveUrl = (profileId: string, targetUrl: string): string | undefined => {
    let scheme: string | undefined
    try {
      scheme = normalizeProtocolScheme(new URL(targetUrl).protocol)
    } catch {
      return undefined
    }
    if (!scheme) return undefined
    const handler = list(profileId).find((item) => item.scheme === scheme)
    if (!handler) return undefined
    return expandProtocolHandlerUrl(handler, targetUrl)
  }

  return {
    list,
    upsert,
    remove,
    requestRegistration,
    respondRegistration,
    listPending,
    clearForTab,
    clearForWindow,
    resolveUrl,
  }
}
