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
import { AccessibilityInfo, Alert, Pressable } from 'react-native'
import { Schema } from 'effect'
import type { RuntimeProfile, Task } from '@dovo/protocol'
import * as runtimeContext from '../../runtime/connection/context'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { Surface } from '../../ui/layout/surface'
import { useTheme } from '../../ui/theme'
import { taskListActionInput, type TaskListAction } from './task-list-action'

const actionResult = Schema.Struct({ ok: Schema.Boolean, undo: Schema.String })
const undoResult = Schema.Struct({ ok: Schema.Boolean })
type Notice = { token: string; profile: RuntimeProfile; action: TaskListAction; title: string }
type UndoContext = {
  busy: boolean
  run: (action: TaskListAction, task: Task, profile: RuntimeProfile, until?: string) => void
}
const Context = createContext<UndoContext | null>(null)

const selectUndoActions = (runtime: Runtime) => ({
  readRuntime: runtime.readRuntime,
  refreshRuntime: runtime.refreshRuntime,
})

export function TaskListUndoProvider({ children }: { children: ReactNode }) {
  const uiText = useInterfaceText()

  const { readRuntime, refreshRuntime } = useSelectedRuntime(runtimeContext, selectUndoActions)
  const { colors } = useTheme()
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  useEffect(() => {
    if (!notice) return
    AccessibilityInfo.announceForAccessibility(
      `${notice.title} ${notice.action === 'settle' ? 'settled' : 'snoozed'}. Undo available.`,
    )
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
          setNotice({ token: result.undo, profile, action, title: task.title })
          void refreshRuntime(profile).catch((error: unknown) => {
            Alert.alert(
              uiText('Thread updated, but could not refresh'),
              error instanceof Error ? error.message : String(error),
            )
          })
        } catch (error) {
          Alert.alert(
            uiText('Could not confirm thread update'),
            error instanceof Error ? error.message : String(error),
          )
        } finally {
          inFlight.current = false
          setBusy(false)
        }
      })()
    },
    [readRuntime, refreshRuntime, uiText],
  )

  const undo = useCallback(() => {
    if (!notice || inFlight.current) return
    const selected = notice
    setNotice(null)
    inFlight.current = true
    setBusy(true)
    void (async () => {
      try {
        const result = await readRuntime(
          selected.profile,
          '/api/tasks/list-action',
          {
            action: 'undo',
            token: selected.token,
          },
          undoResult,
        )
        if (!result.ok) throw new Error('The thread was not restored.')
        void refreshRuntime(selected.profile).catch((error: unknown) => {
          Alert.alert(
            uiText('Undo applied, but could not refresh'),
            error instanceof Error ? error.message : String(error),
          )
        })
      } catch (error) {
        Alert.alert(
          uiText('Could not undo'),
          error instanceof Error ? error.message : String(error),
        )
      } finally {
        inFlight.current = false
        setBusy(false)
      }
    })()
  }, [notice, readRuntime, refreshRuntime, uiText])
  const context = useMemo(() => ({ busy, run }), [busy, run])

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
          }}
        >
          <Text style={{ color: colors.text, flex: 1 }}>
            {notice.title} {notice.action === 'settle' ? uiText('settled') : uiText('snoozed')}
          </Text>
          <Pressable
            testID="Task list undo"
            accessibilityRole="button"
            accessibilityLabel={uiText('Undo {value0}', { value0: notice.action })}
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={undo}
            style={{ minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: colors.accent, fontWeight: '700' }}>
              <InterfaceText>{'Undo'}</InterfaceText>
            </Text>
          </Pressable>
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
