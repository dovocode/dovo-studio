import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runClientEffect } from '@dovo/client-runtime'
import {
  acpInstallationSchema,
  type AcpInstallation,
  type AcpRegistryResponse,
} from '@dovo/protocol'
import { useState } from 'react'
import { View } from 'react-native'
import { useRuntime } from '../runtime/connection/provider'
import { SettingsAction as Action } from '../screens/settings-controls'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import {
  outdatedProviders,
  updateProviders,
  type ProviderUpdate,
  type ProviderUpdateState,
} from './provider-updates'

export function UpdateAllProviders({
  registry,
  installations,
  disabled,
  onFinished,
}: {
  registry: AcpRegistryResponse | null
  installations: readonly AcpInstallation[]
  disabled: boolean
  onFinished: () => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { callEffect, connected } = useRuntime()
  const outdated = outdatedProviders(registry, installations)
  const [run, setRun] = useState<{ updates: ProviderUpdate[]; busy: boolean }>()
  const [states, setStates] = useState<Record<string, ProviderUpdateState>>({})
  const shown = run?.busy ? run.updates : [...outdated, ...finishedUpdates(run?.updates, outdated)]
  if (!shown.length) return null
  const start = async () => {
    setRun({ updates: outdated, busy: true })
    await updateProviders(
      outdated,
      (registryId) =>
        runClientEffect(
          callEffect('/api/agents/acp/install', { registryId }, acpInstallationSchema, 'POST'),
        ),
      (id, state) => setStates((current) => ({ ...current, [id]: state })),
    )
    setRun({ updates: outdated, busy: false })
    onFinished()
  }
  const label = (state: ProviderUpdateState | undefined) =>
    !state
      ? ''
      : state.status === 'waiting'
        ? uiText('Waiting')
        : state.status === 'updating'
          ? uiText('Updating…')
          : state.status === 'updated'
            ? uiText('Updated')
            : uiText('Failed')
  return (
    <View style={{ gap: 6 }}>
      <Action
        label={
          run?.busy
            ? uiText('Updating…')
            : uiText('Update all outdated ({value0})', { value0: outdated.length })
        }
        disabled={disabled || !connected || !!run?.busy || !outdated.length}
        onPress={() => void start()}
      />
      {shown.map((update) => {
        const state = states[update.id]
        return (
          <View key={update.id} style={{ gap: 2 }}>
            <Text accessibilityLiveRegion="polite" style={styles.text}>
              {[`${update.name} ${update.from} → ${update.to}`, label(state)]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {state?.status === 'failed' && (
              <Text accessibilityRole="alert" style={styles.error}>
                {state.error}
              </Text>
            )}
          </View>
        )
      })}
    </View>
  )
}

/** Keeps the result of this run visible after the refreshed list drops the updated agents. */
function finishedUpdates(updates: ProviderUpdate[] = [], outdated: readonly ProviderUpdate[]) {
  return updates.filter((update) => !outdated.some((item) => item.id === update.id))
}
