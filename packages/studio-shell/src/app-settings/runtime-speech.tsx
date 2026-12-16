import { useEffect, useState } from 'react'
import {
  decode,
  dictationDownloadProgress,
  dictationModelIdSchema,
  dictationModelList,
  dictationStatusSchema,
  randomUUID,
  resolveDictationModel,
  responses,
  type DictationStatus,
} from '@dovo/protocol'
import { useAppPreferences, updateAppPreferences } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'
import { SettingRow, SettingsGroup, Toggle } from './layout'
import { SettingsSelect } from './settings-select'

export function RuntimeSpeechSettings() {
  const { connection, runtimeId } = useSelectedWorkspace((s) => ({
    connection: s.connection,
    runtimeId: s.snapshot?.runtimeId,
  }))
  return (
    <ComputerSpeechSettings
      key={JSON.stringify([runtimeId, connection?.address, connection?.token])}
    />
  )
}
function ComputerSpeechSettings() {
  const {
    request,
    connected,
    runtimeId,
    runtimeDictationSupported,
    dictationModelSelectionSupported,
  } = useSelectedWorkspace((s) => ({
    request: s.request,
    connected: s.connected,
    runtimeId: s.snapshot?.runtimeId,
    runtimeDictationSupported: s.snapshot?.runtimeDictationSupported,
    dictationModelSelectionSupported: s.snapshot?.dictationModelSelectionSupported === true,
  }))
  const preferences = useAppPreferences()
  const activeModel = resolveDictationModel(preferences.dictationModelId)
  const [status, setStatus] = useState<DictationStatus>()
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')
  const [operation, setOperation] = useState('')
  useEffect(() => {
    if (!connected || !runtimeDictationSupported) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const result = await request(
          '/api/dictation/status',
          dictationModelSelectionSupported ? { modelId: activeModel.id } : {},
          dictationStatusSchema,
        )
        if (!stopped) {
          setStatus(result)
          setStatusError('')
        }
      } catch (cause) {
        if (!stopped) setStatusError(String(cause))
      } finally {
        if (!stopped) timer = setTimeout(refresh, 1000)
      }
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [
    request,
    connected,
    runtimeId,
    runtimeDictationSupported,
    dictationModelSelectionSupported,
    activeModel.id,
    operation,
  ])
  if (!runtimeDictationSupported || !runtimeId) return null
  const downloadingModelId = status?.downloadingModelId ?? activeModel.id
  return (
    <SettingsGroup
      title="Dictation on the selected computer"
      description="Opt in on this device to send finished recordings to the current thread’s computer. Audio stays on that computer. This does not enable other devices."
    >
      <SettingRow
        label="Use this computer for dictation"
        description="The thread’s computer transcribes the recording. Other computers need their own opt-in."
      >
        <Toggle
          label="Use this computer for dictation"
          checked={preferences.runtimeDictationIds.includes(runtimeId)}
          disabled={
            !preferences.runtimeDictationIds.includes(runtimeId) && (!connected || !status?.model)
          }
          onChange={(enabled) =>
            updateAppPreferences({
              runtimeDictationIds: [
                ...preferences.runtimeDictationIds.filter((id) => id !== runtimeId),
                ...(enabled ? [runtimeId] : []),
              ],
            })
          }
        />
      </SettingRow>
      <SettingRow
        label="Computer speech model"
        description={
          dictationModelSelectionSupported
            ? `${activeModel.summary} (${activeModel.sizeLabel}). Phone recordings also need FFmpeg on that computer.`
            : 'Install once on the selected computer. Update this computer to choose SOTA speech models like Cohere Transcribe 2.0.'
        }
      >
        <div className="space-y-2 text-xs">
          {dictationModelSelectionSupported && (
            <SettingsSelect
              label="Computer speech model"
              value={activeModel.id}
              options={dictationModelList.map((entry) => [
                entry.id,
                status?.installedModels?.includes(entry.id)
                  ? `${entry.shortLabel} · Downloaded`
                  : entry.shortLabel,
              ])}
              disabled={!!operation || status?.downloading}
              onChange={(value) =>
                updateAppPreferences({
                  dictationModelId: decode(dictationModelIdSchema, value),
                })
              }
            />
          )}
          {status?.downloading && (
            <p role="status">
              Downloading…{' '}
              {dictationDownloadProgress(
                status.downloaded,
                dictationModelSelectionSupported ? downloadingModelId : undefined,
              )}
              %
            </p>
          )}
          {status?.model && <p>Downloaded</p>}
          {!status?.engine && (
            <p>
              Install the speech engine on this computer with pnpm prepare:dictation, or update its
              server package.
            </p>
          )}
          <Button
            size="sm"
            disabled={!connected || !status?.engine || !!operation || status.downloading}
            onClick={async () => {
              const id = randomUUID()
              setOperation(id)
              setError('')
              try {
                setStatus(
                  await request(
                    '/api/dictation/install',
                    dictationModelSelectionSupported ? { id, modelId: activeModel.id } : { id },
                    dictationStatusSchema,
                  ),
                )
              } catch (cause) {
                setError(String(cause))
              } finally {
                setOperation('')
              }
            }}
          >
            {status?.model
              ? 'Download model again'
              : dictationModelSelectionSupported
                ? `Download ${activeModel.name} (${activeModel.sizeLabel})`
                : 'Download model on computer'}
          </Button>
          {operation && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void request('/api/dictation/cancel', { id: operation }, responses.ok).catch(
                  (cause: unknown) => setError(String(cause)),
                )
              }
            >
              Cancel download
            </Button>
          )}
          {(error || statusError) && <p role="alert">{error || statusError}</p>}
        </div>
      </SettingRow>
    </SettingsGroup>
  )
}
