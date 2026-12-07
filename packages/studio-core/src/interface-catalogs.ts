type Catalog = Readonly<Record<string, string>>
type Loader = () => Promise<{ default: Catalog }>

// Static import paths let Vite split each language and Metro include local packs in the app.
const loaders: Readonly<Record<string, Loader | undefined>> = {
  ar: () => import('./interface-catalogs/ar.json'),
  bg: () => import('./interface-catalogs/bg.json'),
  cs: () => import('./interface-catalogs/cs.json'),
  da: () => import('./interface-catalogs/da.json'),
  de: () => import('./interface-catalogs/de.json'),
  el: () => import('./interface-catalogs/el.json'),
  es: () => import('./interface-catalogs/es.json'),
  et: () => import('./interface-catalogs/et.json'),
  fi: () => import('./interface-catalogs/fi.json'),
  fr: () => import('./interface-catalogs/fr.json'),
  hi: () => import('./interface-catalogs/hi.json'),
  hr: () => import('./interface-catalogs/hr.json'),
  hu: () => import('./interface-catalogs/hu.json'),
  it: () => import('./interface-catalogs/it.json'),
  ja: () => import('./interface-catalogs/ja.json'),
  ko: () => import('./interface-catalogs/ko.json'),
  nb: () => import('./interface-catalogs/nb.json'),
  nl: () => import('./interface-catalogs/nl.json'),
  pl: () => import('./interface-catalogs/pl.json'),
  pt: () => import('./interface-catalogs/pt.json'),
  ro: () => import('./interface-catalogs/ro.json'),
  ru: () => import('./interface-catalogs/ru.json'),
  sk: () => import('./interface-catalogs/sk.json'),
  sv: () => import('./interface-catalogs/sv.json'),
  tr: () => import('./interface-catalogs/tr.json'),
  uk: () => import('./interface-catalogs/uk.json'),
  vi: () => import('./interface-catalogs/vi.json'),
  zh: () => import('./interface-catalogs/zh.json'),
}
const loaded = new Map<string, Catalog>()
const pending = new Map<string, Promise<Catalog | undefined>>()
const baseLanguage = (language: string) => language.split('-')[0]
export const interfaceCatalog = (language: string) => loaded.get(baseLanguage(language))

/** Preload the selected locale for clients and server renders that know their locale. */
export function loadInterfaceCatalog(language: string): Promise<Catalog | undefined> {
  const base = baseLanguage(language)
  const cached = loaded.get(base)
  if (cached) return Promise.resolve(cached)
  const loading = pending.get(base)
  if (loading) return loading
  const loader = Object.hasOwn(loaders, base) ? loaders[base] : undefined
  if (!loader) return Promise.resolve(undefined)
  const task = loader()
    .then(({ default: catalog }) => {
      loaded.set(base, catalog)
      return catalog
    })
    .finally(() => pending.delete(base))
  pending.set(base, task)
  return task
}
