// The Shell plays a sample and the browser reader plays pages, and neither package may import the
// other. Keep both copies the same: speech-player.test.ts compares them.

export type SpeechState = 'idle' | 'playing' | 'paused'

const tag = (lang: string) => lang.replaceAll('_', '-').toLowerCase()
const language = (lang: string) => tag(lang).split('-')[0]

/** The installed voice for a saved choice. Undefined means the system default. Voices that send
 * text to an online service never match. */
export function installedVoice<
  T extends Pick<SpeechSynthesisVoice, 'voiceURI' | 'lang' | 'localService'>,
>(id: string, voices: readonly T[]): T | undefined {
  if (!id || id === 'default') return undefined
  const local = voices.filter((voice) => voice.localService)
  return (
    local.find((voice) => voice.voiceURI === id) ??
    local.find((voice) => tag(voice.lang) === tag(id)) ??
    local.find((voice) => language(voice.lang) === language(id))
  )
}

/** Browsers load their voice list on first use and announce it with an event. */
export function loadVoices(synth: SpeechSynthesis, waitMs = 500): Promise<SpeechSynthesisVoice[]> {
  const voices = synth.getVoices()
  if (voices.length) return Promise.resolve(voices)
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      synth.removeEventListener('voiceschanged', done)
      resolve(synth.getVoices())
    }
    const timer = setTimeout(done, waitMs)
    synth.addEventListener('voiceschanged', done)
  })
}

export function createSpeechPlayer(synth: SpeechSynthesis, onState: (state: SpeechState) => void) {
  // Also keeps the utterance alive: browsers can drop its end event once it is collected.
  let current: SpeechSynthesisUtterance | undefined
  const finish = (utterance: SpeechSynthesisUtterance) => {
    if (current !== utterance) return
    current = undefined
    onState('idle')
  }
  return {
    async play(text: string, voiceId: string, options?: { rate?: number; pitch?: number }) {
      const utterance = new SpeechSynthesisUtterance(text)
      current = utterance
      onState('playing')
      const voice = installedVoice(voiceId, await loadVoices(synth))
      if (current !== utterance) return
      if (voice) {
        utterance.voice = voice
        utterance.lang = voice.lang
      }
      if (options?.rate !== undefined && Number.isFinite(options.rate)) {
        utterance.rate = Math.min(2.5, Math.max(0.5, options.rate))
      }
      if (options?.pitch !== undefined && Number.isFinite(options.pitch)) {
        utterance.pitch = Math.min(2, Math.max(0.5, options.pitch))
      }
      utterance.onend = () => finish(utterance)
      utterance.onerror = () => finish(utterance)
      synth.cancel()
      synth.speak(utterance)
    },
    pause() {
      if (!current) return
      synth.pause()
      onState('paused')
    },
    resume() {
      if (!current) return
      synth.resume()
      onState('playing')
    },
    stop() {
      if (!current) return
      current = undefined
      // A paused queue stays paused after cancel, and then the next text never starts.
      synth.resume()
      synth.cancel()
      onState('idle')
    },
  }
}
export type SpeechPlayer = ReturnType<typeof createSpeechPlayer>
