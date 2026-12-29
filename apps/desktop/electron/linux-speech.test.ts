import { afterEach, expect, it, vi } from 'vite-plus/test'
import { installLinuxSpeech, speechChunks } from '../src/linux-speech'

afterEach(() => vi.unstubAllGlobals())

it('waits at a sentence boundary and ignores cancelled callbacks', () => {
  class Utterance extends EventTarget {
    constructor(readonly text: string) {
      super()
    }
  }
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance)
  vi.stubGlobal('SpeechSynthesisEvent', Event)
  const parts: SpeechSynthesisUtterance[] = []
  const synth = {
    speak: (part: SpeechSynthesisUtterance) => parts.push(part),
    cancel: () => {},
  } as unknown as SpeechSynthesis
  installLinuxSpeech(synth)
  const source = new SpeechSynthesisUtterance('First sentence. Second sentence.')
  const end = vi.fn<() => void>()
  source.addEventListener('end', end)
  synth.speak(source)
  synth.pause()
  const finish = (index: number) =>
    parts[index].onend?.(new SpeechSynthesisEvent('end', { utterance: parts[index] }))
  finish(0)
  expect(parts.map((part) => part.text.trim())).toEqual(['First sentence.'])
  synth.resume()
  expect(parts[1].text).toBe('Second sentence.')
  finish(1)
  expect(end).toHaveBeenCalledOnce()
  synth.speak(source)
  synth.cancel()
  finish(2)
  expect(parts).toHaveLength(3)
  expect(end).toHaveBeenCalledOnce()
})
it('bounds unpunctuated speech without splitting Unicode pairs', () => {
  const text = 'a' + '🙂'.repeat(280)
  const parts = speechChunks(text)
  expect(parts.join('')).toBe(text)
  expect(parts.every((part) => part.length <= 200 && !/[\uD800-\uDBFF]$/.test(part))).toBe(true)
})
