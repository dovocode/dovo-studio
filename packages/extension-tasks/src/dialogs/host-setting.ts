import { errorText } from '../error-text'

/** Only `loaded` carries a value, so a pending or failed read cannot be edited and saved over. */
export type HostSettingState<T> =
  | { status: 'loading' }
  | { status: 'failed'; error: string }
  | { status: 'loaded'; value: T; save: HostSettingSave }

export type HostSettingSave =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'saved' }
  | { status: 'failed'; error: string }

/** One setting stored on a computer, with the change its editor can send. */
export interface HostSetting<T, Change = T> {
  getState: () => HostSettingState<T>
  subscribe: (listener: () => void) => () => void
  /** Reads the setting unless it is already loaded, so a reconnect keeps unsaved edits. */
  load: () => Promise<void>
  /** Saves a change and keeps what the computer confirmed. Does nothing before the setting loads. */
  save: (change: Change) => Promise<void>
}

export function createHostSetting<T, Change = T>({
  read,
  write,
}: {
  read: () => Promise<T>
  write: (change: Change, current: T) => Promise<T>
}): HostSetting<T, Change> {
  let state: HostSettingState<T> = { status: 'loading' }
  let reading: Promise<void> | undefined
  const listeners = new Set<() => void>()
  const update = (next: HostSettingState<T>) => {
    state = next
    for (const listener of listeners) listener()
  }
  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load: () => {
      if (state.status === 'loaded') return Promise.resolve()
      if (reading) return reading
      update({ status: 'loading' })
      reading = read()
        .then(
          (value) => update({ status: 'loaded', value, save: { status: 'idle' } }),
          (cause: unknown) => update({ status: 'failed', error: errorText(cause) }),
        )
        .finally(() => {
          reading = undefined
        })
      return reading
    },
    save: async (change) => {
      if (state.status !== 'loaded' || state.save.status === 'saving') return
      const { value } = state
      update({ status: 'loaded', value, save: { status: 'saving' } })
      try {
        const saved = await write(change, value)
        update({ status: 'loaded', value: saved, save: { status: 'saved' } })
      } catch (cause) {
        update({ status: 'loaded', value, save: { status: 'failed', error: errorText(cause) } })
      }
    },
  }
}
