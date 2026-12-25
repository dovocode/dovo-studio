import { useEffect, useState } from 'react'
import { runClientEffect } from '@dovo/client-runtime'
import {
  modelPreferenceKey,
  runtimeDefaultsSchema,
  type Agent,
  type RuntimeDefaults,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'

const selectPreferences = (runtime: Runtime) => ({
  saved: runtime.snapshot?.defaults?.modelPreferences,
  installations: runtime.snapshot?.acpInstallations,
  connected: runtime.connected,
  callEffect: runtime.callEffect,
})

/** Favorite and hidden models of the connected computer. */
export function useModelPreferences() {
  const { saved, installations, connected, callEffect } = useSelectedRuntime(
    runtimeProvider,
    selectPreferences,
  )
  const [confirmed, setConfirmed] = useState<RuntimeDefaults['modelPreferences']>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const snapshotKey = JSON.stringify(saved ?? {})
  useEffect(() => setConfirmed(undefined), [snapshotKey])
  const preferences = confirmed ?? saved ?? {}
  const of = (candidate: Agent, model: string) =>
    preferences[modelPreferenceKey(candidate.provider, model, candidate.acpInstallationId)]
  const save = (
    candidate: Agent,
    model: string,
    change: { favorite?: boolean; disabled?: boolean },
  ) => {
    if (!connected || saving) return
    setSaving(true)
    void runClientEffect(
      callEffect(
        '/api/agents/models/preference',
        {
          key: modelPreferenceKey(candidate.provider, model, candidate.acpInstallationId),
          ...change,
        },
        runtimeDefaultsSchema,
      ),
    )
      .then((result) => {
        setConfirmed(result.modelPreferences)
        setError('')
      })
      .catch((failure: unknown) =>
        setError(failure instanceof Error ? failure.message : String(failure)),
      )
      .finally(() => setSaving(false))
  }
  const favoriteIds = (candidate: Agent) => {
    const prefix = modelPreferenceKey(candidate.provider, '', candidate.acpInstallationId)
    return Object.entries(preferences).flatMap(([key, preference]) => {
      if (!preference?.favorite || preference.disabled || !key.startsWith(prefix)) return []
      const model = key.slice(prefix.length)
      const belongsToInstallation =
        !candidate.acpInstallationId &&
        installations?.some((installation) => model.startsWith(`${installation.id}:`))
      return model && !belongsToInstallation ? [model] : []
    })
  }
  return { of, save, favoriteIds, error, readOnly: !connected || saving }
}
export type ModelPreferences = ReturnType<typeof useModelPreferences>
