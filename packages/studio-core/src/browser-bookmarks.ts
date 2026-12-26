import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  browserGroupVault,
  browserBookmarkVault,
  resumeBrowserBookmarkVault,
  browserTransferInfo,
  browserTransferResult,
  browserWebLink,
  type browserTransferRequest,
  type BookmarkReplica,
  type BrowserLink,
} from '@dovo/protocol'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

export type BookmarkConflict = { url: string; local?: BrowserLink; remote?: BrowserLink }
export type BookmarkResolution = { conflict: BookmarkConflict; keep: 'local' | 'remote' }

export function index(links: readonly BrowserLink[]) {
  const byUrl = new Map<string, BrowserLink>()
  for (const item of links) {
    const value = browserWebLink(item)
    if (!value || byUrl.has(value.url))
      throw new Error('Resolve invalid or duplicate addresses before syncing.')
    byUrl.set(value.url, value)
  }
  return byUrl
}
export function same(a?: BrowserLink, b?: BrowserLink) {
  return a?.url === b?.url && a?.title === b?.title && a?.folder === b?.folder
}

export function sameBookmarks(left: BrowserLink[], right: BrowserLink[]) {
  if (left.length !== right.length) return false
  const byUrl = index(left)
  return [...index(right)].every(([url, link]) => same(byUrl.get(url), link))
}

export function mergeReplica(
  base: BookmarkReplica | undefined,
  local: BrowserLink[],
  remote: BookmarkReplica,
  choices: BookmarkResolution[] = [],
) {
  const before = index(base?.links ?? [])
  const here = index(local)
  const there = index(remote.links)
  const removed = index(remote.removed)
  const links: BrowserLink[] = []
  const conflicts: BookmarkConflict[] = []
  const urls = new Set([...there.keys(), ...here.keys(), ...before.keys()])
  for (const url of urls) {
    const left = here.get(url)
    const right = there.get(url)
    const original = before.get(url)
    if (right && removed.has(url))
      throw new Error('The saved copy contains contradictory bookmarks.')
    let keep: BrowserLink | undefined
    if (same(left, right)) keep = left
    else if (same(left, original)) keep = right
    else if (same(right, original) && (base || !removed.has(url))) keep = left
    else {
      const conflict = { url, local: left, remote: right }
      const answer = choices.find(
        ({ conflict: c }) => c.url === url && same(c.local, left) && same(c.remote, right),
      )
      if (!answer) {
        conflicts.push(conflict)
        continue
      }
      keep = answer.keep === 'local' ? left : right
    }
    if (keep) {
      links.push(keep)
      removed.delete(url)
    } else if (!removed.has(url) && (right || original)) removed.set(url, (right ?? original)!)
  }
  return { conflicts, replica: { links, removed: [...removed.values()].slice(-2000) } }
}

type Sync = {
  scope: string
  runtimeId: string
  observed?: boolean
  key: Awaited<ReturnType<typeof browserBookmarkVault>>
  base?: BookmarkReplica
  version?: string
  choices: BookmarkResolution[]
}

