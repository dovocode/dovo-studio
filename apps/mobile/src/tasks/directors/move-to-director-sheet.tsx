import { useMemo, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Icon } from '../../ui/controls/icon'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import {
  directorClientForProfile,
  executeMobileDirectorMove,
  listActiveDirectors,
  planMobileDirectorMove,
  type ActiveDirectorOption,
  type DirectorMoveTarget,
  type MobileDirectorMovePlan,
} from './director-api'

export type MoveToDirectorTarget = DirectorMoveTarget

export type MoveToDirectorUndoPayload = {
  readonly title: string
  readonly message: string
  readonly undo: () => Promise<void>
}

type PendingTransferConfirmation = {
  readonly director: ActiveDirectorOption
  readonly plan: MobileDirectorMovePlan
}

/**
 * "Move to Director" sheet shared by single thread menu, bulk selection, and thread group menu.
 * Checks directorTakeoverSupported on both Director and worker runtimes, falling back to
 * "Watch in Director" on older runtimes.
 */
export function MoveToDirectorSheet({
  targets,
  onClose,
  onCompleted,
}: {
  targets: readonly MoveToDirectorTarget[]
  onClose: () => void
  onCompleted?: (undo: MoveToDirectorUndoPayload) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const sheetRef = useRef<SheetHandle>(null)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [pendingTransfer, setPendingTransfer] = useState<PendingTransferConfirmation | null>(null)
  const hairline = highContrast ? 1 : 0.5

  const excludeKeys = useMemo(() => {
    const set = new Set<string>()
    for (const target of targets) {
      set.add(`${target.runtimeId}:${target.threadId}`)
      if (target.profileId) set.add(`${target.profileId}:${target.threadId}`)
    }
    return set
  }, [targets])

  const directors = useMemo(
    () => listActiveDirectors(runtime.overviews, excludeKeys, targets),
    [runtime.overviews, excludeKeys, targets],
  )

  const anyTakeover = directors.some((item) => item.takeoverSupported)
  const sheetTitle = anyTakeover ? uiText('Move to Director') : uiText('Watch in Director')

  const executeMove = async (
    director: ActiveDirectorOption,
    plan: MobileDirectorMovePlan,
    confirmedTransferKeys?: ReadonlySet<string>,
  ) => {
    setBusyId(director.key)
    setError('')
    try {
      const client = directorClientForProfile(runtime, director.profile)
      const outcome = await executeMobileDirectorMove({
        client,
        director,
        plan,
        confirmedTransferKeys,
        refresh: () => runtime.refreshRuntime(director.profile),
      })

      const totalApplied = outcome.claimedCount + outcome.watchedCount + outcome.alreadyPresentCount
      if (!totalApplied) {
        throw new Error(
          outcome.failures[0] ||
            (director.takeoverSupported
              ? uiText('No threads could be moved to this Director.')
              : uiText('Could not watch threads in this Director.')),
        )
      }

      const movedTitle =
        outcome.claimedCount > 0
          ? outcome.claimedCount === 1
            ? uiText('Moved to {value0}', { value0: director.title })
            : uiText('Moved {value0} threads to {value1}', {
                value0: outcome.claimedCount,
                value1: director.title,
              })
          : outcome.watchedCount + outcome.alreadyPresentCount === 1
            ? uiText('Watching in {value0}', { value0: director.title })
            : uiText('Watching {value0} threads in {value1}', {
                value0: outcome.watchedCount + outcome.alreadyPresentCount,
                value1: director.title,
              })

      const undoPayload: MoveToDirectorUndoPayload = {
        title: movedTitle,
        message:
          outcome.failures.length > 0
            ? uiText('{value0} skipped: {value1}', {
                value0: outcome.failures.length,
                value1: outcome.failures[0]!,
              })
            : '',
        undo: outcome.undo,
      }
      setPendingTransfer(null)
      sheetRef.current?.dismiss(() => onCompleted?.(undoPayload))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
    }
  }

  const applyToDirector = async (director: ActiveDirectorOption) => {
    if (busyId || !targets.length) return
    if (!director.connected) {
      setError(uiText('{value0} is offline.', { value0: director.computerName }))
      return
    }
    const plan = planMobileDirectorMove(runtime.overviews, director, targets)
    if (plan.claimTransfers.length > 0) {
      setError('')
      setPendingTransfer({ director, plan })
      return
    }
    await executeMove(director, plan)
  }

  return (
    <Sheet ref={sheetRef} title={sheetTitle} onClose={onClose}>
      <View style={{ padding: 16, gap: 12 }}>
        {pendingTransfer ? (
          <>
            <View style={[styles.card, { padding: 14, gap: 8 }]}>
              <Text style={[styles.text, { fontWeight: '600' }]}>
                {uiText('Take over from another Director?')}
              </Text>
              <Text style={styles.muted}>
                {uiText(
                  '{value0} will run {value1}. The other Director stops steering and keeps its history.',
                  {
                    value0: pendingTransfer.director.title,
                    value1: pendingTransfer.plan.claimTransfers
                      .map((item) => item.target.title)
                      .join(', '),
                  },
                )}
              </Text>
            </View>
            {!!error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
            <Action
              label={busyId ? uiText('Updating…') : uiText('Move to Director')}
              disabled={!!busyId}
              onPress={() => {
                const confirmedKeys = new Set(
                  pendingTransfer.plan.claimTransfers.map((item) => item.key),
                )
                void executeMove(pendingTransfer.director, pendingTransfer.plan, confirmedKeys)
              }}
            />
            <Action
              secondary
              label={uiText('Cancel')}
              disabled={!!busyId}
              onPress={() => {
                setPendingTransfer(null)
                setError('')
              }}
            />
          </>
        ) : (
          <>
            <Text style={styles.muted}>
              {targets.length === 1
                ? uiText('Choose a Director for "{value0}".', { value0: targets[0]!.title })
                : uiText('Choose a Director for {value0} threads.', { value0: targets.length })}
            </Text>
            {!!error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
            {!directors.length ? (
              <View style={[styles.card, { padding: 14, gap: 6 }]}>
                <Text style={[styles.text, { fontWeight: '600' }]}>
                  {uiText('No active Directors available')}
                </Text>
                <Text style={styles.muted}>
                  {uiText('Turn on Director mode on a thread first, then move threads into it.')}
                </Text>
              </View>
            ) : (
              directors.map((director) => (
                <Pressable
                  key={director.key}
                  accessibilityRole="button"
                  accessibilityLabel={director.title}
                  disabled={!!busyId || !director.connected}
                  onPress={() => void applyToDirector(director)}
                  style={({ pressed }) => ({
                    minHeight: 52,
                    padding: 12,
                    borderRadius: designTokens.radius.control,
                    borderWidth: hairline,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.selection : colors.surface,
                    gap: 4,
                  })}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                      <Icon name="agents" size={14} color={colors.accent} />
                      <Text numberOfLines={1} style={[styles.text, { flex: 1, fontWeight: '600' }]}>
                        {director.title}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.muted,
                        {
                          fontSize: 12,
                          fontWeight: '600',
                          color: director.takeoverSupported ? colors.accent : colors.muted,
                        },
                      ]}
                    >
                      {busyId === director.key
                        ? uiText('Updating…')
                        : director.takeoverSupported
                          ? uiText('Manage')
                          : uiText('Watch')}
                    </Text>
                  </View>
                  {!!director.description && (
                    <Text numberOfLines={2} style={[styles.muted, { fontSize: 12 }]}>
                      {director.description}
                    </Text>
                  )}
                  <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                    {director.connected
                      ? director.computerName
                      : uiText('{value0} · Offline', { value0: director.computerName })}
                  </Text>
                </Pressable>
              ))
            )}
            <Action
              secondary
              label={uiText('Cancel')}
              onPress={() => sheetRef.current?.dismiss()}
            />
          </>
        )}
      </View>
    </Sheet>
  )
}
