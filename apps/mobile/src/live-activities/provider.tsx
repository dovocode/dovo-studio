import { useInterfaceText } from '@dovo/studio-core/interface-language'
import Constants from 'expo-constants'
import { useMobileAccount } from '../runtime/connection/account-provider'
import type { ActivityDelivery } from './controller'
import { createLiveActionQueue, parseLiveActionUrl, sendLiveAction } from './live-actions'
import {
  createRuntimeClient,
  liveTaskProps,
  responses,
  runtimeComputerName,
  ACCOUNT_DIRECTORY_URL,
} from '@dovo/protocol'
import { useAppActive } from '../runtime/state/app-active'
import { nativeEffect } from '../runtime/state/native-effect'
import { Effect } from 'effect'
import { clientTaskScope, startPolling, runClientEffect } from '@dovo/client-runtime'
import { useApplicationState } from '../runtime/state/application-state'
import { followLaunchUrl } from '../shell/launch-url'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useMemo,
  useState,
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
    () =>
      (Platform.OS === 'ios' && !!requireOptionalNativeModule('ExpoWidgets')) ||
      (Platform.OS === 'android' &&
        (!!requireOptionalNativeModule('ExpoNotificationPresenter') ||
          !!requireOptionalNativeModule('ExpoPushTokenManager'))),
  )
  const hasRunningTasks = useMemo(
    () =>
      overviews.some(
        (source) =>
          source.snapshot?.workspace.tasks.some(
            (task) => task.status === 'running' && !task.archived,
          ) ?? false,
      ),
    [overviews],
  )
  // Native activity reads only need to follow visible state, not assistant text tokens.
  const activityRevision = useMemo(() => {
    if (!active || !supported || !enabled) return ''
    const parts: string[] = []
    for (const source of overviews) {
      const snapshot = source.snapshot
      const tasks = snapshot?.workspace.tasks ?? []
      const running = tasks.filter((task) => task.status === 'running' && !task.archived)
      const needsInput = new Set(
        [...(snapshot?.questions ?? []), ...(snapshot?.approvals ?? [])].map((item) => item.taskId),
      )
      const computerName = runtimeComputerName(source)
      parts.push(
        `${source.profile.id}:${source.profile.name}:${source.connected ? 1 : 0}:${tasks.length}`,
      )
      for (const task of tasks) {
        parts.push(
          `${task.id}|${task.status}|${task.archived ? 1 : 0}|${task.turns?.at(-1)?.id ?? ''}`,
        )
      }
      for (const task of running) {
        const repoName =
          snapshot?.workspace.repositories.find((repository) => repository.id === task.repositoryId)
            ?.name ?? ''
        const props = liveTaskProps(
          task,
          computerName,
          repoName,
          needsInput.has(task.id),
          running.length,
        )
        parts.push(
          `R:${props.title}|${props.activity}|${props.prompt ?? ''}|${props.queued}|${props.activeThreads}|${props.project}|${props.device}|${props.status}|${props.startedAt}|${props.runId ?? ''}|${props.approvalId ?? ''}`,
        )
      }
    }
    return parts.join('\n')
  }, [active, supported, enabled, overviews])
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const refresh = useRef<() => void>(() => {})
  const latest = useRef({
    overviews,
    readRuntimeEffect,
    delivery,
    ready,
    hasRunningTasks,
  })
  latest.current = {
    overviews,
    readRuntimeEffect,
    delivery,
    ready,
    hasRunningTasks,
  }

  // Allow, Deny and Stop arrive as `dovo://live-action/*` links, or in the file that
  // `DovoLiveActivityActionIntent` writes.
  const [liveActions] = useState(() => {
    const keyboard = requireOptionalNativeModule<{
      readFile?: (name: string) => Promise<string | null>
      writeFile?: (name: string, content: string) => Promise<boolean>
    }>('DovoKeyboard')
    return createLiveActionQueue({
      send: async (action) => {
        const entry = latest.current.overviews.find((item) => item.profile.id === action.runtimeId)
        return latest.current.ready && entry
          ? sendLiveAction(entry.profile.connection, action)
          : { status: 'retry' }
      },
      onProblem: (problem) =>
        setError(
          problem.status === 'expired'
            ? uiText('A Live Activity action expired before it reached the computer.')
            : uiText('The computer rejected a Live Activity action: {message}', {
                message: problem.message,
              }),
        ),
      file: {
        read: async () => (await keyboard?.readFile?.('pending-live-action.json')) ?? null,
        write: async (content) => keyboard?.writeFile?.('pending-live-action.json', content),
      },
    })
  })
  useEffect(() => {
    const handleUrl = (url: string | null | undefined) => {
      const action = parseLiveActionUrl(url, Date.now())
      if (action) void liveActions.add(action)
    }
    const stopLaunchUrl = followLaunchUrl('live actions', handleUrl)
    const urlSub = Linking.addEventListener('url', ({ url }) => handleUrl(url))
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void liveActions.drain()
    })
    return () => {
      stopLaunchUrl()
      urlSub.remove()
      appSub.remove()
    }
  }, [liveActions])
  const connectedComputers = overviews
    .filter((entry) => entry.connected)
    .map((entry) => entry.profile.id)
    .join()
  useEffect(() => {
    if (ready) void liveActions.drain()
  }, [ready, connectedComputers, overviews.length, liveActions])
  useEffect(() => {
    // Coalesce streamed workspace updates while reacting promptly to status and input changes.
    if (!active || refreshTimer.current) return
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = undefined
      refresh.current()
    }, 250)
  }, [active, activityRevision, ready, enabled, identity])
  useEffect(() => {
    if (!supported || Platform.OS !== 'android') return
    let disposed = false
    let lastSignature = ''
    let activeTaskTarget: { runtimeId: string; taskId: string; runId?: string } | null = null
    let responseSub: { remove: () => void } | undefined
    const ONGOING_ID = 'dovo-ongoing-progress'
    const ONGOING_CHANNEL = 'dovo-ongoing-progress'
    const ONGOING_CATEGORY = 'dovo-ongoing-task'

    const init = async () => {
      const saved = await AsyncStorage.getItem(preferenceKey).catch(() => null)
      if (disposed) return
      updateEnabled(saved !== 'false')
      const Notifications = await import('expo-notifications')
      if (disposed) return
      await Notifications.setNotificationChannelAsync(ONGOING_CHANNEL, {
        name: 'Ongoing task progress',
        importance: Notifications.AndroidImportance.LOW,
        enableVibrate: false,
        sound: null,
      })
      await Notifications.setNotificationCategoryAsync(ONGOING_CATEGORY, [
        {
          identifier: 'dovo-ongoing-open',
          buttonTitle: 'Open',
          options: { opensAppToForeground: true },
        },
        {
          identifier: 'dovo-ongoing-stop',
          buttonTitle: 'Stop',
          options: { opensAppToForeground: false, isDestructive: true },
        },
      ])
      responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
        if (response.actionIdentifier !== 'dovo-ongoing-stop') return
        const target = activeTaskTarget
        if (!target) return
        const entry = latest.current.overviews.find((item) => item.profile.id === target.runtimeId)
        if (!entry) return
        void runClientEffect(
          createRuntimeClient(entry.profile.connection).requestEffect(
            '/api/tasks/cancel',
            { id: target.taskId, ...(target.runId ? { runId: target.runId } : {}) },
            responses.ok,
          ),
        ).catch(() => undefined)
      })
      const syncAndroidProgress = async () => {
        if (disposed) return
        if (!enabledRef.current || !latest.current.ready) {
          if (lastSignature) {
            lastSignature = ''
            activeTaskTarget = null
            await Notifications.dismissNotificationAsync(ONGOING_ID).catch(() => undefined)
          }
          return
        }
        let primary:
          | {
              runtimeId: string
              taskId: string
              runId?: string
              title: string
              body: string
              totalRunning: number
            }
          | undefined
        let totalRunning = 0
        for (const source of latest.current.overviews) {
          const snapshot = source.snapshot
          if (!snapshot) continue
          const running = snapshot.workspace.tasks.filter(
            (task) => task.status === 'running' && !task.archived,
          )
          totalRunning += running.length
          if (!primary && running.length > 0) {
            const task = running[0]!
            const repoName =
              snapshot.workspace.repositories.find((repo) => repo.id === task.repositoryId)?.name ??
              ''
            const needsInput = [...snapshot.questions, ...snapshot.approvals].some(
              (item) => item.taskId === task.id,
            )
            const props = liveTaskProps(
              task,
              runtimeComputerName(source),
              repoName,
              needsInput,
              running.length,
            )
            primary = {
              runtimeId: source.profile.id,
              taskId: task.id,
              runId: props.runId,
              title: props.title,
              body: [props.activity, props.project, props.device].filter(Boolean).join(' · '),
              totalRunning,
            }
          }
        }
        if (!primary) {
          if (lastSignature) {
            lastSignature = ''
            activeTaskTarget = null
            await Notifications.dismissNotificationAsync(ONGOING_ID).catch(() => undefined)
          }
          return
        }
        const suffix = totalRunning > 1 ? ` (+${totalRunning - 1})` : ''
        const title = `${primary.title}${suffix}`
        const signature = `${primary.runtimeId}|${primary.taskId}|${title}|${primary.body}`
        if (signature === lastSignature) return
        lastSignature = signature
        activeTaskTarget = {
          runtimeId: primary.runtimeId,
          taskId: primary.taskId,
          runId: primary.runId,
        }
        const permission = await Notifications.getPermissionsAsync().catch(() => undefined)
        if (!permission?.granted || disposed) return
        await Notifications.scheduleNotificationAsync({
          identifier: ONGOING_ID,
          content: {
            title,
            body: primary.body,
            sticky: true,
            autoDismiss: false,
            categoryIdentifier: ONGOING_CATEGORY,
            data: {
              runtimeId: primary.runtimeId,
              taskId: primary.taskId,
            },
          },
          trigger: { channelId: ONGOING_CHANNEL },
        }).catch(() => undefined)
      }
      refresh.current = () => {
        void syncAndroidProgress()
      }
      await syncAndroidProgress()
    }
    void init().catch(() => undefined)
    return () => {
      disposed = true
      responseSub?.remove()
      clearTimeout(refreshTimer.current)
      refreshTimer.current = undefined
      refresh.current = () => {}
    }
  }, [supported])
  useEffect(() => {
    if (!supported || Platform.OS !== 'ios') return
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
          if (disposed || !enabledRef.current || AppState.currentState !== 'active') return
          if (!latest.current.hasRunningTasks) {
            pause()
            retireActivities()
            return
          }
          if (polling) return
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
            if (latest.current.hasRunningTasks) {
              resume()
              polling?.refresh()
            } else {
              pause()
              // Reconcile once so any completed activities end promptly without keeping an idle 30s timer.
              retireActivities()
            }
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
