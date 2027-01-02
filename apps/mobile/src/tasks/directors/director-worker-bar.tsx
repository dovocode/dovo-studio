import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { directorWorkerClaim, type Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { router } from 'expo-router'
import { useRuntime } from '../../runtime/connection/provider'
import { taskHref } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { useTheme } from '../../ui/theme'
import {
  claimDirectorThreads,
  directorClientForProfile,
  directorClientFromRuntime,
  findOverviewForRuntime,
  releaseDirectorThread,
  wakeDirector,
} from './director-api'

/**
 * Compact top bar shown on worker threads managed by a Director.
 * 1-click Give back runs on the worker's own computer so it works even when the Director is offline.
 */
export function DirectorWorkerBar({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const claim = directorWorkerClaim(task)
  const [busy, setBusy] = useState<'resume' | 'release' | 'ask' | ''>('')
  const [error, setError] = useState('')

  if (!claim) return null

  const hairline = highContrast ? 1 : 0.5
  const directorName = claim.directorTitle?.trim() || uiText('Director')
  const directorOverview = findOverviewForRuntime(runtime.overviews, claim.directorRuntimeId)
  const workerRuntimeId =
    runtime.snapshot?.runtimeId ??
    runtime.profile?.connection.runtimeId ??
    runtime.profile?.id ??
    'local'

  const handleRelease = async () => {
    if (busy || !runtime.connected) return
    setBusy('release')
    setError('')
    try {
      const result = await releaseDirectorThread(directorClientFromRuntime(runtime), {
        target: { runtimeId: workerRuntimeId, threadId: task.id },
        claimId: claim.claimId,
        reason: 'User took this thread back.',
      })
      if (runtime.profile) await runtime.refreshRuntime(runtime.profile).catch(() => undefined)
      if (directorOverview?.profile && directorOverview.profile.id !== runtime.profile?.id) {
        await runtime.refreshRuntime(directorOverview.profile).catch(() => undefined)
      }
      if (!result.released) {
        throw new Error(uiText('Could not update thread'))
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const handleResume = async () => {
    if (busy) return
    if (!directorOverview || !directorOverview.connected) {
      setError(uiText('Director computer is offline. Reconnect it to resume management.'))
      return
    }
    setBusy('resume')
    setError('')
    try {
      const client = directorClientForProfile(runtime, directorOverview.profile)
      if (claim.pausedByUser) {
        const result = await claimDirectorThreads(client, {
          taskId: claim.directorTaskId,
          targets: [{ runtimeId: workerRuntimeId, threadId: task.id }],
          forceTransfer: false,
        })
        const failed = result.results.find((item) => !item.ok)
        if (failed && !failed.ok) {
          throw new Error(failed.reason || uiText('Could not update thread'))
        }
        if (!result.results.length) {
          throw new Error(uiText('Could not update thread'))
        }
      } else {
        const result = await wakeDirector(client, {
          taskId: claim.directorTaskId,
          ref: { runtimeId: workerRuntimeId, threadId: task.id },
        })
        if (!result.queued) {
          throw new Error(result.reason || uiText('Could not run the action'))
        }
      }
      if (runtime.profile) await runtime.refreshRuntime(runtime.profile).catch(() => undefined)
      await runtime.refreshRuntime(directorOverview.profile).catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const handleAsk = () => {
    const targetRuntimeId = directorOverview?.profile.id ?? runtime.activeId
    if (!targetRuntimeId) return
    router.push(taskHref(targetRuntimeId, claim.directorTaskId))
  }

  return (
    <View
      testID="Director worker bar"
      style={{
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderBottomWidth: hairline,
        borderBottomColor: colors.border,
        backgroundColor: colors.surface,
        gap: 6,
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
            gap: 6,
            flexGrow: 1,
            flexShrink: 1,
            minWidth: 150,
          }}
        >
          <Icon
            name="agents"
            size={14}
            color={claim.pausedByUser ? colors.warning : colors.accent}
          />
          <Text numberOfLines={2} style={[styles.text, { flex: 1, fontSize: 13 }]}>
            {claim.pausedByUser
              ? uiText('{value0} · Paused by you', { value0: directorName })
              : uiText('{value0} · Runs this thread', { value0: directorName })}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Resume Director on this thread')}
            disabled={!!busy || !directorOverview?.connected}
            onPress={() => void handleResume()}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 10,
              borderRadius: designTokens.radius.control,
              borderWidth: hairline,
              borderColor: claim.pausedByUser ? colors.accent : colors.border,
              backgroundColor: pressed ? colors.selection : colors.elevated,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <Text
              style={[
                styles.text,
                {
                  fontSize: 12,
                  fontWeight: '600',
                  color: claim.pausedByUser ? colors.accent : colors.text,
                },
              ]}
            >
              {busy === 'resume' ? uiText('Resuming…') : uiText('Resume')}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Give thread back from Director')}
            disabled={!!busy || !runtime.connected}
            onPress={() => void handleRelease()}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 10,
              borderRadius: designTokens.radius.control,
              borderWidth: hairline,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.selection : colors.elevated,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <Text style={[styles.text, { fontSize: 12, fontWeight: '600' }]}>
              {busy === 'release' ? uiText('Giving back…') : uiText('Give back')}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Ask Director')}
            disabled={!!busy}
            onPress={handleAsk}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 10,
              borderRadius: designTokens.radius.control,
              borderWidth: hairline,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.selection : colors.elevated,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <Text style={[styles.text, { fontSize: 12, fontWeight: '600' }]}>{uiText('Ask')}</Text>
          </Pressable>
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
