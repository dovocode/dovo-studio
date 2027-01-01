import { createHash, randomInt, randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Schema } from 'effect'
import {
  decode,
  type BrowserCredentialSavePrompt,
  type BrowserSavedCredentialSummary,
} from '@dovo/protocol'
import { readBrowserProfileStore } from './browser-profile-store.js'

export type SafeStorageLike = {
  isEncryptionAvailable: () => boolean
  encryptString: (plainText: string) => Buffer
  decryptString: (encrypted: Buffer) => string
}

const storedCredentialSchema = Schema.Struct({
  id: Schema.String,
  origin: Schema.String,
  username: Schema.String,
  passwordCipherBase64: Schema.String,
  updatedAt: Schema.String,
})

const passwordStoreFileSchema = Schema.Struct({
  credentials: Schema.Array(storedCredentialSchema),
  neverOrigins: Schema.Array(Schema.String),
})

type StoredCredential = typeof storedCredentialSchema.Type
type PasswordStoreFile = {
  credentials: StoredCredential[]
  neverOrigins: string[]
}

const PASSPHRASE_WORDS = [
  'amber',
  'anchor',
  'atlas',
  'birch',
  'breeze',
  'canyon',
  'cedar',
  'cinder',
  'cobalt',
  'comet',
  'coral',
  'crest',
  'delta',
  'drift',
  'ember',
  'falcon',
  'fjord',
  'flint',
  'forest',
  'glacier',
  'granite',
  'harbor',
  'hazel',
  'horizon',
  'indigo',
  'island',
  'jasper',
  'juniper',
  'kestrel',
  'lagoon',
  'lantern',
  'linden',
  'meadow',
  'meteor',
  'moss',
  'nebula',
  'north',
  'ochre',
  'olive',
  'opal',
  'orbit',
  'otter',
  'pebble',
  'pine',
  'plume',
  'prairie',
  'quartz',
  'raven',
  'redwood',
  'ridge',
  'river',
  'saffron',
  'sequoia',
  'shale',
  'sierra',
  'silver',
  'solstice',
  'spruce',
  'summit',
  'timber',
  'topaz',
  'tundra',
  'valley',
  'willow',
] as const

export interface PasswordGeneratorOptions {
  readonly mode?: 'random' | 'passphrase'
  readonly length?: number
  readonly words?: number
  readonly includeSymbols?: boolean
}

/** Generate a cryptographically strong password or passphrase locally using Node crypto. */
export function generateStrongPassword(options: PasswordGeneratorOptions = {}): string {
  const mode = options.mode ?? 'random'
  if (mode === 'passphrase') {
    const wordCount = Math.max(4, Math.min(10, Math.round(options.words ?? 5)))
    const chosen: string[] = []
    for (let i = 0; i < wordCount; i++) {
      chosen.push(PASSPHRASE_WORDS[randomInt(0, PASSPHRASE_WORDS.length)]!)
    }
    return `${chosen.join('-')}-${randomInt(10, 100)}`
  }

  const length = Math.max(12, Math.min(64, Math.round(options.length ?? 20)))
  const lower = 'abcdefghijkmnopqrstuvwxyz'
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const digits = '23456789'
  const symbols = '!@#$%^&*()-_=+[]{}'
  const pools =
    options.includeSymbols === false ? [lower, upper, digits] : [lower, upper, digits, symbols]
  const combined = pools.join('')
  const chars: string[] = pools.map((pool) => pool[randomInt(0, pool.length)]!)
  while (chars.length < length) {
    chars.push(combined[randomInt(0, combined.length)]!)
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1)
    ;[chars[i], chars[j]] = [chars[j]!, chars[i]!]
  }
  return chars.join('')
}

export interface ReusedPasswordGroup {
  readonly fingerprint: string
  readonly count: number
  readonly entries: readonly BrowserSavedCredentialSummary[]
}

export function normalizeCredentialOrigin(urlOrOrigin: string): string | undefined {
  try {
    const parsed = new URL(urlOrOrigin)
    const localhost =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]'
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && localhost))
      return undefined
    return parsed.origin
  } catch {
    return undefined
  }
}

type PendingSavePrompt = BrowserCredentialSavePrompt & {
  windowId: number
  password: string
}

