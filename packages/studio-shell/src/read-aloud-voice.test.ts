import { expect, it } from 'vite-plus/test'
import { fallbackVoices, sampleText, voiceOptions } from './read-aloud-voice'

const voice = (name: string, lang: string, localService = true) => ({
  voiceURI: name,
  name,
  lang,
  localService,
})

it('lists shared choices first, then only the voices that stay on this device', () => {
  const options = voiceOptions(
    fallbackVoices,
    [voice('Cloud English', 'en-GB', false), voice('Samantha', 'en_US'), voice('Claire', 'nl-NL')],
    'default',
  )
  expect(options.slice(0, 2)).toEqual([
    ['default', 'System default'],
    ['en-US', 'American English'],
  ])
  expect(options.slice(fallbackVoices.length)).toEqual([
    ['Claire', 'Claire (Dutch (Netherlands))'],
    ['Samantha', 'Samantha (American English)'],
  ])
})

it('keeps a saved voice selectable after it was removed from the device', () => {
  expect(voiceOptions(fallbackVoices, [], 'Samantha').at(-1)).toEqual([
    'Samantha',
    'Samantha (not installed)',
  ])
})

it('reads the sample in the language of the voice', () => {
  expect(sampleText('nl_NL')).toContain('leest')
  expect(sampleText(undefined)).toBe(sampleText('en-US'))
  expect(sampleText('sv-SE')).toBe(sampleText('en-US'))
})
