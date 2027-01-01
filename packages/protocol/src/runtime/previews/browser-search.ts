import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../../shared/schema.js'

export const browserSearchProviders = [
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=%s' },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  { id: 'kagi', name: 'Kagi', url: 'https://kagi.com/search?q=%s' },
] as const

export function validBrowserSearchTemplate(value: string) {
  if (!value.includes('%s') || value.trim() !== value || value.length > 4096) return false
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}
export const browserSearchTemplateSchema = Schema.String.pipe(
  Schema.check(Schema.makeFilter(validBrowserSearchTemplate)),
)
export const browserSearchEngineSchema = Schema.Union([
  mutableStruct({ engine: Schema.Literals(['google', 'duckduckgo', 'kagi']) }),
  mutableStruct({ engine: Schema.Literal('custom'), url: browserSearchTemplateSchema }),
])
export type BrowserSearchEngine = Schema.Schema.Type<typeof browserSearchEngineSchema>

export type BrowserSearchBangCategory =
  | 'search'
  | 'code'
  | 'reference'
  | 'media'
  | 'social'
  | 'shopping'
  | 'maps'
  | 'ai'

export type BrowserSearchBang = {
  /** Primary trigger without leading `!`, lowercase alphanumeric, `-`, or `_`. */
  trigger: string
  /** Optional short aliases without leading `!`. */
  aliases?: readonly string[]
  name: string
  url: string
  homeUrl?: string
  category?: BrowserSearchBangCategory
}

export const browserSearchBangTriggerPattern = /^[a-z0-9][a-z0-9_-]{0,31}$/

export function normalizeBrowserSearchBangTrigger(value: string) {
  return value.trim().replace(/^!+/, '').toLowerCase()
}

export const customBrowserSearchBangSchema = mutableStruct({
  trigger: Schema.String.pipe(Schema.check(Schema.isPattern(browserSearchBangTriggerPattern))),
  name: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(64)),
    Schema.check(Schema.isPattern(/\S/)),
  ),
  url: browserSearchTemplateSchema,
})
export type CustomBrowserSearchBang = Schema.Schema.Type<typeof customBrowserSearchBangSchema>

export const customBrowserSearchBangsSchema = mutableArray(customBrowserSearchBangSchema).pipe(
  Schema.check(Schema.isMaxLength(128)),
  Schema.check(
    Schema.makeFilter((bangs) => new Set(bangs.map((bang) => bang.trigger)).size === bangs.length),
  ),
)

