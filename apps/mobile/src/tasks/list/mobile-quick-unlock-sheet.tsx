import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import {
  cuaComputerUseStatusSchema,
  lockedUseChallengeSchema,
  mutableStruct,
  responses,
  type CuaComputerUseStatus,
  type LockedUseChallenge,
  type RuntimeProfile,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { Runtime } from '../../runtime/connection/context'
import {
  enrollMobileLockedUseKey,
  hasMobileLockedUseKey,
  signMobileLockedUseApproval,
} from '../../workspace/locked-use-keys'
import { MobileRemoteDesktop } from '../../screens/remote-desktop'
import { SettingsAction as Action } from '../../screens/settings-controls'
import { Text } from '../../ui/content/text'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

const createChallengeResponseSchema = mutableStruct({
  challenge: lockedUseChallengeSchema,
})

export function MobileQuickUnlockSheet({
  owner,
  computerName,
  snapshot,
  readRuntime,
  onClose,
}: {
  owner: RuntimeProfile
  computerName: string
  snapshot: RuntimeSnapshot | null
  readRuntime: Runtime['readRuntime']
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { styles, colors } = useTheme()
  const runtimeId = snapshot?.runtimeId
  const [status, setStatus] = useState<CuaComputerUseStatus | null>(null)
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showRemoteDesktop, setShowRemoteDesktop] = useState(false)

  const refresh = useCallback(async () => {
    setBusy(true)
    try {
      const next = await readRuntime(
        owner,
        '/api/commands/cua/computer-use',
        {},
        cuaComputerUseStatusSchema,
        'POST',
      )
      setStatus(next)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [owner, readRuntime])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!runtimeId) {
      setHasKey(null)
      return
    }
    let cancelled = false
    void hasMobileLockedUseKey(runtimeId)
      .then((value) => {
        if (!cancelled) setHasKey(value)
      })
      .catch(() => {
        if (!cancelled) setHasKey(false)
      })
    return () => {
      cancelled = true
    }
  }, [runtimeId, status?.lockedUse.enrolledDevices.length])

  const pendingChallenges = (snapshot?.lockedUseChallenges ?? []).filter(
    (entry) => !runtimeId || entry.runtimeId === runtimeId,
  )

  const approveChallenge = async (challenge: LockedUseChallenge) => {
    if (!runtimeId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const signed = await signMobileLockedUseApproval(runtimeId, challenge)
      await readRuntime(owner, '/api/commands/cua/locked-use/approve', signed, responses.ok, 'POST')
      setNotice(uiText('Approved unlock for {value0}.', { value0: computerName }))
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const denyChallenge = async (challenge: LockedUseChallenge) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await readRuntime(
        owner,
        '/api/commands/cua/locked-use/deny',
        { challengeId: challenge.challengeId },
        responses.ok,
        'POST',
      )
      setNotice(uiText('Unlock request denied.'))
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const requestAndApproveManualUnlock = async () => {
    if (!runtimeId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const created = await readRuntime(
        owner,
        '/api/commands/cua/locked-use/challenge',
        { purpose: 'Cross-machine unlock from mobile', scope: 'input' },
        createChallengeResponseSchema,
        'POST',
      )
      const signed = await signMobileLockedUseApproval(runtimeId, created.challenge)
      await readRuntime(owner, '/api/commands/cua/locked-use/approve', signed, responses.ok, 'POST')
      setNotice(uiText('{value0} unlocked with a device-signed grant.', { value0: computerName }))
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const enrollThisDevice = async () => {
    if (!runtimeId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const key = await enrollMobileLockedUseKey(runtimeId)
      await readRuntime(owner, '/api/commands/cua/locked-use/enroll', key, responses.ok, 'POST')
      setHasKey(true)
      setNotice(uiText('Enrolled this device in Secure Store for locked Mac unlocks.'))
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const revokeGrant = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await readRuntime(
        owner,
        '/api/commands/cua/locked-use/revoke',
        { reason: 'Revoked from mobile unlock sheet.' },
        responses.ok,
        'POST',
      )
      setNotice(uiText('Relocked {value0} and revoked the active grant.', { value0: computerName }))
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const readinessState = status?.readiness.state ?? snapshot?.desktopLockSummary?.state ?? 'unknown'
  const lockedUse = status?.lockedUse
  const grant = lockedUse?.grant
  const isGrantActive =
    grant?.state === 'active' || grant?.state === 'preparing' || grant?.state === 'relocking'
  const canManualSignedUnlock =
    snapshot?.crossMachineUnlockSupported === true &&
    readinessState === 'locked' &&
    lockedUse?.enabled === true &&
    lockedUse.state === 'ready' &&
    hasKey === true
  const canEnrollNow =
    readinessState === 'ready' &&
    lockedUse?.enabled === true &&
    (lockedUse.state === 'not_enrolled' || lockedUse.state === 'ready')

  return (
    <>
      <Sheet
        title={uiText('Unlock {value0}', { value0: computerName })}
        busy={busy}
        onClose={onClose}
      >
        <Text style={styles.text}>
          {readinessState === 'locked'
            ? uiText('Desktop state: Locked')
            : readinessState === 'ready'
              ? uiText('Desktop state: Unlocked')
              : readinessState === 'no_graphical_session'
                ? uiText('Desktop state: No graphical session')
                : uiText('Checking desktop lock state…')}
        </Text>
        {lockedUse && (
          <Text style={styles.muted}>
            {uiText('Device-signed unlock: {value0}', {
              value0: lockedUse.enabled ? lockedUse.state.replace(/_/g, ' ') : uiText('disabled'),
            })}
          </Text>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {!!notice && <Text style={{ color: colors.done, fontSize: 13 }}>{notice}</Text>}

        {pendingChallenges.map((challenge) => (
          <View
            key={challenge.challengeId}
            style={{
              gap: 8,
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.warning,
              backgroundColor: colors.surface,
            }}
          >
            <Text style={styles.text}>
              {challenge.purpose || uiText('Unlock for {value0}', { value0: challenge.scope })}
            </Text>
            <Text style={styles.muted}>
              {uiText('Scope: {value0} · Task {value1}', {
                value0: challenge.scope,
                value1: challenge.taskId,
              })}
            </Text>
            <Action
              label={uiText('Approve & Unlock')}
              disabled={busy || Date.parse(challenge.expiresAt) <= Date.now()}
              onPress={() => void approveChallenge(challenge)}
            />
            <Action
              secondary
              label={uiText('Deny')}
              disabled={busy}
              onPress={() => void denyChallenge(challenge)}
            />
          </View>
        ))}

        {canManualSignedUnlock && (
          <Action
            label={uiText('Unlock {value0} (device-signed)', { value0: computerName })}
            disabled={busy}
            onPress={() => void requestAndApproveManualUnlock()}
          />
        )}
        {canEnrollNow && (
          <Action
            secondary
            label={hasKey ? uiText('Re-enroll this device') : uiText('Enroll this device')}
            disabled={busy}
            onPress={() => void enrollThisDevice()}
          />
        )}
        {isGrantActive && (
          <Action
            destructive
            label={uiText('Relock & revoke now')}
            disabled={busy}
            onPress={() => void revokeGrant()}
          />
        )}
        {status?.recovery.remoteDesktopEnabled && status.recovery.remoteUnlockSupported && (
          <Action
            secondary
            label={uiText('Unlock with macOS Screen Sharing')}
            disabled={busy}
            onPress={() => setShowRemoteDesktop(true)}
          />
        )}
        <Action
          secondary
          label={uiText('Refresh status')}
          disabled={busy}
          onPress={() => void refresh()}
        />
      </Sheet>
      {showRemoteDesktop && (
        <MobileRemoteDesktop
          targetProfile={owner}
          onClose={() => {
            setShowRemoteDesktop(false)
            void refresh()
          }}
        />
      )}
    </>
  )
}
