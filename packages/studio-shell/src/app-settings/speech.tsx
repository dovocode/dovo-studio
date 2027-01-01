import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { RemoteDictationModelSettings, runtimeOverviewToDictationCandidate } from './runtime-speech'
import { TinyAsrLanguageSettings } from './tinyasr-languages'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  decode,
  defaultDictationPreferencePatch,
  desktopDictationBridge,
  dictationDownloadProgress,
  dictationLanguages,
  dictationLanguageSchema,
  dictationModelIdSchema,
  dictationModelList,
  dictationProviderSchema,
  dictationStatusSchema,
  resolveDictationModel,
  runtimeComputerName,
  botVoicePauseOptions,
  botVoicePauseSchema,
  randomUUID,
  toggleTinyAsrLanguagePack,
  type DictationLanguage,
  type DictationRuntimeCandidate,
  type DictationStatus,
} from '@dovo/protocol'
import { updateAppPreferences, useAppPreferences, useStudioHost } from '@dovo/studio-core'
import { Button, Textarea } from '@dovo/studio-ui'
import { usePairingKey } from '../runtime-pairing'
import { useSelectedWorkspace } from '../workspace-selector'
import { SettingRow, SettingsGroup, Toggle } from './layout'
import { SettingsSelect } from './settings-select'
import { DICTATION_SANDBOX_SAMPLE_PHRASE, normalizeAudioLevel } from './settings-refinements'

// Retain ownership when navigating away from Settings and returning during a download.
const downloadId = randomUUID()
let downloadInFlight: Promise<void> | undefined
const DEVICE_TARGET = '__device__'

