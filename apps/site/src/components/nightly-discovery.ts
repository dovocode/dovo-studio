import { repository } from './site-links'

export type Nightly = { name: string; url: string; publishedAt: string; hasWindows: boolean }
export type NightlySelection = { latest: Nightly; windows: Nightly | null }
export type NightlyStatus = 'idle' | 'loading' | 'ready' | 'unavailable'
export type NightlyState = { nightly: NightlySelection | null; status: NightlyStatus }

export const NIGHTLY_RELEASES_API =
  'https://api.github.com/repos/dovocode/dovo-studio/releases?per_page=100'
export const NIGHTLY_FETCH_TIMEOUT_MS = 8_000

function releaseHasWindowsAsset(item: object): boolean {
  if (!('assets' in item) || !Array.isArray(item.assets)) return true
  return item.assets.some(
    (asset: unknown) =>
      asset &&
      typeof asset === 'object' &&
      'name' in asset &&
      typeof asset.name === 'string' &&
      (/^Dovo-Studio(?:-Nightly)?-.*-windows-x64\.exe$/.test(asset.name) ||
        asset.name === 'nightly.yml'),
  )
}

export function newestNightly(value: unknown): NightlySelection | null {
  if (!Array.isArray(value)) throw new Error('Invalid release response')
  const entries: readonly unknown[] = value
  const candidates: Nightly[] = []
  for (const item of entries) {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('draft' in item) ||
      item.draft !== false ||
      !('prerelease' in item) ||
      item.prerelease !== true ||
      !('tag_name' in item) ||
      typeof item.tag_name !== 'string' ||
      !/^v\d+\.\d+\.\d+-nightly\.\d+$/.test(item.tag_name) ||
      !('html_url' in item) ||
      typeof item.html_url !== 'string' ||
      item.html_url !== `${repository}/releases/tag/${item.tag_name}` ||
      !('published_at' in item) ||
      typeof item.published_at !== 'string' ||
      !Number.isFinite(Date.parse(item.published_at))
    )
      continue
    candidates.push({
      name: item.tag_name.slice(1),
      url: item.html_url,
      publishedAt: item.published_at,
      hasWindows: releaseHasWindowsAsset(item),
    })
  }
  candidates.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  const latest = candidates[0]
  if (!latest) return null
  return {
    latest,
    windows: candidates.find((candidate) => candidate.hasWindows) ?? null,
  }
}

export async function discoverLatestNightly(options?: {
  signal?: AbortSignal
  timeoutMs?: number
  fetchImpl?: typeof fetch
}): Promise<NightlySelection | null> {
  const timeoutMs =
    typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : NIGHTLY_FETCH_TIMEOUT_MS
  const fetchImpl = options?.fetchImpl ?? fetch
  const controller = new AbortController()
  let timedOut = false
  const onParentAbort = () => controller.abort(options?.signal?.reason)
  if (options?.signal) {
    if (options.signal.aborted) {
      controller.abort(options.signal.reason)
      throw new DOMException('Aborted', 'AbortError')
    }
    options.signal.addEventListener('abort', onParentAbort, { once: true })
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
      reject(new Error(`Release lookup timed out after ${timeoutMs}ms`))
    }, timeoutMs)
  })
  const requestPromise = (async () => {
    const response = await fetchImpl(NIGHTLY_RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Release lookup failed (${response.status})`)
    const body: unknown = await response.json()
    return newestNightly(body)
  })()
  // Prevent an unhandled rejection if the fetch rejects after timeout wins Promise.race.
  requestPromise.catch(() => {})
  try {
    return await Promise.race([requestPromise, timeoutPromise])
  } catch (error) {
    if (timedOut) throw new Error(`Release lookup timed out after ${timeoutMs}ms`)
    throw error
  } finally {
    if (timer) clearTimeout(timer)
    options?.signal?.removeEventListener('abort', onParentAbort)
  }
}

export function createNightlyDiscovery(options: {
  onChange: (state: NightlyState) => void
  discover?: typeof discoverLatestNightly
  timeoutMs?: number
  fetchImpl?: typeof fetch
}) {
  const discover = options.discover ?? discoverLatestNightly
  let state: NightlyState = { nightly: null, status: 'idle' }
  let activeController: AbortController | null = null
  let activeToken = 0

  const publish = (next: NightlyState) => {
    state = next
    options.onChange(state)
  }

  const cancelInFlight = () => {
    if (!activeController) return
    activeToken++
    activeController.abort()
    activeController = null
  }

  return {
    getState: () => state,
    setChannel(channel: 'stable' | 'nightly') {
      if (channel !== 'nightly') {
        cancelInFlight()
        if (state.status === 'loading') publish({ ...state, status: 'idle' })
        return
      }
      if (state.status === 'ready' || activeController) return
      const controller = new AbortController()
      const token = ++activeToken
      activeController = controller
      publish({ ...state, status: 'loading' })
      void discover({
        signal: controller.signal,
        timeoutMs: options.timeoutMs,
        fetchImpl: options.fetchImpl,
      })
        .then((latest) => {
          if (token !== activeToken) return
          activeController = null
          publish({ nightly: latest, status: latest ? 'ready' : 'unavailable' })
        })
        .catch(() => {
          if (token !== activeToken) return
          activeController = null
          publish({ ...state, status: 'unavailable' })
        })
    },
    dispose() {
      cancelInFlight()
    },
  }
}
