import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useScreenActive } from '../../runtime/state/app-active'
import { useCallback, useState } from 'react'
import { Pressable, View, ActivityIndicator } from 'react-native'
import { clientScopeKey } from '@dovo/client-runtime'
import { pipelineSignal, taskWaitingSchema, type taskWaitingRequestSchema } from '@dovo/protocol'
import { useTaskWaiting } from '@dovo/studio-core'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useTheme } from '../../ui/theme'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { openAppLink } from '../../ui/content/open-link'
import { useLinkOrigin } from '../../ui/content/link-origin'

const selectTaskPipelineRuntime = (runtime: Runtime) => ({
  call: runtime.call,
  connected: runtime.connected,
  connection: runtime.connection,
})
export function TaskPipelineProgress({ taskId, active }: { taskId: string; active: boolean }) {
  const uiText = useInterfaceText()

  const { call, connected, connection } = useSelectedRuntime(
    runtimeProvider,
    selectTaskPipelineRuntime,
  )
  const foreground = useScreenActive()
  const { colors, styles, highContrast, typography } = useTheme()
  const origin = useLinkOrigin(taskId)
  const [linkError, setLinkError] = useState('')
  const read = useCallback(
    (input: typeof taskWaitingRequestSchema.Type) =>
      call('/api/tasks/waiting', input, taskWaitingSchema),
    [call],
  )
  const { data, error } = useTaskWaiting(
    taskId,
    connected,
    read,
    JSON.stringify([clientScopeKey(connection), taskId]),
    active && foreground,
  )
  const pipelines = data?.dependencies.filter((item) => item.kind === 'pipeline') ?? []
  if (!pipelines.length) return null
  const hairline = highContrast ? 1 : 0.5
  return (
    <View
      accessibilityLabel={uiText('Pipeline progress')}
      style={{
        backgroundColor: colors.surface,
        borderRadius: 14,
        borderWidth: highContrast ? 1 : 0,
        borderColor: colors.border,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingHorizontal: 14,
          paddingTop: 10,
          paddingBottom: 6,
        }}
      >
        <Text
          style={{
            fontSize: 12,
            lineHeight: 15,
            fontWeight: '600',
            color: colors.muted,
          }}
        >
          <InterfaceText>{'Watching pipelines'}</InterfaceText>
        </Text>
        {pipelines.length > 1 && (
          <Text
            style={{
              fontSize: 11,
              lineHeight: 15,
              color: colors.muted,
              fontVariant: ['tabular-nums'],
            }}
          >
            {pipelines.length}
          </Text>
        )}
      </View>
      {pipelines.map((item, index) => {
        const progress = item.progress
        const measured = progress && progress.total > 0 && !progress.partial
        const signal = pipelineSignal(item.status)
        const toneColor = {
          success: colors.success,
          danger: colors.error,
          warning: colors.warning,
          info: colors.accent,
          neutral: colors.muted,
        }[signal.tone]
        const notice = !connected
          ? uiText('Offline · Last known progress')
          : error || item.pausedReason || item.error
        return (
          <View key={JSON.stringify([item.repositoryId, item.target])}>
            {index > 0 && (
              <View
                style={{
                  height: hairline,
                  backgroundColor: colors.border,
                  marginHorizontal: 14,
                }}
              />
            )}
            <View style={{ paddingHorizontal: 14, paddingTop: 4, paddingBottom: 11, gap: 6 }}>
              <Pressable
                accessibilityRole="link"
                onPress={() => {
                  setLinkError('')
                  void openAppLink(item.url, false, origin).catch((cause) =>
                    setLinkError(String(cause)),
                  )
                }}
                style={({ pressed }) => ({
                  gap: 4,
                  borderRadius: 8,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      backgroundColor: toneColor,
                      flexShrink: 0,
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.text,
                      {
                        flex: 1,
                        minWidth: 0,
                        fontSize: 14,
                        lineHeight: 18,
                        fontWeight: '600',
                      },
                    ]}
                  >
                    {item.project} · {item.label}
                  </Text>
                  {!measured && <ActivityIndicator size="small" color={toneColor} />}
                  <Icon name="next" size={12} color={colors.muted} />
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    columnGap: 8,
                    rowGap: 2,
                    paddingLeft: 15,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: '500',
                      color: signal.tone === 'neutral' ? colors.muted : toneColor,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {measured
                      ? uiText('{value0}/{value1} jobs · ', {
                          value0: progress.completed,
                          value1: progress.total,
                        })
                      : ''}
                    {signal.label}
                  </Text>
                  {item.revision && (
                    <Text
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        color: colors.muted,
                        fontFamily: typography?.monospaceFontFamily,
                      }}
                    >
                      {uiText('Commit {value0}', { value0: item.revision.slice(0, 8) })}
                    </Text>
                  )}
                  {item.attempt && (
                    <Text
                      style={{
                        fontSize: 12,
                        lineHeight: 16,
                        color: colors.muted,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {uiText('Attempt {value0}', { value0: item.attempt })}
                    </Text>
                  )}
                </View>
              </Pressable>
              <View
                accessibilityRole="progressbar"
                accessibilityLabel={uiText('{value0} jobs', { value0: item.label })}
                accessibilityValue={
                  measured
                    ? { min: 0, max: progress.total, now: progress.completed }
                    : { text: 'Waiting for job progress' }
                }
                style={{
                  height: 3,
                  borderRadius: 999,
                  overflow: 'hidden',
                  backgroundColor: colors.elevated,
                  marginTop: 2,
                }}
              >
                {measured && (
                  <View
                    style={{
                      height: 3,
                      borderRadius: 999,
                      width: `${(100 * progress.completed) / progress.total}%`,
                      backgroundColor: toneColor,
                    }}
                  />
                )}
              </View>
              {!!notice && (
                <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>{notice}</Text>
              )}
            </View>
          </View>
        )
      })}
      {!!linkError && (
        <View style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
          <Text style={[styles.muted, { fontSize: 12, lineHeight: 16, color: colors.error }]}>
            {linkError}
          </Text>
        </View>
      )}
    </View>
  )
}
