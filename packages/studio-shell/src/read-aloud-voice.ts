/** A voice choice that every client understands: a language tag, or the system default. */
export type SharedVoice = { id: string; name: string; lang?: string }

const languages = ['en-US', 'en-GB', 'nl-NL', 'de-DE', 'fr-FR', 'es-ES', 'ja-JP']

function languageName(lang: string) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(lang.replaceAll('_', '-')) ?? lang
  } catch {
    return lang
  }
}

/** Used when the computer does not offer its own list. */
export const fallbackVoices: readonly SharedVoice[] = [
  { id: 'default', name: 'System default' },
  ...languages.map((lang) => ({ id: lang, name: languageName(lang), lang })),
]

/** Choices for the picker: shared choices first, then the voices installed on this device.
 * A saved choice that is gone stays selectable, so opening Settings never changes it. */
export function voiceOptions(
  shared: readonly SharedVoice[],
  voices: readonly Pick<SpeechSynthesisVoice, 'voiceURI' | 'name' | 'lang' | 'localService'>[],
  selected: string,
): (readonly [string, string])[] {
  const installed = voices
    .filter((voice) => voice.localService)
    .map((voice) => [voice.voiceURI, `${voice.name} (${languageName(voice.lang)})`] as const)
    .sort((a, b) => a[1].localeCompare(b[1]))
  const options = new Map([...shared.map(({ id, name }) => [id, name] as const), ...installed])
  if (!options.has(selected)) options.set(selected, `${selected} (not installed)`)
  return [...options]
}

const samples: Record<string, string> = {
  en: 'This is how Dovo Studio reads a page to you.',
  nl: 'Zo leest Dovo Studio een pagina aan je voor.',
  de: 'So liest dir Dovo Studio eine Seite vor.',
  fr: 'Voici comment Dovo Studio vous lit une page.',
  es: 'Así te lee una página Dovo Studio.',
  ja: 'Dovo Studio はこのようにページを読み上げます。',
}

/** A sentence in the language of the voice, because a voice reads other languages badly. */
export function sampleText(lang: string | undefined) {
  return samples[lang?.slice(0, 2).toLowerCase() ?? 'en'] ?? samples.en!
}
