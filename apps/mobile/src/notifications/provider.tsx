import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ACCOUNT_DIRECTORY_URL, diagnosticMessage } from '@dovo/protocol'
import { useMobileAccount } from '../runtime/connection/account-provider'
import { runtimeComputerName } from '@dovo/protocol'
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Alert, AppState, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import Constants from 'expo-constants'
import type { NotificationResponse } from 'expo-notifications'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { router, useRootNavigationState } from 'expo-router'
import {
  createRuntimeClient,
  notificationQuestion,
  notificationQuestionCategory,
  pushStatusSchema,
  responses,
} from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { notificationHref, notificationRemoteInput, notificationTarget } from './target'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/provider'
import {
  sameRuntimeSlice,
  useRuntimeLiveRef,
  useSelectedRuntime,
} from '../runtime/connection/selector'
import { useApplicationState } from '../runtime/state/application-state'
import { configureNotificationAnswers, registerQuestionNotificationCategory } from './answers'
import { createNotificationResponseConsumer } from './response-consumer'
import { foregroundNotificationPresentation } from './visibility'
import { deliverInAppNotification } from './in-app-delivery'
import { claimLaunchRoute } from '../shell/launch-route'
import {
  isMobileNotificationMuted,
  readMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'

const ANDROID_NOTIFICATION_CHANNELS = [
  {
    id: 'dovo-urgent-approvals',
    name: 'Approvals and questions',
    importance: 'max' as const,
  },
  {
    id: 'dovo-failures',
    name: 'Failures and errors',
    importance: 'high' as const,
  },
  {
    id: 'dovo-completed-turns',
    name: 'Completed turns',
    importance: 'default' as const,
  },
  {
    id: 'dovo-automations',
    name: 'Automations',
    importance: 'low' as const,
  },
  {
    id: 'dovo-tasks',
    name: 'Dovo tasks',
    importance: 'high' as const,
  },
] as const

async function ensureAndroidNotificationChannels(
  Notifications: typeof import('expo-notifications'),
) {
  if (Platform.OS !== 'android') return
  const importanceMap = {
    max: Notifications.AndroidImportance.MAX,
    high: Notifications.AndroidImportance.HIGH,
    default: Notifications.AndroidImportance.DEFAULT,
    low: Notifications.AndroidImportance.LOW,
  }
  for (const channel of ANDROID_NOTIFICATION_CHANNELS) {
    await Notifications.setNotificationChannelAsync(channel.id, {
      name: channel.name,
      importance: importanceMap[channel.importance],
    })
  }
}

const preferenceKey = 'dovo.push-notifications.enabled'
const serverPreferenceKey = 'dovo.push-notifications.disabled-servers'
const pendingClearsKey = 'dovo.push-notifications.pending-clears'
const Context = createContext({
  enabled: false,
  supported: false,
  busy: false,
  error: '',
  permission: 'unknown',
  registrations: {} as Record<
    string,
    { registered: boolean; error: string | null; checkedAt: string }
  >,
  setEnabled: (_enabled: boolean) => {},
  serverEnabled: (_id: string): boolean => true,
  setServerEnabled: (_id: string, _enabled: boolean) => {},
})
export const usePushNotifications = () => useContext(Context)
const selectPushRegistrationState = (runtime: Runtime) => ({
  ready: runtime.ready,
  hosts: JSON.stringify(
    runtime.overviews.map((entry) => [entry.profile.id, entry.profile.connection, entry.connected]),
  ),
})
export function PushNotificationProvider({ children }: { children: ReactNode }) {
  const uiText = useInterfaceText()

  const latest = useRuntimeLiveRef(runtimeProvider)
  const { ready: runtimeReady, hosts } = useSelectedRuntime(
    runtimeProvider,
    selectPushRegistrationState,
    sameRuntimeSlice,
  )
  const account = useMobileAccount()
  const accountRef = useRef(account)
  accountRef.current = account
  const { pushNotifyMode } = useMobilePreferences()
  const pushNotifyModeRef = useRef(pushNotifyMode)
  pushNotifyModeRef.current = pushNotifyMode
  const [disabledServers, setDisabledServers, disabledServersRef] = useApplicationState<string[]>(
    [],
  )
  const setServer = useRef<(id: string, value: boolean) => Promise<void>>(async () => {})
  const navigation = useRootNavigationState()
  const navigationReady = useRef(false)
  navigationReady.current = !!navigation?.key
  const responseConsumer = useRef<ReturnType<typeof createNotificationResponseConsumer> | null>(
    null,
  )
  useEffect(() => {
    responseConsumer.current?.flush()
  }, [runtimeReady, navigation?.key])
  const [enabled, updateEnabled, enabledRef] = useApplicationState(false)
  const [busy, setBusy] = useApplicationState(false),
    [error, setError] = useApplicationState('')
  const [responseError, setResponseError] = useApplicationState('')
  const [supported] = useApplicationState(
    () =>
      (Platform.OS === 'ios' || Platform.OS === 'android') &&
      !!requireOptionalNativeModule('ExpoPushTokenManager'),
  )
  const [permission, setPermission] = useApplicationState('unknown')
  const [registrations, setRegistrations] = useApplicationState<
    Record<string, { registered: boolean; error: string | null; checkedAt: string }>
  >({})
  const refreshRegistration = useRef<() => void>(() => {})
  useEffect(
    () => refreshRegistration.current(),
    [hosts, runtimeReady, account.directory?.user.id, disabledServers, pushNotifyMode],
  )
  const toggle = useRef<(value: boolean) => Promise<void>>(async () => {})
  useEffect(() => {
    if (!supported) return
    let disposed = false
    let syncPending: Promise<void> | undefined
    let syncAgain = false
    let nativeToken: string | undefined
    let managed = false
    let toggling = false
    const registered = new Map<string, { key: string; at: number }>()
    const subscriptions: Array<{ remove: () => void }> = []
    const preferences = (async () => {
      const storedServers = await AsyncStorage.getItem(serverPreferenceKey)
      const parsed: unknown = storedServers ? JSON.parse(storedServers) : []
      if (!Array.isArray(parsed) || !parsed.every((id): id is string => typeof id === 'string'))
        throw new Error('Invalid notification preferences')
      if (disposed) return
      setDisabledServers(parsed)
      const saved = await AsyncStorage.getItem(preferenceKey)
      if (disposed) return
      managed = saved !== null
      updateEnabled(saved === 'true')
    })()
    // initialize reports a failure; the handler only waits for the read to settle.
    preferences.catch(() => {})
    const initialize = async () => {
      const Notifications = await import('expo-notifications')
      const pendingClears: unknown = await AsyncStorage.getItem(pendingClearsKey)
        .then((saved) => (saved ? JSON.parse(saved) : undefined))
        .catch(() => undefined)
      if (disposed) return
      await Notifications.setNotificationCategoryAsync('dovo-question', [
        {
          identifier: 'answer-question',
          buttonTitle: 'Answer question',
          options: { opensAppToForeground: true },
        },
      ])
      if (Platform.OS !== 'ios') {
        await Notifications.setNotificationCategoryAsync('dovo-approval', [
          {
            identifier: 'approve-once',
            buttonTitle: 'Allow once',
            options: { opensAppToForeground: false, isAuthenticationRequired: true },
          },
          {
            identifier: 'deny-approval',
            buttonTitle: 'Deny',
            options: {
              opensAppToForeground: false,
              isAuthenticationRequired: true,
              isDestructive: true,
            },
          },
        ])
      }
      if (disposed) return
      Notifications.setNotificationHandler({
        handleNotification: async (notification) => {
          const data = notification.request.content.data
          const active = AppState.currentState === 'active'
          // A cold launch can receive a push before the saved preferences are read.
          await preferences.catch(() => {})
          const target = notificationTarget(data)
          const overview = target
            ? latest.current.overviews.find((entry) => entry.profile.id === target.runtimeId)
            : undefined
          const projectId = target?.taskId
            ? overview?.snapshot?.workspace.tasks.find((task) => task.id === target.taskId)
                ?.repositoryId
            : undefined
          const isUrgentApproval = target?.inputType === 'approval'
          if (
            !isUrgentApproval &&
            isMobileNotificationMuted(readMobilePreferences(), {
              projectId: projectId ?? undefined,
            })
          ) {
            return {
              shouldShowBanner: false,
              shouldShowList: true,
              shouldPlaySound: false,
              shouldSetBadge: false,
            }
          }
          return foregroundNotificationPresentation(data, {
            active,
            delivered: deliverInAppNotification(data, active),
            pushEnabled: enabledRef.current,
            disabledServers: disabledServersRef.current,
            remote: target ? notificationRemoteInput(target, latest.current.overviews) : undefined,
          })
        },
      })
      subscriptions.push({ remove: () => Notifications.setNotificationHandler(null) })
      const consumer = createNotificationResponseConsumer({
        pendingClears: Array.isArray(pendingClears)
          ? pendingClears.filter((key): key is string => typeof key === 'string')
          : undefined,
        savePendingClears: (keys) => {
          void AsyncStorage.setItem(pendingClearsKey, JSON.stringify(keys)).catch(() => {})
        },
        ready: () => latest.current.ready && navigationReady.current,
        open: (target) => {
          claimLaunchRoute()
          router.push(
            notificationHref(target, {
              profiles: latest.current.profiles,
              overviews: latest.current.overviews,
            }),
          )
          setResponseError('')
        },
        last: () => Notifications.getLastNotificationResponse(),
        clear: () => Notifications.clearLastNotificationResponse(),
        onClearRecovered: () => {
          setResponseError((current) =>
            current === 'Could not clear the opened notification' ? '' : current,
          )
        },
        onError: (operation) => {
          const message =
            operation === 'open'
              ? 'Could not open the notification. Tap it again to retry.'
              : 'Could not clear the opened notification'
          setResponseError(message)
          if (operation === 'open') Alert.alert(uiText('Notification'), message)
        },
      })
      responseConsumer.current = consumer
      subscriptions.push({
        remove: () => {
          consumer.dispose()
          responseConsumer.current = null
        },
      })
      let received = false
      const handleResponse = (response: NotificationResponse) => {
        received = true
        if (
          response.actionIdentifier === 'approve-once' ||
          response.actionIdentifier === 'deny-approval'
        ) {
          const decision = response.actionIdentifier === 'approve-once' ? 'approve' : 'deny'
          const target = notificationTarget(response.notification.request.content.data)
          const profile =
            target && latest.current.profiles.find((entry) => entry.id === target.runtimeId)
          const requestId = target?.inputType === 'approval' ? target.inputId : undefined
          if (profile && requestId) {
            void runClientEffect(
              createRuntimeClient(profile.connection).requestEffect(
                '/api/approvals',
                { id: requestId, allow: decision !== 'deny', decision },
                responses.ok,
              ),
            ).catch(() => consumer.handle(response))
            return
          }
        }
        if (/^dovo-choice-[0-2]$/.test(response.actionIdentifier)) {
          const choiceIndex = Number(response.actionIdentifier.slice('dovo-choice-'.length))
          const target = notificationTarget(response.notification.request.content.data)
          const overview =
            target &&
            latest.current.overviews.find((entry) => entry.profile.id === target.runtimeId)
          const requestId = target?.inputType === 'question' ? target.inputId : undefined
          const pendingQuestion = requestId
            ? overview?.snapshot?.questions.find((q) => q.id === requestId)
            : undefined
          const parsedQuestion = pendingQuestion
            ? notificationQuestion(pendingQuestion.prompt)
            : null
          const field = pendingQuestion?.prompt.questions[0]
          const choice =
            parsedQuestion?.mode === 'choice' ? parsedQuestion.choices[choiceIndex] : undefined
          if (overview && requestId && field && choice) {
            void runClientEffect(
              createRuntimeClient(overview.profile.connection).requestEffect(
                '/api/tasks/answer',
                { id: requestId, answers: { [field.id]: [choice.value] } },
                responses.ok,
              ),
            ).catch(() => consumer.handle(response))
            return
          }
        }
        consumer.handle(response)
      }
      subscriptions.push(Notifications.addNotificationResponseReceivedListener(handleResponse))
      const response = Notifications.getLastNotificationResponse()
      if (disposed) return
      if (response && !received) consumer.handle(response)
      const sync = () => {
        if (syncPending) {
          syncAgain = true
          return syncPending
        }
        syncPending = (async () => {
          if (
            disposed ||
            !latest.current.ready ||
            AppState.currentState !== 'active' ||
            (!enabledRef.current && !managed)
          )
            return
          const errors: string[] = []
          const permission = enabledRef.current
            ? await Notifications.getPermissionsAsync()
            : undefined
          if (permission) setPermission(permission.granted ? 'granted' : permission.status)
          const permitted = permission?.granted !== false
          if (!permitted) errors.push('Notifications are disabled in system settings.')
          if (enabledRef.current && permitted && !nativeToken) {
            await ensureAndroidNotificationChannels(Notifications)
            const result = await Notifications.getDevicePushTokenAsync()
            if (typeof result.data !== 'string')
              throw new Error('Native push tokens are unavailable on this device')
            nativeToken = result.data
          }
          const enabled = enabledRef.current && permitted
          let questionActions = false
          try {
            questionActions = await configureNotificationAnswers(
              enabled
                ? latest.current.profiles.filter(
                    (profile) => !disabledServersRef.current.includes(profile.id),
                  )
                : [],
            )
            if (questionActions || Platform.OS === 'android') {
              const registeredCategories = new Map<string, string[]>()
              for (const entry of latest.current.overviews) {
                for (const question of entry.snapshot?.questions ?? []) {
                  const parsed = notificationQuestion(question.prompt)
                  if (!parsed || parsed.mode !== 'choice') continue
                  const categoryId = notificationQuestionCategory(parsed)
                  if (registeredCategories.has(categoryId)) continue
                  const labels = parsed.choices.map((choice) => choice.label).filter(Boolean)
                  if (labels.length > 0) {
                    registeredCategories.set(categoryId, labels)
                  }
                }
              }
              for (const [categoryId, labels] of registeredCategories) {
                if (Platform.OS === 'ios' && questionActions) {
                  await registerQuestionNotificationCategory(categoryId, labels)
                } else if (Platform.OS === 'android') {
                  await Notifications.setNotificationCategoryAsync(
                    categoryId,
                    labels.slice(0, 3).map((label, index) => ({
                      identifier: `dovo-choice-${index}`,
                      buttonTitle: label,
                      options: { opensAppToForeground: false },
                    })),
                  )
                }
              }
            }
          } catch {
            errors.push('Could not enable background answers. Open Dovo to answer questions.')
          }
          if (accountRef.current.directory) {
            try {
              await accountRef.current.client.retainPush(
                enabled
                  ? latest.current.overviews
                      .filter((entry) => !disabledServersRef.current.includes(entry.profile.id))
                      .map((entry) => entry.profile.id)
                  : [],
              )
            } catch {
              errors.push(
                'Could not revoke disabled server notifications on Connect. Try again when connected.',
              )
            }
          }
          const token = nativeToken
          for (const entry of latest.current.overviews) {
            const serverEnabled = enabled && !disabledServersRef.current.includes(entry.profile.id)
            if (!entry.connected || disposed) continue
            const key = JSON.stringify([
              entry.profile.id,
              entry.profile.connection.address,
              entry.profile.connection.token,
              serverEnabled,
              accountRef.current.directory?.user.id,
              accountRef.current.client.origin,
              token,
              questionActions,
              entry.snapshot?.pushFilterSupported === true ? pushNotifyModeRef.current : 'all',
            ])
            const previous = registered.get(entry.profile.id)
            if (previous?.key === key && Date.now() - previous.at < 300_000) continue
            try {
              if (serverEnabled && token) {
                const registration = {
                  runtimeId: entry.profile.id,
                  platform: Platform.OS === 'ios' ? ('ios' as const) : ('android' as const),
                  token,
                  environment:
                    Constants.expoConfig?.extra?.pushEnvironment === 'production'
                      ? ('production' as const)
                      : ('sandbox' as const),
                  ...(questionActions ? { questionActions: 1 as const } : {}),
                  ...(entry.snapshot?.pushFilterSupported === true
                    ? { notifyMode: pushNotifyModeRef.current }
                    : {}),
                }
                if (
                  accountRef.current.directory &&
                  accountRef.current.client.origin !== ACCOUNT_DIRECTORY_URL &&
                  !entry.snapshot?.internet?.origin
                )
                  throw new Error(
                    'Update this computer to use notifications with a custom Connect URL',
                  )
                const grant = accountRef.current.directory
                  ? await accountRef.current.client.subscribePush(registration)
                  : undefined
                if (disposed || syncAgain) continue
                const status = await latest.current.readRuntime(
                  entry.profile,
                  '/api/notifications/register',
                  {
                    ...registration,
                    ...(grant ? { managedToken: grant.token, managedOrigin: grant.origin } : {}),
                  },
                  pushStatusSchema,
                )
                setRegistrations((current) => ({
                  ...current,
                  [entry.profile.id]: {
                    registered: status.configured && status.registered,
                    error: status.error,
                    checkedAt: new Date().toISOString(),
                  },
                }))
                if (!status.configured || !status.registered || status.error) {
                  errors.push(
                    `${runtimeComputerName(entry)}: ${status.error ?? 'Push registration is not ready.'}`,
                  )
                  continue
                }
              } else
                await latest.current.readRuntime(
                  entry.profile,
                  '/api/notifications/remove',
                  {},
                  responses.ok,
                )
              registered.set(entry.profile.id, { key, at: Date.now() })
            } catch (cause) {
              const message = diagnosticMessage(cause)
              setRegistrations((current) => ({
                ...current,
                [entry.profile.id]: {
                  registered: false,
                  error: message,
                  checkedAt: new Date().toISOString(),
                },
              }))
              errors.push(`${runtimeComputerName(entry)}: ${message}`)
            }
          }
          if (!disposed && !syncAgain) setError(errors.join('\n'))
        })().finally(async () => {
          syncPending = undefined
          if (syncAgain && !disposed) {
            syncAgain = false
            await sync()
          }
        })
        return syncPending
      }
      toggle.current = async (value) => {
        if (disposed || toggling) return
        toggling = true
        setBusy(true)
        setError('')
        try {
          if (value) {
            await ensureAndroidNotificationChannels(Notifications)
            const permissions = await Notifications.requestPermissionsAsync()
            if (disposed) return
            if (!permissions.granted)
              throw new Error('Allow notifications in system settings first')
          }
          await AsyncStorage.setItem(preferenceKey, String(value))
          if (disposed) return
          managed = true
          updateEnabled(value)
          registered.clear()
          await sync()
        } catch (error) {
          if (!disposed)
            setError(
              error instanceof Error
                ? error.message
                : uiText('Could not configure push notifications'),
            )
        } finally {
          toggling = false
          if (!disposed) setBusy(false)
        }
      }
      subscriptions.push(
        Notifications.addPushTokenListener((token) => {
          if (typeof token.data === 'string') {
            nativeToken = token.data
            registered.clear()
            void sync().catch(() => {
              if (!disposed) setError(uiText('Could not update the push token'))
            })
          }
        }),
      )
      setServer.current = async (id, value) => {
        if (disposed || toggling) return
        toggling = true
        setBusy(true)
        setError('')
        try {
          const next = value
            ? disabledServersRef.current.filter((server) => server !== id)
            : [...new Set([...disabledServersRef.current, id])]
          await AsyncStorage.setItem(serverPreferenceKey, JSON.stringify(next))
          if (disposed) return
          setDisabledServers(next)
          registered.delete(id)
          await sync()
        } catch {
          if (!disposed) setError(uiText('Could not update server notifications. Try again.'))
        } finally {
          toggling = false
          if (!disposed) setBusy(false)
        }
      }
      await preferences
      if (disposed) return
      const refresh = () => {
        void sync().catch(() => {
          if (!disposed)
            setError(uiText('Could not register push notifications. Check your connection.'))
        })
      }
      refreshRegistration.current = refresh
      let interval: ReturnType<typeof setInterval> | undefined
      const schedule = () => {
        clearInterval(interval)
        interval = AppState.currentState === 'active' ? setInterval(refresh, 5 * 60_000) : undefined
      }
      schedule()
      subscriptions.push({ remove: () => clearInterval(interval) })
      subscriptions.push(
        AppState.addEventListener('change', (state) => {
          schedule()
          if (state === 'active') {
            consumer.flush()
            registered.clear()
            refresh()
          }
        }),
      )
      refresh()
    }
    void initialize().catch((cause) => {
      if (!disposed) setError(diagnosticMessage(cause))
    })
    return () => {
      disposed = true
      subscriptions.forEach((subscription) => subscription.remove())
      toggle.current = async () => {}
      setServer.current = async () => {}
      refreshRegistration.current = () => {}
    }
  }, [supported])
  const value = useMemo(
    () => ({
      enabled,
      supported,
      busy,
      error: [responseError, error].filter(Boolean).join('\n'),
      permission,
      registrations,
      serverEnabled: (id: string) => !disabledServers.includes(id),
      setServerEnabled: (id: string, nextValue: boolean) => {
        void setServer.current(id, nextValue)
      },
      setEnabled: (nextValue: boolean) => {
        void toggle.current(nextValue)
      },
    }),
    [enabled, supported, busy, responseError, error, permission, registrations, disabledServers],
  )
  return <Context.Provider value={value}>{children}</Context.Provider>
}