export function SpeechSettings() {
  const uiText = useInterfaceText()

  const preferences = useAppPreferences()
  const activeModel = resolveDictationModel(preferences.dictationModelId)
  const bridge = useMemo(() => desktopDictationBridge('nemotron', activeModel.id), [activeModel.id])
  const { taskLauncher, navigate } = useStudioHost()
  const { runtimes, readRuntime, request, snapshot, connected, connection } = useSelectedWorkspace(
    (s) => ({
      runtimes: s.runtimes ?? [],
      readRuntime: s.readRuntime,
      request: s.request,
      snapshot: s.snapshot,
      connected: s.connected,
      connection: s.connection,
    }),
  )

  const candidates = useMemo(() => {
    const entries: Array<{
      candidate: DictationRuntimeCandidate
      profile: (typeof runtimes)[number]['profile'] | null
    }> = runtimes.map((entry) => ({
      candidate: runtimeOverviewToDictationCandidate(entry),
      profile: entry.profile,
    }))
    const activeRuntimeId = snapshot?.runtimeId ?? connection?.runtimeId
    if (
      activeRuntimeId &&
      !entries.some((entry) => entry.candidate.runtimeId === activeRuntimeId)
    ) {
      entries.push({
        candidate: {
          runtimeId: activeRuntimeId,
          profileId: activeRuntimeId,
          name: runtimeComputerName({ snapshot }) || 'Current computer',
          connected: connected === true,
          runtimeDictationSupported: snapshot?.runtimeDictationSupported === true,
          dictationModelSelectionSupported: snapshot?.dictationModelSelectionSupported === true,
          crossRuntimeDictationSupported: snapshot?.crossRuntimeDictationSupported === true,
          tinyAsrSupported: snapshot?.tinyAsrSupported === true,
        },
        profile: null,
      })
    }
    return entries
  }, [runtimes, snapshot, connection, connected])

  const selectedRuntimeId =
    preferences.defaultDictationRuntimeId ??
    (!bridge && preferences.runtimeDictationIds.length > 0
      ? preferences.runtimeDictationIds[0]
      : null)
  const selectedRemote = selectedRuntimeId
    ? (candidates.find(
        (entry) =>
          entry.candidate.runtimeId === selectedRuntimeId ||
          entry.candidate.profileId === selectedRuntimeId,
      ) ?? null)
    : null
  const remoteKey = usePairingKey(
    selectedRemote?.profile ??
      (connection && selectedRuntimeId ? { id: selectedRuntimeId, connection } : null),
    selectedRemote?.candidate.runtimeId,
  )
  const usingRemote = selectedRuntimeId !== null

  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [error, setError] = useState('')
  const [installing, setInstalling] = useState(false)
  const [sandboxOpen, setSandboxOpen] = useState(false)
  const [micActive, setMicActive] = useState(false)
  const [micLevel, setMicLevel] = useState(0)
  const [micError, setMicError] = useState('')
  const [sandboxText, setSandboxText] = useState('')
  const micCleanupRef = useRef<(() => void) | null>(null)

  const stopMicMeter = () => {
    micCleanupRef.current?.()
    micCleanupRef.current = null
    setMicActive(false)
    setMicLevel(0)
  }

  useEffect(() => () => stopMicMeter(), [])

  const startMicMeter = async () => {
    setMicError('')
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof AudioContext === 'undefined'
    ) {
      setMicError('Microphone metering is unavailable in this environment.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const context = new AudioContext()
      const source = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 256
      source.connect(analyser)
      const buffer = new Uint8Array(analyser.fftSize)
      let frameId = 0
      const sample = () => {
        analyser.getByteTimeDomainData(buffer)
        setMicLevel(normalizeAudioLevel(buffer))
        frameId = requestAnimationFrame(sample)
      }
      frameId = requestAnimationFrame(sample)
      micCleanupRef.current = () => {
        cancelAnimationFrame(frameId)
        source.disconnect()
        for (const track of stream.getTracks()) track.stop()
        void context.close().catch(() => undefined)
      }
      setMicActive(true)
    } catch (cause) {
      setMicError(
        cause instanceof Error ? cause.message : 'Microphone access was denied or unavailable.',
      )
    }
  }
  useEffect(() => {
    if (!bridge || usingRemote) return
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
  }, [bridge, activeModel.id, usingRemote])

  const downloading = installing || status?.downloading
  const apple = preferences.dictationProvider === 'apple'
  const ready = apple ? status?.appleSpeech : status?.model
  const install = async (languages?: readonly DictationLanguage[]) => {
    if (!bridge) return
    setError('')
    setInstalling(true)
    try {
      downloadInFlight = bridge.install(downloadId, activeModel.id, languages)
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

  const showDevicePicker = candidates.length > 0 || usingRemote
  const deviceOptions: Array<readonly [string, string]> = [
    [
      DEVICE_TARGET,
      bridge
        ? apple
          ? 'This computer (Apple Speech)'
          : 'This computer (Local)'
        : 'Off (no default computer)',
    ],
    ...candidates.map(({ candidate }) => {
      const stateLabel = !candidate.connected
        ? 'Offline'
        : !candidate.runtimeDictationSupported
          ? 'Update needed'
          : 'Ready'
      return [candidate.runtimeId, `${candidate.name} · ${stateLabel}`] as const
    }),
    ...(selectedRuntimeId && !selectedRemote
      ? ([[selectedRuntimeId, 'Unpaired computer']] as const)
      : []),
  ]

  const pause = (
    <SettingsGroup
      title={uiText('Bot voice calls')}
      description="Saved on this device. Choose how long you can pause before sending a spoken message."
    >
      <SettingRow label={uiText('Voice pause')}>
        <SettingsSelect
          label={uiText('Voice pause')}
          value={String(preferences.botVoicePause)}
          options={botVoicePauseOptions.map((ms) => [String(ms), `${ms / 1000} seconds`] as const)}
          onChange={(value) =>
            updateAppPreferences({ botVoicePause: decode(botVoicePauseSchema, Number(value)) })
          }
        />
      </SettingRow>
      <SettingRow
        label={uiText('Attach raw audio from composer mic')}
        description="Attach WAV audio directly to drafts so audio-capable models hear tone and pacing instead of transcribing."
      >
        <Toggle
          label={uiText('Attach raw audio from composer mic')}
          checked={preferences.rawAudioAttachments}
          onChange={(rawAudioAttachments) => updateAppPreferences({ rawAudioAttachments })}
        />
      </SettingRow>
    </SettingsGroup>
  )

  return (
    <>
      {(bridge || showDevicePicker) && (
        <SettingsGroup
          title={uiText('Speech')}
          description={
            usingRemote
              ? 'Saved on this device. Audio goes only to your chosen default dictation computer. No cloud fallback.'
              : 'Dictate messages with live preview. Speech is processed on this computer, including when connected to a remote runtime.'
          }
        >
          {showDevicePicker && (
            <SettingRow
              label={uiText('Default dictation device')}
              description="Choose where speech is transcribed by default on this device."
            >
              <SettingsSelect
                label={uiText('Default dictation device')}
                value={selectedRuntimeId ?? DEVICE_TARGET}
                options={deviceOptions}
                disabled={!!downloading}
                onChange={(value) =>
                  updateAppPreferences(
                    defaultDictationPreferencePatch(value === DEVICE_TARGET ? null : value),
                  )
                }
              />
            </SettingRow>
          )}
          {usingRemote ? (
            <RemoteDictationModelSettings
              key={remoteKey}
              candidate={selectedRemote?.candidate ?? null}
              profile={selectedRemote?.profile ?? null}
              readRuntime={readRuntime}
              fallbackRequest={request}
              canUseLocalDevice={!!bridge}
            />
          ) : (
            bridge && (
              <>
                {(status?.appleSpeech || apple) && (
                  <SettingRow
                    label={uiText('Speech engine')}
                    description={
                      apple
                        ? 'Apple Speech runs on this Mac. Apple may download language assets the first time you dictate.'
                        : undefined
                    }
                  >
                    <SettingsSelect
                      label={uiText('Speech engine')}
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
                  label={uiText('Enable dictation')}
                  description="Show the microphone in the message composer."
                >
                  <Toggle
                    label={uiText('Enable dictation')}
                    checked={preferences.dictationEnabled}
                    disabled={(!ready && !preferences.dictationEnabled) || !!downloading}
                    onChange={(dictationEnabled) => updateAppPreferences({ dictationEnabled })}
                  />
                </SettingRow>
                {!apple && (
                  <SettingRow
                    label={uiText('Speech model')}
                    description={
                      activeModel.bundled
                        ? `${activeModel.summary} (${activeModel.license}).`
                        : `${activeModel.summary} (${activeModel.sizeLabel} download · ${activeModel.license}). Works offline after downloading.`
                    }
                  >
                    <div className="flex flex-col items-end gap-2">
                      <SettingsSelect
                        label={uiText('Speech model')}
                        value={activeModel.id}
                        options={dictationModelList.map((entry) => [
                          entry.id,
                          !entry.bundled && status?.installedModels?.includes(entry.id)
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
                            {
                              resolveDictationModel(status?.downloadingModelId ?? activeModel.id)
                                .name
                            }
                            …{' '}
                            {dictationDownloadProgress(
                              status?.downloaded ?? 0,
                              status?.downloadingModelId ?? activeModel.id,
                              status?.downloadTotalBytes,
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
                              {uiText('Cancel download')}
                            </Button>
                          )}
                        </>
                      ) : (
                        <>
                          {status?.model && (
                            <span role="status" className="text-xs text-muted-foreground">
                              {activeModel.bundled
                                ? 'Bundled · ready for offline dictation'
                                : 'Downloaded · ready for offline dictation'}
                            </span>
                          )}
                          {(!activeModel.bundled || !status?.model) && (
                            <Button
                              variant="outline"
                              disabled={!status?.engine}
                              onClick={() => void install()}
                            >
                              {status?.model
                                ? `Download ${activeModel.name} again`
                                : `Download ${activeModel.name} (${activeModel.bundled ? '38 MB' : activeModel.sizeLabel})`}
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </SettingRow>
                )}
                {!apple && activeModel.id === 'tinyasr' && (
                  <TinyAsrLanguageSettings
                    selectedLanguages={preferences.tinyAsrLanguages}
                    activeDictationLanguage={preferences.dictationLanguage}
                    status={status}
                    downloading={!!downloading}
                    canDownload={!!status?.engine && !downloading}
                    onTogglePack={(packId) =>
                      updateAppPreferences({
                        tinyAsrLanguages: toggleTinyAsrLanguagePack(
                          preferences.tinyAsrLanguages,
                          packId,
                        ),
                      })
                    }
                    onDownloadSelected={(languages) => void install(languages)}
                    onCancelDownload={
                      downloadInFlight
                        ? () => {
                            void bridge
                              .cancel(downloadId)
                              .catch((cause: unknown) => setError(String(cause)))
                          }
                        : undefined
                    }
                  />
                )}
              </>
            )
          )}
          {(bridge || usingRemote) && (
            <SettingRow
              label={uiText('Dictation language')}
              description={
                !usingRemote && apple
                  ? 'Choose a language or use the Mac’s preferred language.'
                  : 'Select a language to guide recognition, or detect it automatically.'
              }
            >
              <SettingsSelect
                label={uiText('Dictation language')}
                value={preferences.dictationLanguage}
                options={dictationLanguages}
                onChange={(value) =>
                  updateAppPreferences({
                    dictationLanguage: decode(dictationLanguageSchema, value),
                  })
                }
              />
            </SettingRow>
          )}
          {(bridge || usingRemote) && (
            <SettingRow
              label={uiText('Test dictation')}
              description="Check your microphone input level and test spoken transcripts in a local scratchpad."
            >
              <div className="flex w-full max-w-md flex-col items-end gap-2">
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (sandboxOpen) {
                        stopMicMeter()
                        setSandboxOpen(false)
                      } else {
                        setSandboxOpen(true)
                      }
                    }}
                  >
                    {sandboxOpen ? 'Hide test sandbox' : 'Open test sandbox'}
                  </Button>
                  {sandboxOpen && (
                    <Button
                      type="button"
                      variant={micActive ? 'secondary' : 'outline'}
                      size="sm"
                      onClick={() => {
                        if (micActive) stopMicMeter()
                        else void startMicMeter()
                      }}
                    >
                      {micActive ? 'Stop mic check' : 'Test mic level'}
                    </Button>
                  )}
                </div>
                {sandboxOpen && (
                  <div className="w-full space-y-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2.5 text-left">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-micro text-muted-foreground">
                        <span>Microphone level</span>
                        <span className="tabular-nums">{micActive ? `${micLevel}%` : 'Idle'}</span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label="Microphone input level"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={micLevel}
                        className="h-2 overflow-hidden rounded-full bg-muted"
                      >
                        <div
                          className="h-full origin-left rounded-full bg-primary motion-safe:transition-transform motion-safe:duration-75 rtl:origin-right"
                          style={{ transform: `scaleX(${micLevel / 100})` }}
                        />
                      </div>
                    </div>
                    {micError && (
                      <p role="alert" className="text-micro text-destructive">
                        {micError}
                      </p>
                    )}
                    <Textarea
                      aria-label="Dictation test transcript"
                      rows={2}
                      value={sandboxText}
                      onChange={(event) => setSandboxText(event.target.value)}
                      placeholder={`Try reading aloud: "${DICTATION_SANDBOX_SAMPLE_PHRASE}"`}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-muted-foreground">
                      <span>Sample prompt: {DICTATION_SANDBOX_SAMPLE_PHRASE}</span>
                      {sandboxText && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-2 text-micro"
                          onClick={() => setSandboxText('')}
                        >
                          {uiText('Clear')}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </SettingRow>
          )}
          {bridge && taskLauncher && (
            <SettingRow
              label={uiText('System-wide & launcher dictation')}
              description="Bind a global hotkey to dictate into any app and auto-paste at your cursor, or dictate directly inside the launcher."
            >
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    navigate({
                      viewId: 'shortcuts',
                      entityId: 'setting:System-wide dictation',
                    })
                  }
                >
                  Configure hotkey
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void taskLauncher.showPalette('dictation')}
                >
                  Start dictating
                </Button>
              </div>
            </SettingRow>
          )}
          {!usingRemote && status && !(apple ? status.appleSpeech : status.engine) && (
            <p role="alert" className="text-sm text-destructive">
              {apple
                ? 'Apple Speech is unavailable on this Mac. Select a local model to use desktop dictation.'
                : 'The dictation engine is missing. Reinstall the desktop app, or run pnpm prepare:dictation in a development checkout.'}
            </p>
          )}
          {!usingRemote && error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </SettingsGroup>
      )}
      {pause}
    </>
  )
}