/** Curated DuckDuckGo-compatible search bangs for Browser mode. */
export const browserSearchBangs: readonly BrowserSearchBang[] = [
  // Search engines
  {
    trigger: 'g',
    aliases: ['google'],
    name: 'Google',
    url: 'https://www.google.com/search?q=%s',
    homeUrl: 'https://www.google.com/',
    category: 'search',
  },
  {
    trigger: 'ddg',
    aliases: ['d'],
    name: 'DuckDuckGo',
    url: 'https://duckduckgo.com/?q=%s',
    homeUrl: 'https://duckduckgo.com/',
    category: 'search',
  },
  {
    trigger: 'k',
    aliases: ['kagi'],
    name: 'Kagi',
    url: 'https://kagi.com/search?q=%s',
    homeUrl: 'https://kagi.com/',
    category: 'search',
  },
  {
    trigger: 'b',
    aliases: ['bing'],
    name: 'Bing',
    url: 'https://www.bing.com/search?q=%s',
    homeUrl: 'https://www.bing.com/',
    category: 'search',
  },
  {
    trigger: 'br',
    aliases: ['brave'],
    name: 'Brave Search',
    url: 'https://search.brave.com/search?q=%s',
    homeUrl: 'https://search.brave.com/',
    category: 'search',
  },
  {
    trigger: 'sp',
    aliases: ['startpage'],
    name: 'Startpage',
    url: 'https://www.startpage.com/do/search?q=%s',
    homeUrl: 'https://www.startpage.com/',
    category: 'search',
  },
  {
    trigger: 'gi',
    aliases: ['gimg', 'img'],
    name: 'Google Images',
    url: 'https://www.google.com/search?tbm=isch&q=%s',
    homeUrl: 'https://images.google.com/',
    category: 'search',
  },
  {
    trigger: 'gn',
    aliases: ['gnews'],
    name: 'Google News',
    url: 'https://news.google.com/search?q=%s',
    homeUrl: 'https://news.google.com/',
    category: 'search',
  },
  {
    trigger: 'gs',
    aliases: ['scholar'],
    name: 'Google Scholar',
    url: 'https://scholar.google.com/scholar?q=%s',
    homeUrl: 'https://scholar.google.com/',
    category: 'search',
  },

  // Code & developer docs
  {
    trigger: 'gh',
    aliases: ['github'],
    name: 'GitHub',
    url: 'https://github.com/search?q=%s',
    homeUrl: 'https://github.com/',
    category: 'code',
  },
  {
    trigger: 'ghr',
    name: 'GitHub Repositories',
    url: 'https://github.com/search?type=repositories&q=%s',
    homeUrl: 'https://github.com/',
    category: 'code',
  },
  {
    trigger: 'ghc',
    name: 'GitHub Code',
    url: 'https://github.com/search?type=code&q=%s',
    homeUrl: 'https://github.com/',
    category: 'code',
  },
  {
    trigger: 'ghi',
    name: 'GitHub Issues',
    url: 'https://github.com/search?type=issues&q=%s',
    homeUrl: 'https://github.com/',
    category: 'code',
  },
  {
    trigger: 'ghp',
    name: 'GitHub Pull Requests',
    url: 'https://github.com/search?type=pullrequests&q=%s',
    homeUrl: 'https://github.com/',
    category: 'code',
  },
  {
    trigger: 'gl',
    aliases: ['gitlab'],
    name: 'GitLab',
    url: 'https://gitlab.com/search?search=%s',
    homeUrl: 'https://gitlab.com/',
    category: 'code',
  },
  {
    trigger: 'mdn',
    name: 'MDN Web Docs',
    url: 'https://developer.mozilla.org/en-US/search?q=%s',
    homeUrl: 'https://developer.mozilla.org/',
    category: 'code',
  },
  {
    trigger: 'npm',
    name: 'npm',
    url: 'https://www.npmjs.com/search?q=%s',
    homeUrl: 'https://www.npmjs.com/',
    category: 'code',
  },
  {
    trigger: 'so',
    aliases: ['stackoverflow'],
    name: 'Stack Overflow',
    url: 'https://stackoverflow.com/search?q=%s',
    homeUrl: 'https://stackoverflow.com/',
    category: 'code',
  },
  {
    trigger: 'pypi',
    name: 'PyPI',
    url: 'https://pypi.org/search/?q=%s',
    homeUrl: 'https://pypi.org/',
    category: 'code',
  },
  {
    trigger: 'crates',
    aliases: ['cargo', 'rs'],
    name: 'crates.io',
    url: 'https://crates.io/search?q=%s',
    homeUrl: 'https://crates.io/',
    category: 'code',
  },
  {
    trigger: 'docsrs',
    name: 'docs.rs',
    url: 'https://docs.rs/releases/search?query=%s',
    homeUrl: 'https://docs.rs/',
    category: 'code',
  },
  {
    trigger: 'go',
    aliases: ['pkg'],
    name: 'pkg.go.dev',
    url: 'https://pkg.go.dev/search?q=%s',
    homeUrl: 'https://pkg.go.dev/',
    category: 'code',
  },
  {
    trigger: 'ciu',
    aliases: ['caniuse'],
    name: 'Can I use',
    url: 'https://caniuse.com/?search=%s',
    homeUrl: 'https://caniuse.com/',
    category: 'code',
  },
  {
    trigger: 'devdocs',
    name: 'DevDocs',
    url: 'https://devdocs.io/#q=%s',
    homeUrl: 'https://devdocs.io/',
    category: 'code',
  },
  {
    trigger: 'dh',
    aliases: ['docker'],
    name: 'Docker Hub',
    url: 'https://hub.docker.com/search?q=%s',
    homeUrl: 'https://hub.docker.com/',
    category: 'code',
  },
  {
    trigger: 'brew',
    name: 'Homebrew Formulae',
    url: 'https://formulae.brew.sh/?search=%s',
    homeUrl: 'https://formulae.brew.sh/',
    category: 'code',
  },
  {
    trigger: 'nix',
    name: 'NixOS Packages',
    url: 'https://search.nixos.org/packages?query=%s',
    homeUrl: 'https://search.nixos.org/packages',
    category: 'code',
  },
  {
    trigger: 'arch',
    aliases: ['aw'],
    name: 'Arch Wiki',
    url: 'https://wiki.archlinux.org/index.php?search=%s',
    homeUrl: 'https://wiki.archlinux.org/',
    category: 'code',
  },
  {
    trigger: 'man',
    name: 'Linux man pages',
    url: 'https://man7.org/linux/man-pages/search.html?q=%s',
    homeUrl: 'https://man7.org/linux/man-pages/',
    category: 'code',
  },
  {
    trigger: 'rfc',
    name: 'IETF RFCs',
    url: 'https://datatracker.ietf.org/doc/search?name=%s&rfcs=on',
    homeUrl: 'https://datatracker.ietf.org/',
    category: 'code',
  },
  {
    trigger: 'hf',
    name: 'Hugging Face',
    url: 'https://huggingface.co/search/full-text?q=%s',
    homeUrl: 'https://huggingface.co/',
    category: 'code',
  },

  // Reference & utilities
  {
    trigger: 'w',
    aliases: ['wiki', 'wikipedia'],
    name: 'Wikipedia',
    url: 'https://en.wikipedia.org/w/index.php?search=%s',
    homeUrl: 'https://en.wikipedia.org/',
    category: 'reference',
  },
  {
    trigger: 'wt',
    aliases: ['wiktionary'],
    name: 'Wiktionary',
    url: 'https://en.wiktionary.org/w/index.php?search=%s',
    homeUrl: 'https://en.wiktionary.org/',
    category: 'reference',
  },
  {
    trigger: 'wa',
    aliases: ['wolfram'],
    name: 'WolframAlpha',
    url: 'https://www.wolframalpha.com/input?i=%s',
    homeUrl: 'https://www.wolframalpha.com/',
    category: 'reference',
  },
  {
    trigger: 'tr',
    aliases: ['gt', 'translate'],
    name: 'Google Translate',
    url: 'https://translate.google.com/?text=%s',
    homeUrl: 'https://translate.google.com/',
    category: 'reference',
  },
  {
    trigger: 'dl',
    aliases: ['deepl'],
    name: 'DeepL',
    url: 'https://www.deepl.com/translator#auto/en/%s',
    homeUrl: 'https://www.deepl.com/translator',
    category: 'reference',
  },
  {
    trigger: 'wb',
    aliases: ['wayback'],
    name: 'Wayback Machine',
    url: 'https://web.archive.org/web/*/%s',
    homeUrl: 'https://web.archive.org/',
    category: 'reference',
  },
  {
    trigger: 'dict',
    aliases: ['def'],
    name: 'Dictionary.com',
    url: 'https://www.dictionary.com/browse/%s',
    homeUrl: 'https://www.dictionary.com/',
    category: 'reference',
  },
  {
    trigger: 'arxiv',
    name: 'arXiv',
    url: 'https://arxiv.org/search/?query=%s&searchtype=all',
    homeUrl: 'https://arxiv.org/',
    category: 'reference',
  },

  // Media
  {
    trigger: 'yt',
    aliases: ['youtube'],
    name: 'YouTube',
    url: 'https://www.youtube.com/results?search_query=%s',
    homeUrl: 'https://www.youtube.com/',
    category: 'media',
  },
  {
    trigger: 'imdb',
    name: 'IMDb',
    url: 'https://www.imdb.com/find/?q=%s',
    homeUrl: 'https://www.imdb.com/',
    category: 'media',
  },
  {
    trigger: 'spfy',
    aliases: ['spotify'],
    name: 'Spotify',
    url: 'https://open.spotify.com/search/%s',
    homeUrl: 'https://open.spotify.com/',
    category: 'media',
  },
  {
    trigger: 'twt',
    aliases: ['twitch'],
    name: 'Twitch',
    url: 'https://www.twitch.tv/search?term=%s',
    homeUrl: 'https://www.twitch.tv/',
    category: 'media',
  },

  // Maps
  {
    trigger: 'm',
    aliases: ['gm', 'gmaps', 'maps'],
    name: 'Google Maps',
    url: 'https://www.google.com/maps/search/?api=1&query=%s',
    homeUrl: 'https://www.google.com/maps/',
    category: 'maps',
  },
  {
    trigger: 'osm',
    name: 'OpenStreetMap',
    url: 'https://www.openstreetmap.org/search?query=%s',
    homeUrl: 'https://www.openstreetmap.org/',
    category: 'maps',
  },

  // Social & community
  {
    trigger: 'r',
    aliases: ['reddit'],
    name: 'Reddit',
    url: 'https://www.reddit.com/search/?q=%s',
    homeUrl: 'https://www.reddit.com/',
    category: 'social',
  },
  {
    trigger: 'hn',
    name: 'Hacker News',
    url: 'https://hn.algolia.com/?q=%s',
    homeUrl: 'https://news.ycombinator.com/',
    category: 'social',
  },
  {
    trigger: 'x',
    aliases: ['tw', 'twitter'],
    name: 'X',
    url: 'https://x.com/search?q=%s',
    homeUrl: 'https://x.com/',
    category: 'social',
  },
  {
    trigger: 'bsky',
    name: 'Bluesky',
    url: 'https://bsky.app/search?q=%s',
    homeUrl: 'https://bsky.app/',
    category: 'social',
  },
  {
    trigger: 'li',
    aliases: ['linkedin'],
    name: 'LinkedIn',
    url: 'https://www.linkedin.com/search/results/all/?keywords=%s',
    homeUrl: 'https://www.linkedin.com/',
    category: 'social',
  },

  // AI
  {
    trigger: 'ppx',
    aliases: ['pplx', 'perplexity'],
    name: 'Perplexity',
    url: 'https://www.perplexity.ai/search?q=%s',
    homeUrl: 'https://www.perplexity.ai/',
    category: 'ai',
  },
  {
    trigger: 'chatgpt',
    aliases: ['gpt'],
    name: 'ChatGPT',
    url: 'https://chatgpt.com/?q=%s',
    homeUrl: 'https://chatgpt.com/',
    category: 'ai',
  },
  {
    trigger: 'claude',
    name: 'Claude',
    url: 'https://claude.ai/new?q=%s',
    homeUrl: 'https://claude.ai/',
    category: 'ai',
  },

  // Shopping
  {
    trigger: 'a',
    aliases: ['amz', 'amazon'],
    name: 'Amazon',
    url: 'https://www.amazon.com/s?k=%s',
    homeUrl: 'https://www.amazon.com/',
    category: 'shopping',
  },
  {
    trigger: 'ebay',
    name: 'eBay',
    url: 'https://www.ebay.com/sch/i.html?_nkw=%s',
    homeUrl: 'https://www.ebay.com/',
    category: 'shopping',
  },
] as const

