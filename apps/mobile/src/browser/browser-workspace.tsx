import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID } from 'expo-crypto'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  BROWSER_STORAGE_KEY,
  initialBrowserState,
  parseBrowserState,
  persistableBrowserState,
  type BrowserState,
} from './browser-state'
import { registerRemoteBrowserTargetOpener } from './browser-remote-target'

function useBrowserStore() {
  const [state, setState] = useState(() => initialBrowserState(randomUUID()))
  const current = useRef(state)
  const [loaded, setLoaded] = useState(false)
  const [writable, setWritable] = useState(false)
  const [storageError, setStorageError] = useState('')
  const saves = useRef(Promise.resolve())
  const change = useCallback((update: (previous: BrowserState) => BrowserState) => {
    const next = update(current.current)
    if (next === current.current) return
    current.current = next
    setState(next)
  }, [])
  useEffect(() => {
    let alive = true
    void AsyncStorage.getItem(BROWSER_STORAGE_KEY).then(
      (raw) => {
        if (!alive) return
        try {
          if (raw) change(() => parseBrowserState(raw))
          setWritable(true)
        } catch {
          setStorageError(
            'Saved browser data could not be restored. Reset saved browser data to save new tabs.',
          )
        }
        setLoaded(true)
      },
      (cause: unknown) => {
        if (!alive) return
        setStorageError(`Could not load browser data: ${String(cause)}`)
        setLoaded(true)
      },
    )
    return () => {
      alive = false
    }
  }, [change])
  useEffect(() => {
    if (!loaded || !writable) return
    const raw = JSON.stringify(persistableBrowserState(state, randomUUID()))
    saves.current = saves.current
      .then(() => AsyncStorage.setItem(BROWSER_STORAGE_KEY, raw))
      .catch((cause: unknown) =>
        setStorageError(`Browser data could not be saved: ${String(cause)}`),
      )
  }, [state, loaded, writable])
  const resetStorage = useCallback(async () => {
    await saves.current
    await AsyncStorage.removeItem(BROWSER_STORAGE_KEY)
    setStorageError('')
    setWritable(true)
  }, [])
  const openRemoteTarget = useCallback(
    (target: { runtimeId: string; browserId: string; title?: string }) => {
      const bareId = target.browserId.replace(/^(?:desktop|workspace):/i, '')
      change((previous) => {
        const existing = previous.tabs.find(
          (tab) =>
            tab.kind === 'remote' &&
            tab.runtimeId === target.runtimeId &&
            (tab.remoteTargetId === target.browserId || tab.id === bareId),
        )
        if (existing) {
          return {
            ...previous,
            active: existing.id,
            tabs: previous.tabs.map((tab) =>
              tab.id === existing.id ? { ...tab, visitedAt: Date.now() } : tab,
            ),
          }
        }
        if (previous.tabs.length >= 100) return previous
        const id = randomUUID()
        return {
          ...previous,
          active: id,
          tabs: [
            ...previous.tabs,
            {
              id,
              kind: 'remote',
              runtimeId: target.runtimeId,
              profileId: 'default',
              remoteTargetId: target.browserId,
              url: '',
              title: target.title ?? '',
              visitedAt: Date.now(),
            },
          ],
        }
      })
    },
    [change],
  )
  useEffect(() => registerRemoteBrowserTargetOpener(openRemoteTarget), [openRemoteTarget])
  return useMemo(
    () => ({
      state,
      current,
      loaded,
      writable,
      storageError,
      change,
      resetStorage,
      openRemoteTarget,
    }),
    [state, loaded, writable, storageError, change, resetStorage, openRemoteTarget],
  )
}
const Context = createContext<ReturnType<typeof useBrowserStore> | null>(null)
/** Browser and Unified operate on the same tabs and ordered persistence queue. */
export function BrowserWorkspaceProvider({ children }: { children: ReactNode }) {
  return <Context.Provider value={useBrowserStore()}>{children}</Context.Provider>
}
export function useBrowserWorkspace() {
  const store = useContext(Context)
  if (!store) throw new Error('BrowserWorkspaceProvider required')
  return store
}
