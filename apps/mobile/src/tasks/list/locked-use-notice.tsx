import { designTokens } from '@dovo/design'
import {
  cuaComputerUseStatusSchema,
  responses,
  runtimeComputerName,
  type LockedUseChallenge,
  type RuntimeProfile,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useState } from 'react'
import { Pressable, View } from 'react-native'
import type { Runtime } from '../../runtime/connection/context'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { LockedUseControls, type LockedUseRequest } from './locked-use-controls'
import { MobileQuickUnlockSheet } from './mobile-quick-unlock-sheet'
import { useForegroundInterval } from '../../runtime/state/app-active'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { signMobileLockedUseApproval } from '../../workspace/locked-use-keys'
import {
  lockedUseSession,
  mayHoldLockedUse,
  type LockedUseSession,
} from '../../workspace/locked-use-session'

const refreshMs = 5000

/** Surfaces pending cross-machine Mac unlock approvals, blocked threads, and active locked sessions. */
export function LockedUseNotice({ taskId }: { taskId?: string }) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const { overviews, readRuntime } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    overviews: runtime.overviews,
    readRuntime: runtime.readRuntime,
  }))
  const candidates = overviews.filter(
    ({ connected, snapshot }) => connected && mayHoldLockedUse(snapshot, taskId),
  )
  const pendingChallenges = overviews.flatMap((entry) => {
    if (!entry.connected || !entry.snapshot?.runtimeId) return []
    const runtimeId = entry.snapshot.runtimeId
    const challenges = (entry.snapshot.lockedUseChallenges ?? []).filter(
      (challenge) => challenge.runtimeId === runtimeId && (!taskId || challenge.taskId === taskId),
    )
    return challenges.map((challenge) => ({
      profile: entry.profile,
      snapshot: entry.snapshot!,
      runtimeId,
      computerName: runtimeComputerName(entry),
      challenge,
    }))
  })
  const waitingUnlockComputers = overviews.filter((entry) => {
    if (!entry.connected || !entry.snapshot) return false
    const hasPending = pendingChallenges.some((item) => item.profile.id === entry.profile.id)
    if (hasPending) return false
    return Boolean(
      entry.snapshot.computerUseTasks?.some(
        (task) => task.state === 'waiting_for_unlock' && (!taskId || task.taskId === taskId),
      ) ||
      (!taskId && entry.snapshot.remoteDesktopSession?.agentWaitingForUnlock),
    )
  })
  const [sessions, setSessions] = useState<Record<string, LockedUseSession | undefined>>({})
  const [opened, setOpened] = useState<RuntimeProfile>()
  const [unlockTarget, setUnlockTarget] = useState<{
    profile: RuntimeProfile
    snapshot: RuntimeSnapshot | null
    computerName: string
  } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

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

  const approveChallenge = async (
    profile: RuntimeProfile,
    runtimeId: string,
    challenge: LockedUseChallenge,
  ) => {
    setBusyId(challenge.challengeId)
    setActionError('')
    try {
      const signed = await signMobileLockedUseApproval(runtimeId, challenge)
      await readRuntime(
        profile,
        '/api/commands/cua/locked-use/approve',
        signed,
        responses.ok,
        'POST',
      )
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(null)
    }
  }

  const denyChallenge = async (profile: RuntimeProfile, challenge: LockedUseChallenge) => {
    setBusyId(challenge.challengeId)
    setActionError('')
    try {
      await readRuntime(
        profile,
        '/api/commands/cua/locked-use/deny',
        { challengeId: challenge.challengeId },
        responses.ok,
        'POST',
      )
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      {pendingChallenges.map(({ profile, snapshot, runtimeId, computerName, challenge }) => {
        const isBusy = busyId === challenge.challengeId
        return (
          <View
            key={challenge.challengeId}
            style={{
              marginHorizontal: taskId ? 16 : 0,
              marginVertical: 4,
              padding: 12,
              gap: 8,
              borderRadius: designTokens.radius.card,
              borderWidth: 1,
              borderColor: colors.warning,
              backgroundColor: colors.surface,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="lock" size={16} color={colors.warning} />
              <View style={{ flex: 1 }}>
                <Text
                  numberOfLines={1}
                  style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}
                >
                  {uiText('Unlock {value0} ({value1})', {
                    value0: computerName,
                    value1: challenge.scope,
                  })}
                </Text>
                <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 12 }}>
                  {challenge.purpose || uiText('Device-signed Mac unlock request')}
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => void approveChallenge(profile, runtimeId, challenge)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 999,
                  backgroundColor: colors.accent,
                  opacity: isBusy ? 0.6 : 1,
                }}
              >
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: '600' }}>
                  {isBusy ? uiText('Unlocking…') : uiText('Approve & Unlock')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => void denyChallenge(profile, challenge)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}
              >
                <Text style={{ color: colors.text, fontSize: 12 }}>{uiText('Deny')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={isBusy}
                onPress={() => setUnlockTarget({ profile, snapshot, computerName })}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}
              >
                <Text style={{ color: colors.text, fontSize: 12 }}>
                  {uiText('More unlock options')}
                </Text>
              </Pressable>
            </View>
          </View>
        )
      })}
      {!!actionError && (
        <Text
          accessibilityRole="alert"
          style={{
            marginHorizontal: taskId ? 16 : 0,
            marginVertical: 4,
            color: colors.error,
            fontSize: 12,
          }}
        >
          {actionError}
        </Text>
      )}
      {waitingUnlockComputers.map((entry) => {
        const computerName = runtimeComputerName(entry)
        return (
          <Pressable
            key={`waiting:${entry.profile.id}`}
            accessibilityRole="button"
            onPress={() =>
              setUnlockTarget({
                profile: entry.profile,
                snapshot: entry.snapshot,
                computerName,
              })
            }
            style={({ pressed }) => ({
              minHeight: 44,
              marginHorizontal: taskId ? 16 : 0,
              marginVertical: 4,
              paddingHorizontal: 12,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              borderRadius: designTokens.radius.card,
              borderWidth: 1,
              borderColor: colors.warning,
              backgroundColor: pressed ? colors.selection : colors.surface,
            })}
          >
            <Icon name="lock" size={16} color={colors.warning} />
            <Text numberOfLines={1} style={{ flex: 1, color: colors.text, fontSize: 13 }}>
              {uiText('{value0} is locked · Tap to unlock', { value0: computerName })}
            </Text>
            <Icon name="next" size={12} color={colors.muted} />
          </Pressable>
        )
      })}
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
      {unlockTarget && (
        <MobileQuickUnlockSheet
          owner={unlockTarget.profile}
          computerName={unlockTarget.computerName}
          snapshot={unlockTarget.snapshot}
          readRuntime={readRuntime}
          onClose={() => setUnlockTarget(null)}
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
