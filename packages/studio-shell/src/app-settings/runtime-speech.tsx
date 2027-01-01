import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  decode,
  defaultDictationPreferencePatch,
  dictationDownloadProgress,
  dictationModelIdSchema,
  dictationModelsForRuntime,
  dictationStatusSchema,
  randomUUID,
  resolveRuntimeDictationModel,
  responses,
  runtimeComputerName,
  toggleTinyAsrLanguagePack,
  type DictationLanguage,
  type DictationRuntimeCandidate,
  type DictationStatus,
  type RuntimeOverview,
  type RuntimeProfile,
} from '@dovo/protocol'
import {
  useAppPreferences,
  updateAppPreferences,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { SettingRow } from './layout'
import { SettingsSelect } from './settings-select'
import { TinyAsrLanguageSettings } from './tinyasr-languages'

export function runtimeOverviewToDictationCandidate(
  entry: RuntimeOverview,
): DictationRuntimeCandidate {
  const runtimeId =
    entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId ?? entry.profile.id
  return {
    runtimeId,
    profileId: entry.profile.id,
    name: runtimeComputerName(entry),
    connected: entry.connected,
    runtimeDictationSupported: entry.snapshot?.runtimeDictationSupported === true,
    dictationModelSelectionSupported: entry.snapshot?.dictationModelSelectionSupported === true,
    crossRuntimeDictationSupported: entry.snapshot?.crossRuntimeDictationSupported === true,
    tinyAsrSupported: entry.snapshot?.tinyAsrSupported === true,
  }
}

export function RemoteDictationModelSettings({
  candidate,
  profile,
  readRuntime,
  fallbackRequest,
  canUseLocalDevice,
}: {
  candidate: DictationRuntimeCandidate | null
  profile: RuntimeProfile | null
  readRuntime?: <T extends import('effect').Schema.Codec<unknown, unknown>>(
    profile: RuntimeProfile,
    path: string,
    input: unknown,
    schema: T,
    method?: 'GET' | 'POST' | 'PATCH',
  ) => Promise<T['Type']>
  fallbackRequest?: WorkspaceContextValue['request']
  canUseLocalDevice: boolean
}) {
  const uiText = useInterfaceText()

  const preferences = useAppPreferences()
  const tinyAsrSupported = candidate?.tinyAsrSupported === true
  const availableModels = dictationModelsForRuntime({ tinyAsrSupported })
  const activeModel = resolveRuntimeDictationModel(preferences.dictationModelId, {
    tinyAsrSupported,
  })
  const [status, setStatus] = useState<DictationStatus>()
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')
  const [operation, setOperation] = useState('')

  const callTarget = useCallback(
    <T extends import('effect').Schema.Codec<unknown, unknown>>(
      path: string,
      input: unknown,
      schema: T,
    ): Promise<T['Type']> => {
      if (profile && readRuntime) return readRuntime(profile, path, input, schema, 'POST')
      if (fallbackRequest) return fallbackRequest(path, input, schema, 'POST')
      return Promise.reject(new Error('Computer connection is unavailable.'))
    },
    [profile, readRuntime, fallbackRequest],
  )

  const connected = candidate?.connected === true
  const supported = candidate?.runtimeDictationSupported === true
  const modelSelectionSupported = candidate?.dictationModelSelectionSupported === true
  const crossRuntimeSupported = candidate?.crossRuntimeDictationSupported === true

  const currentInstall = useRef('')
  useEffect(
    () => () => {
      currentInstall.current = ''
    },
    [
      candidate?.runtimeId,
      profile?.id,
      profile?.connection.address,
      profile?.connection.token,
      profile?.connection.runtimeId,
    ],
  )

  useEffect(() => {
    if (!connected || !supported) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const result = await callTarget(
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
        if (!stopped) timer = setTimeout(refresh, 1000)
      }
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [callTarget, connected, supported, modelSelectionSupported, activeModel.id, operation])

  if (!candidate) {
    return (
      <SettingRow
        label={uiText('Selected computer')}
        description="Your default dictation computer is no longer paired on this device."
      >
        <Button
          size="sm"
          variant="outline"
          onClick={() => updateAppPreferences(defaultDictationPreferencePatch(null))}
        >
          {canUseLocalDevice ? 'Switch to this computer' : 'Clear default'}
        </Button>
      </SettingRow>
    )
  }

  const downloadingModelId = status?.downloadingModelId ?? activeModel.id
  const startInstall = async (languages?: readonly DictationLanguage[]) => {
    const id = randomUUID()
    currentInstall.current = id
    setOperation(id)
    setError('')
    try {
      const result = await callTarget(
        '/api/dictation/install',
        modelSelectionSupported
          ? {
              id,
              modelId: activeModel.id,
              ...(languages?.length ? { languages } : {}),
            }
          : { id },
        dictationStatusSchema,
      )
      if (currentInstall.current === id) setStatus(result)
    } catch (cause) {
      if (currentInstall.current === id) setError(String(cause))
    } finally {
      if (currentInstall.current === id) {
        currentInstall.current = ''
        setOperation('')
      }
    }
  }
  const cancelInstall = () => {
    if (!operation || currentInstall.current !== operation) return
    void callTarget('/api/dictation/cancel', { id: operation }, responses.ok).catch(
      (cause: unknown) => {
        if (currentInstall.current === operation) setError(String(cause))
      },
    )
  }
  return (
    <>
      <SettingRow
        label={uiText('Speech model')}
        description={
          !connected
            ? `${candidate.name} is offline. Reconnect it or pick another default dictation device.`
            : !supported
              ? `Update ${candidate.name} to enable remote speech-to-text.`
              : modelSelectionSupported
                ? `${activeModel.summary} (${activeModel.sizeLabel}). Runs on ${candidate.name}.${!crossRuntimeSupported ? ` Update ${candidate.name} to also dictate into threads on other computers.` : ''}`
                : `Install once on ${candidate.name}. Update ${candidate.name} to choose SOTA speech models like Cohere Transcribe 2.0.`
        }
      >
        <div className="flex flex-col items-end gap-2 text-xs">
          {connected && supported && modelSelectionSupported && (
            <SettingsSelect
              label={uiText('Speech model')}
              value={activeModel.id}
              options={availableModels.map((entry) => [
                entry.id,
                !entry.bundled && status?.installedModels?.includes(entry.id)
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
          {connected && supported && status?.downloading && (
            <span role="status" className="text-muted-foreground">
              Downloading{' '}
              {
                resolveRuntimeDictationModel(
                  modelSelectionSupported ? downloadingModelId : undefined,
                  { tinyAsrSupported },
                ).name
              }
              …{' '}
              {dictationDownloadProgress(
                status.downloaded,
                modelSelectionSupported ? downloadingModelId : undefined,
                status.downloadTotalBytes,
              )}
              %
            </span>
          )}
          {connected && supported && !status?.downloading && status?.model && (
            <span role="status" className="text-muted-foreground">
              {activeModel.bundled ? 'Bundled' : 'Downloaded'} · ready on {candidate.name}
            </span>
          )}
          {connected && supported && status && !status.engine && (
            <p role="alert" className="text-right text-destructive">
              Install the speech engine on {candidate.name} with pnpm prepare:dictation, or update
              its server package.
            </p>
          )}
          {connected && supported && (!activeModel.bundled || !status?.model || !!operation) && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || !status?.engine || !!operation || status.downloading}
                onClick={() => void startInstall()}
              >
                {status?.model
                  ? `Download ${activeModel.name} again`
                  : modelSelectionSupported
                    ? `Download ${activeModel.name} (${activeModel.bundled ? '38 MB' : activeModel.sizeLabel})`
                    : uiText('Download model on computer')}
              </Button>
              {operation && (
                <Button size="sm" variant="outline" onClick={cancelInstall}>
                  {uiText('Cancel download')}
                </Button>
              )}
            </div>
          )}
          {(error || statusError) && (
            <p role="alert" className="text-right text-destructive">
              {error || statusError}
            </p>
          )}
        </div>
      </SettingRow>
      {connected && supported && tinyAsrSupported && activeModel.id === 'tinyasr' && (
        <TinyAsrLanguageSettings
          selectedLanguages={preferences.tinyAsrLanguages}
          activeDictationLanguage={preferences.dictationLanguage}
          status={status}
          downloading={!!operation || status?.downloading === true}
          canDownload={connected && !!status?.engine && !operation && !status?.downloading}
          targetLabel={candidate.name}
          onTogglePack={(packId) =>
            updateAppPreferences({
              tinyAsrLanguages: toggleTinyAsrLanguagePack(preferences.tinyAsrLanguages, packId),
            })
          }
          onDownloadSelected={(languages) => void startInstall(languages)}
          onCancelDownload={operation ? cancelInstall : undefined}
        />
      )}
    </>
  )
}
