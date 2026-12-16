import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { RuntimeSpeechSettings } from './runtime-speech'
import { useEffect, useMemo, useState } from 'react'
import {
  decode,
  desktopDictationBridge,
  dictationDownloadProgress,
  dictationLanguages,
  dictationLanguageSchema,
  dictationModelIdSchema,
  dictationModelList,
  dictationProviderSchema,
  dictationStatusSchema,
  resolveDictationModel,
  botVoicePauseOptions,
  botVoicePauseSchema,
  randomUUID,
  type DictationStatus,
} from '@dovo/protocol'
import { updateAppPreferences, useAppPreferences, useStudioHost } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { SettingRow, SettingsGroup, Toggle } from './layout'
import { SettingsSelect } from './settings-select'

// Retain ownership when navigating away from Settings and returning during a download.
const downloadId = randomUUID()
let downloadInFlight: Promise<void> | undefined

export function SpeechSettings() {
  const uiText = useInterfaceText()

  const preferences = useAppPreferences()
  const activeModel = resolveDictationModel(preferences.dictationModelId)
  const bridge = useMemo(() => desktopDictationBridge('nemotron', activeModel.id), [activeModel.id])
  const { taskLauncher } = useStudioHost()
  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [error, setError] = useState('')
  const [installing, setInstalling] = useState(false)
  useEffect(() => {
    if (!bridge) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const value = decode(dictationStatusSchema, await bridge.status(activeModel.id))
        if (live) setStatus(value)
      } catch (cause) {
        if (live) setError(String(cause))
      } finally {
        if (live) timer = setTimeout(() => void refresh(), 500)
      }
    }
    void refresh()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [bridge, activeModel.id])

  const pause = (
    <SettingsGroup
      title="Bot voice calls"
      description="Saved on this device. Choose how long you can pause before sending a spoken message."
    >
      <SettingRow label="Voice pause">
        <SettingsSelect
          label="Voice pause"
          value={String(preferences.botVoicePause)}
          options={botVoicePauseOptions.map((ms) => [String(ms), `${ms / 1000} seconds`] as const)}
          onChange={(value) =>
            updateAppPreferences({ botVoicePause: decode(botVoicePauseSchema, Number(value)) })
          }
        />
      </SettingRow>
      <SettingRow
        label="Attach raw audio from composer mic"
        description="Attach WAV audio directly to drafts so audio-capable models hear tone and pacing instead of transcribing."
      >
        <Toggle
          label="Attach raw audio from composer mic"
          checked={preferences.rawAudioAttachments}
          onChange={(rawAudioAttachments) => updateAppPreferences({ rawAudioAttachments })}
        />
      </SettingRow>
    </SettingsGroup>
  )
  if (!bridge)
    return (
      <>
        {pause}
        <RuntimeSpeechSettings />
      </>
    )
  const downloading = installing || status?.downloading
  const apple = preferences.dictationProvider === 'apple'
  const ready = apple ? status?.appleSpeech : status?.model
  const install = async () => {
    setError('')
    setInstalling(true)
    try {
      downloadInFlight = bridge.install(downloadId, activeModel.id)
      await downloadInFlight
      setStatus(decode(dictationStatusSchema, await bridge.status(activeModel.id)))
      updateAppPreferences({ dictationEnabled: true })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      downloadInFlight = undefined
      setInstalling(false)
    }
  }
  return (
    <>
      {pause}
      <RuntimeSpeechSettings />
      <SettingsGroup
        title={uiText('Speech')}
        description="Dictate messages with live preview. Speech is processed on this computer, including when connected to a remote runtime."
      >
        {(status?.appleSpeech || apple) && (
          <SettingRow
            label="Speech engine"
            description={
              apple
                ? 'Apple Speech runs on this Mac. Apple may download language assets the first time you dictate.'
                : undefined
            }
          >
            <SettingsSelect
              label="Speech engine"
              value={preferences.dictationProvider}
              options={
                status?.appleSpeech
                  ? [
                      ['nemotron', `Local (${activeModel.name})`],
                      ['apple', 'Apple Speech'],
                    ]
                  : [
                      ['nemotron', `Local (${activeModel.name})`],
                      ['apple', 'Apple Speech (unavailable)'],
                    ]
              }
              disabled={!!downloading}
              onChange={(value) =>
                updateAppPreferences({
                  dictationProvider: decode(dictationProviderSchema, value),
                })
              }
            />
          </SettingRow>
        )}
        <SettingRow
          label="Enable dictation"
          description="Show the microphone in the message composer."
        >
          <Toggle
            label="Enable dictation"
            checked={preferences.dictationEnabled}
            disabled={(!ready && !preferences.dictationEnabled) || !!downloading}
            onChange={(dictationEnabled) => updateAppPreferences({ dictationEnabled })}
          />
        </SettingRow>
        {!apple && (
          <SettingRow
            label="Speech model"
            description={`${activeModel.summary} (${activeModel.sizeLabel} download · ${activeModel.license}). Works offline after downloading.`}
          >
            <div className="flex flex-col items-end gap-2">
              <SettingsSelect
                label="Speech model"
                value={activeModel.id}
                options={dictationModelList.map((entry) => [
                  entry.id,
                  status?.installedModels?.includes(entry.id)
                    ? `${entry.shortLabel} · Downloaded`
                    : entry.shortLabel,
                ])}
                disabled={!!downloading}
                onChange={(value) =>
                  updateAppPreferences({
                    dictationModelId: decode(dictationModelIdSchema, value),
                  })
                }
              />
              {downloading ? (
                <>
                  <span role="status" className="text-xs text-muted-foreground">
                    Downloading{' '}
                    {resolveDictationModel(status?.downloadingModelId ?? activeModel.id).name}…{' '}
                    {dictationDownloadProgress(
                      status?.downloaded ?? 0,
                      status?.downloadingModelId ?? activeModel.id,
                    )}
                    %
                  </span>
                  {downloadInFlight && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        void bridge
                          .cancel(downloadId)
                          .catch((cause: unknown) => setError(String(cause)))
                      }}
                    >
                      Cancel download
                    </Button>
                  )}
                </>
              ) : (
                <>
                  {status?.model && (
                    <span role="status" className="text-xs text-muted-foreground">
                      Downloaded · ready for offline dictation
                    </span>
                  )}
                  <Button
                    variant="outline"
                    disabled={!status?.engine}
                    onClick={() => void install()}
                  >
                    {status?.model
                      ? `Download ${activeModel.name} again`
                      : `Download ${activeModel.name} (${activeModel.sizeLabel})`}
                  </Button>
                </>
              )}
            </div>
          </SettingRow>
        )}
        <SettingRow
          label="Dictation language"
          description={
            apple
              ? 'Choose a language or use the Mac’s preferred language.'
              : 'Select a language to guide recognition, or detect it automatically.'
          }
        >
          <SettingsSelect
            label="Dictation language"
            value={preferences.dictationLanguage}
            options={dictationLanguages}
            onChange={(value) =>
              updateAppPreferences({ dictationLanguage: decode(dictationLanguageSchema, value) })
            }
          />
        </SettingRow>
        {taskLauncher && (
          <SettingRow
            label="System-wide & launcher dictation"
            description="Bind a global hotkey to dictate into any app and auto-paste at your cursor, or dictate directly inside the launcher."
          >
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => void taskLauncher.showPalette('settings')}>
                Configure hotkey
              </Button>
              <Button variant="outline" onClick={() => void taskLauncher.showPalette('dictation')}>
                Start dictating
              </Button>
            </div>
          </SettingRow>
        )}
        {status && !(apple ? status.appleSpeech : status.engine) && (
          <p role="alert" className="text-sm text-destructive">
            {apple
              ? 'Apple Speech is unavailable on this Mac. Select Nemotron to use desktop dictation.'
              : 'The dictation engine is missing. Reinstall the desktop app, or run pnpm prepare:dictation in a development checkout.'}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </SettingsGroup>
    </>
  )
}
