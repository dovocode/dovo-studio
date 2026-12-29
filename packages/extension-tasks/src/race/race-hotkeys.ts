export const RACE_HOTKEY_LIMIT = 4

/** Alt+1 to Alt+4 name contenders by position. The physical key works on every layout. */
export function raceHotkeyIndex(
  event: Pick<
    KeyboardEvent,
    'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'code' | 'defaultPrevented' | 'repeat'
  >,
  contenders: number,
) {
  if (event.defaultPrevented || event.repeat) return undefined
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1]
  const index = Number(digit) - 1
  return digit && index < Math.min(contenders, RACE_HOTKEY_LIMIT) ? index : undefined
}
