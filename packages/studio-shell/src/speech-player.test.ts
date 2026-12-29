import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import * as browserReader from '../../extension-tasks/src/browser/speech-player'
import * as shell from './speech-player'
import { createSpeechPlayer, installedVoice, type SpeechState } from './speech-player'

type Voice = { voiceURI: string; lang: string; localService: boolean }
const voice = (voiceURI: string, lang: string, localService = true): Voice => ({
  voiceURI,
  lang,
  localService,
})
const samantha = voice('Samantha', 'en-US')
const daniel = voice('Daniel', 'en_GB')
const cloud = voice('Cloud English', 'en-GB', false)
const claire = voice('Claire', 'nl-NL')

class Utterance {
  voice?: Voice
  lang = ''
  onend?: () => void
  onerror?: () => void
  constructor(readonly text: string) {}
}

function fakeSynth(voices: Voice[]) {
  const listeners = new Set<() => void>()
  const calls: string[] = []
  const spoken: Utterance[] = []
  return {
    calls,
    spoken,
    announce(next: Voice[]) {
      voices = next
      for (const listener of listeners) listener()
    },
    synth: {
      getVoices: () => voices,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      speak: (utterance: Utterance) => {
        spoken.push(utterance)
        calls.push('speak')
      },
      cancel: () => calls.push('cancel'),
      pause: () => calls.push('pause'),
      resume: () => calls.push('resume'),
    } as unknown as SpeechSynthesis,
  }
}

beforeEach(() => vi.stubGlobal('SpeechSynthesisUtterance', Utterance))
afterEach(() => vi.unstubAllGlobals())

it('uses the system default when no voice is chosen', () => {
  expect(installedVoice('default', [samantha])).toBeUndefined()
})

it('finds a voice by its own id before it matches a language', () => {
  expect(installedVoice('Claire', [samantha, claire])).toBe(claire)
  expect(installedVoice('en-GB', [samantha, daniel])).toBe(daniel)
})

it('falls back to another region, never to another language or an online voice', () => {
  expect(installedVoice('en-GB', [cloud, claire, samantha])).toBe(samantha)
  expect(installedVoice('en-GB', [cloud, claire])).toBeUndefined()
  expect(installedVoice('Cloud English', [cloud])).toBeUndefined()
})

it('waits for the voice list on the first playback and speaks with the chosen voice', async () => {
  const { synth, spoken, announce } = fakeSynth([])
  const states: SpeechState[] = []
  const playing = createSpeechPlayer(synth, (state) => states.push(state)).play('Hello', 'nl-NL')
  expect(spoken).toEqual([])
  announce([samantha, claire])
  await playing
  expect(spoken).toMatchObject([{ text: 'Hello', voice: claire, lang: 'nl-NL' }])
  spoken[0]!.onend!()
  expect(states).toEqual(['playing', 'idle'])
})

it('says nothing when it is stopped before the voices load', async () => {
  const { synth, spoken, announce } = fakeSynth([])
  const player = createSpeechPlayer(synth, () => {})
  const playing = player.play('Hello', 'nl-NL')
  player.stop()
  announce([claire])
  await playing
  expect(spoken).toEqual([])
})

it('pauses, resumes and leaves the queue running after a stop', async () => {
  const { synth, calls } = fakeSynth([claire])
  const states: SpeechState[] = []
  const player = createSpeechPlayer(synth, (state) => states.push(state))
  await player.play('Hello', 'default')
  player.pause()
  player.resume()
  player.pause()
  player.stop()
  expect(calls).toEqual(['cancel', 'speak', 'pause', 'resume', 'pause', 'resume', 'cancel'])
  expect(states).toEqual(['playing', 'paused', 'playing', 'paused', 'idle'])
})

it('ignores the late end of replaced text', async () => {
  const { synth, spoken } = fakeSynth([claire])
  const states: SpeechState[] = []
  const player = createSpeechPlayer(synth, (state) => states.push(state))
  await player.play('First', 'default')
  await player.play('Second', 'default')
  spoken[0]!.onend!()
  expect(states).toEqual(['playing', 'playing'])
})

it('is the same in the browser reader', () => {
  const source = (player: object) =>
    Object.entries(player).map(([name, value]) => `${name}: ${String(value)}`)
  expect(source(shell)).toHaveLength(3)
  expect(source(browserReader)).toEqual(source(shell))
})