const featuredBangTriggers = [
  'g',
  'ddg',
  'gh',
  'mdn',
  'npm',
  'so',
  'w',
  'yt',
  'r',
  'hn',
  'm',
  'tr',
] as const

const builtInBangIndex = (() => {
  const map = new Map<string, BrowserSearchBang>()
  for (const bang of browserSearchBangs) {
    map.set(bang.trigger, bang)
    for (const alias of bang.aliases ?? []) map.set(alias, bang)
  }
  return map
})()

export type BrowserSearchBangMatch = {
  bang: BrowserSearchBang
  /** Trigger typed by the user (without `!`, lowercased). */
  trigger: string
  /** Remaining search text with the bang token removed. Empty when opening the site's home page. */
  query: string
  /** Resolved HTTP or HTTPS target URL. */
  url: string
  custom: boolean
}

export type BrowserSearchBangSuggestion = {
  bang: BrowserSearchBang
  custom: boolean
}

export function browserSearchBangHomeUrl(bang: Pick<BrowserSearchBang, 'url' | 'homeUrl'>) {
  const candidate = bang.homeUrl ?? `${new URL(bang.url).origin}/`
  const parsed = new URL(candidate)
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password)
    throw new Error('Use an HTTP or HTTPS search URL containing %s, without credentials.')
  if (parsed.href.length > 4096)
    throw new Error('Browser addresses must be at most 4096 characters.')
  return parsed.href
}

