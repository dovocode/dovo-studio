import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeIconName } from '../runtime/connection/runtime-icon-name'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import {
  decode,
  defaultDictationPreferencePatch,
  dictationDownloadProgress,
  dictationModelIdSchema,
  dictationModelsForRuntime,
  dictationStatusSchema,
  resolveRuntimeDictationModel,
  responses,
  runtimeComputerName,
  type RuntimeOverview,
} from '@dovo/protocol'
import { randomUUID } from 'expo-crypto'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import {
  useMobilePreferences,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { Text } from '../ui/content/text'
import { useDictationStatus } from './use-dictation-status'
import { ResidentSpeechModel } from './resident-speech-model'
import { useSettingsTheme } from './settings-theme'
import { SettingsGroup, settingsInset } from './settings-group'
import { SettingsAction, SettingsChoice as Choice } from './settings-controls'

const DEVICE_TARGET = '__device__'

export function RuntimeSpeechSettings() {
  const uiText = useInterfaceText()
  const { styles } = useSettingsTheme()
  const preferences = useMobilePreferences()
  const { overviews, readRuntime } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    overviews: runtime.overviews,
    readRuntime: runtime.readRuntime,
  }))

  const computers = useMemo(
    () =>
      overviews.map((entry) => ({
        overview: entry,
        runtimeId:
          entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId ?? entry.profile.id,
        name: runtimeComputerName(entry),
        connected: entry.connected,
        supported: entry.snapshot?.runtimeDictationSupported === true,
        modelSelectionSupported: entry.snapshot?.dictationModelSelectionSupported === true,
        crossRuntimeSupported: entry.snapshot?.crossRuntimeDictationSupported === true,
        tinyAsrSupported: entry.snapshot?.tinyAsrSupported === true,
      })),
    [overviews],
  )

  const selectedRuntimeId =
    preferences.defaultDictationRuntimeId ??
    (preferences.runtimeDictationIds.length > 0 ? preferences.runtimeDictationIds[0] : null)
  const selectedComputer = selectedRuntimeId
    ? (computers.find(
        (entry) =>
          entry.runtimeId === selectedRuntimeId || entry.overview.profile.id === selectedRuntimeId,
      ) ?? null)
    : null

  const deviceItems = useMemo(
    () => [
      { id: DEVICE_TARGET, name: uiText('This phone (On-device speech)') },
      ...computers.map((entry) => ({
        id: entry.runtimeId,
        icon: runtimeIconName(entry.overview.snapshot?.runtimeIcon),
        name: !entry.connected
          ? uiText('{value0} · Offline', { value0: entry.name })
          : !entry.supported
            ? uiText('{value0} · Update needed', { value0: entry.name })
            : uiText('{value0} · Ready', { value0: entry.name }),
      })),
      ...(selectedRuntimeId && !selectedComputer
        ? [{ id: selectedRuntimeId, name: uiText('Unpaired computer') }]
        : []),
    ],
    [computers, selectedRuntimeId, selectedComputer, uiText],
  )

  return (
    <SettingsGroup
      title={uiText('Default dictation')}
      footer={uiText(
        'Saved on this phone. Choose whether dictation runs on this phone or on a paired computer by default across your threads. No cloud fallback. Tip: hold the microphone button in any chat to switch quickly.',
      )}
    >
      <Choice
        label={uiText('Default dictation device')}
        value={selectedRuntimeId ?? DEVICE_TARGET}
        items={deviceItems}
        onChange={(value) =>
          updateMobilePreferences(
            defaultDictationPreferencePatch(value === DEVICE_TARGET ? null : value),
          )
        }
      />
      {selectedRuntimeId && !selectedComputer && (
        <View style={{ padding: settingsInset, gap: 8 }}>
          <Text style={styles.muted}>
            <InterfaceText>
              {'Your default dictation computer is no longer paired on this phone.'}
            </InterfaceText>
          </Text>
          <SettingsAction
            secondary
            label={uiText('Use this phone instead')}
            onPress={() => updateMobilePreferences(defaultDictationPreferencePatch(null))}
          />
        </View>
      )}
      {selectedComputer && (
        <ComputerSpeech
          key={JSON.stringify([
            selectedComputer.runtimeId,
            selectedComputer.overview.profile.connection.address,
            selectedComputer.overview.profile.connection.token,
          ])}
          overview={selectedComputer.overview}
          name={selectedComputer.name}
          connected={selectedComputer.connected}
          supported={selectedComputer.supported}
          modelSelectionSupported={selectedComputer.modelSelectionSupported}
          crossRuntimeSupported={selectedComputer.crossRuntimeSupported}
          tinyAsrSupported={selectedComputer.tinyAsrSupported}
          readRuntime={readRuntime}
        />
      )}
    </SettingsGroup>
  )
}

