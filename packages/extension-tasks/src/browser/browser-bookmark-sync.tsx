import { useState } from 'react'
import { ChevronDown, Lock } from 'lucide-react'
import { useBrowserGroups } from '@dovo/studio-core/browser-group-sync'
import { deviceSyncKeySchema, randomUUID } from '@dovo/protocol'
import { isPrivateBrowserProfile, type BrowserLink } from '@dovo/protocol'
import { useBrowserBookmarks } from '@dovo/studio-core/browser-bookmarks'
import { browserBookmarkStorage } from './browser-bookmark-storage'
import { useSelectedWorkspace } from '../workspace-selector'
import { Checkbox, Button, Input } from '@dovo/studio-ui'
import {
  readSharedBrowserLibrary,
  updateSharedBrowserLibrary,
  type BrowserLibraryState,
  type BrowserTab,
} from './shared-browser-tabs'
import { applyReplica } from './bookmark-sync'
import { mergeBookmarks, profileLinks } from './bookmark-transfer'
function label(link?: BrowserLink) {
  if (!link) return 'Deleted'
  return [link.folder, link.title].filter(Boolean).join(' / ')
}

export function useBookmarkSync(
  enabled: boolean,
  target: BrowserTab,
  onChange: (library: BrowserLibraryState) => void,
  current: () => BrowserTab[],
  update: (apply: (tabs: BrowserTab[]) => BrowserTab[]) => void,
) {
  const {
    request,
    connected,
    activeRuntimeId,
    hasSnapshot,
    snapshotRuntimeId,
    browserBookmarkSyncSupported,
    deviceSyncKeySupported,
    runtimeHost,
  } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    activeRuntimeId: store.activeRuntimeId,
    hasSnapshot: !!store.snapshot,
    snapshotRuntimeId: store.snapshot?.runtimeId,
    browserBookmarkSyncSupported: store.snapshot?.browserBookmarkSyncSupported === true,
    deviceSyncKeySupported: store.snapshot?.deviceSyncKeySupported === true,
    runtimeHost: store.snapshot?.runtimeHost,
  }))
  const runtimeId =
    enabled && browserBookmarkSyncSupported && !isPrivateBrowserProfile(target.profileId)
      ? snapshotRuntimeId
      : undefined
  const scope = JSON.stringify([
    enabled,
    activeRuntimeId,
    target.kind,
    target.profileId,
    target.kind === 'remote' ? target.runtimeId : null,
  ])
  const bookmarks = useBrowserBookmarks({
    scope,
    runtimeId,
    connected,
    ready: hasSnapshot,
    store: browserBookmarkStorage,
    check: (vault, schema) => request('/api/browser/transfer/check', { vault }, schema),
    exchange: (body, schema) => request('/api/browser/transfer', body, schema),
    read: () => {
      const state = readSharedBrowserLibrary()
      if (state.error) throw new Error(state.error)
      return profileLinks(state.bookmarks, target)
    },
    validate: (local, links) =>
      applyReplica(readSharedBrowserLibrary().bookmarks, target, local, links),
    apply: async (local, links, valid) => {
      const updated = await updateSharedBrowserLibrary((current) => {
        if (!valid()) throw new Error('Sync stopped.')
        return { ...current, bookmarks: applyReplica(current.bookmarks, target, local, links) }
      })
      if (valid()) onChange(updated)
    },
  })
  const tabGroups = useBrowserGroups<BrowserTab>({
    scope,
    runtimeId: target.previewOf || target.pendingWindow ? undefined : runtimeId,
    connected,
    ready: hasSnapshot,
    store: browserBookmarkStorage,
    check: (vault, schema) => request('/api/browser/transfer/check', { vault }, schema),
    exchange: (body, schema) => request('/api/browser/transfer', body, schema),
    target,
    current,
    update,
    create: (url) => ({
      kind: target.kind,
      profileId: target.profileId,
      runtimeId: target.runtimeId,
      id: randomUUID(),
      url,
      title: new URL(url).hostname,
      visitedAt: Date.now(),
    }),
  })
  if (!runtimeId && !bookmarks.session && !tabGroups.session) return null
  return (
    <>
      {[bookmarks, tabGroups].map((sync, i) => {
        const groups = i === 1
        if (groups && (target.previewOf || target.pendingWindow)) return null
        const {
          session,
          forgotFailed,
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
          refresh,
        } = sync
        return (
          <details
            key={scope + i}
            className="studio-browser-disclosure space-y-2 px-3 py-2 text-xs"
          >
            <summary className="flex cursor-pointer items-center gap-2 font-medium text-ink-primary">
              <Lock size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <span className="flex-1 truncate">
                {groups ? 'Encrypted tab group sync' : 'Encrypted bookmark sync'}
                {session ? (conflicts.length ? ' · Review conflicts' : ' · On') : ''}
              </span>
              <ChevronDown
                size={13}
                className="studio-browser-disclosure-chevron shrink-0 text-ink-tertiary"
                aria-hidden="true"
              />
            </summary>
            <p>
              {groups
                ? 'Sync names, colors and full URLs as you browse in grouped tabs. Ungrouping keeps pages open.'
                : 'Sync web bookmarks, full URLs, folders and deletions.'}{' '}
              Share this profile through {runtimeHost ?? 'the active computer'} every 15 seconds.
              Use a separate passphrase on both devices. Sync pauses when you leave this profile.
              Automatic resume saves a device key for this profile. Stop sync to forget it.
            </p>
            {forgotFailed && <Button onClick={stop}>Retry forgetting key</Button>}
            {!session ? (
              <AutoOrManualBookmarkSync
                groups={groups}
                busy={busy}
                connected={connected}
                supportsAuto={deviceSyncKeySupported}
                start={start}
                setStatus={setStatus}
                fetchKey={() =>
                  request('/api/device-sync-key', undefined, deviceSyncKeySchema, 'GET').then(
                    (res) => res.key,
                  )
                }
              />
            ) : (
              <>
                {conflicts.map((conflict) => (
                  <div key={conflict.url} className="space-y-1">
                    <p className="break-all">{conflict.url}</p>
                    {(['local', 'remote'] as const).map((keep) => (
                      <Button
                        key={keep}
                        size="sm"
                        variant="outline"
                        className="h-auto max-w-full whitespace-normal break-all"
                        onClick={() => resolve(conflict, keep)}
                      >
                        {keep === 'local' ? 'Keep local' : 'Use synced'} · {label(conflict[keep])}
                      </Button>
                    ))}
                  </div>
                ))}
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!connected || busy || !!conflicts.length}
                    onClick={refresh}
                  >
                    {groups ? 'Sync groups now' : 'Sync now'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={stop}>
                    {groups ? 'Stop group sync' : 'Stop sync'}
                  </Button>
                  {session.version && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!connected || busy}
                      onClick={remove}
                    >
                      {groups ? 'Remove synced groups' : 'Remove synced copy'}
                    </Button>
                  )}
                </div>
                {!groups && !!removed.length && (
                  <details>
                    <summary>Deleted bookmarks ({removed.length})</summary>
                    <div className="max-h-40 overflow-auto">
                      {removed.map((link) => (
                        <Button
                          key={link.url}
                          size="sm"
                          variant="ghost"
                          title={link.url}
                          disabled={busy || !connected || !!conflicts.length}
                          onClick={() =>
                            void run(async (valid) => {
                              const updated = await updateSharedBrowserLibrary((state) => {
                                if (!valid()) throw new Error('Sync stopped.')
                                return {
                                  ...state,
                                  bookmarks: mergeBookmarks(state.bookmarks, [link], target),
                                }
                              })
                              if (valid()) {
                                onChange(updated)
                                setStatus('Restored locally. The next sync will share the change.')
                              }
                            })
                          }
                        >
                          Restore {link.title}
                        </Button>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
            <p role="status">
              {!connected && session
                ? 'Offline. Local changes stay on this device until reconnect.'
                : busy
                  ? groups
                    ? 'Checking groups…'
                    : 'Checking bookmarks…'
                  : status}
            </p>
          </details>
        )
      })}
    </>
  )
}

function AutoOrManualBookmarkSync({
  groups,
  busy,
  connected,
  supportsAuto,
  start,
  setStatus,
  fetchKey,
}: {
  groups: boolean
  busy: boolean
  connected: boolean
  supportsAuto: boolean
  start: (passphrase: string, remember: boolean) => void
  setStatus: (message: string) => void
  fetchKey: () => Promise<string>
}) {
  const [manual, setManual] = useState(false)
  const [autoBusy, setAutoBusy] = useState(false)
  if (supportsAuto && !manual) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          disabled={!connected || busy || autoBusy}
          onClick={() => {
            setAutoBusy(true)
            setStatus('')
            void fetchKey()
              .then((key) => start('dovo-auto-sync:' + key, true))
              .catch((error) =>
                setStatus(
                  error instanceof Error ? error.message : 'Could not enable automatic sync.',
                ),
              )
              .finally(() => setAutoBusy(false))
          }}
        >
          {autoBusy
            ? 'Enabling…'
            : groups
              ? 'Turn on automatic tab group sync'
              : 'Turn on automatic bookmark sync'}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-[11px] text-ink-tertiary"
          onClick={() => setManual(true)}
        >
          Use custom passphrase
        </Button>
      </div>
    )
  }
  return (
    <form
      className="flex flex-wrap items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        const password = new FormData(event.currentTarget).get('sync')
        const remember = new FormData(event.currentTarget).has('remember')
        event.currentTarget.reset()
        if (typeof password === 'string') start(password, remember)
      }}
    >
      <Input
        name="sync"
        type="password"
        autoComplete="new-password"
        minLength={12}
        maxLength={512}
        required
        aria-label={groups ? 'Tab group sync passphrase' : 'Bookmark sync passphrase'}
        placeholder="12+ character passphrase"
        disabled={busy}
      />
      {browserBookmarkStorage && (
        <label className="flex items-center gap-1">
          <Checkbox name="remember" />
          Resume automatically in this browser
        </label>
      )}
      <Button size="sm" type="submit" disabled={!connected || busy}>
        {groups ? 'Start tab group sync' : 'Start bookmark sync'}
      </Button>
      {supportsAuto && (
        <Button
          size="sm"
          type="button"
          variant="ghost"
          className="text-[11px] text-ink-tertiary"
          onClick={() => setManual(false)}
        >
          Use automatic sync
        </Button>
      )}
    </form>
  )
}
