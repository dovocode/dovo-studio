import { useEffect } from 'react'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { useMobilePreferences } from '../../runtime/preferences/app-preferences'

/** Settings → General → Keep the screen on while a task runs: only while that task is open and
 * working, so following a long turn doesn't lock the phone. An unreachable computer leaves its last
 * known status at running, so that status alone must not hold the screen on. */
export function useKeepScreenOn(
  taskId: string,
  { visible, connected, running }: { visible: boolean; connected: boolean; running: boolean },
) {
  const { keepScreenOn, carMode } = useMobilePreferences()
  // Car mode always keeps a running task visible.
  const wanted = (keepScreenOn || carMode) && visible && connected && running
  useEffect(() => {
    if (!wanted) return
    const tag = `dovo-task-${taskId}`
    activateKeepAwakeAsync(tag).catch(() => {})
    return () => {
      deactivateKeepAwake(tag).catch(() => {})
    }
  }, [wanted, taskId])
}