function ComputerSpeech({
  overview,
  name,
  connected,
  supported,
  modelSelectionSupported,
  crossRuntimeSupported,
  tinyAsrSupported,
  readRuntime,
}: {
  overview: RuntimeOverview
  name: string
  connected: boolean
  supported: boolean
  modelSelectionSupported: boolean
  crossRuntimeSupported: boolean
  tinyAsrSupported: boolean
  readRuntime: ReturnType<typeof runtimeProvider.useRuntime>['readRuntime']
}) {
  const uiText = useInterfaceText()
  const preferences = useMobilePreferences()
  const availableModels = dictationModelsForRuntime({ tinyAsrSupported })
  const activeModel = resolveRuntimeDictationModel(preferences.dictationModelId, {
    tinyAsrSupported,
  })
  const { styles } = useSettingsTheme()
  const [operation, setOperation] = useState('')
  const [error, setError] = useState('')
  const { status, statusError, setStatus } = useDictationStatus({
    profile: overview.profile,
    enabled: connected && supported,
    modelId: modelSelectionSupported ? activeModel.id : undefined,
    installing: !!operation,
    readRuntime,
  })

  if (!connected) {
    return (
      <View style={{ padding: 12, gap: 8 }}>
        <Text style={styles.muted}>
          {uiText('{value0} is offline. Reconnect it or choose another default dictation device.', {
            value0: name,
          })}
        </Text>
      </View>
    )
  }

  if (!supported) {
    return (
      <View style={{ padding: 12, gap: 8 }}>
        <Text style={styles.muted}>
          {uiText('Update {value0} to enable remote dictation.', { value0: name })}
        </Text>
      </View>
    )
  }

  return (
    <>
      {modelSelectionSupported && (
        <Choice
          label={uiText('Speech model')}
          value={activeModel.id}
          items={availableModels.map((entry) => {
            const installed = status?.installedModels?.includes(entry.id) === true
            const detail = entry.streaming
              ? `${uiText('Live preview')} · ${entry.sizeLabel}`
              : entry.sizeLabel
            return {
              id: entry.id,
              name: installed ? `${entry.name} · ${detail} ✓` : `${entry.name} · ${detail}`,
            }
          })}
          onChange={(value) => {
            if (status?.downloading || operation) return
            updateMobilePreferences({
              dictationModelId: decode(dictationModelIdSchema, value),
            })
          }}
        />
      )}
      <View style={{ padding: 12, gap: 8 }}>
        {!modelSelectionSupported && (
          <Text style={styles.muted}>
            {uiText(
              'Update this computer to choose SOTA speech models like Cohere Transcribe 2.0.',
            )}
          </Text>
        )}
        <Text style={styles.muted}>
          {status?.model
            ? uiText('{value0} is ready on {value1}.', {
                value0: activeModel.name,
                value1: name,
              })
            : uiText('Download {value0} ({value1}) once on {value2}.', {
                value0: activeModel.name,
                value1: activeModel.sizeLabel,
                value2: name,
              })}
        </Text>
        {!crossRuntimeSupported && (
          <Text style={styles.muted}>
            {uiText(
              'Threads on {value0} can use it now. Update {value0} to also dictate into threads on other computers.',
              { value0: name },
            )}
          </Text>
        )}
        {status && !status.engine && (
          <Text style={styles.muted}>
            <InterfaceText>
              {'Update the computer’s server package or run pnpm prepare:dictation there.'}
            </InterfaceText>
          </Text>
        )}
        {status?.downloading && (
          <Text style={styles.muted}>
            <InterfaceText
              values={{
                value0: dictationDownloadProgress(
                  status.downloaded,
                  modelSelectionSupported
                    ? (status.downloadingModelId ?? activeModel.id)
                    : undefined,
                ),
              }}
            >
              {'Downloading… {value0}%'}
            </InterfaceText>
          </Text>
        )}
        {(!activeModel.bundled || !status?.model) && (
          <SettingsAction
            label={
              status?.model ? uiText('Download model again') : uiText('Download model on computer')
            }
            disabled={!connected || !status?.engine || status.downloading || !!operation}
            onPress={() => {
              const id = randomUUID()
              setOperation(id)
              setError('')
              void readRuntime(
                overview.profile,
                '/api/dictation/install',
                modelSelectionSupported ? { id, modelId: activeModel.id } : { id },
                dictationStatusSchema,
              )
                .then(setStatus)
                .catch((cause: unknown) => setError(String(cause)))
                .finally(() => setOperation(''))
            }}
          />
        )}
        {!!operation && (
          <SettingsAction
            secondary
            label={uiText('Cancel download')}
            onPress={() => {
              void readRuntime(
                overview.profile,
                '/api/dictation/cancel',
                { id: operation },
                responses.ok,
              ).catch((cause: unknown) => setError(String(cause)))
            }}
          />
        )}
        {overview.snapshot?.dictationUnloadSupported && (
          <ResidentSpeechModel profile={overview.profile} readRuntime={readRuntime} />
        )}
        {!!(error || statusError) && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error || statusError}
          </Text>
        )}
      </View>
    </>
  )
}
