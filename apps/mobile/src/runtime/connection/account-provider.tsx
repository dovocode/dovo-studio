import { useEffect, useMemo, type ReactNode } from 'react'
import { MobileAccountContext } from './account-context'
export { useMobileAccount } from './account-context'
import { Linking } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import * as runtimeProvider from './provider'
import type { Runtime } from './context'
import { sameRuntimeSlice, useRuntimeLiveRef, useSelectedRuntime } from './selector'
import { accountConnectionKey } from './account-recovery'
import { useAccount } from '@dovo/studio-core'
import type { AccountStorage } from '@dovo/protocol'
import { ACCOUNT_DIRECTORY_URL, connectServiceOrigin, configureSharingRandom } from '@dovo/protocol'
import * as Crypto from 'expo-crypto'
import { useMobilePreferences } from '../preferences/app-preferences'
import { useAccountRecovery } from './use-account-recovery'
import { useAppActive } from '../state/app-active'
configureSharingRandom((array) => Crypto.getRandomValues(array))
async function sharingStorageKey(origin: string, user: string) {
  return (
    'dovo-sharing-' +
    (await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      JSON.stringify([connectServiceOrigin(origin), user]),
    ))
  )
}
async function storageKey(origin = ACCOUNT_DIRECTORY_URL) {
  const normalized = connectServiceOrigin(origin)
  return normalized === ACCOUNT_DIRECTORY_URL
    ? 'dovo-account-session'
    : 'dovo-account-session-' +
        (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, normalized))
}
const storage: AccountStorage = {
  readSharingKey: async (origin, user) =>
    SecureStore.getItemAsync(await sharingStorageKey(origin, user)),
  writeSharingKey: async (key, origin, user) => {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid sharing recovery key')
    await SecureStore.setItemAsync(await sharingStorageKey(origin, user), key, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    })
  },
  read: async (origin) => SecureStore.getItemAsync(await storageKey(origin)),
  write: async (token, origin) =>
    token === null
      ? SecureStore.deleteItemAsync(await storageKey(origin))
      : SecureStore.setItemAsync(await storageKey(origin), token, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
}
const open = (url: string) => Linking.openURL(url)

const selectAccountRuntime = (runtime: Runtime) => ({
  syncAccountSession: runtime.syncAccountSession,
  registryLoaded: runtime.registryLoaded,
  recovering: runtime.recovering,
  connections: runtime.overviews
    .map((source) =>
      [
        source.profile.connection.accountSession,
        source.profile.connection.internet?.session,
        runtime.mutationStatus(source.profile).pending,
      ].join(':'),
    )
    .join(','),
  recoveryConnections: runtime.overviews
    .map((entry) =>
      [
        entry.profile.id,
        accountConnectionKey(entry.profile.connection),
        entry.connected,
        !!entry.error,
      ].join(':'),
    )
    .join(','),
})

export function MobileAccountProvider({ children }: { children: ReactNode }) {
  const preferences = useMobilePreferences()
  const foreground = useAppActive()
  const account = useAccount(storage, open, preferences, foreground)
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const { syncAccountSession, registryLoaded, recovering, connections, recoveryConnections } =
    useSelectedRuntime(runtimeProvider, selectAccountRuntime, sameRuntimeSlice)
  const recovery = useAccountRecovery(
    account,
    runtimeRef,
    registryLoaded,
    recovering,
    recoveryConnections,
    preferences.ready,
    preferences.computerRefresh,
  )
  const session = account.client.sessionId()
  useEffect(() => {
    if (preferences.ready && account.loaded && registryLoaded)
      void syncAccountSession(session).catch(() => {
        /* The runtime provider exposes persistence failures. */
      })
  }, [account.loaded, session, registryLoaded, syncAccountSession, connections, preferences.ready])
  const contextValue = useMemo(
    () => ({ ...account, recovery: recovery.states, retryRecovery: recovery.retry }),
    [account, recovery.states, recovery.retry],
  )
  return (
    <MobileAccountContext.Provider value={contextValue}>{children}</MobileAccountContext.Provider>
  )
}
