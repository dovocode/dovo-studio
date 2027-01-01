import type { CustomStudioSkin, StudioSkinId } from './skins'

/**
 * Lightweight skin-audio metadata & lazy playback entry point.
 * Keeps the 3,000-line Web Audio synthesis engine out of the initial boot bundle
 * until the user explicitly enables skin sound effects or auditions a skin.
 */
export const skinAudioCredits = {
  title: 'Original Procedural Web Audio Synthesis',
  license: 'CC0-1.0 (Royalty-free, original synthesis)',
  summary:
    'Synthesized live in-app via Web Audio FM/unison synthesis, stereo space, and procedural PCM, with no copyrighted game or TV recordings.',
} as const

export const skinSoundPacks = [
  'default',
  'winter',
  'summer',
  'terminal',
  'warcraft',
  'call-of-duty',
  'gta-6',
  'star-trek-tng',
] as const
export type SkinSoundPack = (typeof skinSoundPacks)[number]

export const skinSoundEvents = ['activate', 'click', 'send', 'done', 'input', 'error'] as const
export type SkinSoundEvent = (typeof skinSoundEvents)[number]

export const defaultStudioSkinAudio = false
export const defaultStudioSkinAudioVolume = 0.5

export interface LazySkinSoundOptions {
  skin?: StudioSkinId
  customSkins?: readonly CustomStudioSkin[]
  pack?: SkinSoundPack
  volume?: number
  minIntervalMs?: number
}

let audioModulePromise: Promise<typeof import('./skin-audio')> | null = null

export function loadSkinAudioModule(): Promise<typeof import('./skin-audio')> {
  audioModulePromise ??= import('./skin-audio')
  return audioModulePromise
}

/** Lazily loads the synthesis engine only when sound effects are triggered. */
export function playSkinSoundLazy(event: SkinSoundEvent, options: LazySkinSoundOptions): void {
  if ((options.volume ?? defaultStudioSkinAudioVolume) <= 0) return
  void loadSkinAudioModule().then((mod) => {
    const pack =
      options.pack ?? mod.resolveSkinSoundPack(options.skin ?? 'none', options.customSkins ?? [])
    mod.playSkinSound(event, {
      pack,
      volume: options.volume ?? defaultStudioSkinAudioVolume,
      minIntervalMs: options.minIntervalMs,
    })
  })
}
