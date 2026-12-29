import { runtimeComputerName, runtimePreferencesSchema, type RuntimeProfile } from '@dovo/protocol'
import { useCallback } from 'react'
import { useSelectedWorkspace } from '../workspace-selector'
import type { ComputerChange, ComputerValue } from './apply-to-computers'
import { errorText } from './apply-to-computers'
import {
  preferenceValue,
  replacePreference,
  type PreferenceField,
  type Preferences,
} from './computer-preferences'

export type PreferencesByComputer = Record<string, Preferences | { error: string }>

/** Reads and writes the runtime preferences of any paired computer, not only the selected one. */
export function useComputerPreferences() {
  const { runtimes, activeRuntimeId, readRuntime, refreshRuntime } = useSelectedWorkspace(
    (store) => ({
      runtimes: store.runtimes,
      activeRuntimeId: store.activeRuntimeId,
      readRuntime: store.readRuntime,
      refreshRuntime: store.refreshRuntime,
    }),
  )
  const computers = runtimes.map((entry) => ({ ...entry, name: runtimeComputerName(entry) }))
  const request = useCallback(
    (profile: RuntimeProfile, path: string, input: unknown) =>
      readRuntime(profile, path, input, runtimePreferencesSchema, 'POST'),
    [readRuntime],
  )
  const readAll = async (): Promise<PreferencesByComputer> =>
    Object.fromEntries(
      await Promise.all(
        runtimes
          .filter((entry) => entry.connected)
          .map(async ({ profile }) => [
            profile.id,
            await request(profile, '/api/runtime/preferences/read', {}).catch((cause: unknown) => ({
              error: errorText(cause),
            })),
          ]),
      ),
    )
  const write = async (field: PreferenceField, change: ComputerChange) => {
    const target = runtimes.find((entry) => entry.profile.id === change.id)
    if (!target?.connected) throw new Error('Reconnect this computer first.')
    await replacePreference(
      (path, input) => request(target.profile, path, input),
      field,
      change,
      target.snapshot?.preferenceCompareSupported,
    )
    await refreshRuntime(target.profile).catch(() => undefined)
  }
  return { computers, activeRuntimeId, readAll, write }
}

/** The value of one preference on each computer, next to the value it would get. */
export function preferenceComputerValue(
  { id, name }: { id: string; name: string },
  preferences: PreferencesByComputer[string] | undefined,
  field: PreferenceField,
  next: unknown,
): ComputerValue {
  if (!preferences) return { status: 'unavailable', id, name, reason: 'Offline' }
  if ('error' in preferences) return { status: 'unavailable', id, name, reason: preferences.error }
  return { status: 'ready', id, name, current: preferenceValue(preferences, field), next }
}
