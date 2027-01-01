import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  interfaceCatalog,
  loadInterfaceCatalog,
  primeInterfaceCatalog,
  registerInterfaceCatalogLoader,
} from './interface-catalogs.native'

describe('interface-catalogs.native', () => {
  it('does not statically import any non-English locale JSON catalogs in Metro', () => {
    const source = readFileSync(
      fileURLToPath(new URL('./interface-catalogs.native.ts', import.meta.url)),
      'utf8',
    )
    expect(source).not.toMatch(/\.json/)
  })

  it('keeps English inline and loads non-English catalogs lazily with caching', async () => {
    expect(await loadInterfaceCatalog('en')).toBeUndefined()
    expect(await loadInterfaceCatalog('en-US')).toBeUndefined()

    const loader = vi.fn(async (lang: string) =>
      lang === 'nl' ? { Settings: 'Instellingen' } : undefined,
    )
    registerInterfaceCatalogLoader(loader)
    try {
      const first = await loadInterfaceCatalog('nl-NL')
      const second = await loadInterfaceCatalog('nl')
      expect(first).toEqual({ Settings: 'Instellingen' })
      expect(second).toEqual({ Settings: 'Instellingen' })
      expect(interfaceCatalog('nl-BE')).toEqual({ Settings: 'Instellingen' })
      expect(loader).toHaveBeenCalledTimes(1)

      primeInterfaceCatalog('de-DE', { Settings: 'Einstellungen' })
      expect(interfaceCatalog('de')).toEqual({ Settings: 'Einstellungen' })
    } finally {
      registerInterfaceCatalogLoader(undefined)
    }
  })
})
