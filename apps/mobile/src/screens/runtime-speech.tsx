import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import {
  dictationDownloadProgress,
  dictationModelList,
  dictationStatusSchema,
  resolveDictationModel,
  responses,
  type DictationStatus,
} from '@dovo/protocol'
import { randomUUID } from 'expo-crypto'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import {
  useMobilePreferences,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { Text } from '../ui/content/text'
import { useSettingsTheme } from './settings-theme'
import { SettingsGroup, SettingsSwitchRow } from './settings-group'
import { SettingsAction } from './settings-controls'

export function RuntimeSpeechSettings() {
  const { runtimeId, supported, modelSelectionSupported, address, token } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      runtimeId: runtime.snapshot?.runtimeId ?? runtime.profile?.connection.runtimeId,
      supported: runtime.snapshot?.runtimeDictationSupported === true,
      modelSelectionSupported: runtime.snapshot?.dictationModelSelectionSupported === true,
      address: runtime.profile?.connection.address,
      token: runtime.profile?.connection.token,
    }),
  )
  if (!runtimeId || !supported) return null
  return (
    <ComputerSpeech
      key={JSON.stringify([runtimeId, address, token])}
      runtimeId={runtimeId}
      modelSelectionSupported={modelSelectionSupported}
    />
  )
}
function ComputerSpeech({
  runtimeId,
  modelSelectionSupported,
}: {
  runtimeId: string
  modelSelectionSupported: boolean
}) {
  const uiText = useInterfaceText()

  const { call, connected } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    call: runtime.call,
    connected: runtime.connected,
  }))
  const preferences = useMobilePreferences()
  const activeModel = resolveDictationModel(preferences.dictationModelId)
  const { styles } = useSettingsTheme()
  const [status, setStatus] = useState<DictationStatus>()
  const [operation, setOperation] = useState('')
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')
  useEffect(() => {
    if (!connected) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const result = await call(
          '/api/dictation/status',
          modelSelectionSupported ? { modelId: activeModel.id } : {},
          dictationStatusSchema,
        )
        if (!stopped) {
          setStatus(result)
          setStatusError('')
        }
      } catch (cause) {
        if (!stopped) setStatusError(String(cause))
      } finally {
        if (!stopped) timer = setTimeout(refresh, 2000)
      }
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [call, connected, modelSelectionSupported, activeModel.id])
  return (
    <SettingsGroup
      title={uiText('Dictation on the selected computer')}
      footer={uiText(
        'Off by default on each device. Finished recordings go only to the thread’s computer. No cloud fallback. The computer needs FFmpeg to read phone recordings. Update the phone app to enable recording.',
      )}
    >
      <SettingsSwitchRow
        label={uiText('Use this computer for dictation')}
        value={preferences.runtimeDictationIds.includes(runtimeId)}
        disabled={
          !preferences.runtimeDictationIds.includes(runtimeId) && (!connected || !status?.model)
        }
        onValueChange={(enabled) =>
          updateMobilePreferences({
            runtimeDictationIds: [
              ...preferences.runtimeDictationIds.filter((id) => id !== runtimeId),
              ...(enabled ? [runtimeId] : []),
            ],
          })
        }
      />
      <View style={{ padding: 12, gap: 8 }}>
        {modelSelectionSupported ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.muted}>{uiText('Speech model')}</Text>
            {dictationModelList.map((entry) => {
              const selected = entry.id === activeModel.id
              const installed = status?.installedModels?.includes(entry.id) === true
              return (
                <SettingsAction
                  key={entry.id}
                  secondary={!selected}
                  label={`${entry.name} · ${entry.sizeLabel}${installed ? ' ✓' : ''}`}
                  disabled={status?.downloading || !!operation}
                  onPress={() => updateMobilePreferences({ dictationModelId: entry.id })}
                />
              )
            })}
          </View>
        ) : (
          <Text style={styles.muted}>
            {uiText(
              'Update this computer to choose SOTA speech models like Cohere Transcribe 2.0.',
            )}
          </Text>
        )}
        <Text style={styles.muted}>
          {status?.model
            ? uiText('Speech model downloaded.')
            : uiText('Download {value0} ({value1}) once on this computer.', {
                value0: activeModel.name,
                value1: activeModel.sizeLabel,
              })}
        </Text>
        {!status?.engine && (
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
        <SettingsAction
          label={uiText('Download model on computer')}
          disabled={!connected || !status?.engine || status.downloading || !!operation}
          onPress={() => {
            const id = randomUUID()
            setOperation(id)
            setError('')
            void call(
              '/api/dictation/install',
              modelSelectionSupported ? { id, modelId: activeModel.id } : { id },
              dictationStatusSchema,
            )
              .then(setStatus)
              .catch((cause: unknown) => setError(String(cause)))
              .finally(() => setOperation(''))
          }}
        />
        {!!operation && (
          <SettingsAction
            secondary
            label={uiText('Cancel download')}
            onPress={() => {
              void call('/api/dictation/cancel', { id: operation }, responses.ok).catch(
                (cause: unknown) => setError(String(cause)),
              )
            }}
          />
        )}
        {!!(error || statusError) && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error || statusError}
          </Text>
        )}
      </View>
    </SettingsGroup>
  )
}
