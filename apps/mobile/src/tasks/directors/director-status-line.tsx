import { useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  collectDirectorCrew,
  directorIsQuiet,
  directorV2Supported,
  isDirector,
  type Task,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { useTheme } from '../../ui/theme'
import {
  directorClientFromRuntime,
  mobileDirectorCrewSources,
  setDirectorQuiet,
} from './director-api'
import { resolveDirectorStatusLine } from './director-helpers'

/**
 * Live Director status line rendered at the bottom of the transcript, paired with the
 * clean-chat activity toggle and v2 quiet/reopen control.
 */
export function DirectorStatusLine({
  task,
  showActivity,
  onToggleActivity,
}: {
  task: Task
  showActivity: boolean
  onToggleActivity: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = isDirector(task)
  const v2 = directorV2Supported(runtime.snapshot)
  const quiet = directorIsQuiet(task)

  const crewSources = useMemo(
    () => (active ? mobileDirectorCrewSources(runtime) : null),
    [active, runtime],
  )
  const roster = useMemo(
    () =>
      active && crewSources
        ? collectDirectorCrew({
            captainTask: task,
            localRuntimeId: crewSources.localRuntimeId,
            localComputerName: crewSources.localComputerName,
            localProfileId: crewSources.localProfileId,
            localSnapshot: runtime.snapshot,
            fleetSources: crewSources.fleetSources,
          })
        : null,
    [active, crewSources, task, runtime.snapshot],
  )

  if (!active || !roster) return null

  const status = resolveDirectorStatusLine(task, roster.counts)
  const isRunning = task.status === 'running'
  const hairline = highContrast ? 1 : 0.5

  const statusMessage = (() => {
    switch (status.kind) {
      case 'live-status':
        return status.text
      case 'checkpoint':
        return status.text
      case 'unanswered':
        return uiText('The Director stopped without answering. Show its activity')
      case 'crew-counts': {
        const parts: string[] = []
        if (status.needsInput > 0) {
          parts.push(uiText('{value0} needs you', { value0: status.needsInput }))
        }
        if (status.running > 0) {
          parts.push(uiText('{value0} working', { value0: status.running }))
        }
        if (status.watching > 0) {
          parts.push(uiText('{value0} watching', { value0: status.watching }))
        }
        if (!parts.length && status.total > 0) {
          parts.push(uiText('{value0} threads in crew', { value0: status.total }))
        }
        return parts.join(' · ')
      }
      case 'idle':
        return isRunning ? uiText('Director is working') : ''
    }
  })()

  const toggleQuiet = async () => {
    if (busy || !runtime.connected || !v2) return
    setBusy(true)
    setError('')
    try {
      await setDirectorQuiet(directorClientFromRuntime(runtime), {
        taskId: task.id,
        action: quiet ? 'reopen' : 'quiet',
      })
      if (runtime.profile) await runtime.refreshRuntime(runtime.profile).catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View
      testID="Director status line"
      style={{
        gap: 6,
        paddingVertical: 6,
        paddingHorizontal: 10,
        borderRadius: designTokens.radius.control,
        borderWidth: hairline,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            flexGrow: 1,
            flexShrink: 1,
            minWidth: 160,
          }}
        >
          {isRunning ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <Icon
              name={status.kind === 'unanswered' ? 'error' : 'agents'}
              size={14}
              color={status.kind === 'unanswered' ? colors.warning : colors.muted}
            />
          )}
          {status.kind === 'unanswered' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText(
                'The Director stopped without answering. Show its activity',
              )}
              onPress={onToggleActivity}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 44,
                justifyContent: 'center',
                borderRadius: 8,
                backgroundColor: pressed ? colors.selection : 'transparent',
              })}
            >
              <Text style={[styles.text, { fontSize: 13, color: colors.warning }]}>
                {statusMessage}
              </Text>
            </Pressable>
          ) : (
            <Text style={[styles.muted, { flex: 1, fontSize: 13 }]} numberOfLines={2}>
              {statusMessage || uiText('Director ready')}
            </Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              showActivity ? uiText('Hide Director activity') : uiText('Show Director activity')
            }
            onPress={onToggleActivity}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 10,
              borderRadius: 10,
              borderWidth: hairline,
              borderColor: colors.border,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: pressed ? colors.selection : colors.elevated,
            })}
          >
            <Text style={[styles.muted, { fontSize: 12, fontWeight: '600', color: colors.text }]}>
              {showActivity ? uiText('Hide Director activity') : uiText('Show Director activity')}
            </Text>
          </Pressable>
          {v2 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                quiet ? uiText('Reopen Director updates') : uiText('Quiet Director')
              }
              disabled={busy || !runtime.connected}
              onPress={() => void toggleQuiet()}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 10,
                borderRadius: 10,
                borderWidth: hairline,
                borderColor: quiet ? colors.accent : colors.border,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: pressed ? colors.selection : colors.elevated,
              })}
            >
              <Icon
                name={quiet ? 'reopen' : 'pause'}
                size={13}
                color={quiet ? colors.accent : colors.muted}
              />
              <Text
                style={[
                  styles.muted,
                  {
                    fontSize: 12,
                    fontWeight: '600',
                    color: quiet ? colors.accent : colors.text,
                  },
                ]}
              >
                {quiet ? uiText('Quiet · Reopen') : uiText('Quiet')}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
