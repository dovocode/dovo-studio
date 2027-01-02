import { designTokens } from '@dovo/design'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { AccessibilityInfo, Alert, Pressable, View } from 'react-native'
import { Schema } from 'effect'
import {
  runtimeComputerName,
  workspacePatchResultSchema,
  type RuntimeProfile,
  type RuntimeTask,
  type Task,
} from '@dovo/protocol'
import {
  reverseThreadGroup,
  threadGroupChanges,
  writeThreadGroup,
  type ThreadGroupAction,
  type ThreadGroupChange,
  type ThreadGroupFailure,
} from '../../workspace/thread-group-actions'
import * as runtimeContext from '../../runtime/connection/context'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { Surface } from '../../ui/layout/surface'
import { useTheme } from '../../ui/theme'
import { taskListActionInput, type TaskListAction } from './task-list-action'
import {
  createUndoIntent,
  executeUndoIntent,
  shouldAutoDismissUndoIntent,
  type UndoIntent,
} from './task-list-undo-state'
import { userErrorMessage } from '../../runtime/diagnostics/error-message'

const actionResult = Schema.Struct({ ok: Schema.Boolean, undo: Schema.String })
const undoResult = Schema.Struct({
  ok: Schema.Boolean,
  reason: Schema.optional(Schema.Literals(['expired', 'superseded'])),
})
type ThreadNotice = { intent: UndoIntent; profile: RuntimeProfile }
type GroupNotice = {
  title: string
  message: string
  /** Writes that put the changed threads back. Empty when nothing is left to undo. */
  undo: readonly ThreadGroupChange[]
  retry: boolean
}
type CustomNotice = {
  title: string
  message: string
  undo: () => Promise<void>
  retry: boolean
}
type Notice =
  | ({ kind: 'thread' } & ThreadNotice)
  | ({ kind: 'group' } & GroupNotice)
  | ({ kind: 'custom' } & CustomNotice)
type UndoContext = {
  busy: boolean
  run: (action: TaskListAction, task: Task, profile: RuntimeProfile, until?: string) => void
  runGroup: (
    action: ThreadGroupAction,
    name: string,
    members: readonly RuntimeTask[],
    until?: string,
  ) => void
  showCustomUndo: (payload: { title: string; message: string; undo: () => Promise<void> }) => void
}
const Context = createContext<UndoContext | null>(null)

const selectUndoActions = (runtime: Runtime) => ({
  readRuntime: runtime.readRuntime,
  refreshRuntime: runtime.refreshRuntime,
  overviews: runtime.overviews,
})

type UiText = ReturnType<typeof useInterfaceText>

function groupResult(uiText: UiText, action: ThreadGroupAction, count: number) {
  const value0 = count
  switch (action) {
    case 'pin':
      return uiText('{value0} pinned', { value0 })
    case 'unpin':
      return uiText('{value0} unpinned', { value0 })
    case 'settle':
      return uiText('{value0} settled', { value0 })
    case 'reopen':
      return uiText('{value0} reopened', { value0 })
    case 'snooze':
      return uiText('{value0} snoozed', { value0 })
    case 'wake':
      return uiText('{value0} returned', { value0 })
  }
}

function groupFailure(uiText: UiText, failed: readonly ThreadGroupFailure[]) {
  return failed.length
    ? uiText('{value0} did not change. {value1}', {
        value0: failed.length,
        value1: failed[0]!.error,
      })
    : ''
}

