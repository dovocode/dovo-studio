import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  activeSharedPinnedTabs,
  browserPinVault,
  browserTransferInfo,
  browserTransferResult,
  emptySharedPinnedTabs,
  randomUUID,
  type browserTransferRequest,
  type BrowserPinnedHomes,
  type SharedPinnedTabs,
} from '@dovo/protocol'
import {
  observePins,
  pinProfile,
  reconcileAutoPinnedTabs,
  reconcilePins,
  type PinTab,
} from './browser-pins'

type Session = {
  key?: Awaited<ReturnType<typeof browserPinVault>>
  profiles: Map<string, string>
  homes: BrowserPinnedHomes
  version?: string
  previous: ReturnType<typeof observePins>
}

type AutoSyncOptions<T extends PinTab> = {
  supported: boolean
  enabled: boolean
  localKind: 'web' | 'local'
  shared: SharedPinnedTabs
  profileNameOf?: (profileId: string) => string | undefined
  create: (url: string, profileName?: string) => T
  publish: (shared: SharedPinnedTabs) => void
  setEnabled: (enabled: boolean) => void
}

type Options<T extends PinTab> = {
  enabled: boolean
  active?: boolean
  intervalMs?: number
  owner?: string
  runtimeId?: string
  connected: boolean
  tabs: T[]
  target: T
  describe: (source: T) => string
  create: (source: T, url: string) => T
  update: (apply: (tabs: T[]) => T[]) => void
  check: (
    vault: string,
    schema: typeof browserTransferInfo,
  ) => Promise<typeof browserTransferInfo.Type>
  exchange: (
    body: typeof browserTransferRequest.Type,
    schema: typeof browserTransferResult,
  ) => Promise<typeof browserTransferResult.Type>
  autoSync?: AutoSyncOptions<T>
}

export type PinControls = ReturnType<typeof useBrowserPinSync>

