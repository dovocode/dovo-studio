type Catalog = Readonly<Record<string, string>>
export type NativeCatalogLoader = (baseLanguage: string) => Promise<Catalog | undefined>

const loaded = new Map<string, Catalog>()
const pending = new Map<string, Promise<Catalog | undefined>>()
let customLoader: NativeCatalogLoader | undefined

const baseLanguage = (language: string) => language.split('-')[0] ?? 'en'

/** Register an on-demand catalog loader (e.g. AsyncStorage cache + runtime fetch) on React Native
 * so Metro never eagerly bundles all 28 non-English locale JSON packs (~12.1 MB) into the app. */
export function registerInterfaceCatalogLoader(loader: NativeCatalogLoader | undefined) {
  customLoader = loader
}

/** Seed an already-fetched or cached locale catalog directly into memory. */
export function primeInterfaceCatalog(language: string, catalog: Catalog) {
  loaded.set(baseLanguage(language), catalog)
}

export const interfaceCatalog = (language: string) => loaded.get(baseLanguage(language))

/** Load non-English interface catalogs lazily on demand; English stays inline with zero bundle cost. */
export function loadInterfaceCatalog(language: string): Promise<Catalog | undefined> {
  const base = baseLanguage(language)
  if (!base || base === 'en') return Promise.resolve(undefined)
  const cached = loaded.get(base)
  if (cached) return Promise.resolve(cached)
  const inflight = pending.get(base)
  if (inflight) return inflight
  const loader = customLoader
  if (!loader) return Promise.resolve(undefined)
  const task = loader(base)
    .then((catalog) => {
      if (catalog) loaded.set(base, catalog)
      return catalog
    })
    .catch(() => undefined)
    .finally(() => pending.delete(base))
  pending.set(base, task)
  return task
}
