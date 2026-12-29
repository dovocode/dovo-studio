import type { GlobalShortcut } from 'electron'

const bindings = [
  ['CommandOrControl+Shift+.', 'friction-report'],
  ['CommandOrControl+Alt+A', 'decision-deck'],
] as const

export type StudioShortcut = (typeof bindings)[number][1]

export function studioShortcuts(
  keys: Pick<GlobalShortcut, 'register' | 'unregister'>,
  dispatch: (action: StudioShortcut) => void,
) {
  const owned = new Set<string>()
  const configure = (enabled: boolean) => {
    const unavailable: string[] = []
    for (const [key, action] of bindings) {
      if (!enabled) {
        if (owned.delete(key)) keys.unregister(key)
      } else if (!owned.has(key)) {
        if (keys.register(key, () => dispatch(action))) owned.add(key)
        else unavailable.push(key)
      }
    }
    return unavailable
  }
  return { configure, dispose: () => configure(false) }
}

export function dispatchStudioShortcut(
  action: StudioShortcut,
  report: () => void,
  navigate: (target: { viewId: 'decision-deck' }) => void,
) {
  if (action === 'friction-report') report()
  if (action === 'decision-deck') navigate({ viewId: 'decision-deck' })
}
