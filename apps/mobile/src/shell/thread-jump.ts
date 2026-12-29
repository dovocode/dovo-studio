import { useSyncExternalStore } from 'react'

export type ThreadJumpTarget = { key: string; runtimeId: string; taskId: string }

export const THREAD_JUMP_HOLD_MS = 250
const THREAD_JUMP_LIMIT = 9

/** Numbers for the first threads of the list while Cmd or Ctrl is held on a hardware keyboard. */
export function createThreadJump() {
  let targets: readonly ThreadJumpTarget[] = []
  let open: (target: ThreadJumpTarget) => void = () => {}
  let numbers = new Map<string, number>()
  let shown = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((listener) => listener())
  const show = (next: boolean) => {
    if (next === shown) return
    shown = next
    notify()
  }
  const replace = (next: readonly ThreadJumpTarget[]) => {
    targets = next
    numbers = new Map(next.map((target, index) => [target.key, index + 1]))
    if (shown) notify()
  }
  const release = () => {
    clearTimeout(timer)
    timer = undefined
    show(false)
  }
  return {
    /** The thread list keeps its first rows here, and removes them when it goes away. */
    offer(next: readonly ThreadJumpTarget[], openThread: (target: ThreadJumpTarget) => void) {
      open = openThread
      const offered = next.slice(0, THREAD_JUMP_LIMIT)
      replace(offered)
      return () => {
        if (targets === offered) replace([])
      }
    },
    hold(held: boolean) {
      if (!held) return release()
      // A quick shortcut such as Cmd+C must not flash the numbers.
      if (!shown) timer ??= setTimeout(() => show(true), THREAD_JUMP_HOLD_MS)
    },
    select(number: number) {
      release()
      const target = targets[number - 1]
      if (target) open(target)
    },
    number: (key: string) => (shown ? numbers.get(key) : undefined),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const threadJump = createThreadJump()

export function useThreadJumpNumber(key: string) {
  return useSyncExternalStore(threadJump.subscribe, () => threadJump.number(key))
}