export type BookmarkKeyStore = {
  read: (id: string) => Promise<string | null>
  write: (id: string, value: string | null) => Promise<void>
}
export type BookmarkSource = {
  groups?: boolean
  scope: string
  runtimeId?: string
  connected: boolean
  ready: boolean
  active?: boolean
  intervalMs?: number
  store?: BookmarkKeyStore
  check: (
    vault: string,
    schema: typeof browserTransferInfo,
  ) => Promise<typeof browserTransferInfo.Type>
  exchange: (
    body: typeof browserTransferRequest.Type,
    schema: typeof browserTransferResult,
  ) => Promise<typeof browserTransferResult.Type>
  read: () => BrowserLink[]
  validate: (local: BrowserLink[], links: BrowserLink[]) => void
  apply: (local: BrowserLink[], links: BrowserLink[], valid: () => boolean) => Promise<void>
}
export function useBrowserBookmarks({
  groups,
  scope,
  runtimeId,
  connected,
  ready,
  active = true,
  intervalMs = 15000,
  check,
  exchange,
  read,
  validate,
  apply,
  store,
}: BookmarkSource) {
  const [session, setSession] = useState<Sync>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflicts, setConflicts] = useState<BookmarkConflict[]>([])
  const [removed, setRemoved] = useState<BrowserLink[]>([])
  const live = useRef<object>({})
  const pending = useRef(false)
  const reset = () => {
    live.current = {}
    pending.current = false
    setSession(undefined)
    setBusy(false)
    setConflicts([])
    setRemoved([])
    setStatus('')
  }
  useLayoutEffect(() => {
    reset()
    setForgotFailed(false)
  }, [scope])
  useLayoutEffect(() => {
    // Cancel late replies on disconnect, but retain the key for this paired computer.
    if (connected && ready && session && session.runtimeId !== runtimeId) reset()
    pending.current = false
    setBusy(false)
    return () => {
      live.current = {}
    }
  }, [connected, runtimeId, ready, scope])

  const run = async (operation: (valid: () => boolean) => Promise<void>) => {
    if (pending.current || !runtimeId || !connected) return
    const generation = live.current
    const valid = () => live.current === generation
    pending.current = true
    setBusy(true)
    try {
      await operation(valid)
    } catch (cause) {
      if (valid())
        setStatus(cause instanceof Error ? cause.message : 'Sync interrupted. Try again.')
    } finally {
      if (valid()) {
        pending.current = false
        setBusy(false)
      }
    }
  }
  const synchronize = (sync: Sync) =>
    run(async (valid) => {
      if (sync.runtimeId !== runtimeId || sync.scope !== scope) return
      const { key, base, version } = sync
      const vault = key.vault
      const info = await check(vault, browserTransferInfo)
      if (!valid()) return
      if (!info && sync.observed) {
        reset()
        void forget()
        setStatus('The encrypted copy was removed or expired. Sync stopped. Local data was kept.')
        return
      }
      if (info) sync.observed = true
      const matches = info && version === info.version && base
      const saved =
        info && !matches
          ? await exchange({ action: 'read', vault }, browserTransferResult)
          : undefined
      if (!valid()) return
      if (info && !matches && !saved) throw new Error('The saved copy changed. Check again.')
      const remote = matches || (saved ? key.open(saved) : { links: [], removed: [] })
      const local = read()
      const { replica, conflicts } = mergeReplica(base, local, remote, sync.choices)
      if (conflicts.length) {
        setConflicts(conflicts)
        setStatus('Sync paused. Choose how to resolve the conflicting links.')
        return
      }
      const changed = !sameBookmarks(local, replica.links)
      if (changed) validate(local, replica.links)
      let revision = saved?.version ?? info?.version
      if (
        !revision ||
        JSON.stringify(remote) !== JSON.stringify(replica) ||
        (info && info.expires - Date.now() < 86400000)
      ) {
        const copy = await exchange(
          { action: 'save', vault, previous: revision ?? null, box: key.seal(replica) },
          browserTransferResult,
        )
        if (!valid()) return
        if (!copy) throw new Error('The sync copy could not be saved.')
        revision = copy.version
        sync.observed = true
        // Only local entries were common to both copies if the pending local write loses its race.
        sync.base = { links: local, removed: [] }
        sync.version = undefined
      }
      if (changed) {
        await apply(local, replica.links, valid)
        if (!valid()) return
      }
      sync.base = replica
      sync.version = revision
      sync.choices = []
      setRemoved(replica.removed)
      setConflicts([])
      setStatus(
        (groups ? 'Groups synced · ' : 'Bookmarks synced · ') + new Date().toLocaleTimeString(),
      )
    })
  const tick = useRef(synchronize)
  tick.current = synchronize
  useEffect(() => {
    if (!active || !session || !connected || !runtimeId || conflicts.length) return
    void tick.current(session)
    const timer = setInterval(() => void tick.current(session), Math.max(5000, intervalMs))
    return () => clearInterval(timer)
  }, [active, intervalMs, session, connected, runtimeId, conflicts.length])

  const keyOwner = runtimeId ?? session?.runtimeId
  const identity =
    keyOwner &&
    'dovo.bookmarks.' + bytesToHex(sha256(utf8ToBytes(JSON.stringify([scope, keyOwner]))))
  const [forgotFailed, setForgotFailed] = useState(false)
  const stopped = useRef<string | undefined>(undefined)
  const writes = useRef(Promise.resolve())
  const save = (value: string | null) => {
    if (!store || !identity) return Promise.resolve()
    const result = writes.current.then(() => store.write(identity, value))
    writes.current = result.catch(() => undefined)
    return result
  }
  async function forget() {
    stopped.current = identity
    const generation = live.current
    try {
      await save(null)
      if (generation === live.current) setForgotFailed(false)
    } catch {
      if (generation === live.current) {
        setForgotFailed(true)
        setStatus('Could not forget the saved key. Unlock device storage and try again.')
      }
    }
  }
  useEffect(() => {
    if (
      !store ||
      !identity ||
      !connected ||
      !runtimeId ||
      session ||
      forgotFailed ||
      stopped.current === identity
    )
      return
    const generation = live.current
    let cancelled = false
    void writes.current
      .then(() => store.read(identity))
      .then((saved) => {
        if (cancelled || generation !== live.current || pending.current || !saved) return
        const key = resumeBrowserBookmarkVault(saved, runtimeId)
        setForgotFailed(false)
        setSession({ key, scope, runtimeId, choices: [], observed: true })
      })
      .catch(() => {
        if (!cancelled && generation === live.current)
          setStatus('Could not read the saved sync key.')
      })
    return () => {
      cancelled = true
    }
  }, [identity, connected, store, !!session, forgotFailed])
  function start(password: string, remember: boolean) {
    if (!runtimeId) return
    void run(async (valid) => {
      const key = await (groups ? browserGroupVault : browserBookmarkVault)(password, runtimeId)
      if (!valid()) return
      if (remember && store) {
        await save(key.exportKey())
        stopped.current = undefined
        if (!valid()) return
        setForgotFailed(false)
      }
      setSession({ key, scope, runtimeId, choices: [] })
    })
  }
  function stop() {
    reset()
    void forget()
  }
  function resolve(conflict: BookmarkConflict, keep: 'local' | 'remote') {
    if (!session) return
    session.choices.push({ conflict, keep })
    setConflicts((previous) => previous.filter((value) => value !== conflict))
  }
  function remove() {
    if (!session?.version) return
    const previous = session.version
    void run(async (valid) => {
      await exchange(
        { action: 'remove', vault: session.key.vault, previous },
        browserTransferResult,
      )
      if (valid()) stop()
    })
  }
  return {
    session,
    busy,
    status,
    conflicts,
    removed,
    start,
    stop,
    remove,
    resolve,
    run,
    setStatus,
    forgotFailed,
    refresh: () => session && synchronize(session),
  }
}
