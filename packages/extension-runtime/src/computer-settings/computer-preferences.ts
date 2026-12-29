import {
  artifactRetentionChoices,
  preferenceSaveInput,
  type runtimePreferencesSchema,
} from '@dovo/protocol'
import { changedSinceMessage, sameValue, type ComputerChange } from './apply-to-computers'

export type Preferences = typeof runtimePreferencesSchema.Type
export type PreferenceField = keyof Preferences
export type PreferencesRequest = (
  path: '/api/runtime/preferences/read' | '/api/runtime/preferences/save',
  input: unknown,
) => Promise<Preferences>

/** PR babysitting only runs together with the PR watcher, so both decide its value. */
export function preferenceValue(preferences: Preferences, field: PreferenceField): unknown {
  return field === 'enablePullRequestBabysitting'
    ? preferences.enablePullRequestBabysitting && preferences.enablePullRequestWatching
    : preferences[field]
}

function preferenceChanges(field: PreferenceField, next: unknown): Partial<Preferences> {
  return {
    [field]: next,
    ...(field === 'enablePullRequestBabysitting' && next
      ? { enablePullRequestWatching: true }
      : {}),
  }
}

/** Reads the computer again before it writes, so an edit made since the preview is never lost. */
export async function replacePreference(
  request: PreferencesRequest,
  field: PreferenceField,
  { current, next }: Pick<ComputerChange, 'current' | 'next'>,
  compareSupported: boolean | undefined,
) {
  const stored = await request('/api/runtime/preferences/read', {})
  if (!sameValue(preferenceValue(stored, field), current)) throw new Error(changedSinceMessage)
  const saved = await request(
    '/api/runtime/preferences/save',
    preferenceSaveInput(preferenceChanges(field, next), stored, compareSupported),
  )
  if (!sameValue(preferenceValue(saved, field), next))
    throw new Error('That computer did not keep the value. Update Dovo there and try again.')
}

const selectionLabels: Record<string, string> = {
  inherit: 'Inherit',
  auto: 'Tune',
  smart: 'Maestro',
}

export function preferenceValueLabel(field: PreferenceField, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (field === 'maxConcurrentWorkers') return value ? String(value) : 'Automatic'
  if (field === 'autoArchiveDays') return value ? `After ${String(value)} days` : 'Never'
  if (field === 'maxActiveChildAgents') return String(value ?? 4)
  if (field === 'autoProjectModelSelection') return selectionLabels[String(value)] ?? String(value)
  if (field === 'settledArtifactRetention' || field === 'archivedArtifactRetention')
    return artifactRetentionChoices.find((choice) => choice.value === value)?.label ?? String(value)
  if (value === undefined || value === null || value === '') return 'Not set'
  return String(value)
}
