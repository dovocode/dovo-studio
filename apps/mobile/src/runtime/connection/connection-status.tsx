import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { ConnectionProgress } from './connection-progress'
import { runtimeSyncStatus, retryRuntimeSync, runtimeComputerName } from '@dovo/protocol'
import { attachmentUploadSchema, decodeResult } from '@dovo/protocol'
import { useApplicationState } from '../state/application-state'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Alert, View } from 'react-native'
import { router } from 'expo-router'
import { runtimeReachability } from '@dovo/protocol'
import { Text } from '../../ui/content/text'
import * as runtimeProvider from './provider'
import { useRuntime, type Runtime } from './provider'
import { sameRuntimeSlice, useRuntimeLiveRef, useSelectedRuntime } from './selector'
import { useOptionalMobileAccount } from './account-context'
import { Action } from '../../ui/controls/action'
import { Pill } from '../../ui/controls/pill'
import { Sheet } from '../../ui/layout/sheet'
import { useAction } from '../../ui/controls/use-action'
import { formatDateTime } from '../../ui/content/format-date'
import { useTheme } from '../../ui/theme'
import { useChromeInsets } from '../../ui/layout/chrome-insets'

/** Floating connection indicator: one quiet pill instead of a full-width banner. Tap to
 * reconnect; if the computer is still unreachable, the next tap explains why. */
export function ConnectionPill({ runtimeId }: { runtimeId?: string | null }) {
  const uiText = useInterfaceText()

  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const selectSummary = useCallback(
    (runtime: Runtime) => {
      const scoped = runtimeId
        ? runtime.overviews.filter((entry) => entry.profile.id === runtimeId)
        : runtime.overviews
      const unavailableIds: string[] = []
      const unauthorizedIds: string[] = []
      const savedIds: string[] = []
      const fallbackIds: string[] = []
      for (const entry of scoped) {
        if (runtimeReachability(entry) === 'offline') {
          unavailableIds.push(entry.profile.id)
          if (entry.unauthorized) unauthorizedIds.push(entry.profile.id)
        }
        const status = runtime.mutationStatus(entry.profile)
        if (status.pending > 0 && status.error !== null) savedIds.push(entry.profile.id)
        if (
          entry.connected &&
          runtimeSyncStatus(entry.profile.connection) !== undefined &&
          runtimeSyncStatus(entry.profile.connection) !== 'live'
        )
          fallbackIds.push(entry.profile.id)
      }
      return {
        ready: runtime.ready,
        scopedCount: scoped.length,
        unavailableCount: unavailableIds.length,
        savedCount: savedIds.length,
        fallbackCount: fallbackIds.length,
        noticeKey: JSON.stringify([
          runtimeId ?? '',
          unavailableIds.sort(),
          savedIds.sort(),
          fallbackIds.sort(),
        ]),
        unauthorizedKey: unauthorizedIds.sort().join(','),
        refreshAll: runtime.refreshAll,
      }
    },
    [runtimeId],
  )
  const summary = useSelectedRuntime(runtimeProvider, selectSummary, sameRuntimeSlice)
  const account = useOptionalMobileAccount()
  const { busy, error, act } = useAction()
  const [dismissedFor, setDismissedFor] = useState<string | null>(null)
  const [visibleFor, setVisibleFor] = useState<string | null>(null)
  const [attempted, setAttempted] = useApplicationState(false)
  const [details, setDetails] = useApplicationState(false)
  const hasSaved = summary.savedCount > 0
  const offline =
    summary.ready && (summary.unavailableCount > 0 || hasSaved || summary.fallbackCount > 0)
  const urgent = summary.unavailableCount > 0 || hasSaved
  const noticeKey = summary.noticeKey
  useEffect(() => {
    if (!offline) {
      setDismissedFor(null)
      setVisibleFor(null)
      setAttempted(false)
      setDetails(false)
      return
    }
    // Brief reconnects shouldn't flash an indicator while somebody is reading or typing.
    const timer = setTimeout(() => setVisibleFor(noticeKey), urgent ? 2500 : 15_000)
    return () => clearTimeout(timer)
  }, [offline, noticeKey, urgent])
  if (!offline || dismissedFor === noticeKey || (visibleFor !== noticeKey && !busy)) return null
  const currentOverviews = runtimeRef.current.overviews
  const scoped = runtimeId
    ? currentOverviews.filter((entry) => entry.profile.id === runtimeId)
    : currentOverviews
  const unavailable = scoped.filter((entry) => runtimeReachability(entry) === 'offline')
  const accountManaged = (entry: (typeof scoped)[number]) =>
    !!(
      account?.client.sessionId() &&
      (entry.profile.connection.accountSession === account.client.sessionId() ||
        entry.profile.connection.internet?.session === account.client.sessionId())
    )
  const revokedCount = unavailable.filter(
    (entry) => entry.unauthorized && !accountManaged(entry),
  ).length
  const renewing = unavailable.some((entry) => account?.recovery?.[entry.profile.id]?.pending)
  const subject =
    summary.unavailableCount === 1 && summary.scopedCount === 1
      ? 'Offline'
      : `${summary.unavailableCount} offline`
  // Reconnecting cannot fix a revoked pairing; say what will.
  const label =
    busy || renewing
      ? 'Reconnecting…'
      : summary.fallbackCount > 0 && !hasSaved && !summary.unavailableCount
        ? 'HTTP updates · Review'
        : hasSaved && !summary.unavailableCount
          ? 'Saved actions · Review'
          : revokedCount > 0
            ? 'Pairing expired · Pair again'
            : attempted
              ? `Still ${subject.toLowerCase()}`
              : `${subject} · Reconnect`
  const reconnect = () =>
    act(async () => {
      account?.retryRecovery?.()
      const liveScoped = runtimeId
        ? runtimeRef.current.overviews.filter((entry) => entry.profile.id === runtimeId)
        : runtimeRef.current.overviews
      for (const entry of liveScoped) retryRuntimeSync(entry.profile.connection)
      await summary.refreshAll()
      setAttempted(true)
    })
  return (
    <>
      <Pill
        testID="Connection details"
        icon="device"
        label={label}
        busy={busy}
        accessibilityHint={
          attempted || revokedCount > 0
            ? uiText('Shows connection details')
            : uiText('Reconnects. Touch and hold for details')
        }
        onPress={() =>
          attempted || revokedCount > 0 || hasSaved || summary.fallbackCount > 0
            ? setDetails(true)
            : reconnect()
        }
        onDismiss={() => {
          setDismissedFor(noticeKey)
          setDetails(false)
        }}
        onLongPress={() => setDetails(true)}
      />
      {details && (
        <ConnectionDetailsSheet
          runtimeId={runtimeId}
          busy={busy}
          error={error}
          act={act}
          reconnect={reconnect}
          onClose={() => setDetails(false)}
        />
      )}
    </>
  )
}

