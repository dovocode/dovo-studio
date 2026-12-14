import type { RuntimeSnapshot } from './runtime.js'

export type RuntimeRelease = { version: string; notes: string; url: string }
export type RuntimeReleases = { stable?: RuntimeRelease; nightly?: RuntimeRelease }
export type FetchRuntimeReleasesOptions = {
  /** Require a specific published release asset name per channel when GitHub API asset lists are present. */
  requiredAssets?: Partial<Record<'stable' | 'nightly', string>>
}

type PublishedReleaseItem = {
  channel: 'stable' | 'nightly'
  release: RuntimeRelease
  assets?: readonly string[]
}

function versionParts(value: string) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-nightly\.(\d+))?$/.exec(value)
  return match
    ? match.slice(1).map((part) => (part === undefined ? Number.MAX_SAFE_INTEGER : Number(part)))
    : undefined
}
export function newerRuntimeVersion(a: string, b: string) {
  const left = versionParts(a),
    right = versionParts(b)
  if (!left || !right) return false
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return left[index] > right[index]
  }
  return false
}

function selectRuntimeReleases(
  items: readonly PublishedReleaseItem[],
  requiredAssets?: Partial<Record<'stable' | 'nightly', string>>,
): RuntimeReleases {
  const result: RuntimeReleases = {}
  for (const { channel, release, assets } of items) {
    const required = requiredAssets?.[channel]
    if (required && assets && !assets.includes(required)) continue
    if (!result[channel] || newerRuntimeVersion(release.version, result[channel].version))
      result[channel] = release
  }
  return result
}

async function fetchGitHubReleaseItems(fetcher: typeof fetch): Promise<PublishedReleaseItem[]> {
  const options: RequestInit = {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15000),
  }
  const [response, stableResponse] = await Promise.all([
    fetcher('https://api.github.com/repos/dovocode/dovo-studio/releases?per_page=100', options),
    fetcher('https://api.github.com/repos/dovocode/dovo-studio/releases/latest', options),
  ])
  if (!response.ok) throw new Error(`Release check failed (HTTP ${response.status})`)
  if (!stableResponse.ok && stableResponse.status !== 404)
    throw new Error(`Stable release check failed (HTTP ${stableResponse.status})`)
  const value: unknown = await response.json()
  if (!Array.isArray(value)) throw new Error('Unexpected release list')
  const items: PublishedReleaseItem[] = []
  for (const item of [...value, ...(stableResponse.ok ? [await stableResponse.json()] : [])]) {
    if (
      !item ||
      typeof item !== 'object' ||
      !('tag_name' in item) ||
      typeof item.tag_name !== 'string' ||
      !('html_url' in item) ||
      typeof item.html_url !== 'string'
    )
      continue
    // Offer only published releases, even if an unexpected response includes drafts.
    if ('draft' in item && item.draft !== false) continue
    if (!item.html_url.startsWith('https://github.com/dovocode/dovo-studio/releases/')) continue
    const channel = item.tag_name.includes('-nightly.') ? 'nightly' : 'stable'
    if (channel === 'stable' && 'prerelease' in item && item.prerelease !== false) continue
    const release = {
      version: item.tag_name.replace(/^v/, ''),
      notes: 'body' in item && typeof item.body === 'string' ? item.body : '',
      url: item.html_url,
    }
    if (!versionParts(release.version)) continue
    const assets =
      'assets' in item && Array.isArray(item.assets)
        ? item.assets.flatMap((asset: unknown) =>
            asset && typeof asset === 'object' && 'name' in asset && typeof asset.name === 'string'
              ? [asset.name]
              : [],
          )
        : undefined
    items.push({ channel, release, assets })
  }
  return items
}

