import { Apns, apnsConfig } from '@dovo/push'
import {
  activityPayload,
  liveActivityPriority,
  parseNotificationQuestion,
  notificationQuestionCategory,
  type RelayMessage,
  type RelayNotification,
} from '@dovo/protocol'
import { applicationDefault, initializeApp } from 'firebase-admin/app'
import { getMessaging } from 'firebase-admin/messaging'

export type DeliveryResult = { delivered: boolean; invalidToken: boolean }

/** Thrown before any provider network request is sent, so retries are safe. */
export class RelayConfigurationError extends Error {}
/** The provider answered and refused the notification, so a retry cannot deliver it twice. */
export class ProviderRejectionError extends Error {}
const appleRefusalStatuses = new Set([400, 403, 404, 405, 413, 429])
/** Other 5xx answers do not prove that Apple dropped the notification. */
const appleRefused = ({ status, reason }: { status: number; reason?: string }) =>
  appleRefusalStatuses.has(status) ||
  (status === 503 && (reason === 'ServiceUnavailable' || reason === 'Shutdown'))
/** The Firebase SDK resends after a lost reply or a 503 and reports only the last answer. Rate limits,
 * outages and expired credentials can follow a delivered attempt. These answers cannot, because they
 * reject the message or its sender on every attempt. */
const firebaseRefusals = new Set<unknown>([
  'messaging/invalid-argument',
  'messaging/mismatched-credential',
])
export function appleNotificationPayload(value: RelayNotification) {
  const question = parseNotificationQuestion(value.data)
  return {
    aps: {
      alert: {
        title: value.title,
        body: value.body,
        ...(value.data.project ? { subtitle: value.data.project } : {}),
      },
      sound: 'default',
      ...(value.data.kind === 'input' && value.data.inputType === 'question'
        ? { category: question ? notificationQuestionCategory(question) : 'dovo-question' }
        : value.data.kind === 'input' && value.data.inputType === 'approval'
          ? { category: 'dovo-approval' }
          : {}),
      'thread-id': `${value.data.runtimeId}:${value.data.taskId}`,
    },
    ...value.data,
  }
}
export function androidNotificationChannelId(data: RelayNotification['data']): string {
  if (data.kind === 'input') return 'dovo-urgent-approvals'
  if (data.kind === 'failed') return 'dovo-failures'
  if (data.kind === 'done') return 'dovo-completed-turns'
  return 'dovo-tasks'
}

export function androidNotificationPayload(value: RelayNotification) {
  const approval = value.data.kind === 'input' && value.data.inputType === 'approval'
  // Android draws a notification block itself in the background, so the app cannot add actions.
  const drawnByApp = approval || !!parseNotificationQuestion(value.data)
  return {
    token: value.token,
    ...(drawnByApp ? {} : { notification: { title: value.title, body: value.body } }),
    data: Object.fromEntries(
      Object.entries({
        ...value.data,
        notificationId: value.id,
        title: value.title,
        message: value.body,
        ...(approval ? { categoryId: 'dovo-approval' } : {}),
      }).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    ),
    android: {
      priority: 'high' as const,
      ttl: 3_600_000,
      ...(drawnByApp
        ? {}
        : {
            notification: {
              channelId: androidNotificationChannelId(value.data),
              tag: value.id,
              sound: 'default',
            },
          }),
    },
  }
}
export function createDelivery(env = process.env) {
  const sandbox = apnsConfig(env, 'sandbox')
  const production = apnsConfig(env, 'production')
  const apple = {
    sandbox: sandbox ? new Apns(sandbox) : undefined,
    production: production ? new Apns(production) : undefined,
  }
  const firebase =
    env.GOOGLE_APPLICATION_CREDENTIALS || env.DOVO_FCM_PROJECT_ID
      ? getMessaging(
          initializeApp({ credential: applicationDefault(), projectId: env.DOVO_FCM_PROJECT_ID }),
        )
      : undefined
  return {
    platforms: { ios: !!(apple.sandbox || apple.production), android: !!firebase },
    close() {
      apple.sandbox?.close()
      apple.production?.close()
    },
    async send(value: RelayMessage): Promise<DeliveryResult> {
      if (value.platform === 'ios') {
        const provider = apple[value.environment]
        if (!provider)
          throw new RelayConfigurationError(
            `Apple ${value.environment} push is not configured on this relay`,
          )
        const result =
          'kind' in value
            ? await provider.sendLiveActivity(
                value.token,
                activityPayload(value.props, value.event === 'end', value.timestamp * 1000),
                value.id,
                liveActivityPriority(value.props, value.event === 'end'),
              )
            : await provider.sendAlert(value.token, appleNotificationPayload(value), value.id)
        if (result.status === 200) return { delivered: true, invalidToken: false }
        if (
          result.status === 410 ||
          result.reason === 'BadDeviceToken' ||
          result.reason === 'DeviceTokenNotForTopic'
        )
          return { delivered: false, invalidToken: true }
        if (appleRefused(result))
          throw new ProviderRejectionError(
            'Apple rejected the notification; check relay credentials',
          )
        throw new Error('Apple did not confirm the notification')
      }
      if (!firebase)
        throw new RelayConfigurationError('Firebase push is not configured on this relay')
      try {
        await firebase.send(androidNotificationPayload(value))
        return { delivered: true, invalidToken: false }
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? error.code : undefined
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        )
          return { delivered: false, invalidToken: true }
        if (firebaseRefusals.has(code))
          throw new ProviderRejectionError('Firebase rejected the notification')
        throw new Error('Firebase delivery failed; check relay credentials and connectivity')
      }
    },
  }
}
