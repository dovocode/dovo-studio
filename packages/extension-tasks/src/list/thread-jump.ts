export const jumpHoldMs = 250
export const jumpLimit = 9

type Row = { key: string; top: number; bottom: number }

/** The first nine rows that a person can see now, in screen order. */
export function visibleJumpKeys(rows: readonly Row[], view: { top: number; bottom: number }) {
  return rows
    .filter((row) => row.bottom > view.top + 1 && row.top < view.bottom - 1)
    .slice(0, jumpLimit)
    .map((row) => row.key)
}

type Key = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'repeat'
>

/**
 * Hold Cmd on Apple or Ctrl elsewhere to number the threads, then press a digit to jump.
 * A quick chord such as Cmd+1 never shows numbers, so its existing shortcut keeps working.
 */
export function createThreadJump({
  mac,
  keys,
  show,
  jump,
}: {
  mac: boolean
  keys: () => string[]
  show: (keys: readonly string[]) => void
  jump: (key: string) => void
}) {
  const modifier = mac ? 'Meta' : 'Control'
  let timer: ReturnType<typeof setTimeout> | undefined
  let shown: string[] = []
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
    if (!shown.length) return
    shown = []
    show(shown)
  }
  return {
    cancel,
    /** Returns true when the key was a jump and nothing else may handle it. */
    keydown(event: Key) {
      if (event.key === modifier && !event.altKey && !event.shiftKey) {
        if (event.repeat || timer !== undefined || shown.length) return false
        timer = setTimeout(() => {
          timer = undefined
          shown = keys()
          if (shown.length) show(shown)
        }, jumpHoldMs)
        return false
      }
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1]
      const target =
        digit && (mac ? event.metaKey : event.ctrlKey) ? shown[Number(digit) - 1] : undefined
      if (target) jump(target)
      // Any other chord means that the person is not looking for numbers.
      if (!target) cancel()
      return !!target
    },
    keyup(event: Pick<Key, 'key'>) {
      if (event.key === modifier) cancel()
    },
  }
}
