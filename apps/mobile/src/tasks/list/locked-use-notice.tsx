import { designTokens } from '@dovo/design'
import { cuaComputerUseStatusSchema, type RuntimeProfile } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useState } from 'react'
import { Pressable, View } from 'react-native'
import type { Runtime } from '../../runtime/connection/context'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { LockedUseControls, type LockedUseRequest } from './locked-use-controls'
import { useForegroundInterval } from '../../runtime/state/app-active'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import {
  lockedUseSession,
  mayHoldLockedUse,
  type LockedUseSession,
} from '../../workspace/locked-use-session'

const refreshMs = 5000

/** One row for each computer where an agent works behind the lock screen. With `taskId`, only the
 * computer of that thread. */
export function LockedUseNotice({ taskId }: { taskId?: string }) {
  const { overviews, readRuntime } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    overviews: runtime.overviews,
    readRuntime: runtime.readRuntime,
  }))
  const candidates = overviews.filter(
    ({ connected, snapshot }) => connected && mayHoldLockedUse(snapshot, taskId),
  )
  const [sessions, setSessions] = useState<Record<string, LockedUseSession | undefined>>({})
  const [opened, setOpened] = useState<RuntimeProfile>()
  useForegroundInterval(
    () => {
      for (const { profile } of candidates)
        // A failed poll keeps the last answer. This row must not disappear while a grant can be live.
        void readRuntime(
          profile,
          '/api/commands/cua/computer-use',
          {},
          cuaComputerUseStatusSchema,
        ).then(
          (status) =>
            setSessions((current) => ({ ...current, [profile.id]: lockedUseSession(status) })),
          () => undefined,
        )
    },
    candidates.length ? refreshMs : null,
  )
  return (
    <>
      {candidates.map(({ profile }) => {
        const session = sessions[profile.id]
        return (
          session && (
            <LockedUseRow
              key={profile.id}
              computer={profile.name}
              kind={session.kind}
              inset={!!taskId}
              onPress={() => setOpened(profile)}
            />
          )
        )
      })}
      {opened && (
        <LockedUseSheet
          owner={opened}
          readRuntime={readRuntime}
          onClose={() => setOpened(undefined)}
        />
      )}
    </>
  )
}

function LockedUseRow({
  computer,
  kind,
  inset,
  onPress,
}: {
  computer: string
  kind: LockedUseSession['kind']
  inset: boolean
  onPress: () => void
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={uiText('Opens the relock button and the unlock history')}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        marginHorizontal: inset ? 16 : 0,
        marginVertical: 4,
        paddingHorizontal: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        borderRadius: designTokens.radius.card,
        backgroundColor: pressed ? colors.selection : colors.surface,
      })}
    >
      <Icon name="lock" size={16} color={colors.warning} />
      <Text numberOfLines={1} style={{ flex: 1, color: colors.text, fontSize: 13 }}>
        {kind === 'locked'
          ? uiText('Locked Cua active on {value0}', { value0: computer })
          : uiText('Private desktop active on {value0}', { value0: computer })}
      </Text>
      <Icon name="next" size={12} color={colors.muted} />
    </Pressable>
  )
}

function LockedUseSheet({
  owner,
  readRuntime,
  onClose,
}: {
  owner: RuntimeProfile
  readRuntime: Runtime['readRuntime']
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const request = useCallback<LockedUseRequest>(
    (path, input, schema) => readRuntime(owner, path, input, schema, 'POST'),
    [owner, readRuntime],
  )
  return (
    <Sheet
      title={uiText('Locked computer use on {value0}', { value0: owner.name })}
      onClose={onClose}
    >
      <LockedUseControls request={request} />
    </Sheet>
  )
}
