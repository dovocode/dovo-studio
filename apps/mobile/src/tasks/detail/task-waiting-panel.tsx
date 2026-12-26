import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useScreenActive } from '../../runtime/state/app-active'
import { taskHref } from '../../shell/task-route'
import { useLinkOrigin } from '../../ui/content/link-origin'
import { useCallback, useState } from 'react'
import { Alert, Pressable, View } from 'react-native'
import {
  forgePullTarget,
  pullRepositoryIdentity,
  resolveThreadRuntime,
  taskWaitingSchema,
  type taskWaitingRequestSchema,
} from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import { clientScopeKey } from '@dovo/client-runtime'
import { router } from 'expo-router'
import { issueHref, jiraIssueHref, pipelineHref } from '../../shell/source-route'
import { useSheetNavigation } from '../../ui/layout/sheet'
import { useTaskWaiting } from '@dovo/studio-core'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useRuntimeLiveRef, useSelectedRuntime } from '../../runtime/connection/selector'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { openAppLink } from '../../ui/content/open-link'
import { useTheme } from '../../ui/theme'

const iconTarget = {
  minWidth: designTokens.touchTarget,
  minHeight: designTokens.touchTarget,
  alignItems: 'center',
  justifyContent: 'center',
} as const

const selectTaskWaitingRuntime = (runtime: Runtime) => ({
  call: runtime.call,
  connected: runtime.connected,
  connection: runtime.connection,
  activeId: runtime.activeId,
})
export function TaskWaitingPanel({
  taskId,
  onPull,
}: {
  taskId: string
  onPull?: (url: string) => void
}) {
  const uiText = useInterfaceText()

  const active = useScreenActive()
  const origin = useLinkOrigin(taskId)
  const { call, connected, connection, activeId } = useSelectedRuntime(
    runtimeProvider,
    selectTaskWaitingRuntime,
  )
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const { styles, colors, highContrast } = useTheme()
  const [linkError, setLinkError] = useState('')
  const navigateAfterSheet = useSheetNavigation()
  const open = (
    url: string,
    dependency?: { kind: 'pull' | 'pipeline' | 'thread'; repositoryId: string; target: string },
  ) => {
    setLinkError('')
    const snapshot = runtimeRef.current.snapshot
    const pull = forgePullTarget(
      url,
      (snapshot?.workspace.repositories ?? []).map((repo) => ({
        identity: pullRepositoryIdentity(repo),
      })),
    )
    if (pull && onPull) {
      onPull(url)
      return
    }
    const work = snapshot?.workspace.tasks.find((task) => task.id === taskId)?.workItem
    if (activeId && dependency?.kind === 'pipeline') {
      navigateAfterSheet(() =>
        router.push(pipelineHref(activeId, dependency.repositoryId, dependency.target, url)),
      )
    } else if (activeId && pull) {
      navigateAfterSheet(() => {
        void openAppLink(url, false, origin).catch((cause) => setLinkError(String(cause)))
      })
    } else if (activeId && work?.url === url) {
      const task = snapshot?.workspace.tasks.find((task) => task.id === taskId)
      if (!task) return
      const href =
        work.kind === 'pipeline'
          ? pipelineHref(activeId, task.repositoryId, work.id, url)
          : work.jiraSourceId
            ? jiraIssueHref(activeId, work.jiraSourceId, work.id, url)
            : issueHref(activeId, task.repositoryId, work.id, url)
      navigateAfterSheet(() => router.push(href))
    } else
      navigateAfterSheet(() => {
        void openAppLink(url, false, origin).catch((cause) => setLinkError(String(cause)))
      })
  }
  const read = useCallback(
    (input: typeof taskWaitingRequestSchema.Type) =>
      call('/api/tasks/waiting', input, taskWaitingSchema),
    [call],
  )
  const { data, error, busy, refresh } = useTaskWaiting(
    taskId,
    connected,
    read,
    JSON.stringify([clientScopeKey(connection), taskId]),
    active,
  )
  const watchingUrls = new Set(data?.dependencies.map((item) => item.url))
  const related = data?.related?.filter((item) => !watchingUrls.has(item.url)) ?? []
  if (connected && !error && !linkError && !data?.dependencies.length && !related.length)
    return null
  return (
    <View
      accessibilityLabel={uiText('Related items and watchers')}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        gap: 4,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
      }}
    >
      {!connected && (
        <Text style={styles.muted}>
          {data
            ? uiText(
                'Offline · showing last loaded waiting items. Connect this computer to refresh or stop watching.',
              )
            : uiText('Offline · connect this computer to load waiting items.')}
        </Text>
      )}
      {linkError && (
        <Text accessibilityRole="alert" style={[styles.error, { width: '100%' }]}>
          {linkError}
        </Text>
      )}
      {error && (
        <Text accessibilityRole="alert" style={[styles.error, { width: '100%' }]}>
          {error}
        </Text>
      )}
      {!!related.length && (
        <Text style={[styles.caption, { width: '100%' }]}>
          <InterfaceText>{'Related to this thread'}</InterfaceText>
        </Text>
      )}
      {related.map((item) => (
        <Pressable
          key={item.url}
          accessibilityRole="link"
          accessibilityLabel={uiText('Open {value0}', { value0: item.label })}
          onPress={() => open(item.url)}
          style={({ pressed }) => ({
            minHeight: designTokens.touchTarget,
            justifyContent: 'center',
            borderWidth: highContrast ? 1 : 0,
            borderColor: colors.border,
            borderRadius: designTokens.radius.card,
            backgroundColor: pressed ? colors.selection : colors.surface,
            maxWidth: '100%',
            paddingHorizontal: 12,
            paddingVertical: 8,
          })}
        >
          <Text numberOfLines={1} style={[styles.text, { fontSize: 14, lineHeight: 20 }]}>
            {item.project} · {item.label}
          </Text>
        </Pressable>
      ))}
      {!!data?.dependencies.length && (
        <Text style={[styles.caption, { width: '100%' }]}>
          <InterfaceText>{'Watching · Dovo monitors these for updates'}</InterfaceText>
        </Text>
      )}
      {data?.dependencies.map((item) => (
        <View
          key={JSON.stringify([item.kind, item.runtimeId, item.repositoryId, item.target])}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            borderWidth: highContrast ? 1 : 0,
            borderColor: colors.border,
            borderRadius: designTokens.radius.card,
            backgroundColor: colors.surface,
            overflow: 'hidden',
            maxWidth: '100%',
          }}
        >
          <Pressable
            accessibilityRole={item.kind === 'thread' ? 'button' : 'link'}
            accessibilityLabel={uiText('Open {value0}{value1}', {
              value0: item.label,
              value1: item.pausedReason ? `, ${item.pausedReason}` : '',
            })}
            onPress={() => {
              if (item.kind !== 'thread') {
                open(item.url, item)
                return
              }
              const runtimeId =
                !item.runtimeId || item.runtimeId === 'local' ? activeId : item.runtimeId
              const { profiles, overviews, snapshot } = runtimeRef.current
              const owner =
                resolveThreadRuntime(
                  { runtimeId, runtimeIdentity: item.runtimeIdentity },
                  profiles,
                  overviews,
                )?.id ?? runtimeId
              if (!owner || !activeId) {
                setLinkError('Connect the owning computer to open this thread')
                return
              }
              navigateAfterSheet(() =>
                router.push(
                  taskHref(
                    owner,
                    item.target,
                    undefined,
                    {
                      runtimeId: activeId,
                      runtimeIdentity: snapshot?.runtimeId ?? connection?.runtimeId,
                      taskId,
                      title:
                        snapshot?.workspace.tasks.find((task) => task.id === taskId)?.title ??
                        uiText('Parent thread'),
                    },
                    item.runtimeIdentity,
                  ),
                ),
              )
            }}
            style={({ pressed }) => ({
              minHeight: designTokens.touchTarget,
              flexShrink: 1,
              paddingLeft: 12,
              paddingRight: 8,
              paddingVertical: 8,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Icon name="preview" size={16} color={colors.muted} />
            <View style={{ flexShrink: 1 }}>
              <Text numberOfLines={1} style={[styles.text, { fontSize: 14, lineHeight: 20 }]}>
                {item.project} · {item.label}
              </Text>
              {item.kind === 'thread' && <Text style={styles.muted}>{item.status}</Text>}
              {item.kind === 'pipeline' && (
                <Text numberOfLines={1} style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                  {item.lastSuccessAt
                    ? uiText('Last successful poll {value0}', {
                        value0: new Date(item.lastSuccessAt).toLocaleString(),
                      })
                    : uiText('No recorded successful poll')}
                </Text>
              )}
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Stop watching {value0}', { value0: item.label })}
            disabled={!connected || busy}
            accessibilityState={{ disabled: !connected || busy }}
            style={({ pressed }) => ({
              ...iconTarget,
              backgroundColor: pressed ? colors.selection : 'transparent',
              opacity: busy || !connected ? 0.4 : 1,
            })}
            onPress={() =>
              Alert.alert(
                uiText('Stop watching {value0}?', { value0: item.label }),
                uiText('This stops monitoring this item for this thread.'),
                [
                  { text: uiText('Cancel'), style: 'cancel' },
                  {
                    text: uiText('Stop watching'),
                    style: 'destructive',
                    onPress: () =>
                      void refresh({
                        kind: item.kind,
                        ...(item.runtimeId ? { runtimeId: item.runtimeId } : {}),
                        repositoryId: item.repositoryId,
                        target: item.target,
                      }),
                  },
                ],
              )
            }
          >
            <Icon name="close" size={14} color={colors.muted} />
          </Pressable>
          {item.pausedReason && (
            <Text
              accessibilityLabel={item.pausedReason}
              style={[styles.muted, { paddingRight: 12 }]}
            >
              <InterfaceText>{'Paused'}</InterfaceText>
            </Text>
          )}
          {item.error && (
            <Text numberOfLines={2} style={[styles.error, { flexShrink: 1, paddingRight: 12 }]}>
              {item.error}
            </Text>
          )}
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Refresh waiting items')}
        disabled={!connected || busy}
        onPress={() => void refresh()}
        accessibilityState={{ disabled: !connected || busy }}
        style={({ pressed }) => ({
          ...iconTarget,
          borderRadius: designTokens.radius.card,
          backgroundColor: pressed ? colors.selection : 'transparent',
          opacity: busy || !connected ? 0.4 : 1,
        })}
      >
        <Icon name="refresh" size={16} color={colors.muted} />
      </Pressable>
    </View>
  )
}