function validCustomBangs(customBangs?: readonly CustomBrowserSearchBang[]) {
  if (!customBangs?.length) return [] as CustomBrowserSearchBang[]
  const seen = new Set<string>()
  const result: CustomBrowserSearchBang[] = []
  for (const raw of customBangs) {
    const trigger = normalizeBrowserSearchBangTrigger(raw.trigger)
    const name = raw.name.trim()
    if (
      !browserSearchBangTriggerPattern.test(trigger) ||
      !name ||
      !validBrowserSearchTemplate(raw.url) ||
      seen.has(trigger)
    )
      continue
    seen.add(trigger)
    result.push({ trigger, name, url: raw.url })
  }
  return result
}

const BANG_TOKEN_RE = /(?:^|\s)!([a-z0-9][a-z0-9_-]{0,31})(?=\s|$)/gi

/**
 * Parse a DuckDuckGo-style bang token anywhere in search text (start, middle, or end).
 * Custom bangs override built-in triggers and aliases of the same name.
 * Returns `undefined` when no registered bang matches.
 */
export function parseBrowserSearchBang(
  input: string,
  customBangs?: readonly CustomBrowserSearchBang[],
): BrowserSearchBangMatch | undefined {
  const value = input.trim()
  if (!value || value.length > 4096 || !value.includes('!')) return undefined

  const customList = validCustomBangs(customBangs)
  const customMap = customList.length
    ? new Map(customList.map((bang) => [bang.trigger, bang] as const))
    : undefined

  BANG_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = BANG_TOKEN_RE.exec(value)) !== null) {
    const trigger = match[1]!.toLowerCase()
    const customBang = customMap?.get(trigger)
    const bang: BrowserSearchBang | undefined = customBang ?? builtInBangIndex.get(trigger)
    if (!bang) continue

    const tokenStart = match.index + (match[0].startsWith('!') ? 0 : 1)
    const tokenEnd = match.index + match[0].length
    const before = value.slice(0, tokenStart).trimEnd()
    const after = value.slice(tokenEnd).trimStart()
    const query = before && after ? `${before} ${after}` : before || after
    const url = query
      ? browserSearchUrl(query, { engine: 'custom', url: bang.url })
      : browserSearchBangHomeUrl(bang)

    return {
      bang,
      trigger,
      query,
      url,
      custom: Boolean(customBang),
    }
  }
  return undefined
}