function ConnectionDetailsSheet({
  runtimeId,
  busy,
  error,
  act,
  reconnect,
  onClose,
}: {
  runtimeId?: string | null
  busy: boolean
  error: string
  act: ReturnType<typeof useAction>['act']
  reconnect: () => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const runtime = useRuntime()
  const account = useOptionalMobileAccount()
  const scoped = runtimeId
    ? runtime.overviews.filter((entry) => entry.profile.id === runtimeId)
    : runtime.overviews
  const unavailable = scoped.filter((entry) => runtimeReachability(entry) === 'offline')
  const saved = scoped.filter((entry) => {
    const status = runtime.mutationStatus(entry.profile)
    return status.pending > 0 && status.error !== null
  })
  const fallback = scoped.filter(
    (entry) =>
      entry.connected &&
      runtimeSyncStatus(entry.profile.connection) !== undefined &&
      runtimeSyncStatus(entry.profile.connection) !== 'live',
  )
  const accountManaged = (entry: (typeof scoped)[number]) =>
    !!(
      account?.client.sessionId() &&
      (entry.profile.connection.accountSession === account.client.sessionId() ||
        entry.profile.connection.internet?.session === account.client.sessionId())
    )
  const revoked = unavailable.filter((entry) => entry.unauthorized && !accountManaged(entry))
  return (
    <Sheet title={uiText('Connection')} onClose={onClose}>
      {!!error && (
        <Text selectable style={styles.error}>
          {error}
        </Text>
      )}
      <Text style={styles.text}>
        {revoked.length
          ? uiText(
              'This phone is no longer paired with a computer below. It was removed on that computer, or the runtime was reset. Pair it again from Devices in Settings.',
            )
          : fallback.length && !unavailable.length
            ? uiText(
                'Connected using HTTP updates. Live streaming is reconnecting or unavailable. Reconnect to retry it.',
              )
            : uiText(
                'Saved work stays available. Reconnect a computer to send messages or run commands there.',
              )}
      </Text>
      {saved.map((entry) => {
        const status = runtime.mutationStatus(entry.profile)
        const uploads = runtime.attachmentUploads(entry.profile)
        return (
          <View key={`saved:${entry.profile.id}`} style={{ gap: 6 }}>
            <Text style={styles.title}>
              <InterfaceText
                values={{ value0: runtimeComputerName(entry), value1: status.pending }}
              >
                {'{value0} · {value1} saved actions'}
              </InterfaceText>
            </Text>
            {!!status.error && (
              <Text selectable style={styles.error}>
                {status.error}
              </Text>
            )}
            {(status.actions ?? []).map((action) => (
              <View key={action.id} style={{ gap: 6, paddingVertical: 8 }}>
                <Text style={styles.title}>{action.label}</Text>
                {!!action.taskId && (
                  <Text style={styles.muted}>
                    <InterfaceText
                      values={{
                        value0:
                          entry.snapshot?.workspace.tasks.find((task) => task.id === action.taskId)
                            ?.title || action.taskId,
                      }}
                    >
                      {'Thread: {value0}'}
                    </InterfaceText>
                  </Text>
                )}
                {!!action.preview && (
                  <Text selectable style={styles.text}>
                    {action.preview}
                  </Text>
                )}
                {action.reviewRequired && (
                  <Text style={styles.error}>
                    <InterfaceText>
                      {'Computer access changed. This action may already have run.'}
                    </InterfaceText>
                  </Text>
                )}
                <Action
                  label={uiText('Retry action')}
                  disabled={busy || !entry.connected}
                  onPress={() => {
                    const retry = () =>
                      act(() =>
                        runtime.retryMutations(entry.profile, action.reviewRequired, action.id),
                      )
                    if (action.reviewRequired)
                      Alert.alert(
                        uiText('Retry this action?'),
                        uiText(
                          'Computer access changed. This action may already have run; retrying could repeat it. Check the computer before continuing.',
                        ),
                        [
                          { text: uiText('Cancel'), style: 'cancel' },
                          { text: uiText('Retry action'), onPress: retry },
                        ],
                      )
                    else retry()
                  }}
                />
                <Action
                  destructive
                  label={uiText('Discard action')}
                  secondary
                  disabled={busy}
                  onPress={() =>
                    Alert.alert(
                      uiText('Discard this action?'),
                      uiText(
                        'Unsent work will be removed from this phone. Actions already applied on the computer remain applied.',
                      ),
                      [
                        { text: uiText('Cancel'), style: 'cancel' },
                        {
                          text: uiText('Discard action'),
                          style: 'destructive',
                          onPress: () =>
                            act(() => runtime.discardMutations(entry.profile, action.id)),
                        },
                      ],
                    )
                  }
                />
              </View>
            ))}
            {status.pending > uploads.length && (
              <Action
                label={uiText('Retry saved actions')}
                disabled={busy || !entry.connected}
                onPress={() =>
                  status.reviewRequired
                    ? Alert.alert(
                        uiText('Retry saved actions on {value0}?', {
                          value0: runtimeComputerName(entry),
                        }),
                        uiText(
                          'Access to this computer was renewed. Some saved actions may already have run and retrying could repeat them. Check the computer before continuing. Messages keep their original delivery identity.',
                        ),
                        [
                          { text: uiText('Cancel'), style: 'cancel' },
                          {
                            text: uiText('Retry actions'),
                            onPress: () => act(() => runtime.retryMutations(entry.profile, true)),
                          },
                        ],
                      )
                    : act(() => runtime.retryMutations(entry.profile))
                }
              />
            )}
            {status.pending > uploads.length && (
              <Action
                destructive
                label={uiText('Discard saved actions')}
                disabled={busy}
                onPress={() =>
                  Alert.alert(
                    uiText('Discard saved actions?'),
                    uiText(
                      'Actions already applied on the computer will remain applied. Unsent actions will be removed from this phone.',
                    ),
                    [
                      { text: uiText('Cancel'), style: 'cancel' },
                      {
                        text: uiText('Discard'),
                        style: 'destructive',
                        onPress: () => act(() => runtime.discardMutations(entry.profile)),
                      },
                    ],
                  )
                }
              />
            )}
            {uploads.map((item) => {
              const parsed = decodeResult(attachmentUploadSchema, item.input)
              const input = parsed.success ? parsed.data : null
              const title = input
                ? entry.snapshot?.workspace.tasks.find((task) => task.id === input.taskId)?.title
                : undefined
              return (
                <View key={item.id} style={{ gap: 6 }}>
                  <Text selectable>
                    {input
                      ? `${input.name}${title ? ` · ${title}` : ''}${input.queuedMessageId ? uiText(' · queued edit') : ''}`
                      : uiText('Saved attachment')}
                  </Text>
                  <Text style={styles.muted}>
                    <InterfaceText>
                      {
                        'Attach to the task’s current draft or discard the upload. Existing files remain unchanged.'
                      }
                    </InterfaceText>
                  </Text>
                  <Action
                    label={uiText('Attach to current task draft')}
                    disabled={busy || !entry.connected || !input}
                    onPress={() =>
                      Alert.alert(
                        uiText('Attach saved file?'),
                        uiText(
                          'This adds the saved file to the current draft of its original task. It does not modify a queued message.',
                        ),
                        [
                          { text: uiText('Cancel'), style: 'cancel' },
                          {
                            text: uiText('Attach'),
                            onPress: () =>
                              act(() => runtime.recoverAttachment(entry.profile, item.id)),
                          },
                        ],
                      )
                    }
                  />
                  <Action
                    destructive
                    label={uiText('Discard saved upload')}
                    disabled={busy || !entry.connected}
                    onPress={() =>
                      Alert.alert(
                        uiText('Discard saved upload?'),
                        uiText(
                          'This permanently abandons this upload. An attachment already saved in a message or draft is not removed.',
                        ),
                        [
                          { text: uiText('Cancel'), style: 'cancel' },
                          {
                            text: uiText('Discard'),
                            style: 'destructive',
                            onPress: () =>
                              act(() => runtime.discardAttachment(entry.profile, item.id)),
                          },
                        ],
                      )
                    }
                  />
                </View>
              )
            })}
          </View>
        )
      })}
      {scoped.map((entry) => (
        <View key={entry.profile.id} style={{ gap: 6 }}>
          <Text style={styles.title}>{runtimeComputerName(entry)}</Text>
          <ConnectionProgress
            entry={entry}
            recovering={account?.recovery?.[entry.profile.id]?.pending}
          />
          {!entry.connected && (
            <Text selectable style={styles.muted}>
              {entry.profile.connection.address}
            </Text>
          )}
          {!!entry.lastSeen && (
            <Text style={styles.muted}>
              <InterfaceText values={{ value0: formatDateTime(entry.lastSeen) }}>
                {'Last connected {value0}'}
              </InterfaceText>
            </Text>
          )}
          {!!entry.error && (
            <Text selectable style={styles.error}>
              {entry.error}
            </Text>
          )}
          {!!account?.recovery?.[entry.profile.id]?.error && (
            <Text selectable style={styles.error}>
              <InterfaceText values={{ value0: account.recovery[entry.profile.id]?.error }}>
                {'Dovo Connect: {value0}'}
              </InterfaceText>
            </Text>
          )}
        </View>
      ))}
      <Action wide label={uiText('Reconnect')} disabled={busy} onPress={reconnect} />
      <Action
        label={revoked.length ? uiText('Pair again') : uiText('Open settings')}
        secondary
        disabled={busy}
        onPress={() => {
          onClose()
          router.navigate('/settings/devices', { withAnchor: true })
        }}
      />
    </Sheet>
  )
}

/** Pins floating pills just above whatever follows in the layout (composer or tab bar). */
export function FloatingPills({ children }: { children: ReactNode }) {
  const { bottom } = useChromeInsets()
  return (
    <View style={{ height: 0, zIndex: 10 }}>
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          bottom: bottom + 10,
          left: 0,
          right: 0,
          alignItems: 'center',
          gap: 8,
        }}
      >
        {children}
      </View>
    </View>
  )
}
