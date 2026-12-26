import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useBrowserGroups } from '@dovo/studio-core/browser-group-sync'
import { useState } from 'react'
import { View } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import { randomUUID } from 'expo-crypto'
import { deviceSyncKeySchema, isPrivateBrowserProfile } from '@dovo/protocol'
import { useBrowserBookmarks, type BookmarkKeyStore } from '@dovo/studio-core/browser-bookmarks'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { useScreenActive } from '../runtime/state/app-active'
import { usePowerConstrained } from '../runtime/state/power'
import { Action } from '../ui/controls/action'
import { Field } from '../ui/controls/field'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { mobileLinks, mobileReplica } from './browser-bookmark-replica'
import type { BrowserTab, BrowserState } from './browser-state'

const storage: BookmarkKeyStore = {
  read: (id) => SecureStore.getItemAsync(id),
  write: (id, value) =>
    value === null
      ? SecureStore.deleteItemAsync(id)
      : SecureStore.setItemAsync(id, value, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
}
export function useMobileBookmarkSync(
  enabled: boolean,
  tab: BrowserTab,
  current: { current: BrowserState },
  change: (update: (state: BrowserState) => BrowserState) => void,
  profileStore?: string | null,
) {
  const runtime = useSelectedRuntime(
    runtimeProvider,
    (value) => ({
      profile: value.profile,
      connected: value.connected,
      hasSnapshot: !!value.snapshot,
      browserBookmarkSyncSupported: value.snapshot?.browserBookmarkSyncSupported,
      snapshotRuntimeId: value.snapshot?.runtimeId,
      deviceSyncKeySupported: value.snapshot?.deviceSyncKeySupported,
      readRuntime: value.readRuntime,
    }),
    sameRuntimeSlice,
  )
  const screenActive = useScreenActive()
  const powerConstrained = usePowerConstrained()
  const syncIntervalMs = powerConstrained ? 60_000 : 15_000
  const profile = runtime.profile
  const allowed =
    enabled && tab.kind === 'local' && !tab.previewOf && !isPrivateBrowserProfile(tab.profileId)
  const runtimeId =
    allowed && profile && runtime.browserBookmarkSyncSupported
      ? runtime.snapshotRuntimeId
      : undefined
  const scope = JSON.stringify([
    allowed,
    profile?.id,
    tab.profileId,
    tab.profileId === 'device' ? null : profileStore,
  ])
  const deviceStorage = tab.profileId === 'device' || profileStore ? storage : undefined
  const sync = useBrowserBookmarks({
    scope,
    runtimeId,
    connected: runtime.connected,
    ready: runtime.hasSnapshot,
    active: screenActive,
    intervalMs: syncIntervalMs,
    store: deviceStorage,
    check: (vault, schema) =>
      runtime.readRuntime(profile!, '/api/browser/transfer/check', { vault }, schema),
    exchange: (body, schema) =>
      runtime.readRuntime(profile!, '/api/browser/transfer', body, schema),
    read: () => mobileLinks(current.current.bookmarks, tab.profileId),
    validate: (local, links) =>
      mobileReplica(current.current.bookmarks, tab.profileId, local, links, () => 'validation'),
    apply: async (local, links, valid) => {
      if (!valid()) throw new Error('Sync stopped.')
      change((state) => ({
        ...state,
        bookmarks: mobileReplica(state.bookmarks, tab.profileId, local, links, randomUUID),
      }))
    },
  })
  const groups = useBrowserGroups<BrowserTab>({
    scope,
    runtimeId,
    connected: runtime.connected,
    ready: runtime.hasSnapshot,
    active: screenActive,
    intervalMs: syncIntervalMs,
    store: deviceStorage,
    check: (vault, schema) =>
      runtime.readRuntime(profile!, '/api/browser/transfer/check', { vault }, schema),
    exchange: (body, schema) =>
      runtime.readRuntime(profile!, '/api/browser/transfer', body, schema),
    target: tab,
    current: () => current.current.tabs,
    update: (apply) => change((state) => ({ ...state, tabs: apply(state.tabs) })),
    create: (url) => ({
      kind: 'local',
      profileId: tab.profileId,
      id: randomUUID(),
      url,
      title: new URL(url).hostname,
      visitedAt: Date.now(),
    }),
  })
  const supportsAuto = runtime.deviceSyncKeySupported === true && !!profile
  const fetchKey = () =>
    runtime
      .readRuntime(profile!, '/api/device-sync-key', undefined, deviceSyncKeySchema, 'GET')
      .then((res) => res.key)
  return allowed && (runtimeId || sync.session || groups.session) ? (
    <>
      {[sync, groups].map((controller, i) => (
        <BookmarkControls
          key={scope + i}
          persistent={!!deviceStorage}
          groups={i === 1}
          sync={controller}
          computer={profile?.name ?? 'the paired computer'}
          online={runtime.connected}
          supportsAuto={supportsAuto}
          fetchKey={fetchKey}
        />
      ))}
    </>
  ) : null
}
function BookmarkControls({
  groups,
  sync,
  computer,
  online,
  persistent,
  supportsAuto,
  fetchKey,
}: {
  persistent: boolean
  groups: boolean
  sync: ReturnType<typeof useBrowserBookmarks>
  computer: string
  online: boolean
  supportsAuto: boolean
  fetchKey: () => Promise<string>
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const [expanded, setExpanded] = useState(false)
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [manual, setManual] = useState(false)
  const [autoBusy, setAutoBusy] = useState(false)
  const [autoError, setAutoError] = useState('')
  if (!expanded)
    return (
      <Action
        secondary
        label={
          (groups ? uiText('Encrypted tab group sync') : uiText('Encrypted bookmark sync')) +
          (sync.conflicts.length
            ? uiText(' · Review conflicts')
            : sync.session
              ? uiText(' · On')
              : '')
        }
        onPress={() => setExpanded(true)}
      />
    )
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.muted}>
        {groups
          ? uiText(
              'Sync names, colors and full URLs as you browse in grouped tabs. Ungrouping keeps pages open.',
            )
          : uiText('Sync full bookmark URLs, folders and deletions.')}{' '}
        {uiText(
          'Share this profile through {computer} every 15 seconds while Browser is active. Use the same separate passphrase on each device.',
          { computer },
        )}
      </Text>
      {sync.forgotFailed && <Action label={uiText('Retry forgetting key')} onPress={sync.stop} />}
      {!sync.session ? (
        supportsAuto && !manual ? (
          <>
            <Action
              label={
                autoBusy
                  ? uiText('Enabling…')
                  : groups
                    ? uiText('Start tab group sync')
                    : uiText('Start bookmark sync')
              }
              disabled={!online || sync.busy || autoBusy}
              onPress={() => {
                setAutoBusy(true)
                setAutoError('')
                void fetchKey()
                  .then((key) => sync.start('dovo-auto-sync:' + key, persistent))
                  .catch((error: unknown) =>
                    setAutoError(error instanceof Error ? error.message : String(error)),
                  )
                  .finally(() => setAutoBusy(false))
              }}
            />
            <Action secondary label={uiText('Manual')} onPress={() => setManual(true)} />
            {!!autoError && (
              <Text accessibilityRole="alert" style={styles.error}>
                {autoError}
              </Text>
            )}
          </>
        ) : (
          <>
            <Field
              label={
                groups ? uiText('Tab group sync passphrase') : uiText('Bookmark sync passphrase')
              }
              secureTextEntry
              autoCorrect={false}
              autoComplete="off"
              maxLength={512}
              value={password}
              onChangeText={setPassword}
              editable={!sync.busy}
            />
            {persistent && (
              <Action
                secondary
                label={
                  remember
                    ? uiText('Automatic resume on · Turn off')
                    : uiText('Remember key on this device')
                }
                onPress={() => setRemember(!remember)}
              />
            )}
            <Action
              label={groups ? uiText('Start tab group sync') : uiText('Start bookmark sync')}
              disabled={!online || sync.busy || password.trim().length < 12}
              onPress={() => {
                sync.start(password, remember)
                setPassword('')
              }}
            />
            {supportsAuto && (
              <Action secondary label={uiText('Automatic')} onPress={() => setManual(false)} />
            )}
          </>
        )
      ) : (
        <>
          {sync.conflicts.map((c) => (
            <View key={c.url}>
              <Text style={styles.text}>{c.url}</Text>
              {(['local', 'remote'] as const).map((keep) => (
                <Action
                  key={keep}
                  secondary
                  label={
                    (keep === 'local' ? uiText('Keep local') : uiText('Use synced')) +
                    ' · ' +
                    (c[keep]
                      ? [c[keep]?.folder, c[keep]?.title].filter(Boolean).join(' / ')
                      : uiText('Deleted'))
                  }
                  onPress={() => sync.resolve(c, keep)}
                />
              ))}
            </View>
          ))}
          <Action
            secondary
            label={groups ? uiText('Sync groups now') : uiText('Sync bookmarks now')}
            disabled={!online || sync.busy || !!sync.conflicts.length}
            onPress={sync.refresh}
          />
          <Action
            secondary
            label={
              groups
                ? uiText('Stop group sync and forget key')
                : uiText('Stop bookmark sync and forget key')
            }
            onPress={sync.stop}
          />
          {sync.session.version && (
            <Action
              secondary
              destructive
              label={groups ? uiText('Remove synced groups') : uiText('Remove synced bookmarks')}
              disabled={!online || sync.busy}
              onPress={sync.remove}
            />
          )}
        </>
      )}
      <Text style={styles.muted}>
        {!online
          ? uiText('Offline. Local changes stay here until reconnect.')
          : sync.busy
            ? groups
              ? uiText('Checking groups…')
              : uiText('Checking bookmarks…')
            : sync.status}
      </Text>
      <Action
        secondary
        label={groups ? uiText('Hide group settings') : uiText('Hide bookmark settings')}
        onPress={() => {
          setExpanded(false)
          setPassword('')
        }}
      />
    </View>
  )
}
