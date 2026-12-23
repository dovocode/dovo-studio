import { useInterfaceText } from '@dovo/studio-core/interface-language'
import Constants from 'expo-constants'
import { useMobileAccount } from '../runtime/connection/account-provider'
import type { ActivityDelivery } from './controller'
import {
  liveTaskProps,
  runtimeComputerName,
  ACCOUNT_DIRECTORY_URL,
  createRuntimeClient,
  responses,
} from '@dovo/protocol'
import { useAppActive } from '../runtime/state/app-active'
import { nativeEffect } from '../runtime/state/native-effect'
import { Effect } from 'effect'
import { clientTaskScope, startPolling, runClientEffect } from '@dovo/client-runtime'
import { useApplicationState } from '../runtime/state/application-state'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useMemo,
  type ReactNode,
} from 'react'
import { AppState, Linking, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useRuntimeSelector } from '../runtime/connection/provider'
import { selectTaskSurfaces, sameTaskSurfaces } from '../runtime/connection/task-surfaces'
const preferenceKey = 'dovo.live-activities.enabled'
const Context = createContext({
  enabled: true,
  supported: false,
  error: '',
  setEnabled: (_value: boolean) => {},
})
export const useLiveActivities = () => useContext(Context)
export function LiveActivityProvider({ children }: { children: ReactNode }) {
  const uiText = useInterfaceText()

  const account = useMobileAccount()
  const identity = account.directory
    ? JSON.stringify([account.client.origin, account.directory.user.id, account.client.sessionId()])
    : undefined
  const deliverySession = useRef({ identity, revision: 0 })
  if (deliverySession.current.identity !== identity)
    deliverySession.current = { identity, revision: deliverySession.current.revision + 1 }
  const delivery: ActivityDelivery = {
    environment:
      Constants.expoConfig?.extra?.pushEnvironment === 'production' ? 'production' : 'sandbox',
    ...(identity
      ? {
          managed: {
            key: JSON.stringify([identity, deliverySession.current.revision]),
            subscribe: async (registration) => {
              const source = overviews.find((item) => item.profile.id === registration.runtimeId)
              if (
                account.client.origin !== ACCOUNT_DIRECTORY_URL &&
                !source?.snapshot?.internet?.origin
              )
                throw new Error(
                  'Update this computer to use Live Activities with a custom Connect URL',
                )
              return account.client.subscribeLiveActivity(registration)
            },
            retain: account.client.retainLiveActivities,
          },
        }
      : {}),
  }
  const active = useAppActive()
  const { overviews, readRuntimeEffect, ready } = useRuntimeSelector(
    selectTaskSurfaces,
    sameTaskSurfaces,
  )
  const [enabled, updateEnabled, enabledRef] = useApplicationState(true),
    [error, setError] = useApplicationState('')
  const [supported] = useApplicationState(
    () => Platform.OS === 'ios' && !!requireOptionalNativeModule('ExpoWidgets'),
  )
  // Native activity reads only need to follow visible state, not assistant text tokens.
  const activityRevision = useMemo(
    () =>
      JSON.stringify(
        (active && supported && enabled ? overviews : []).map((source) => {
          const snapshot = source.snapshot
          const tasks = snapshot?.workspace.tasks ?? []
          const running = tasks.filter((task) => task.status === 'running' && !task.archived)
          const needsInput = new Set(
            [...(snapshot?.questions ?? []), ...(snapshot?.approvals ?? [])].map(
              (item) => item.taskId,
            ),
          )
          return [
            source.profile,
            source.connected,
            tasks.map((task) => [task.id, task.status, task.archived, task.turns?.at(-1)?.id]),
            running.map((task) =>
              liveTaskProps(
                task,
                runtimeComputerName(source),
                snapshot?.workspace.repositories.find(
                  (repository) => repository.id === task.repositoryId,
                )?.name ?? '',
                needsInput.has(task.id),
                running.length,
              ),
            ),
          ]
        }),
      ),
    [active, supported, enabled, overviews],
  )
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const refresh = useRef<() => void>(() => {})
  const latest = useRef({
    overviews,
    readRuntimeEffect,
    delivery,
    ready,
  })
  latest.current = {
    overviews,
    readRuntimeEffect,
    delivery,
    ready,
  }

  // #46: Execute Live Activity Allow/Deny/Stop actions from `dovo://live-action/*` deep links
  // and from `pending-live-action.json` written by `DovoLiveActivityActionIntent`.
  const pendingLiveActions = useRef<
    Array<{ action: string; runtimeId: string; taskId: string; targetId: string }>
  >([])
  const drainLiveActions = useRef<() => Promise<void>>(async () => {})
  useEffect(() => {
    const executeLiveAction = async (
      action: string,
      runtimeId: string,
      taskId: string,
      targetId: string,
    ): Promise<'done' | 'retry'> => {
      if (!runtimeId || (!taskId && !targetId)) return 'done'
      if (!latest.current.ready) return 'retry'
      const entry = latest.current.overviews.find((item) => item.profile.id === runtimeId)
      if (!entry) return 'retry'
      const client = createRuntimeClient(entry.profile.connection)
      try {
        if (action === 'allow' || action === 'deny') {
          const id = targetId || taskId
          await client.request(
            '/api/approvals',
            { id, allow: action === 'allow', decision: action === 'allow' ? 'approve' : 'deny' },
            responses.ok,
          )
        } else if (action === 'stop') {
          await client.request('/api/tasks/cancel', { id: taskId || targetId }, responses.ok)
        }
      } catch {
        // Leave state intact; next snapshot reconciles.
      }
      return 'done'
    }

    const flushQueuedUrlActions = async () => {
      if (!latest.current.ready || pendingLiveActions.current.length === 0) return
      const remaining: Array<{
        action: string
        runtimeId: string
        taskId: string
        targetId: string
      }> = []
      const queued = pendingLiveActions.current.splice(0)
      for (const item of queued) {
        const outcome = await executeLiveAction(
          item.action,
          item.runtimeId,
          item.taskId,
          item.targetId,
        )
        if (outcome === 'retry') remaining.push(item)
      }
      if (remaining.length > 0) pendingLiveActions.current.unshift(...remaining)
    }

    const handleUrl = (rawUrl: string | null | undefined) => {
      if (!rawUrl || !rawUrl.startsWith('dovo://live-action/')) return
      try {
        const parsed = new URL(rawUrl)
        const action = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? ''
        const runtimeId = parsed.searchParams.get('runtimeId') ?? ''
        const taskId = parsed.searchParams.get('taskId') ?? ''
        const targetId = parsed.searchParams.get('targetId') ?? ''
        if (!runtimeId || (!taskId && !targetId)) return
        if (!latest.current.ready) {
          pendingLiveActions.current.push({ action, runtimeId, taskId, targetId })
          return
        }
        void executeLiveAction(action, runtimeId, taskId, targetId).then((outcome) => {
          if (outcome === 'retry') {
            pendingLiveActions.current.push({ action, runtimeId, taskId, targetId })
          }
        })
      } catch {
        // Ignore malformed deep link.
      }
    }

    const drainPendingFile = async () => {
      if (!latest.current.ready) return
      const keyboard = requireOptionalNativeModule<{
        readFile?: (name: string) => Promise<string | null>
        writeFile?: (name: string, content: string) => Promise<boolean>
      }>('DovoKeyboard')
      if (!keyboard?.readFile || !keyboard.writeFile) return
      try {
        const raw = await keyboard.readFile('pending-live-action.json')
        if (!raw || raw.trim() === '{}' || raw.trim() === '') return
        let parsed: {
          runtimeId?: string
          taskId?: string
          targetId?: string
          action?: string
        }
        try {
          parsed = JSON.parse(raw) as typeof parsed
        } catch {
          await keyboard.writeFile('pending-live-action.json', '{}')
          return
        }
        if (!parsed.action || !parsed.runtimeId || (!parsed.taskId && !parsed.targetId)) {
          await keyboard.writeFile('pending-live-action.json', '{}')
          return
        }
        const outcome = await executeLiveAction(
          parsed.action,
          parsed.runtimeId,
          parsed.taskId ?? parsed.targetId ?? '',
          parsed.targetId ?? parsed.taskId ?? '',
        )
        if (outcome === 'done') {
          await keyboard.writeFile('pending-live-action.json', '{}')
        }
      } catch {
        // Non-fatal if file does not exist yet.
      }
    }

    drainLiveActions.current = async () => {
      await flushQueuedUrlActions()
      await drainPendingFile()
    }

    void Linking.getInitialURL().then(handleUrl)
    void drainLiveActions.current()
    const urlSub = Linking.addEventListener('url', ({ url }) => handleUrl(url))
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void drainLiveActions.current()
    })
    return () => {
      urlSub.remove()
      appSub.remove()
    }
  }, [])
  useEffect(() => {
    if (!ready) return
    void drainLiveActions.current()
  }, [ready, overviews.length])
  useEffect(() => {
    // Coalesce streamed workspace updates while reacting promptly to status and input changes.
    if (!active || refreshTimer.current) return
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = undefined
      refresh.current()
    }, 250)
  }, [active, activityRevision, ready, enabled, identity])
  useEffect(() => {
    if (!supported) return
    const commands = clientTaskScope()
    let disposed = false
    const native = <A,>(run: () => Promise<A>) =>
      Effect.tryPromise({
        try: run,
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      })
    const program = Effect.scoped(
      Effect.gen(function* () {
        const value = yield* native(() => AsyncStorage.getItem(preferenceKey))
        if (disposed) return
        updateEnabled(value !== 'false')
        const { createActivityController } = yield* native(() => import('./controller'))
        const controller = yield* Effect.acquireRelease(
          createActivityController((message) => {
            if (!disposed) setError(message)
          }),
          (controller) => Effect.promise(() => controller.dispose()),
        )
        let retryAfter = 0
        const sync = Effect.gen(function* () {
          if (
            !latest.current.ready ||
            AppState.currentState !== 'active' ||
            Date.now() < retryAfter
          )
            return
          const value = latest.current
          yield* controller.sync(
            value.overviews,
            value.readRuntimeEffect,
            enabledRef.current,
            value.delivery,
          )
        }).pipe(Effect.uninterruptible)
        const retireActivities = () =>
          void commands.run(
            sync.pipe(
              Effect.catch(() =>
                Effect.sync(() => {
                  if (!disposed)
                    setError(
                      uiText('Live Activities could not be stopped. Try again when connected.'),
                    )
                }),
              ),
            ),
          )
        // Keep one controller for this app session, but own no polling worker in the background.
        // This preserves registrations and avoids recreating an activity during a quick resume.
        let polling: ReturnType<typeof startPolling> | undefined
        const stopping = new Set<Promise<void>>()
        const pause = () => {
          const previous = polling
          polling = undefined
          if (!previous) return
          const stopped = previous.stop()
          stopping.add(stopped)
          void stopped.finally(() => stopping.delete(stopped))
        }
        const resume = () => {
          if (disposed || polling || !enabledRef.current || AppState.currentState !== 'active')
            return
          retryAfter = 0
          polling = startPolling(sync, {
            interval: 30_000,
            onError: () => {
              if (!disposed)
                setError(
                  uiText(
                    'Live Activities could not update. Check iOS Live Activity permissions and your connection.',
                  ),
                )
              retryAfter = Date.now() + 60_000
            },
          })
        }
        refresh.current = () => {
          if (enabledRef.current) {
            resume()
            polling?.refresh()
          } else {
            pause()
            // Retire existing activities once, then own no recurring worker while disabled.
            retireActivities()
          }
        }
        resume()
        if (!enabledRef.current) retireActivities()
        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            pause()
            await Promise.all(stopping)
          }),
        )
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            AppState.addEventListener('change', (state) => {
              if (state === 'active') resume()
              else pause()
            }),
          ),
          (subscription) => Effect.sync(() => subscription.remove()),
        )
        yield* Effect.never
      }),
    ).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          if (!disposed)
            setError(uiText('Could not initialize Live Activities. Reopen the app to try again.'))
        }),
      ),
    )
    void commands.run(program)
    return () => {
      disposed = true
      clearTimeout(refreshTimer.current)
      refreshTimer.current = undefined
      refresh.current = () => {}
      void commands.stop()
    }
  }, [supported])
  const setEnabled = useCallback(
    (value: boolean) => {
      updateEnabled(value)
      setError('')
      void runClientEffect(
        nativeEffect(() => AsyncStorage.setItem(preferenceKey, String(value))).pipe(
          Effect.catch(() =>
            nativeEffect(() => setError(uiText('Could not save Live Activity preferences.'))),
          ),
        ),
      )
    },
    [updateEnabled, setError, uiText],
  )
  const contextValue = useMemo(
    () => ({
      enabled,
      supported,
      error,
      setEnabled,
    }),
    [enabled, supported, error, setEnabled],
  )
  return <Context.Provider value={contextValue}>{children}</Context.Provider>
}
