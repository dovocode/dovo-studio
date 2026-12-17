import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { decode, browserSpellcheckConfigSchema, type BrowserSpellcheckConfig } from '@dovo/protocol'
import { readBrowserProfileStore } from './browser-profile-store.js'

export const DEFAULT_SPELLCHECK_CONFIG: BrowserSpellcheckConfig = {
  enabled: true,
  languages: ['en-US'],
}

export type SpellcheckSessionLike = {
  setSpellCheckerEnabled?: (enable: boolean) => void
  isSpellCheckerEnabled?: () => boolean
  setSpellCheckerLanguages?: (languages: string[]) => void
  getSpellCheckerLanguages?: () => string[]
  availableSpellCheckerLanguages?: string[]
  addWordToSpellCheckerDictionary?: (word: string) => boolean
}

export function buildSpellcheckContextMenuItems(params: {
  misspelledWord?: string
  dictionarySuggestions?: string[]
  live: () => boolean
  replaceMisspelling: (suggestion: string) => void
  addWord: (word: string) => void
}): Electron.MenuItemConstructorOptions[] {
  const word = params.misspelledWord?.trim()
  if (!word) return []
  const items: Electron.MenuItemConstructorOptions[] = []
  const suggestions = (params.dictionarySuggestions ?? []).slice(0, 8)
  if (suggestions.length) {
    for (const suggestion of suggestions) {
      items.push({
        label: suggestion,
        click: () => {
          if (params.live()) params.replaceMisspelling(suggestion)
        },
      })
    }
  } else {
    items.push({ label: 'No spelling suggestions', enabled: false })
  }
  items.push(
    { type: 'separator' },
    {
      label: `Add "${word.slice(0, 40)}" to dictionary`,
      click: () => {
        if (params.live()) params.addWord(word)
      },
    },
    { type: 'separator' },
  )
  return items
}

export function createBrowserSpellcheckStore(rootDir: string) {
  const cache = new Map<string, BrowserSpellcheckConfig>()
  const filePath = (profileId: string) => join(rootDir, `${profileId}.json`)

  const saveFile = (profileId: string, value: BrowserSpellcheckConfig) => {
    const target = filePath(profileId)
    mkdirSync(dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
    renameSync(tmp, target)
  }

  const get = (profileId: string): BrowserSpellcheckConfig => {
    const cached = cache.get(profileId)
    if (cached) return cached
    const loaded =
      readBrowserProfileStore(
        filePath(profileId),
        (raw) => decode(browserSpellcheckConfigSchema, raw),
        () => DEFAULT_SPELLCHECK_CONFIG,
        (value) => saveFile(profileId, value),
      ) ?? DEFAULT_SPELLCHECK_CONFIG
    cache.set(profileId, loaded)
    return loaded
  }

  const applyToSession = (session: SpellcheckSessionLike, profileId: string) => {
    const config = get(profileId)
    const available = Array.isArray(session.availableSpellCheckerLanguages)
      ? session.availableSpellCheckerLanguages
      : []
    const validLanguages = available.length
      ? config.languages.filter((lang) => available.includes(lang))
      : config.languages
    const resolvedLanguages = validLanguages.length
      ? validLanguages
      : available.includes('en-US')
        ? ['en-US']
        : available.slice(0, 1)
    try {
      session.setSpellCheckerEnabled?.(config.enabled)
      if (config.enabled && resolvedLanguages.length)
        session.setSpellCheckerLanguages?.(resolvedLanguages)
    } catch {
      // Headless or test sessions without Hunspell dictionaries may reject language updates.
    }
    return {
      enabled: config.enabled,
      languages: resolvedLanguages.length ? resolvedLanguages : config.languages,
      availableLanguages: available,
    }
  }

  const set = (
    session: SpellcheckSessionLike,
    profileId: string,
    enabled: boolean,
    languages?: string[],
  ) => {
    const prev = get(profileId)
    const next = decode(browserSpellcheckConfigSchema, {
      enabled,
      languages: languages && languages.length ? [...new Set(languages)] : prev.languages,
    })
    cache.set(profileId, next)
    saveFile(profileId, next)
    return applyToSession(session, profileId)
  }

  return { get, set, applyToSession }
}