/** Published tap definitions remain readable when the unauthenticated REST API is rate limited. */
async function publishedRuntimeReleases(): Promise<PublishedReleaseItem[]> {
  const channels = ['stable', 'nightly'] as const
  const entries = await Promise.all(
    channels.map(async (channel) => {
      const file = channel === 'nightly' ? 'dovo-studio-nightly.rb' : 'dovo-studio.rb'
      const response = await fetch(
        `https://raw.githubusercontent.com/dovocode/dovo-studio/main/Casks/${file}`,
        { cache: 'no-store', signal: AbortSignal.timeout(15000) },
      )
      if (response.status === 404) return undefined
      if (!response.ok)
        throw new Error(`Published ${channel} release check failed (HTTP ${response.status})`)
      const source = await response.text()
      const version = /^\s*version "([^"\r\n]+)"\s*$/m.exec(source)?.[1]
      if (
        !version ||
        !versionParts(version) ||
        (version.includes('-nightly.') ? 'nightly' : 'stable') !== channel
      )
        throw new Error(`Invalid published ${channel} release version`)
      const url = `https://github.com/dovocode/dovo-studio/releases/tag/v${version}`
      if (!source.includes(`/releases/download/v${version}/`))
        throw new Error(`Invalid published ${channel} release address`)
      return { channel, release: { version, notes: '', url } } as PublishedReleaseItem
    }),
  )
  const items = entries.filter((entry): entry is PublishedReleaseItem => entry !== undefined)
  if (!items.length) throw new Error('No published release metadata is available')
  return items
}
const pendingRaw = new Map<typeof fetch, Promise<PublishedReleaseItem[]>>()
const pending = new Map<typeof fetch, Promise<RuntimeReleases>>()

function loadReleaseItems(fetcher: typeof fetch): Promise<PublishedReleaseItem[]> {
  const current = pendingRaw.get(fetcher)
  if (current) return current
  const request = fetchGitHubReleaseItems(fetcher).catch(async (cause: unknown) => {
    try {
      return await publishedRuntimeReleases()
    } catch (fallback: unknown) {
      throw new AggregateError(
        [cause, fallback],
        `Could not check releases: ${fallback instanceof Error ? fallback.message : String(fallback)}`,
      )
    }
  })
  pendingRaw.set(fetcher, request)
  const clear = () => {
    if (pendingRaw.get(fetcher) === request) pendingRaw.delete(fetcher)
  }
  void request.then(clear, clear)
  return request
}

/** Discover public releases without an account, cookies or a host credential transport. */
export function fetchRuntimeReleases(
  options?: FetchRuntimeReleasesOptions,
): Promise<RuntimeReleases> {
  const fetcher = fetch
  const requiredAssets = options?.requiredAssets
  const hasFilter = Boolean(requiredAssets && (requiredAssets.stable || requiredAssets.nightly))
  if (!hasFilter) {
    const current = pending.get(fetcher)
    if (current) return current
    const request = loadReleaseItems(fetcher).then((items) => selectRuntimeReleases(items))
    pending.set(fetcher, request)
    const clear = () => {
      if (pending.get(fetcher) === request) pending.delete(fetcher)
    }
    void request.then(clear, clear)
    return request
  }
  return loadReleaseItems(fetcher).then((items) => selectRuntimeReleases(items, requiredAssets))
}

export function runtimeUpdate(
  snapshot:
    | Pick<RuntimeSnapshot, 'releaseVersion' | 'releaseDistribution' | 'desktopApp'>
    | null
    | undefined,
  releases: RuntimeReleases | undefined,
) {
  const installed = snapshot?.releaseVersion
  const channel =
    snapshot?.releaseDistribution === 'desktop' ? snapshot.desktopApp?.channel : undefined
  const latest =
    (channel ?? (installed?.includes('-nightly.') ? 'nightly' : 'stable')) === 'nightly'
      ? releases?.nightly
      : releases?.stable
  return {
    installed,
    latest,
    available:
      !!installed &&
      !!latest &&
      latest.version !== installed &&
      (newerRuntimeVersion(latest.version, installed) ||
        (!!channel && channel !== (installed.includes('-nightly.') ? 'nightly' : 'stable'))),
  }
}
