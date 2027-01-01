import type { WorkbenchLocation } from '@dovo/studio-shell'

export type PullLocation = Extract<WorkbenchLocation, { kind: 'pull' }>

function validatedPull(location: unknown): PullLocation | undefined {
  if (
    !location ||
    typeof location !== 'object' ||
    !('kind' in location) ||
    location.kind !== 'pull' ||
    !('ownerScope' in location) ||
    typeof location.ownerScope !== 'string' ||
    !/^[a-f\d]{64}$/.test(location.ownerScope) ||
    !('pullTarget' in location)
  )
    return
  const target = location.pullTarget
  if (!target || typeof target !== 'object' || !('runtimeId' in target) || !('number' in target))
    return
  const { runtimeId, number, repositoryId, connectionId, url, tab, artifactNumber, fragment } =
    target as Record<string, unknown>
  const text = (value: unknown, limit: number): value is string =>
    typeof value === 'string' && value.length <= limit
  if (
    !text(runtimeId, 200) ||
    !runtimeId ||
    typeof number !== 'number' ||
    !Number.isSafeInteger(number) ||
    number < 1 ||
    (repositoryId !== undefined && !text(repositoryId, 200)) ||
    (connectionId !== undefined && !text(connectionId, 200)) ||
    (url !== undefined && (!text(url, 4000) || !/^https?:\/\//i.test(url))) ||
    (fragment !== undefined && !text(fragment, 4000)) ||
    (artifactNumber !== undefined &&
      (typeof artifactNumber !== 'number' ||
        !Number.isSafeInteger(artifactNumber) ||
        artifactNumber < 1)) ||
    (tab !== undefined &&
      tab !== 'overview' &&
      tab !== 'changes' &&
      tab !== 'checks' &&
      tab !== 'artifacts')
  )
    return
  return {
    kind: 'pull',
    ownerScope: location.ownerScope,
    pullTarget: {
      runtimeId,
      number,
      repositoryId,
      connectionId,
      url,
      tab,
      artifactNumber,
      fragment,
    },
  }
}

// Keep pairing scopes, computer IDs and forge URLs out of addresses and server logs.
const linkPrefix = 'dovo.web.pull-link.v1.'
const maxLinks = 50

function readLink(id: string | null) {
  if (!id || !/^[a-f0-9]{32}$/.test(id)) return
  try {
    const record: unknown = JSON.parse(localStorage.getItem(linkPrefix + id) ?? 'null')
    if (
      !record ||
      typeof record !== 'object' ||
      !('location' in record) ||
      !('opened' in record) ||
      typeof record.opened !== 'number'
    )
      return
    const location = validatedPull(record.location)
    if (location) return { id, location, opened: record.opened }
  } catch {
    return
  }
}

function remember(location: PullLocation) {
  try {
    const { url } = location.pullTarget
    if (url) {
      const { username, password, search } = new URL(url)
      if (username || password || search) return
    }
    const links = Object.keys(localStorage)
      .filter((key) => key.startsWith(linkPrefix))
      .map((key) => readLink(key.slice(linkPrefix.length)))
      .filter((link) => link !== undefined)
      .sort((a, b) => b.opened - a.opened)
    const key = JSON.stringify(location)
    const previous = links.find((link) => JSON.stringify(link.location) === key)
    if (previous && previous === links[0]) return previous.id
    const id =
      previous?.id ??
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
    // Each link has its own key so concurrent tabs cannot overwrite one another's list.
    localStorage.setItem(linkPrefix + id, JSON.stringify({ location, opened: Date.now() }))
    for (const expired of links.filter((link) => link.id !== id).slice(maxLinks - 1)) {
      localStorage.removeItem(linkPrefix + expired.id)
    }
    return id
  } catch {
    // History and reload still work if storage is unavailable.
    return
  }
}

export function pullHash(location: PullLocation) {
  const valid = validatedPull(location)
  if (!valid) return ''
  const { number, tab, artifactNumber } = valid.pullTarget
  const hash = new URLSearchParams({ pull: String(number) })
  if (tab) hash.set('tab', tab)
  if (artifactNumber) hash.set('artifact', String(artifactNumber))
  const id = remember({
    ...valid,
    pullTarget: { ...valid.pullTarget, tab: undefined, artifactNumber: undefined },
  })
  if (id) hash.set('view', id)
  return hash.toString()
}

export function pullLocation(state: unknown, hash = ''): PullLocation | undefined {
  const fromHistory = state && typeof state === 'object' && 'dovoPull' in state
  const saved = fromHistory ? validatedPull(state.dovoPull) : undefined
  if (!hash.startsWith('pull=')) return saved
  const params = new URLSearchParams(hash)
  const id = params.get('view')
  const location = fromHistory ? saved : readLink(id)?.location
  if (!location || String(location.pullTarget.number) !== params.get('pull')) return
  const artifact = params.get('artifact')
  if (artifact !== null && !/^[1-9]\d*$/.test(artifact)) return
  return validatedPull({
    ...location,
    pullTarget: {
      ...location.pullTarget,
      tab: params.get('tab') ?? undefined,
      artifactNumber: artifact === null ? undefined : Number(artifact),
    },
  })
}