export function useBrowserPinSync<T extends PinTab>(options: Options<T>) {
  const {
    enabled,
    active = true,
    intervalMs = 15000,
    owner,
    runtimeId,
    connected,
    tabs,
    target,
  } = options
  const [session, setSession] = useState<Session>()
  const [retry, setRetry] = useState(0)
  const [autoRetry, setAutoRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const observed = useRef(false)
  const autoObserved = useRef<Map<string, string> | null>(null)
  const pending = useRef<object | undefined>(undefined)
  const latest = useRef(options)
  const profile = pinProfile(target)
  const available = new Map<string, string>()
  if (enabled && profile)
    for (const tab of session ? tabs : [target]) {
      const id = pinProfile(tab)
      if (id && !tab.detached && !available.has(id)) available.set(id, options.describe(tab))
    }

  function stop(message = '') {
    pending.current = undefined
    setBusy(false)
    observed.current = false
    setSession(undefined)
    setStatus(message)
  }
  useLayoutEffect(() => {
    latest.current = options
  })
  useLayoutEffect(() => {
    stop()
    return () => {
      pending.current = undefined
    }
  }, [enabled, owner])
  useLayoutEffect(() => {
    if (connected && session?.key && runtimeId !== session.key.runtimeId) stop()
    else if (session?.key || !session) {
      pending.current = undefined
      setBusy(false)
    }
  }, [connected, runtimeId])

  async function run(work: (valid: () => boolean) => Promise<void>) {
    if (pending.current) return
    const token = {}
    pending.current = token
    const valid = () => pending.current === token
    setBusy(true)
    try {
      await work(valid)
    } catch (error) {
      if (valid())
        setStatus(error instanceof Error ? error.message : 'Pin sharing interrupted. Try again.')
    } finally {
      if (valid()) {
        pending.current = undefined
        setBusy(false)
      }
    }
  }

  function start(passphrase?: string) {
    if (!enabled || !profile || !available.has(profile)) return
    void run(async (valid) => {
      if (passphrase !== undefined && (!runtimeId || !connected)) return
      const key =
        passphrase !== undefined && runtimeId
          ? await browserPinVault(passphrase, runtimeId)
          : undefined
      if (!valid()) return
      setStatus('')
      setSession({
        key,
        profiles: new Map([[profile, available.get(profile)!]]),
        homes: { urls: [], removed: [] },
        previous: new Map(),
      })
    })
  }
  function toggle(id: string) {
    if (!session || busy) return
    const profiles = new Map(session.profiles)
    if (profiles.has(id)) profiles.delete(id)
    else if (available.has(id)) profiles.set(id, available.get(id)!)
    else return
    if (!profiles.size) return stop()
    const previous = new Map(session.previous)
    previous.delete(id)
    setSession({ ...session, profiles, previous })
  }

  function sync() {
    if (
      !enabled ||
      !session ||
      (session.key && (!connected || runtimeId !== session.key.runtimeId))
    )
      return
    void run(async (valid) => {
      const { key, previous } = session
      const profiles = [...session.profiles.keys()]
      let remote = session.homes
      let version = session.version
      let renew = false
      if (key) {
        const vault = key.vault
        const info = await options.check(vault, browserTransferInfo)
        if (!valid()) return
        if (!info && (version || observed.current))
          return stop('Shared pins expired or were removed. Local tabs were kept.')
        if (info) observed.current = true
        if (info && info.version !== version) {
          const saved = await options.exchange({ action: 'read', vault }, browserTransferResult)
          if (!valid()) return
          if (!saved) return stop('Shared pins were removed. Local tabs were kept.')
          remote = key.open(saved)
          version = saved.version
        }
        renew = !info || info.expires - Date.now() < 86400000
      }
      const { tabs, create, update } = latest.current
      const result = reconcilePins(tabs, profiles, previous, remote, create, Date.now())
      if (key && (renew || JSON.stringify(remote) !== JSON.stringify(result.homes))) {
        const saved = await options.exchange(
          {
            action: 'save',
            vault: key.vault,
            previous: version ?? null,
            box: key.seal(result.homes),
          },
          browserTransferResult,
        )
        if (!valid()) return
        if (!saved) throw new Error('Shared pins could not be saved.')
        version = saved.version
      }
      const changedDuringSave = latest.current.tabs !== tabs
      setSession({
        ...session,
        homes: result.homes,
        version,
        previous: observePins(changedDuringSave ? tabs : result.tabs, profiles),
      })
      if (changedDuringSave) {
        // Rebase concurrent local edits on the pins that the runtime just accepted.
        setRetry((count) => count + 1)
        return
      }
      if (result.changed) update((current) => (current === tabs ? result.tabs : current))
      setStatus('Shared pins updated · ' + result.homes.urls.length)
    })
  }
  const tick = useRef(sync)
  useLayoutEffect(() => {
    tick.current = sync
  })
  const signature =
    session &&
    JSON.stringify(
      tabs.flatMap((tab) => {
        const profile = pinProfile(tab)
        return profile && session.profiles.has(profile)
          ? [[profile, tab.id, tab.detached, tab.pinned, tab.pinned && (tab.homeUrl || tab.url)]]
          : []
      }),
    )
  useEffect(() => {
    if (!session || !active) return
    tick.current()
    if (!session.key || !connected) return
    const timer = setInterval(() => tick.current(), Math.max(5000, intervalMs))
    return () => clearInterval(timer)
  }, [active, intervalMs, session?.profiles, signature, connected, runtimeId, retry])

  const autoSync = options.autoSync
  const autoShared = autoSync?.shared ?? emptySharedPinnedTabs()
  const autoActive = !!(enabled && !session && autoSync?.supported && autoSync.enabled)
  const autoLocalSignature =
    autoActive && autoSync
      ? JSON.stringify(
          tabs.flatMap((tab) => {
            if (tab.kind !== autoSync.localKind || tab.detached || !pinProfile(tab)) return []
            return [[tab.id, tab.profileId, !!tab.pinned, tab.pinned ? tab.homeUrl || tab.url : '']]
          }),
        )
      : ''
  const autoSharedSignature = autoActive && autoSync ? JSON.stringify(autoShared) : ''
  useEffect(() => {
    if (!autoActive) {
      autoObserved.current = null
      return
    }
    const current = latest.current
    const auto = current.autoSync
    if (!auto || !auto.supported || !auto.enabled) return
    const currentTabs = current.tabs
    const result = reconcileAutoPinnedTabs({
      tabs: currentTabs,
      localKind: auto.localKind,
      previous: autoObserved.current,
      shared: auto.shared ?? emptySharedPinnedTabs(),
      profileNameOf: auto.profileNameOf,
      create: auto.create,
      now: Date.now(),
      createChangeId: randomUUID,
    })
    if (result.sharedChanged) auto.publish(result.shared)
    if (result.tabsChanged) {
      current.update((previousTabs) => {
        if (previousTabs === currentTabs) return result.tabs
        queueMicrotask(() => setAutoRetry((count) => count + 1))
        return previousTabs
      })
      return
    }
    autoObserved.current = result.observed
  }, [autoActive, autoLocalSignature, autoSharedSignature, autoRetry])

  function remove() {
    const vault = session?.key?.vault
    const previous = session?.version
    if (!vault || !previous || !connected) return
    void run(async (valid) => {
      await options.exchange({ action: 'remove', vault, previous }, browserTransferResult)
      if (valid()) stop('Shared pins removed. Local tabs were kept.')
    })
  }
  return {
    visible: !!profile && available.has(profile),
    label: profile && available.get(profile),
    active: !!session,
    autoSupported: !!autoSync?.supported,
    autoEnabled: !!autoSync?.enabled,
    autoActive,
    autoCount: autoSync ? activeSharedPinnedTabs(autoShared).length : 0,
    setAutoEnabled: (next: boolean) => autoSync?.setEnabled(next),
    encrypted: !!session?.key,
    canSync: !!runtimeId && connected,
    canRemove: !!session?.version && connected,
    profiles: session
      ? Array.from(new Map([...session.profiles, ...available]), ([id, name]) => ({
          id,
          name,
          joined: session.profiles.has(id),
        }))
      : [],
    busy,
    status,
    start,
    toggle,
    sync,
    remove,
    stop: () => stop(),
  }
}
