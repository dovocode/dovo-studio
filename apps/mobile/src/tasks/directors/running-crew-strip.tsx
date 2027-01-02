import { useMemo, useState } from 'react'
import { Alert, Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  collectDirectorCrew,
  isDirector,
  responses,
  taskFamilyRunToken,
  type DirectorCrewMember,
  type Task,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { router } from 'expo-router'
import { useRuntime } from '../../runtime/connection/provider'
import { useForegroundInterval } from '../../runtime/state/app-active'
import { taskHref } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { useTheme } from '../../ui/theme'
import { findOverviewForRuntime, mobileDirectorCrewSources } from './director-api'
import { formatElapsedCompact, memberRoleKind, selectRunningCrewChips } from './director-helpers'

/**
 * Compact horizontally scrollable running-crew strip mounted above the Director composer
 * (outside blocking checks). Stop all stops only owned delegated crew, never managed or watched.
 */
export function RunningCrewStrip({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const [stopping, setStopping] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const active = isDirector(task)
  const hairline = highContrast ? 1 : 0.5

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

  const { chips, stoppableCrewCount } = useMemo(
    () =>
      roster
        ? selectRunningCrewChips(roster.crew, roster.watching)
        : { chips: [], stoppableCrewCount: 0 },
    [roster],
  )

  useForegroundInterval(() => setNow(Date.now()), chips.length > 0 ? 5000 : null)

  if (!active || !chips.length) return null

  const openMember = (member: DirectorCrewMember) => {
    const overview = findOverviewForRuntime(runtime.overviews, member.runtimeId, member.profileId)
    const targetRuntimeId = overview?.profile.id ?? member.profileId ?? runtime.activeId
    if (!targetRuntimeId) return
    router.push(taskHref(targetRuntimeId, member.threadId))
  }

  const confirmStopAllCrew = () => {
    if (stopping || !runtime.connected || stoppableCrewCount === 0) return
    Alert.alert(
      uiText('Stop running crew?'),
      uiText('Stop {value0} delegated crew thread(s). Managed and watched threads keep running.', {
        value0: stoppableCrewCount,
      }),
      [
        { text: uiText('Cancel'), style: 'cancel' },
        {
          text: uiText('Stop crew'),
          style: 'destructive',
          onPress: () => {
            setStopping(true)
            const runToken = taskFamilyRunToken(runtime.snapshot?.workspace?.tasks ?? [], task.id)
            void runtime
              .call('/api/tasks/stop-agents', { id: task.id, runToken }, responses.ok)
              .then(() =>
                runtime.profile
                  ? runtime.refreshRuntime(runtime.profile).catch(() => undefined)
                  : undefined,
              )
              .catch((cause) => {
                Alert.alert(
                  uiText('Could not stop crew'),
                  cause instanceof Error ? cause.message : String(cause),
                )
              })
              .finally(() => setStopping(false))
          },
        },
      ],
    )
  }

  return (
    <View testID="Running crew strip" style={{ marginBottom: 4 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 6, paddingVertical: 2, alignItems: 'center' }}
      >
        {chips.map((member) => {
          const role = memberRoleKind(member)
          const elapsed = formatElapsedCompact(member.startedAt, now, member.finishedAt)
          const dotColor =
            member.phase === 'needs-input'
              ? colors.warning
              : member.phase === 'running'
                ? colors.accent
                : colors.muted
          return (
            <Pressable
              key={member.key}
              accessibilityRole="button"
              accessibilityLabel={uiText('Open {value0}', { value0: member.title })}
              onPress={() => openMember(member)}
              style={({ pressed }) => ({
                minHeight: 44,
                maxWidth: 220,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: designTokens.radius.control,
                borderWidth: hairline,
                borderColor: member.phase === 'needs-input' ? colors.warning : colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              })}
            >
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: dotColor,
                  flexShrink: 0,
                }}
              />
              <View style={{ flexShrink: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[styles.text, { fontSize: 12, fontWeight: '600' }]}>
                  {member.title}
                </Text>
                <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                  {role === 'crew'
                    ? uiText('Crew')
                    : role === 'managed'
                      ? uiText('Managed')
                      : uiText('Watching')}
                  {elapsed ? ` · ${elapsed}` : ''}
                </Text>
              </View>
            </Pressable>
          )
        })}
        {stoppableCrewCount > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Stop all crew')}
            disabled={stopping || !runtime.connected}
            onPress={confirmStopAllCrew}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 10,
              borderRadius: designTokens.radius.control,
              borderWidth: hairline,
              borderColor: colors.error,
              backgroundColor: pressed ? colors.selection : colors.surface,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
            })}
          >
            <Icon name="stop" size={13} color={colors.error} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.error }}>
              {stopping ? uiText('Stopping…') : uiText('Stop all')}
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </View>
  )
}
