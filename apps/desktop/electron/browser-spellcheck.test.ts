import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  buildSpellcheckContextMenuItems,
  createBrowserSpellcheckStore,
} from './browser-spellcheck.js'

const temps: string[] = []
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

describe('browser-spellcheck', () => {
  it('builds dictionary suggestion and Add to dictionary menu items for misspelled words', () => {
    const replaceMisspelling = vi.fn<(suggestion: string) => void>()
    const addWord = vi.fn<(word: string) => void>()
    const items = buildSpellcheckContextMenuItems({
      misspelledWord: 'helo',
      dictionarySuggestions: ['hello', 'help'],
      live: () => true,
      replaceMisspelling,
      addWord,
    })
    expect(items.map((item) => item.label ?? item.type)).toEqual([
      'hello',
      'help',
      'separator',
      'Add "helo" to dictionary',
      'separator',
    ])
    items[0]?.click?.({} as never, undefined, {} as never)
    expect(replaceMisspelling).toHaveBeenCalledWith('hello')
    items[3]?.click?.({} as never, undefined, {} as never)
    expect(addWord).toHaveBeenCalledWith('helo')
  })

  it('persists per-profile spellcheck toggle and languages and applies them to session', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-spell-'))
    temps.push(dir)
    const store = createBrowserSpellcheckStore(dir)
    const session = {
      availableSpellCheckerLanguages: ['en-US', 'nl-NL', 'de-DE'],
      setSpellCheckerEnabled: vi.fn<(enable: boolean) => void>(),
      setSpellCheckerLanguages: vi.fn<(languages: string[]) => void>(),
    }
    const result = store.set(session, 'default', true, ['nl-NL', 'en-US'])
    expect(result.enabled).toBe(true)
    expect(result.languages).toEqual(['nl-NL', 'en-US'])
    expect(session.setSpellCheckerEnabled).toHaveBeenCalledWith(true)
    expect(session.setSpellCheckerLanguages).toHaveBeenCalledWith(['nl-NL', 'en-US'])

    const reloaded = createBrowserSpellcheckStore(dir)
    expect(reloaded.get('default')).toEqual({ enabled: true, languages: ['nl-NL', 'en-US'] })
  })
})
