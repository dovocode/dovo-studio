export const terminalKeys = [
  ['Esc', '\x1b'],
  ['Tab', '\t'],
  ['Ctrl', null],
  ['Alt', null],
  ['←', '\x1b[D'],
  ['↑', '\x1b[A'],
  ['↓', '\x1b[B'],
  ['→', '\x1b[C'],
  ['Home', '\x1b[H'],
  ['End', '\x1b[F'],
  ['PgUp', '\x1b[5~'],
  ['PgDn', '\x1b[6~'],
  ['^C', '\x03'],
  ['^D', '\x04'],
  ['^R', '\x12'],
  ['^Z', '\x1a'],
  ['^L', '\x0c'],
  ['|', '|'],
  ['/', '/'],
  ['~', '~'],
  ['-', '-'],
  ['_', '_'],
  ['{', '{'],
  ['}', '}'],
] as const

type Modifier = 'off' | 'locked' | { armedAt: number }
export type Modifiers = Record<'Ctrl' | 'Alt', Modifier>
export const noModifiers: Modifiers = { Ctrl: 'off', Alt: 'off' }

export function toggleModifier(keys: Modifiers, key: keyof Modifiers, now: number): Modifiers {
  const state = keys[key]
  const next =
    state === 'off'
      ? { armedAt: now }
      : state !== 'locked' && now - state.armedAt <= 350
        ? 'locked'
        : 'off'
  return { ...keys, [key]: next }
}

/** Ghostty also emits terminal reports through onInput. Only queue recognizable keys. */
export function isUserKey(data: string) {
  return (
    !data.includes('\x1b') ||
    data === '\x1b' ||
    (data.startsWith('\x1b') &&
      /^(?:[ -~]|O[A-DFHP-S]|\[[0-9;]*[A-DFHZ~u])$/.test(data.slice(1))) ||
    (data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~'))
  )
}

export function applyModifiers(data: string, keys: Modifiers) {
  const ctrl = keys.Ctrl !== 'off'
  const alt = keys.Alt !== 'off'
  if (!ctrl && !alt) return { data, keys }
  if (data.length === 3 && data.startsWith('\x1b[') && 'ABCD'.includes(data[2]!)) {
    data = `\x1b[1;${1 + (ctrl ? 4 : 0) + (alt ? 2 : 0)}${data.slice(-1)}`
  } else if (data.length === 1) {
    if (ctrl) {
      const code = data.toUpperCase().charCodeAt(0)
      if (code >= 64 && code <= 95) data = String.fromCharCode(code - 64)
      else if (data === ' ') data = '\0'
      else if (data === '?') data = '\x7f'
    }
    if (alt) data = `\x1b${data}`
  } else return { data, keys }
  return {
    data,
    keys: {
      Ctrl: keys.Ctrl === 'locked' ? 'locked' : 'off',
      Alt: keys.Alt === 'locked' ? 'locked' : 'off',
    } satisfies Modifiers,
  }
}