/** Suggest built-in and custom search bangs for a leading `!` prefix in the address bar. */
export function matchBrowserSearchBangs(
  rawPrefix: string,
  customBangs?: readonly CustomBrowserSearchBang[],
  limit = 8,
): BrowserSearchBangSuggestion[] {
  if (limit <= 0) return []
  const prefix = normalizeBrowserSearchBangTrigger(rawPrefix)
  const customList = validCustomBangs(customBangs)
  const customTriggers = new Set(customList.map((bang) => bang.trigger))

  const all: BrowserSearchBangSuggestion[] = [
    ...customList.map((bang) => ({ bang, custom: true })),
    ...browserSearchBangs
      .filter((bang) => !customTriggers.has(bang.trigger))
      .map((bang) => {
        const aliases = bang.aliases?.filter((alias) => !customTriggers.has(alias))
        return {
          bang: aliases ? { ...bang, aliases } : bang,
          custom: false,
        }
      }),
  ]

  if (!prefix) {
    const featured = new Map<string, number>(
      featuredBangTriggers.map((trigger, index) => [trigger, index]),
    )
    return all
      .slice()
      .sort((a, b) => {
        if (a.custom !== b.custom) return a.custom ? -1 : 1
        if (a.custom && b.custom) return 0
        const aRank = featured.get(a.bang.trigger) ?? Number.MAX_SAFE_INTEGER
        const bRank = featured.get(b.bang.trigger) ?? Number.MAX_SAFE_INTEGER
        if (aRank !== bRank) return aRank - bRank
        return a.bang.trigger.localeCompare(b.bang.trigger)
      })
      .slice(0, limit)
  }

  const scored: { item: BrowserSearchBangSuggestion; tier: number; length: number }[] = []
  for (const item of all) {
    const { trigger, aliases = [], name } = item.bang
    const lowerName = name.toLowerCase()
    let tier = -1
    if (trigger === prefix) tier = 0
    else if (aliases.includes(prefix)) tier = 1
    else if (trigger.startsWith(prefix)) tier = 2
    else if (aliases.some((alias) => alias.startsWith(prefix))) tier = 3
    else if (lowerName.split(/[\s.-]+/).some((word) => word.startsWith(prefix))) tier = 4
    else if (lowerName.includes(prefix)) tier = 5

    if (tier >= 0) scored.push({ item, tier, length: trigger.length })
  }

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier
    if (a.item.custom !== b.item.custom) return a.item.custom ? -1 : 1
    if (a.length !== b.length) return a.length - b.length
    return a.item.bang.trigger.localeCompare(b.item.bang.trigger)
  })
  return scored.slice(0, limit).map((entry) => entry.item)
}

/** Only search terms are substituted; explicit addresses never pass through this function. */
export function browserSearchUrl(input: string, search?: BrowserSearchEngine) {
  const template =
    search?.engine === 'custom'
      ? search.url
      : browserSearchProviders.find((provider) => provider.id === (search?.engine ?? 'google'))!.url
  if (!validBrowserSearchTemplate(template))
    throw new Error('Use an HTTP or HTTPS search URL containing %s, without credentials.')
  const url = new URL(template.replaceAll('%s', encodeURIComponent(input))).href
  if (url.length > 4096) throw new Error('Browser addresses must be at most 4096 characters.')
  return url
}