export function TaskListUndoProvider({ children }: { children: ReactNode }) {
  const uiText = useInterfaceText()

  const { readRuntime, refreshRuntime, overviews } = useSelectedRuntime(
    runtimeContext,
    selectUndoActions,
  )
  const { colors } = useTheme()
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const confirmedTokens = useRef(new Set<string>())
  const overviewsRef = useRef(overviews)
  overviewsRef.current = overviews

  const ownerConnected = useMemo(() => {
    if (notice?.kind !== 'thread') return false
    const match = overviews.find((entry) => entry.profile.id === notice.profile.id)
    return match ? match.connected : true
  }, [notice, overviews])

  useEffect(() => {
    if (!notice) return
    if (notice.kind === 'group' || notice.kind === 'custom') {
      AccessibilityInfo.announceForAccessibility([notice.title, notice.message].join(' ').trim())
      if (notice.retry) return
      const timeout = setTimeout(() => setNotice(null), 15_000)
      return () => clearTimeout(timeout)
    }
    if (notice.intent.status === 'available') {
      AccessibilityInfo.announceForAccessibility(
        `${notice.intent.title} ${notice.intent.action === 'settle' ? 'settled' : 'snoozed'}. Undo available.`,
      )
    } else if (notice.intent.message) {
      AccessibilityInfo.announceForAccessibility(notice.intent.message)
    }
    if (!shouldAutoDismissUndoIntent(notice.intent)) return
    const timeout = setTimeout(() => setNotice(null), 15_000)
    return () => clearTimeout(timeout)
  }, [notice])

  const run = useCallback(
    (action: TaskListAction, task: Task, profile: RuntimeProfile, until?: string) => {
      if (inFlight.current) return
      inFlight.current = true
      setBusy(true)
      setNotice(null)
      void (async () => {
        try {
          const result = await readRuntime(
            profile,
            '/api/tasks/list-action',
            taskListActionInput(action, task, until),
            actionResult,
          )
          if (!result.ok) throw new Error('The thread was not updated.')
          const ownerOverview = overviewsRef.current.find(
            (entry) => entry.profile.id === profile.id,
          )
          const computerName = runtimeComputerName({
            profile,
            snapshot: ownerOverview?.snapshot ?? null,
          })
          setNotice({
            kind: 'thread',
            profile,
            intent: createUndoIntent({
              id: `${profile.id}:${task.id}:${result.undo}`,
              token: result.undo,
              taskId: task.id,
              title: task.title,
              action,
              ownerRuntimeId: profile.id,
              ownerComputerName: computerName || profile.name || 'computer',
            }),
          })
          void refreshRuntime(profile).catch((error: unknown) => {
            Alert.alert(
              uiText('Thread updated, but could not refresh'),
              userErrorMessage(error, uiText),
            )
          })
        } catch (error) {
          Alert.alert(uiText('Could not confirm thread update'), userErrorMessage(error, uiText))
        } finally {
          inFlight.current = false
          setBusy(false)
        }
      })()
    },
    [readRuntime, refreshRuntime, uiText],
  )

  const writeGroup = useCallback(
    async (changes: readonly ThreadGroupChange[]) => {
      const owner = (runtimeId: string) =>
        overviewsRef.current.find((entry) => entry.profile.id === runtimeId)
      const result = await writeThreadGroup(changes, async (change) => {
        const match = owner(change.runtimeId)
        if (!match?.connected) throw new Error(`${change.computer} is offline.`)
        const saved = await readRuntime(
          match.profile,
          '/api/workspace',
          {
            collection: 'tasks',
            id: change.taskId,
            changes: { [change.field]: { before: change.before, after: change.after } },
          },
          workspacePatchResultSchema,
          'PATCH',
        )
        if (saved.outcome === 'rejected')
          throw new Error(saved.reason ?? 'A newer change to this thread was kept.')
      })
      for (const runtimeId of new Set(result.applied.map((change) => change.runtimeId))) {
        const match = owner(runtimeId)
        if (match) void refreshRuntime(match.profile).catch(() => undefined)
      }
      return result
    },
    [readRuntime, refreshRuntime],
  )

  const runGroup = useCallback<UndoContext['runGroup']>(
    (action, name, members, until) => {
      if (inFlight.current) return
      const changes = threadGroupChanges(action, members, Date.now(), until)
      if (!changes.length) return
      inFlight.current = true
      setBusy(true)
      setNotice(null)
      void writeGroup(changes)
        .then(({ applied, failed }) =>
          setNotice({
            kind: 'group',
            title: `${name}: ${groupResult(uiText, action, applied.length)}`,
            message: groupFailure(uiText, failed),
            undo: reverseThreadGroup(applied),
            retry: false,
          }),
        )
        .finally(() => {
          inFlight.current = false
          setBusy(false)
        })
    },
    [uiText, writeGroup],
  )

  const undoGroup = useCallback(
    (selected: GroupNotice) => {
      if (inFlight.current) return
      inFlight.current = true
      setBusy(true)
      void writeGroup(selected.undo)
        .then(({ failed }) =>
          setNotice(
            failed.length
              ? {
                  kind: 'group',
                  title: selected.title,
                  message: groupFailure(uiText, failed),
                  undo: failed.map(({ change }) => change),
                  retry: true,
                }
              : null,
          ),
        )
        .finally(() => {
          inFlight.current = false
          setBusy(false)
        })
    },
    [uiText, writeGroup],
  )

  const showCustomUndo = useCallback<UndoContext['showCustomUndo']>((payload) => {
    setNotice({
      kind: 'custom',
      title: payload.title,
      message: payload.message,
      undo: payload.undo,
      retry: false,
    })
  }, [])

  const undoCustom = useCallback(
    (selected: CustomNotice) => {
      if (inFlight.current) return
      inFlight.current = true
      setBusy(true)
      void selected
        .undo()
        .then(() => setNotice(null))
        .catch((error: unknown) =>
          setNotice({
            kind: 'custom',
            title: selected.title,
            message: userErrorMessage(error, uiText),
            undo: selected.undo,
            retry: true,
          }),
        )
        .finally(() => {
          inFlight.current = false
          setBusy(false)
        })
    },
    [uiText],
  )

  const undo = useCallback(() => {
    if (!notice || inFlight.current) return
    if (notice.kind === 'group') return undoGroup(notice)
    if (notice.kind === 'custom') return undoCustom(notice)
    const selected = notice
    inFlight.current = true
    setBusy(true)
    setNotice({
      kind: 'thread',
      profile: selected.profile,
      intent: { ...selected.intent, status: 'submitting' },
    })
    void (async () => {
      try {
        const outcome = await executeUndoIntent(selected.intent, {
          confirmedTokens: confirmedTokens.current,
          isOwnerConnected: (runtimeId) => {
            const match = overviewsRef.current.find((entry) => entry.profile.id === runtimeId)
            return match ? match.connected : true
          },
          sendUndo: async (_runtimeId, token) =>
            await readRuntime(
              selected.profile,
              '/api/tasks/list-action',
              { action: 'undo', token },
              undoResult,
            ),
        })
        if (outcome.restored) {
          setNotice(null)
          void refreshRuntime(selected.profile).catch((error: unknown) => {
            Alert.alert(
              uiText('Undo applied, but could not refresh'),
              userErrorMessage(error, uiText),
            )
          })
        } else if (outcome.nextIntent) {
          setNotice({
            kind: 'thread',
            profile: selected.profile,
            intent: outcome.nextIntent,
          })
        }
      } finally {
        inFlight.current = false
        setBusy(false)
      }
    })()
  }, [notice, readRuntime, refreshRuntime, uiText, undoGroup, undoCustom])
  const context = useMemo(
    () => ({ busy, run, runGroup, showCustomUndo }),
    [busy, run, runGroup, showCustomUndo],
  )

  const canUndo =
    notice &&
    (notice.kind === 'group'
      ? !!notice.undo.length
      : notice.kind === 'custom'
        ? true
        : ['available', 'pending-offline', 'failed'].includes(notice.intent.status))
  const retrying =
    notice?.kind === 'group' || notice?.kind === 'custom'
      ? notice.retry
      : notice?.intent.status !== 'available'
  const title =
    notice?.kind === 'group' || notice?.kind === 'custom'
      ? notice.title
      : notice &&
        `${notice.intent.title} ${notice.intent.action === 'settle' ? uiText('settled') : uiText('snoozed')}`
  const message =
    notice?.kind === 'thread' && notice.intent.status === 'pending-offline' && ownerConnected
      ? uiText('{value0} reconnected. Tap Retry undo to restore.', {
          value0: notice.intent.ownerComputerName,
        })
      : notice?.kind === 'group' || notice?.kind === 'custom'
        ? notice.message
        : notice?.intent.message

  return (
    <Context.Provider value={context}>
      {children}
      {notice && (
        <Surface
          glass
          accessibilityLiveRegion="polite"
          borderRadius={designTokens.radius.overlay}
          style={{
            position: 'absolute',
            bottom: 80,
            left: 16,
            right: 16,
            paddingLeft: 16,
            paddingRight: 8,
            paddingVertical: 8,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ color: colors.text }}>{title}</Text>
            {!!message && <Text style={{ color: colors.muted, fontSize: 12 }}>{message}</Text>}
          </View>
          {canUndo && (
            <Pressable
              testID="Task list undo"
              accessibilityRole="button"
              accessibilityLabel={
                retrying
                  ? uiText('Retry undo')
                  : notice.kind === 'group' || notice.kind === 'custom'
                    ? uiText('Undo')
                    : uiText('Undo {value0}', { value0: notice.intent.action })
              }
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={undo}
              style={{
                minWidth: 48,
                minHeight: 44,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.accent, fontWeight: '700' }}>
                {retrying ? (
                  <InterfaceText>{'Retry undo'}</InterfaceText>
                ) : (
                  <InterfaceText>{'Undo'}</InterfaceText>
                )}
              </Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Dismiss undo notification')}
            onPress={() => setNotice(null)}
            style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="close" size={18} color={colors.muted} />
          </Pressable>
        </Surface>
      )}
    </Context.Provider>
  )
}

export function useTaskListUndo() {
  const value = useContext(Context)
  if (!value) throw new Error('TaskListUndoProvider required')
  return value
}

export function useOptionalTaskListUndo() {
  return useContext(Context)
}