/** Runs in the main frame's isolated world to fill an explicitly chosen saved credential. */
export function fillBrowserCredential(origin: string, username: string, password: string): number {
  if (location.origin !== origin || window !== window.top) return -1
  const localhost =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === '[::1]'
  if (!isSecureContext && !localhost) return -1

  const isFillable = (input: HTMLInputElement) =>
    !input.readOnly &&
    !input.matches(':disabled') &&
    !input.closest('[inert],[hidden],[aria-hidden=true]') &&
    input.isConnected &&
    input.checkVisibility({ opacityProperty: true, visibilityProperty: true })

  const setInputValue = (input: HTMLInputElement, value: string) => {
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
    if (proto?.set) proto.set.call(input, value)
    else input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  const passwords = [
    ...document.querySelectorAll<HTMLInputElement>('input[type="password"]'),
  ].filter(isFillable)
  const passwordInput = passwords[0]
  let userInput: HTMLInputElement | undefined
  const scope: ParentNode = passwordInput?.form ?? document
  const candidates = [
    ...scope.querySelectorAll<HTMLInputElement>(
      'input[autocomplete~="username"], input[type="email"], input[type="text"], input:not([type])',
    ),
  ].filter(isFillable)
  userInput =
    candidates.find((el) => /username|email/i.test(el.autocomplete)) ??
    candidates.find((el) => el.type === 'email') ??
    candidates.find((el) =>
      /user|email|login|account/i.test(`${el.name} ${el.id} ${el.placeholder}`),
    ) ??
    candidates[0]

  let count = 0
  if (userInput && username) {
    setInputValue(userInput, username)
    count++
  }
  if (passwordInput && password) {
    setInputValue(passwordInput, password)
    count++
  }
  return count
}

export function createBrowserPasswordStore(rootDir: string, storage: SafeStorageLike) {
  const cache = new Map<string, PasswordStoreFile>()
  const pending = new Map<string, PendingSavePrompt>()
  const filePath = (profileId: string) => join(rootDir, `${profileId}.json`)

  const saveFile = (profileId: string, data: PasswordStoreFile) => {
    const target = filePath(profileId)
    mkdirSync(dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
    renameSync(tmp, target)
  }

  const readStore = (profileId: string): PasswordStoreFile => {
    const cached = cache.get(profileId)
    if (cached) return cached
    const loaded = readBrowserProfileStore(
      filePath(profileId),
      (raw) => {
        const decoded = decode(passwordStoreFileSchema, raw)
        return {
          credentials: [...decoded.credentials],
          neverOrigins: [...decoded.neverOrigins],
        }
      },
      () => ({ credentials: [], neverOrigins: [] }),
      (data) => saveFile(profileId, data),
    ) ?? { credentials: [], neverOrigins: [] }
    cache.set(profileId, loaded)
    return loaded
  }

  const isEncryptionAvailable = () => {
    try {
      return storage.isEncryptionAvailable()
    } catch {
      return false
    }
  }

  const listSummaries = (profileId: string, origin?: string): BrowserSavedCredentialSummary[] => {
    const store = readStore(profileId)
    const normalizedOrigin = origin ? normalizeCredentialOrigin(origin) : undefined
    return store.credentials
      .filter((item) => !normalizedOrigin || item.origin === normalizedOrigin)
      .map(({ id, origin: itemOrigin, username, updatedAt }) => ({
        id,
        origin: itemOrigin,
        username,
        updatedAt,
      }))
  }

  const saveCredential = (
    profileId: string,
    rawOrigin: string,
    rawUsername: string,
    password: string,
  ): BrowserSavedCredentialSummary => {
    if (!isEncryptionAvailable())
      throw new Error('OS credential encryption is unavailable on this computer.')
    const origin = normalizeCredentialOrigin(rawOrigin)
    if (!origin) throw new Error('Saved passwords require HTTPS or localhost.')
    const username = rawUsername.trim()
    if (!username || !password) throw new Error('Username and password are required.')

    const cipher = storage.encryptString(password).toString('base64')
    const store = readStore(profileId)
    const now = new Date().toISOString()
    const existing = store.credentials.find(
      (item) => item.origin === origin && item.username === username,
    )
    const nextRecord: StoredCredential = existing
      ? { ...existing, passwordCipherBase64: cipher, updatedAt: now }
      : { id: randomUUID(), origin, username, passwordCipherBase64: cipher, updatedAt: now }
    const nextStore: PasswordStoreFile = {
      credentials: existing
        ? store.credentials.map((item) => (item.id === existing.id ? nextRecord : item))
        : [nextRecord, ...store.credentials].slice(0, 500),
      neverOrigins: store.neverOrigins.filter((item) => item !== origin),
    }
    cache.set(profileId, nextStore)
    saveFile(profileId, nextStore)
    return {
      id: nextRecord.id,
      origin: nextRecord.origin,
      username: nextRecord.username,
      updatedAt: nextRecord.updatedAt,
    }
  }

  const decryptCredential = (
    profileId: string,
    id: string,
  ): { origin: string; username: string; password: string } | undefined => {
    if (!isEncryptionAvailable())
      throw new Error('OS credential encryption is unavailable on this computer.')
    const store = readStore(profileId)
    const found = store.credentials.find((item) => item.id === id)
    if (!found) return undefined
    const password = storage.decryptString(Buffer.from(found.passwordCipherBase64, 'base64'))
    return { origin: found.origin, username: found.username, password }
  }

  const deleteCredential = (profileId: string, id: string): BrowserSavedCredentialSummary[] => {
    const store = readStore(profileId)
    const nextStore: PasswordStoreFile = {
      ...store,
      credentials: store.credentials.filter((item) => item.id !== id),
    }
    cache.set(profileId, nextStore)
    saveFile(profileId, nextStore)
    return listSummaries(profileId)
  }

  const queueSavePrompt = (params: {
    windowId: number
    key: string
    profileId: string
    pageUrl: string
    username: string
    password: string
  }): BrowserCredentialSavePrompt | undefined => {
    if (!isEncryptionAvailable()) return undefined
    const origin = normalizeCredentialOrigin(params.pageUrl)
    const username = params.username.trim()
    if (!origin || !username || !params.password) return undefined
    const store = readStore(params.profileId)
    if (store.neverOrigins.includes(origin)) return undefined
    const existing = store.credentials.find(
      (item) => item.origin === origin && item.username === username,
    )
    if (existing) {
      try {
        const currentPassword = storage.decryptString(
          Buffer.from(existing.passwordCipherBase64, 'base64'),
        )
        if (currentPassword === params.password) return undefined
      } catch {
        // Proceed to offer update if existing ciphertext cannot be decrypted.
      }
    }
    clearForTab(params.windowId, params.key)
    const id = randomUUID()
    const entry: PendingSavePrompt = {
      id,
      windowId: params.windowId,
      key: params.key,
      profileId: params.profileId,
      origin,
      username,
      isUpdate: !!existing,
      password: params.password,
    }
    pending.set(id, entry)
    return {
      id: entry.id,
      key: entry.key,
      profileId: entry.profileId,
      origin: entry.origin,
      username: entry.username,
      isUpdate: entry.isUpdate,
    }
  }

  const respondSavePrompt = (
    id: string,
    decision: 'save' | 'dismiss' | 'never',
  ): BrowserSavedCredentialSummary | undefined => {
    const prompt = pending.get(id)
    if (!prompt) return undefined
    pending.delete(id)
    if (decision === 'dismiss') return undefined
    if (decision === 'never') {
      const store = readStore(prompt.profileId)
      if (!store.neverOrigins.includes(prompt.origin)) {
        const nextStore: PasswordStoreFile = {
          ...store,
          neverOrigins: [...store.neverOrigins, prompt.origin],
        }
        cache.set(prompt.profileId, nextStore)
        saveFile(prompt.profileId, nextStore)
      }
      return undefined
    }
    return saveCredential(prompt.profileId, prompt.origin, prompt.username, prompt.password)
  }

  const listPrompts = (windowId: number): BrowserCredentialSavePrompt[] =>
    [...pending.values()]
      .filter((item) => item.windowId === windowId)
      .map(({ windowId: _windowId, password: _password, ...rest }) => rest)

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

  const searchSummaries = (profileId: string, query: string): BrowserSavedCredentialSummary[] => {
    const needle = query.trim().toLowerCase()
    const all = listSummaries(profileId)
    if (!needle) return all
    return all.filter(
      (entry) =>
        entry.origin.toLowerCase().includes(needle) ||
        entry.username.toLowerCase().includes(needle),
    )
  }

  /** Audit reused passwords in memory by SHA-256 fingerprint without ever returning plaintext. */
  const auditReusedPasswords = (profileId: string): ReusedPasswordGroup[] => {
    if (!isEncryptionAvailable()) return []
    const store = readStore(profileId)
    const groups = new Map<string, BrowserSavedCredentialSummary[]>()
    for (const item of store.credentials) {
      try {
        const plain = storage.decryptString(Buffer.from(item.passwordCipherBase64, 'base64'))
        const digest = createHash('sha256').update(plain, 'utf8').digest('hex').slice(0, 12)
        const summary: BrowserSavedCredentialSummary = {
          id: item.id,
          origin: item.origin,
          username: item.username,
          updatedAt: item.updatedAt,
        }
        const list = groups.get(digest) ?? []
        list.push(summary)
        groups.set(digest, list)
      } catch {
        // Ignore undecryptable records during local reuse audit.
      }
    }
    return [...groups.entries()]
      .filter(([, entries]) => entries.length >= 2)
      .map(([fingerprint, entries]) => ({ fingerprint, count: entries.length, entries }))
      .sort((a, b) => b.count - a.count)
  }

  return {
    isEncryptionAvailable,
    listSummaries,
    searchSummaries,
    auditReusedPasswords,
    saveCredential,
    decryptCredential,
    deleteCredential,
    queueSavePrompt,
    respondSavePrompt,
    listPrompts,
    clearForTab,
    clearForWindow,
  }
}
