import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { mutableArray, mutableStruct } from '@dovo/protocol'
import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { Button, Input } from '@dovo/studio-ui'
import { Schema } from 'effect'
import { Pause, Play, Square } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { fallbackVoices, sampleText, voiceOptions, type SharedVoice } from '../read-aloud-voice'
import { createSpeechPlayer, installedVoice, type SpeechState } from '../speech-player'
import { useSelectedWorkspace } from '../workspace-selector'
import { SettingRow, SettingsGroup } from './layout'
import { SettingsSelect } from './settings-select'
import {
  clampReadAloudPitch,
  clampReadAloudRate,
  loadReadAloudTuning,
  READ_ALOUD_RATE_OPTIONS,
  saveReadAloudTuning,
  type ReadAloudTuning,
} from './settings-refinements'

const voicesSchema = mutableStruct({
  voices: mutableArray(
    mutableStruct({
      id: Schema.String,
      name: Schema.String,
      lang: Schema.optional(Schema.String),
    }),
  ),
})
const selectSchema = mutableStruct({ ok: Schema.Boolean })
const deviceSpeech = () =>
  typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : undefined

function useInstalledVoices(synth: SpeechSynthesis | undefined) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => synth?.getVoices() ?? [])
  useEffect(() => {
    if (!synth) return
    const update = () => setVoices(synth.getVoices())
    update()
    synth.addEventListener('voiceschanged', update)
    return () => synth.removeEventListener('voiceschanged', update)
  }, [synth])
  return voices
}

/** Speech plays on this device, so this device keeps the choice. A computer that supports it keeps
 * a copy of the shared choices for other clients. */
export function ReadAloudSettings() {
  const uiText = useInterfaceText()
  const { readAloudVoice } = useAppPreferences()
  const { request, connected, supported } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    supported: store.snapshot?.readAloudVoicesSupported === true,
  }))
  const synth = deviceSpeech()
  const voices = useInstalledVoices(synth)
  const [shared, setShared] = useState<readonly SharedVoice[]>(fallbackVoices)
  const [state, setState] = useState<SpeechState>('idle')
  const [notice, setNotice] = useState('')
  const [tuning, setTuning] = useState<ReadAloudTuning>(() => loadReadAloudTuning())
  const updateTuning = (patch: Partial<ReadAloudTuning>) => {
    setTuning((current) => {
      const next: ReadAloudTuning = {
        rate: patch.rate !== undefined ? clampReadAloudRate(patch.rate) : current.rate,
        pitch: patch.pitch !== undefined ? clampReadAloudPitch(patch.pitch) : current.pitch,
        customPhrase: patch.customPhrase !== undefined ? patch.customPhrase : current.customPhrase,
      }
      saveReadAloudTuning(next)
      return next
    })
  }
  const player = useMemo(() => synth && createSpeechPlayer(synth, setState), [synth])
  useEffect(() => () => player?.stop(), [player])
  useEffect(() => {
    if (!connected || !supported) return
    let active = true
    // The built-in list stays in place when the computer cannot answer.
    request('/api/speech/voices', {}, voicesSchema).then(
      (result) => active && result.voices.length && setShared(result.voices),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [connected, supported, request])
  const latestChoice = useRef(readAloudVoice)
  const choose = (voiceId: string) => {
    player?.stop()
    setNotice('')
    latestChoice.current = voiceId
    updateAppPreferences({ readAloudVoice: voiceId })
    if (!connected || !supported || !shared.some(({ id }) => id === voiceId)) return
    request('/api/speech/voices/select', { voiceId }, selectSchema).catch(() => {
      if (latestChoice.current === voiceId)
        setNotice(uiText('Saved on this device. The computer could not save this voice.'))
    })
  }
  if (!synth || !player) return null
  const installed = installedVoice(readAloudVoice, voices)
  const missing = readAloudVoice !== 'default' && !!voices.length && !installed
  return (
    <SettingsGroup
      title={uiText('Read aloud')}
      description={uiText(
        'Reads pages in the browser reader with a voice installed on this device. Nothing plays until you start it.',
      )}
    >
      <SettingRow
        label={uiText('Read-aloud voice')}
        description={
          missing ? (
            <span role="status">
              {uiText(
                'No installed voice matches this choice. The system default is used until you install one.',
              )}
            </span>
          ) : undefined
        }
      >
        <SettingsSelect
          label={uiText('Read-aloud voice')}
          value={readAloudVoice}
          options={voiceOptions(shared, voices, readAloudVoice)}
          onChange={choose}
        />
      </SettingRow>
      <SettingRow
        label={uiText('Playback speed')}
        description="Saved on this device for read-aloud previews."
      >
        <div className="flex flex-wrap justify-end gap-1">
          {READ_ALOUD_RATE_OPTIONS.map((rate) => (
            <Button
              key={rate}
              type="button"
              size="sm"
              variant={tuning.rate === rate ? 'secondary' : 'outline'}
              className="h-7 px-2 text-xs tabular-nums"
              aria-pressed={tuning.rate === rate}
              onClick={() => updateTuning({ rate })}
            >
              {rate}x
            </Button>
          ))}
        </div>
      </SettingRow>
      <SettingRow
        label={uiText('Voice pitch')}
        description={`Current pitch: ${tuning.pitch.toFixed(2)} (1.00 is default).`}
      >
        <div className="flex items-center justify-end gap-2">
          <input
            type="range"
            aria-label={uiText('Voice pitch')}
            min={0.75}
            max={1.5}
            step={0.05}
            value={tuning.pitch}
            onChange={(event) => updateTuning({ pitch: event.currentTarget.valueAsNumber })}
            className="w-28 accent-primary"
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={tuning.pitch === 1 && tuning.rate === 1}
            onClick={() => updateTuning({ rate: 1, pitch: 1 })}
          >
            {uiText('Reset')}
          </Button>
        </div>
      </SettingRow>
      <SettingRow
        label={uiText('Voice sample')}
        description="Leave the phrase empty to audition the default language sample."
      >
        <div className="flex w-full max-w-sm flex-col items-end gap-2">
          <Input
            aria-label={uiText('Custom test phrase')}
            placeholder={sampleText(installed?.lang)}
            value={tuning.customPhrase}
            onChange={(event) => updateTuning({ customPhrase: event.target.value })}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (state === 'playing') player.pause()
                else if (state === 'paused') player.resume()
                else
                  void player.play(
                    tuning.customPhrase.trim() || sampleText(installed?.lang),
                    readAloudVoice,
                    { rate: tuning.rate, pitch: tuning.pitch },
                  )
              }}
            >
              {state === 'playing' ? <Pause aria-hidden /> : <Play aria-hidden />}
              {state === 'playing'
                ? uiText('Pause sample')
                : state === 'paused'
                  ? uiText('Resume sample')
                  : uiText('Play sample')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={state === 'idle'}
              onClick={() => player.stop()}
            >
              <Square aria-hidden />
              {uiText('Stop sample')}
            </Button>
          </div>
        </div>
      </SettingRow>
      {notice && (
        <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
    </SettingsGroup>
  )
}
