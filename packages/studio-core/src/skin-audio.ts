import { resolveStudioSkin, type CustomStudioSkin, type StudioSkinId } from './skins'

/**
 * Original procedural sound-effect synthesis for Dovo Studio skins.
 *
 * Licensing & attribution:
 * Every cue is synthesized in real time from original oscillator, 2-operator FM,
 * filtered-noise, and algorithmic stereo-reverb recipes authored for Dovo Studio
 * (CC0-1.0 / royalty-free, zero third-party copyrighted recordings or melodies).
 */
export const skinAudioCredits = {
  title: 'Original Procedural Web Audio Synthesis',
  license: 'CC0-1.0 (Royalty-free, original synthesis)',
  summary:
    'Synthesized live in-app via Web Audio FM/unison synthesis, stereo space, and procedural PCM — no copyrighted game or TV recordings.',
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

export type SoundWave = 'sine' | 'triangle' | 'square' | 'sawtooth' | 'noise' | 'fm'
export type SoundFilterType = 'lowpass' | 'highpass' | 'bandpass' | 'peaking'
export type SoundDecayCurve = 'exp' | 'linear' | 'punch'

export type SoundToneStep = {
  /** Start offset in seconds relative to cue start. */
  at: number
  /** Total step duration in seconds (attack + hold + release). */
  duration: number
  /** Waveform type ('fm' uses 2-operator frequency/phase modulation). */
  wave: SoundWave
  /** Starting carrier frequency in Hz. */
  freq: number
  /** Optional ending carrier frequency for pitch glides or percussive drops. */
  freqEnd?: number
  /** Relative step gain (0..1). */
  gain: number
  /** Attack ramp in seconds (default 0.005). */
  attack?: number
  /** Optional sustain hold before release begins, in seconds. */
  hold?: number
  /** Release contour ('exp' default, 'punch' fast percussive drop, 'linear' smooth). */
  curve?: SoundDecayCurve
  /** Filter topology (defaults to 'lowpass' when cutoff is provided). */
  filterType?: SoundFilterType
  /** Starting filter cutoff/center frequency in Hz. */
  cutoff?: number
  /** Optional ending filter cutoff for dynamic resonant sweeps. */
  cutoffEnd?: number
  /** Filter resonance Q (default 1.0). */
  q?: number
  /** Detune in cents. */
  detune?: number
  /** Stereo pan (-1 left .. +1 right). */
  pan?: number
  /** Unison voice count (1..3) for lush detuned stereo thickness. */
  unison?: number
  /** Unison detune spread in cents (default 10). */
  spread?: number
  /** FM modulator-to-carrier frequency ratio (used when wave === 'fm'). */
  fmRatio?: number
  /** FM modulation index at attack (decays smoothly over the note). */
  fmIndex?: number
  /** FM index decay speed multiplier (higher = brighter percussive transient). */
  fmDecay?: number
  /** Subtle LFO vibrato rate in Hz. */
  vibratoHz?: number
  /** Subtle LFO vibrato depth in cents. */
  vibratoCents?: number
}

export type SkinSoundCueRecipe = readonly SoundToneStep[]

export type SkinSpaceProfile = {
  /** Algorithmic reverb send amount (0..0.6). */
  reverbSend: number
  /** Reverb decay time in seconds. */
  reverbDecay: number
  /** Reverb lowpass damping in Hz so tails stay silky. */
  reverbDamp: number
  /** Reverb IR tier for Web Audio convolver caching. */
  reverbTier: 'tight' | 'hall' | 'cathedral'
  /** Multi-tap stereo echo send amount (0..0.4). */
  delaySend: number
  /** Primary echo delay time in seconds. */
  delayTime: number
  /** Echo repeat attenuation (0..0.5). */
  delayFeedback: number
  /** Echo lowpass damping in Hz. */
  delayCutoff: number
  /** Subtle analog soft-saturation warmth (0..0.35). */
  warmth: number
}

const soundPackSpaces: Record<SkinSoundPack, SkinSpaceProfile> = {
  default: {
    reverbSend: 0.16,
    reverbDecay: 0.42,
    reverbDamp: 4400,
    reverbTier: 'tight',
    delaySend: 0,
    delayTime: 0.11,
    delayFeedback: 0.15,
    delayCutoff: 3200,
    warmth: 0.05,
  },
  winter: {
    reverbSend: 0.42,
    reverbDecay: 1.12,
    reverbDamp: 5800,
    reverbTier: 'cathedral',
    delaySend: 0.16,
    delayTime: 0.145,
    delayFeedback: 0.28,
    delayCutoff: 4400,
    warmth: 0.03,
  },
  summer: {
    reverbSend: 0.28,
    reverbDecay: 0.68,
    reverbDamp: 3400,
    reverbTier: 'hall',
    delaySend: 0.14,
    delayTime: 0.125,
    delayFeedback: 0.24,
    delayCutoff: 2800,
    warmth: 0.14,
  },
  terminal: {
    reverbSend: 0.06,
    reverbDecay: 0.22,
    reverbDamp: 2600,
    reverbTier: 'tight',
    delaySend: 0.05,
    delayTime: 0.072,
    delayFeedback: 0.16,
    delayCutoff: 2400,
    warmth: 0.16,
  },
  warcraft: {
    reverbSend: 0.4,
    reverbDecay: 1.05,
    reverbDamp: 2500,
    reverbTier: 'cathedral',
    delaySend: 0.1,
    delayTime: 0.165,
    delayFeedback: 0.22,
    delayCutoff: 1900,
    warmth: 0.26,
  },
  'call-of-duty': {
    reverbSend: 0.1,
    reverbDecay: 0.34,
    reverbDamp: 2800,
    reverbTier: 'tight',
    delaySend: 0.22,
    delayTime: 0.115,
    delayFeedback: 0.28,
    delayCutoff: 2500,
    warmth: 0.2,
  },
  'gta-6': {
    reverbSend: 0.36,
    reverbDecay: 0.94,
    reverbDamp: 3800,
    reverbTier: 'hall',
    delaySend: 0.28,
    delayTime: 0.155,
    delayFeedback: 0.34,
    delayCutoff: 2900,
    warmth: 0.24,
  },
  'star-trek-tng': {
    reverbSend: 0.18,
    reverbDecay: 0.5,
    reverbDamp: 4600,
    reverbTier: 'tight',
    delaySend: 0.08,
    delayTime: 0.092,
    delayFeedback: 0.18,
    delayCutoff: 3800,
    warmth: 0.07,
  },
}

const soundPackRecipes: Record<SkinSoundPack, Record<SkinSoundEvent, SkinSoundCueRecipe>> = {
  default: {
    activate: [
      // Clean Scandinavian acoustic glass & rosewood bloom (C5 -> E5 -> G5)
      {
        at: 0,
        duration: 0.28,
        wave: 'fm',
        freq: 523.25,
        gain: 0.42,
        attack: 0.005,
        fmRatio: 2,
        fmIndex: 0.9,
        fmDecay: 2.6,
        pan: -0.22,
      },
      {
        at: 0.055,
        duration: 0.3,
        wave: 'fm',
        freq: 659.25,
        gain: 0.38,
        attack: 0.005,
        fmRatio: 2,
        fmIndex: 0.85,
        fmDecay: 2.8,
        pan: 0.16,
      },
      {
        at: 0.11,
        duration: 0.36,
        wave: 'sine',
        freq: 783.99,
        gain: 0.32,
        attack: 0.008,
        pan: 0.3,
      },
    ],
    click: [
      // Damped tactile glass-pebble micro-click
      {
        at: 0,
        duration: 0.014,
        wave: 'noise',
        freq: 2600,
        gain: 0.18,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 2400,
        q: 1.8,
      },
      {
        at: 0,
        duration: 0.048,
        wave: 'sine',
        freq: 860,
        freqEnd: 520,
        gain: 0.32,
        attack: 0.002,
        curve: 'punch',
      },
    ],
    send: [
      // Effortless upward acoustic pluck + air harmonic
      {
        at: 0,
        duration: 0.14,
        wave: 'fm',
        freq: 440,
        freqEnd: 659.25,
        gain: 0.38,
        attack: 0.004,
        fmRatio: 2,
        fmIndex: 0.75,
        fmDecay: 3,
        pan: -0.15,
      },
      {
        at: 0.045,
        duration: 0.2,
        wave: 'fm',
        freq: 880,
        gain: 0.28,
        attack: 0.005,
        fmRatio: 3,
        fmIndex: 0.5,
        fmDecay: 3.4,
        pan: 0.22,
      },
    ],
    done: [
      // Reassuring studio glass major-9th chime (C5 -> G5 -> D6)
      {
        at: 0,
        duration: 0.24,
        wave: 'fm',
        freq: 523.25,
        gain: 0.4,
        attack: 0.005,
        fmRatio: 2,
        fmIndex: 0.85,
        fmDecay: 2.6,
        pan: -0.24,
      },
      {
        at: 0.075,
        duration: 0.28,
        wave: 'fm',
        freq: 783.99,
        gain: 0.38,
        attack: 0.005,
        fmRatio: 2,
        fmIndex: 0.8,
        fmDecay: 2.8,
        pan: 0.14,
      },
      {
        at: 0.145,
        duration: 0.36,
        wave: 'sine',
        freq: 1174.66,
        gain: 0.24,
        attack: 0.008,
        pan: 0.32,
      },
    ],
    input: [
      // Friendly double-tap glass bell (D5 -> A5)
      {
        at: 0,
        duration: 0.18,
        wave: 'fm',
        freq: 587.33,
        gain: 0.38,
        attack: 0.004,
        fmRatio: 2,
        fmIndex: 0.9,
        fmDecay: 3,
        pan: -0.18,
      },
      {
        at: 0.12,
        duration: 0.24,
        wave: 'fm',
        freq: 880,
        gain: 0.36,
        attack: 0.004,
        fmRatio: 2,
        fmIndex: 0.8,
        fmDecay: 3,
        pan: 0.2,
      },
    ],
    error: [
      // Gentle damped rosewood double-knock
      {
        at: 0,
        duration: 0.12,
        wave: 'triangle',
        freq: 245,
        freqEnd: 195,
        gain: 0.42,
        attack: 0.003,
        curve: 'punch',
        cutoff: 920,
      },
      {
        at: 0.1,
        duration: 0.16,
        wave: 'triangle',
        freq: 195,
        freqEnd: 155,
        gain: 0.38,
        attack: 0.004,
        cutoff: 760,
      },
    ],
  },

  winter: {
    activate: [
      // Sweeping glacial wind veil + shimmering FM crystal ice-celesta arpeggio (C6-E6-G6-B6)
      {
        at: 0,
        duration: 0.42,
        wave: 'noise',
        freq: 2200,
        gain: 0.14,
        attack: 0.08,
        filterType: 'bandpass',
        cutoff: 1400,
        cutoffEnd: 4200,
        q: 2.2,
        pan: -0.25,
      },
      {
        at: 0.01,
        duration: 0.42,
        wave: 'fm',
        freq: 1046.5,
        gain: 0.36,
        attack: 0.004,
        fmRatio: 2.756,
        fmIndex: 1.45,
        fmDecay: 2.6,
        pan: -0.35,
      },
      {
        at: 0.075,
        duration: 0.44,
        wave: 'fm',
        freq: 1318.51,
        gain: 0.34,
        attack: 0.004,
        fmRatio: 2.756,
        fmIndex: 1.35,
        fmDecay: 2.8,
        pan: -0.05,
      },
      {
        at: 0.14,
        duration: 0.48,
        wave: 'fm',
        freq: 1567.98,
        gain: 0.32,
        attack: 0.005,
        fmRatio: 2.756,
        fmIndex: 1.25,
        fmDecay: 3,
        pan: 0.25,
      },
      {
        at: 0.205,
        duration: 0.56,
        wave: 'fm',
        freq: 1975.53,
        gain: 0.26,
        attack: 0.006,
        fmRatio: 2,
        fmIndex: 0.95,
        fmDecay: 3.2,
        pan: 0.42,
      },
      {
        at: 0.04,
        duration: 0.5,
        wave: 'sine',
        freq: 523.25,
        gain: 0.22,
        attack: 0.05,
        unison: 2,
        spread: 8,
      },
    ],
    click: [
      // Crisp crystalline icicle tap + micro frost sparkle
      {
        at: 0,
        duration: 0.016,
        wave: 'noise',
        freq: 4800,
        gain: 0.13,
        attack: 0.001,
        curve: 'punch',
        filterType: 'highpass',
        cutoff: 3800,
      },
      {
        at: 0,
        duration: 0.07,
        wave: 'fm',
        freq: 1640,
        freqEnd: 1480,
        gain: 0.28,
        attack: 0.002,
        curve: 'punch',
        fmRatio: 2.756,
        fmIndex: 1.1,
        fmDecay: 4,
      },
    ],
    send: [
      // Brisk snowy breeze sweep + rising twin ice bells
      {
        at: 0,
        duration: 0.22,
        wave: 'noise',
        freq: 2600,
        gain: 0.13,
        attack: 0.025,
        filterType: 'bandpass',
        cutoff: 1100,
        cutoffEnd: 3900,
        q: 1.9,
        pan: -0.2,
      },
      {
        at: 0,
        duration: 0.24,
        wave: 'fm',
        freq: 880,
        freqEnd: 1318.51,
        gain: 0.34,
        attack: 0.004,
        fmRatio: 2.756,
        fmIndex: 1.2,
        fmDecay: 3,
        pan: -0.18,
      },
      {
        at: 0.065,
        duration: 0.34,
        wave: 'fm',
        freq: 1760,
        gain: 0.3,
        attack: 0.004,
        fmRatio: 2.756,
        fmIndex: 1.1,
        fmDecay: 3.2,
        pan: 0.28,
      },
    ],
    done: [
      // Radiant boreal aurora crystal triad with shimmer tail
      {
        at: 0,
        duration: 0.34,
        wave: 'fm',
        freq: 1046.5,
        gain: 0.36,
        attack: 0.004,
        fmRatio: 2.756,
        fmIndex: 1.35,
        fmDecay: 2.6,
        pan: -0.32,
      },
      {
        at: 0.085,
        duration: 0.38,
        wave: 'fm',
        freq: 1567.98,
        gain: 0.34,
        attack: 0.004,
        fmRatio: 2.756,
        fmIndex: 1.25,
        fmDecay: 2.8,
        pan: 0.08,
      },
      {
        at: 0.17,
        duration: 0.52,
        wave: 'fm',
        freq: 2093,
        gain: 0.28,
        attack: 0.005,
        fmRatio: 2,
        fmIndex: 1.0,
        fmDecay: 3,
        pan: 0.36,
      },
      {
        at: 0.08,
        duration: 0.48,
        wave: 'sine',
        freq: 523.25,
        gain: 0.2,
        attack: 0.04,
        unison: 2,
        spread: 7,
      },
    ],
    input: [
      // Twin ethereal frost bells (F6 -> C7)
      {
        at: 0,
        duration: 0.28,
        wave: 'fm',
        freq: 1396.91,
        gain: 0.34,
        attack: 0.004,
        fmRatio: 2.756,
        fmIndex: 1.25,
        fmDecay: 3,
        pan: -0.22,
      },
      {
        at: 0.13,
        duration: 0.38,
        wave: 'fm',
        freq: 1760,
        gain: 0.34,
        attack: 0.004,
        fmRatio: 2.756,
        fmIndex: 1.15,
        fmDecay: 3,
        pan: 0.24,
      },
    ],
    error: [
      // Hollow cracking-ice thud + descending glass harmonic
      {
        at: 0,
        duration: 0.045,
        wave: 'noise',
        freq: 2600,
        gain: 0.22,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 2600,
        q: 2.6,
      },
      {
        at: 0,
        duration: 0.24,
        wave: 'fm',
        freq: 392,
        freqEnd: 277.18,
        gain: 0.4,
        attack: 0.004,
        fmRatio: 1.414,
        fmIndex: 1.2,
        fmDecay: 2.5,
      },
    ],
  },

  summer: {
    activate: [
      // Warm coastal breeze breath + golden-hour marimba & Rhodes FM bloom (Fmaj9)
      {
        at: 0,
        duration: 0.38,
        wave: 'noise',
        freq: 900,
        gain: 0.12,
        attack: 0.07,
        filterType: 'bandpass',
        cutoff: 550,
        cutoffEnd: 1450,
        q: 1.2,
        pan: -0.2,
      },
      {
        at: 0,
        duration: 0.32,
        wave: 'fm',
        freq: 349.23,
        gain: 0.42,
        attack: 0.003,
        curve: 'punch',
        fmRatio: 4,
        fmIndex: 0.85,
        fmDecay: 4.5,
        pan: -0.34,
      },
      {
        at: 0.055,
        duration: 0.34,
        wave: 'fm',
        freq: 440,
        gain: 0.38,
        attack: 0.003,
        curve: 'punch',
        fmRatio: 4,
        fmIndex: 0.8,
        fmDecay: 4.5,
        pan: -0.1,
      },
      {
        at: 0.11,
        duration: 0.38,
        wave: 'fm',
        freq: 523.25,
        gain: 0.38,
        attack: 0.003,
        fmRatio: 2,
        fmIndex: 1.1,
        fmDecay: 2.6,
        pan: 0.14,
      },
      {
        at: 0.165,
        duration: 0.46,
        wave: 'fm',
        freq: 659.25,
        gain: 0.34,
        attack: 0.005,
        fmRatio: 2,
        fmIndex: 0.95,
        fmDecay: 2.4,
        pan: 0.34,
        vibratoHz: 4.6,
        vibratoCents: 6,
      },
      {
        at: 0.17,
        duration: 0.48,
        wave: 'sine',
        freq: 783.99,
        gain: 0.2,
        attack: 0.02,
        pan: 0.25,
      },
    ],
    click: [
      // Organic bamboo/rosewood marimba mallet tap
      {
        at: 0,
        duration: 0.012,
        wave: 'noise',
        freq: 1900,
        gain: 0.18,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 1800,
        q: 2.0,
      },
      {
        at: 0,
        duration: 0.068,
        wave: 'fm',
        freq: 660,
        freqEnd: 590,
        gain: 0.34,
        attack: 0.002,
        curve: 'punch',
        fmRatio: 4,
        fmIndex: 0.7,
        fmDecay: 5.5,
      },
    ],
    send: [
      // Sunny rising kalimba + warm electric-piano chime
      {
        at: 0,
        duration: 0.16,
        wave: 'fm',
        freq: 440,
        freqEnd: 587.33,
        gain: 0.38,
        attack: 0.003,
        curve: 'punch',
        fmRatio: 4,
        fmIndex: 0.85,
        fmDecay: 4.2,
        pan: -0.18,
      },
      {
        at: 0.06,
        duration: 0.26,
        wave: 'fm',
        freq: 880,
        gain: 0.32,
        attack: 0.004,
        fmRatio: 2,
        fmIndex: 1.0,
        fmDecay: 3.0,
        pan: 0.24,
      },
    ],
    done: [
      // Uplifting Riviera sunset marimba + Rhodes cadence (C5 -> E5 -> G5 -> B5)
      {
        at: 0,
        duration: 0.24,
        wave: 'fm',
        freq: 523.25,
        gain: 0.38,
        attack: 0.003,
        curve: 'punch',
        fmRatio: 4,
        fmIndex: 0.8,
        fmDecay: 4.2,
        pan: -0.3,
      },
      {
        at: 0.075,
        duration: 0.28,
        wave: 'fm',
        freq: 659.25,
        gain: 0.38,
        attack: 0.003,
        fmRatio: 2,
        fmIndex: 1.0,
        fmDecay: 2.8,
        pan: -0.05,
      },
      {
        at: 0.15,
        duration: 0.4,
        wave: 'fm',
        freq: 783.99,
        gain: 0.36,
        attack: 0.005,
        fmRatio: 2,
        fmIndex: 0.9,
        fmDecay: 2.4,
        pan: 0.24,
        vibratoHz: 4.5,
        vibratoCents: 6,
      },
      {
        at: 0.16,
        duration: 0.42,
        wave: 'sine',
        freq: 987.77,
        gain: 0.2,
        attack: 0.02,
        pan: 0.36,
      },
    ],
    input: [
      // Warm double wooden kalimba call (D5 -> A5)
      {
        at: 0,
        duration: 0.18,
        wave: 'fm',
        freq: 587.33,
        gain: 0.38,
        attack: 0.003,
        curve: 'punch',
        fmRatio: 4,
        fmIndex: 0.85,
        fmDecay: 4.4,
        pan: -0.18,
      },
      {
        at: 0.12,
        duration: 0.24,
        wave: 'fm',
        freq: 880,
        gain: 0.36,
        attack: 0.003,
        fmRatio: 2,
        fmIndex: 0.9,
        fmDecay: 3.0,
        pan: 0.22,
      },
    ],
    error: [
      // Rounded muted wooden conga double-thump
      {
        at: 0,
        duration: 0.14,
        wave: 'triangle',
        freq: 290,
        freqEnd: 205,
        gain: 0.42,
        attack: 0.003,
        curve: 'punch',
        cutoff: 950,
      },
      {
        at: 0.11,
        duration: 0.18,
        wave: 'triangle',
        freq: 220,
        freqEnd: 165,
        gain: 0.38,
        attack: 0.004,
        cutoff: 780,
      },
    ],
  },

  terminal: {
    activate: [
      // CRT degauss thump + subtle flyback whisper + crisp phosphor BIOS triad
      {
        at: 0,
        duration: 0.11,
        wave: 'sine',
        freq: 82,
        freqEnd: 46,
        gain: 0.36,
        attack: 0.003,
        curve: 'punch',
      },
      {
        at: 0.01,
        duration: 0.16,
        wave: 'sine',
        freq: 1750,
        freqEnd: 4100,
        gain: 0.08,
        attack: 0.02,
      },
      {
        at: 0.045,
        duration: 0.055,
        wave: 'square',
        freq: 440,
        gain: 0.31,
        attack: 0.002,
        hold: 0.025,
        cutoff: 2300,
        q: 1.4,
        pan: -0.18,
      },
      {
        at: 0.105,
        duration: 0.055,
        wave: 'square',
        freq: 659.25,
        gain: 0.31,
        attack: 0.002,
        hold: 0.025,
        cutoff: 2600,
        q: 1.4,
        pan: 0.05,
      },
      {
        at: 0.165,
        duration: 0.15,
        wave: 'fm',
        freq: 880,
        gain: 0.38,
        attack: 0.002,
        hold: 0.04,
        fmRatio: 2,
        fmIndex: 0.9,
        fmDecay: 3.2,
        pan: 0.22,
      },
    ],
    click: [
      // Tactile mechanical keyswitch: crisp snap + resonant keycap bottom-out thock
      {
        at: 0,
        duration: 0.009,
        wave: 'noise',
        freq: 3600,
        gain: 0.3,
        attack: 0.0008,
        curve: 'punch',
        filterType: 'highpass',
        cutoff: 3200,
        q: 1.6,
      },
      {
        at: 0.002,
        duration: 0.028,
        wave: 'triangle',
        freq: 380,
        freqEnd: 170,
        gain: 0.34,
        attack: 0.001,
        curve: 'punch',
        cutoff: 1200,
      },
      {
        at: 0.005,
        duration: 0.018,
        wave: 'square',
        freq: 1480,
        freqEnd: 960,
        gain: 0.12,
        attack: 0.001,
        curve: 'punch',
        cutoff: 2800,
      },
    ],
    send: [
      // Mechanical Return clack + rapid phosphor telemetry ACK burst
      {
        at: 0,
        duration: 0.014,
        wave: 'noise',
        freq: 2900,
        gain: 0.24,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 2800,
        q: 1.8,
      },
      {
        at: 0.015,
        duration: 0.04,
        wave: 'square',
        freq: 784,
        gain: 0.3,
        attack: 0.001,
        hold: 0.018,
        cutoff: 2500,
        pan: -0.15,
      },
      {
        at: 0.058,
        duration: 0.04,
        wave: 'square',
        freq: 1046.5,
        gain: 0.3,
        attack: 0.001,
        hold: 0.018,
        cutoff: 2700,
        pan: 0.05,
      },
      {
        at: 0.102,
        duration: 0.09,
        wave: 'square',
        freq: 1318.51,
        gain: 0.32,
        attack: 0.001,
        hold: 0.03,
        cutoff: 2900,
        pan: 0.2,
      },
    ],
    done: [
      // Clean compile-OK dual phosphor chirp with crisp ring
      {
        at: 0,
        duration: 0.08,
        wave: 'square',
        freq: 880,
        gain: 0.32,
        attack: 0.002,
        hold: 0.032,
        cutoff: 2500,
        pan: -0.15,
      },
      {
        at: 0.085,
        duration: 0.18,
        wave: 'fm',
        freq: 1318.51,
        gain: 0.4,
        attack: 0.002,
        hold: 0.045,
        fmRatio: 2,
        fmIndex: 0.9,
        fmDecay: 3.4,
        pan: 0.18,
      },
    ],
    input: [
      // Classic metallic VT100 double BEL chime
      {
        at: 0,
        duration: 0.11,
        wave: 'fm',
        freq: 1000,
        gain: 0.4,
        attack: 0.002,
        fmRatio: 2.5,
        fmIndex: 1.1,
        fmDecay: 3.8,
        pan: -0.14,
      },
      {
        at: 0.125,
        duration: 0.12,
        wave: 'fm',
        freq: 1000,
        gain: 0.38,
        attack: 0.002,
        fmRatio: 2.5,
        fmIndex: 1.0,
        fmDecay: 3.8,
        pan: 0.14,
      },
    ],
    error: [
      // Gritty CRT fault double-buzz
      {
        at: 0,
        duration: 0.11,
        wave: 'sawtooth',
        freq: 185,
        freqEnd: 155,
        gain: 0.3,
        attack: 0.002,
        hold: 0.05,
        cutoff: 980,
        q: 1.6,
      },
      {
        at: 0.125,
        duration: 0.16,
        wave: 'sawtooth',
        freq: 146.83,
        freqEnd: 110,
        gain: 0.32,
        attack: 0.002,
        hold: 0.055,
        cutoff: 820,
        q: 1.6,
      },
    ],
  },

  warcraft: {
    activate: [
      // Forged-steel anvil strike + noble stereo French horn fifth (D3 + D4 -> A4) in stone hall
      {
        at: 0,
        duration: 0.045,
        wave: 'noise',
        freq: 2200,
        gain: 0.24,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 2200,
        q: 2.4,
      },
      {
        at: 0,
        duration: 0.28,
        wave: 'fm',
        freq: 620,
        gain: 0.26,
        attack: 0.002,
        curve: 'punch',
        fmRatio: 2.756,
        fmIndex: 2.4,
        fmDecay: 3.8,
        pan: -0.25,
      },
      {
        at: 0.015,
        duration: 0.44,
        wave: 'sawtooth',
        freq: 146.83,
        gain: 0.26,
        attack: 0.035,
        hold: 0.12,
        cutoff: 420,
        cutoffEnd: 920,
        q: 1.1,
        unison: 2,
        spread: 9,
      },
      {
        at: 0.025,
        duration: 0.34,
        wave: 'sawtooth',
        freq: 293.66,
        gain: 0.32,
        attack: 0.028,
        hold: 0.09,
        cutoff: 620,
        cutoffEnd: 1550,
        q: 1.3,
        unison: 3,
        spread: 11,
        pan: -0.18,
      },
      {
        at: 0.13,
        duration: 0.52,
        wave: 'sawtooth',
        freq: 440,
        gain: 0.36,
        attack: 0.032,
        hold: 0.15,
        cutoff: 720,
        cutoffEnd: 1900,
        q: 1.4,
        unison: 3,
        spread: 13,
        pan: 0.16,
        vibratoHz: 4.8,
        vibratoCents: 9,
      },
      {
        at: 0.14,
        duration: 0.42,
        wave: 'fm',
        freq: 880,
        gain: 0.18,
        attack: 0.015,
        fmRatio: 2,
        fmIndex: 0.8,
        fmDecay: 2.6,
        pan: 0.32,
      },
    ],
    click: [
      // Heavy forged bronze clasp & carved stone button click
      {
        at: 0,
        duration: 0.022,
        wave: 'noise',
        freq: 1900,
        gain: 0.22,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 1900,
        q: 2.2,
      },
      {
        at: 0,
        duration: 0.055,
        wave: 'triangle',
        freq: 290,
        freqEnd: 145,
        gain: 0.36,
        attack: 0.001,
        curve: 'punch',
        cutoff: 900,
      },
      {
        at: 0.003,
        duration: 0.075,
        wave: 'fm',
        freq: 740,
        gain: 0.16,
        attack: 0.002,
        curve: 'punch',
        fmRatio: 2.756,
        fmIndex: 1.6,
        fmDecay: 4.5,
      },
    ],
    send: [
      // Arcane sapphire spell-cast shimmer + resonant steel ring
      {
        at: 0,
        duration: 0.2,
        wave: 'noise',
        freq: 2400,
        gain: 0.18,
        attack: 0.018,
        filterType: 'bandpass',
        cutoff: 1100,
        cutoffEnd: 4200,
        q: 2.4,
        pan: -0.22,
      },
      {
        at: 0,
        duration: 0.22,
        wave: 'fm',
        freq: 392,
        freqEnd: 587.33,
        gain: 0.36,
        attack: 0.008,
        fmRatio: 2.5,
        fmIndex: 1.5,
        fmDecay: 3.0,
        pan: -0.15,
      },
      {
        at: 0.065,
        duration: 0.34,
        wave: 'fm',
        freq: 1174.66,
        gain: 0.28,
        attack: 0.006,
        fmRatio: 2.756,
        fmIndex: 1.25,
        fmDecay: 3.2,
        pan: 0.28,
      },
    ],
    done: [
      // Heroic quest-complete medieval brass horn fanfare (D4 -> F#4 -> A4 -> D5 + harp sparkle)
      {
        at: 0,
        duration: 0.2,
        wave: 'sawtooth',
        freq: 293.66,
        gain: 0.3,
        attack: 0.02,
        hold: 0.06,
        cutoff: 680,
        cutoffEnd: 1450,
        unison: 2,
        spread: 10,
        pan: -0.26,
      },
      {
        at: 0.11,
        duration: 0.22,
        wave: 'sawtooth',
        freq: 369.99,
        gain: 0.3,
        attack: 0.02,
        hold: 0.06,
        cutoff: 760,
        cutoffEnd: 1600,
        unison: 2,
        spread: 10,
        pan: -0.05,
      },
      {
        at: 0.22,
        duration: 0.48,
        wave: 'sawtooth',
        freq: 440,
        gain: 0.34,
        attack: 0.026,
        hold: 0.14,
        cutoff: 820,
        cutoffEnd: 2000,
        q: 1.3,
        unison: 3,
        spread: 12,
        pan: 0.18,
        vibratoHz: 4.9,
        vibratoCents: 9,
      },
      {
        at: 0.22,
        duration: 0.46,
        wave: 'sawtooth',
        freq: 220,
        gain: 0.22,
        attack: 0.03,
        hold: 0.14,
        cutoff: 650,
        unison: 2,
        spread: 8,
      },
      {
        at: 0.24,
        duration: 0.42,
        wave: 'fm',
        freq: 1174.66,
        gain: 0.22,
        attack: 0.008,
        fmRatio: 2,
        fmIndex: 1.0,
        fmDecay: 2.8,
        pan: 0.34,
      },
    ],
    input: [
      // Fortress bronze bell & war-horn double call
      {
        at: 0,
        duration: 0.28,
        wave: 'fm',
        freq: 587.33,
        gain: 0.36,
        attack: 0.005,
        fmRatio: 2.756,
        fmIndex: 1.45,
        fmDecay: 3.0,
        pan: -0.22,
      },
      {
        at: 0.16,
        duration: 0.38,
        wave: 'fm',
        freq: 440,
        gain: 0.36,
        attack: 0.006,
        fmRatio: 2.756,
        fmIndex: 1.3,
        fmDecay: 2.8,
        pan: 0.22,
      },
      {
        at: 0.16,
        duration: 0.36,
        wave: 'sawtooth',
        freq: 220,
        gain: 0.22,
        attack: 0.02,
        cutoff: 780,
        unison: 2,
        spread: 9,
      },
    ],
    error: [
      // Heavy iron shield impact + portcullis thud
      {
        at: 0,
        duration: 0.085,
        wave: 'noise',
        freq: 900,
        gain: 0.28,
        attack: 0.002,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 820,
        q: 1.6,
      },
      {
        at: 0,
        duration: 0.18,
        wave: 'sine',
        freq: 132,
        freqEnd: 56,
        gain: 0.46,
        attack: 0.003,
        curve: 'punch',
      },
      {
        at: 0.015,
        duration: 0.24,
        wave: 'sawtooth',
        freq: 146.83,
        freqEnd: 98,
        gain: 0.32,
        attack: 0.008,
        cutoff: 620,
        unison: 2,
        spread: 14,
      },
    ],
  },

  'call-of-duty': {
    activate: [
      // NVG capacitor charge whisper + tactical PTT radio squelch + dual target-lock + sub confirm
      {
        at: 0,
        duration: 0.22,
        wave: 'sine',
        freq: 1350,
        freqEnd: 4900,
        gain: 0.11,
        attack: 0.03,
        pan: -0.25,
      },
      {
        at: 0,
        duration: 0.052,
        wave: 'noise',
        freq: 1900,
        gain: 0.26,
        attack: 0.002,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 1950,
        q: 2.8,
      },
      {
        at: 0.048,
        duration: 0.055,
        wave: 'fm',
        freq: 1280,
        gain: 0.34,
        attack: 0.002,
        hold: 0.02,
        fmRatio: 1.5,
        fmIndex: 0.85,
        fmDecay: 3.5,
        pan: -0.15,
      },
      {
        at: 0.112,
        duration: 0.11,
        wave: 'fm',
        freq: 1760,
        gain: 0.38,
        attack: 0.002,
        hold: 0.035,
        fmRatio: 1.5,
        fmIndex: 0.75,
        fmDecay: 3.5,
        pan: 0.2,
      },
      {
        at: 0.11,
        duration: 0.12,
        wave: 'sine',
        freq: 118,
        freqEnd: 58,
        gain: 0.4,
        attack: 0.003,
        curve: 'punch',
      },
    ],
    click: [
      // Suppressed tactical mechanical bolt/reticle click
      {
        at: 0,
        duration: 0.011,
        wave: 'noise',
        freq: 4200,
        gain: 0.28,
        attack: 0.0008,
        curve: 'punch',
        filterType: 'highpass',
        cutoff: 3600,
        q: 1.8,
      },
      {
        at: 0.002,
        duration: 0.024,
        wave: 'triangle',
        freq: 820,
        freqEnd: 340,
        gain: 0.3,
        attack: 0.001,
        curve: 'punch',
        cutoff: 1900,
      },
    ],
    send: [
      // Tactical comms PTT squelch + encoded dual telemetry burst + closing mic click
      {
        at: 0,
        duration: 0.038,
        wave: 'noise',
        freq: 2200,
        gain: 0.24,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 2100,
        q: 3.0,
      },
      {
        at: 0.032,
        duration: 0.048,
        wave: 'square',
        freq: 1174.66,
        gain: 0.36,
        attack: 0.001,
        hold: 0.02,
        filterType: 'bandpass',
        cutoff: 1300,
        q: 1.4,
        pan: -0.14,
      },
      {
        at: 0.084,
        duration: 0.082,
        wave: 'square',
        freq: 1661.22,
        gain: 0.38,
        attack: 0.001,
        hold: 0.03,
        filterType: 'bandpass',
        cutoff: 1750,
        q: 1.4,
        pan: 0.18,
      },
      {
        at: 0.17,
        duration: 0.018,
        wave: 'noise',
        freq: 2600,
        gain: 0.22,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 2500,
        q: 2.5,
      },
    ],
    done: [
      // Objective confirmed: tight sub-punch + crisp ascending triple HUD telemetry lock
      {
        at: 0,
        duration: 0.09,
        wave: 'sine',
        freq: 125,
        freqEnd: 58,
        gain: 0.38,
        attack: 0.002,
        curve: 'punch',
      },
      {
        at: 0,
        duration: 0.048,
        wave: 'fm',
        freq: 1174.66,
        gain: 0.34,
        attack: 0.002,
        hold: 0.018,
        fmRatio: 1.5,
        fmIndex: 0.7,
        fmDecay: 3.6,
        pan: -0.22,
      },
      {
        at: 0.062,
        duration: 0.048,
        wave: 'fm',
        freq: 1479.98,
        gain: 0.34,
        attack: 0.002,
        hold: 0.018,
        fmRatio: 1.5,
        fmIndex: 0.7,
        fmDecay: 3.6,
        pan: 0.04,
      },
      {
        at: 0.126,
        duration: 0.13,
        wave: 'fm',
        freq: 2093,
        gain: 0.36,
        attack: 0.002,
        hold: 0.045,
        fmRatio: 1.5,
        fmIndex: 0.65,
        fmDecay: 3.4,
        pan: 0.28,
      },
    ],
    input: [
      // Active tactical UAV radar sonar ping with crisp Doppler shimmer
      {
        at: 0,
        duration: 0.22,
        wave: 'fm',
        freq: 1480,
        freqEnd: 1455,
        gain: 0.38,
        attack: 0.003,
        fmRatio: 2,
        fmIndex: 0.55,
        fmDecay: 3.2,
        pan: -0.12,
      },
      {
        at: 0.18,
        duration: 0.24,
        wave: 'sine',
        freq: 1480,
        freqEnd: 1460,
        gain: 0.24,
        attack: 0.004,
        pan: 0.22,
      },
    ],
    error: [
      // Jammed comms static burst + punchy tactical warning double-buzz
      {
        at: 0,
        duration: 0.055,
        wave: 'noise',
        freq: 1500,
        gain: 0.24,
        attack: 0.001,
        curve: 'punch',
        filterType: 'bandpass',
        cutoff: 1400,
        q: 2.2,
      },
      {
        at: 0,
        duration: 0.075,
        wave: 'sawtooth',
        freq: 220,
        gain: 0.38,
        attack: 0.002,
        hold: 0.042,
        cutoff: 1050,
        q: 1.6,
      },
      {
        at: 0.098,
        duration: 0.11,
        wave: 'sawtooth',
        freq: 174.61,
        gain: 0.4,
        attack: 0.002,
        hold: 0.055,
        cutoff: 880,
        q: 1.6,
      },
    ],
  },

  'gta-6': {
    activate: [
      // Lush Vice City 80s Juno/Prophet stereo unison polysynth swell (original F#maj9)
      {
        at: 0,
        duration: 0.54,
        wave: 'sine',
        freq: 185,
        gain: 0.24,
        attack: 0.03,
        hold: 0.14,
      },
      {
        at: 0,
        duration: 0.42,
        wave: 'sawtooth',
        freq: 369.99,
        gain: 0.2,
        attack: 0.022,
        hold: 0.1,
        cutoff: 620,
        cutoffEnd: 3000,
        q: 1.9,
        unison: 3,
        spread: 14,
        pan: -0.32,
        vibratoHz: 5.2,
        vibratoCents: 7,
      },
      {
        at: 0.055,
        duration: 0.44,
        wave: 'sawtooth',
        freq: 466.16,
        gain: 0.2,
        attack: 0.022,
        hold: 0.1,
        cutoff: 740,
        cutoffEnd: 3300,
        q: 1.9,
        unison: 3,
        spread: 14,
        pan: 0.05,
        vibratoHz: 5.2,
        vibratoCents: 7,
      },
      {
        at: 0.11,
        duration: 0.48,
        wave: 'sawtooth',
        freq: 554.37,
        gain: 0.19,
        attack: 0.024,
        hold: 0.11,
        cutoff: 880,
        cutoffEnd: 3600,
        q: 1.8,
        unison: 3,
        spread: 13,
        pan: 0.34,
      },
      {
        at: 0.16,
        duration: 0.56,
        wave: 'fm',
        freq: 830.61,
        gain: 0.23,
        attack: 0.015,
        fmRatio: 2,
        fmIndex: 1.1,
        fmDecay: 2.4,
        pan: -0.18,
      },
    ],
    click: [
      // Punchy 80s analog synthwave filter-pluck
      {
        at: 0,
        duration: 0.072,
        wave: 'sawtooth',
        freq: 739.99,
        freqEnd: 554.37,
        gain: 0.28,
        attack: 0.002,
        curve: 'punch',
        cutoff: 3600,
        cutoffEnd: 520,
        q: 2.6,
        unison: 2,
        spread: 10,
      },
    ],
    send: [
      // Neon outrun 4-step synthwave arpeggio sweep (F#4 -> A#4 -> C#5 -> F#5)
      {
        at: 0,
        duration: 0.095,
        wave: 'sawtooth',
        freq: 369.99,
        gain: 0.24,
        attack: 0.003,
        curve: 'punch',
        cutoff: 3000,
        cutoffEnd: 900,
        q: 2.2,
        unison: 2,
        spread: 11,
        pan: -0.35,
      },
      {
        at: 0.048,
        duration: 0.1,
        wave: 'sawtooth',
        freq: 466.16,
        gain: 0.24,
        attack: 0.003,
        curve: 'punch',
        cutoff: 3200,
        cutoffEnd: 1000,
        q: 2.2,
        unison: 2,
        spread: 11,
        pan: -0.1,
      },
      {
        at: 0.096,
        duration: 0.11,
        wave: 'sawtooth',
        freq: 554.37,
        gain: 0.25,
        attack: 0.003,
        curve: 'punch',
        cutoff: 3500,
        cutoffEnd: 1100,
        q: 2.2,
        unison: 2,
        spread: 11,
        pan: 0.16,
      },
      {
        at: 0.145,
        duration: 0.24,
        wave: 'fm',
        freq: 739.99,
        gain: 0.3,
        attack: 0.004,
        fmRatio: 2,
        fmIndex: 1.2,
        fmDecay: 2.8,
        pan: 0.36,
      },
    ],
    done: [
      // Warm Miami sunset analog polysynth + DX electric-piano swell (B3 -> D#4 -> F#4 -> A#4)
      {
        at: 0,
        duration: 0.5,
        wave: 'sine',
        freq: 246.94,
        gain: 0.28,
        attack: 0.025,
        hold: 0.14,
      },
      {
        at: 0,
        duration: 0.36,
        wave: 'sawtooth',
        freq: 311.13,
        gain: 0.25,
        attack: 0.018,
        hold: 0.09,
        cutoff: 700,
        cutoffEnd: 2900,
        q: 2.0,
        unison: 3,
        spread: 14,
        pan: -0.3,
      },
      {
        at: 0.085,
        duration: 0.42,
        wave: 'sawtooth',
        freq: 369.99,
        gain: 0.26,
        attack: 0.02,
        hold: 0.1,
        cutoff: 820,
        cutoffEnd: 3200,
        q: 2.0,
        unison: 3,
        spread: 14,
        pan: 0.12,
      },
      {
        at: 0.17,
        duration: 0.5,
        wave: 'fm',
        freq: 622.25,
        gain: 0.3,
        attack: 0.01,
        fmRatio: 2,
        fmIndex: 1.2,
        fmDecay: 2.4,
        pan: 0.32,
        vibratoHz: 5,
        vibratoCents: 6,
      },
    ],
    input: [
      // Sparkling 80s DX electric-piano hotline double chime
      {
        at: 0,
        duration: 0.22,
        wave: 'fm',
        freq: 830.61,
        gain: 0.34,
        attack: 0.004,
        fmRatio: 3,
        fmIndex: 1.25,
        fmDecay: 3.0,
        pan: -0.24,
      },
      {
        at: 0.13,
        duration: 0.3,
        wave: 'fm',
        freq: 1108.73,
        gain: 0.34,
        attack: 0.004,
        fmRatio: 3,
        fmIndex: 1.15,
        fmDecay: 2.8,
        pan: 0.26,
      },
    ],
    error: [
      // Chunky Moog resonant analog bass drop
      {
        at: 0,
        duration: 0.28,
        wave: 'sawtooth',
        freq: 220,
        freqEnd: 68,
        gain: 0.38,
        attack: 0.005,
        cutoff: 2100,
        cutoffEnd: 220,
        q: 3.2,
        unison: 2,
        spread: 15,
      },
      {
        at: 0,
        duration: 0.24,
        wave: 'sine',
        freq: 110,
        freqEnd: 52,
        gain: 0.34,
        attack: 0.004,
      },
    ],
  },

  'star-trek-tng': {
    activate: [
      // Pristine Enterprise-D LCARS bridge console initialization cascade + warp-core sub pulse
      {
        at: 0,
        duration: 0.36,
        wave: 'sine',
        freq: 110,
        gain: 0.2,
        attack: 0.04,
        hold: 0.14,
      },
      {
        at: 0,
        duration: 0.075,
        wave: 'fm',
        freq: 740,
        gain: 0.38,
        attack: 0.003,
        hold: 0.036,
        fmRatio: 2,
        fmIndex: 0.35,
        fmDecay: 3.5,
        pan: -0.22,
      },
      {
        at: 0.08,
        duration: 0.075,
        wave: 'fm',
        freq: 1046.5,
        gain: 0.38,
        attack: 0.003,
        hold: 0.036,
        fmRatio: 2,
        fmIndex: 0.35,
        fmDecay: 3.5,
        pan: 0,
      },
      {
        at: 0.16,
        duration: 0.085,
        wave: 'fm',
        freq: 1396.91,
        gain: 0.38,
        attack: 0.003,
        hold: 0.04,
        fmRatio: 2,
        fmIndex: 0.32,
        fmDecay: 3.5,
        pan: 0.18,
      },
      {
        at: 0.25,
        duration: 0.16,
        wave: 'fm',
        freq: 1760,
        gain: 0.36,
        attack: 0.004,
        hold: 0.06,
        fmRatio: 2,
        fmIndex: 0.28,
        fmDecay: 3.2,
        pan: 0.3,
      },
    ],
    click: [
      // Sleek capacitive LCARS glass panel chirp
      {
        at: 0,
        duration: 0.052,
        wave: 'fm',
        freq: 1160,
        freqEnd: 1340,
        gain: 0.32,
        attack: 0.002,
        hold: 0.018,
        fmRatio: 2,
        fmIndex: 0.32,
        fmDecay: 4.0,
      },
    ],
    send: [
      // Rapid ascending subspace relay processing trill
      {
        at: 0,
        duration: 0.05,
        wave: 'fm',
        freq: 920,
        gain: 0.34,
        attack: 0.002,
        hold: 0.022,
        fmRatio: 2,
        fmIndex: 0.3,
        fmDecay: 4,
        pan: -0.2,
      },
      {
        at: 0.056,
        duration: 0.052,
        wave: 'fm',
        freq: 1244.51,
        gain: 0.34,
        attack: 0.002,
        hold: 0.024,
        fmRatio: 2,
        fmIndex: 0.3,
        fmDecay: 4,
        pan: 0,
      },
      {
        at: 0.114,
        duration: 0.058,
        wave: 'fm',
        freq: 1567.98,
        gain: 0.34,
        attack: 0.002,
        hold: 0.026,
        fmRatio: 2,
        fmIndex: 0.28,
        fmDecay: 3.8,
        pan: 0.18,
      },
      {
        at: 0.178,
        duration: 0.095,
        wave: 'sine',
        freq: 1975.53,
        gain: 0.28,
        attack: 0.003,
        hold: 0.032,
        pan: 0.3,
      },
    ],
    done: [
      // Pure reassuring Federation computer acknowledgment triad
      {
        at: 0,
        duration: 0.08,
        wave: 'fm',
        freq: 880,
        gain: 0.36,
        attack: 0.003,
        hold: 0.036,
        fmRatio: 2,
        fmIndex: 0.34,
        fmDecay: 3.4,
        pan: -0.2,
      },
      {
        at: 0.088,
        duration: 0.085,
        wave: 'fm',
        freq: 1174.66,
        gain: 0.36,
        attack: 0.003,
        hold: 0.038,
        fmRatio: 2,
        fmIndex: 0.32,
        fmDecay: 3.4,
        pan: 0.05,
      },
      {
        at: 0.18,
        duration: 0.19,
        wave: 'fm',
        freq: 1567.98,
        gain: 0.38,
        attack: 0.004,
        hold: 0.07,
        fmRatio: 2,
        fmIndex: 0.3,
        fmDecay: 3.0,
        pan: 0.26,
      },
    ],
    input: [
      // Expressive futuristic bridge hail dual-sweep chirp
      {
        at: 0,
        duration: 0.11,
        wave: 'fm',
        freq: 980,
        freqEnd: 1520,
        gain: 0.38,
        attack: 0.004,
        hold: 0.02,
        fmRatio: 2,
        fmIndex: 0.42,
        fmDecay: 3.2,
        pan: -0.18,
      },
      {
        at: 0.135,
        duration: 0.14,
        wave: 'fm',
        freq: 1520,
        freqEnd: 1180,
        gain: 0.36,
        attack: 0.004,
        hold: 0.025,
        fmRatio: 2,
        fmIndex: 0.38,
        fmDecay: 3.0,
        pan: 0.2,
      },
    ],
    error: [
      // Authoritative LCARS access-denied resonant double tone
      {
        at: 0,
        duration: 0.11,
        wave: 'triangle',
        freq: 330,
        gain: 0.4,
        attack: 0.003,
        hold: 0.068,
        cutoff: 1100,
        q: 1.5,
      },
      {
        at: 0,
        duration: 0.11,
        wave: 'sine',
        freq: 165,
        gain: 0.24,
        attack: 0.003,
        hold: 0.068,
      },
      {
        at: 0.13,
        duration: 0.16,
        wave: 'triangle',
        freq: 246.94,
        gain: 0.4,
        attack: 0.003,
        hold: 0.095,
        cutoff: 920,
        q: 1.5,
      },
      {
        at: 0.13,
        duration: 0.16,
        wave: 'sine',
        freq: 123.47,
        gain: 0.24,
        attack: 0.003,
        hold: 0.095,
      },
    ],
  },
}

export function isSkinSoundPack(value: unknown): value is SkinSoundPack {
  return typeof value === 'string' && (skinSoundPacks as readonly string[]).includes(value)
}

export function resolveSkinSoundPack(
  skinId: StudioSkinId,
  customSkins: readonly CustomStudioSkin[] = [],
): SkinSoundPack {
  const resolved = resolveStudioSkin(skinId, customSkins)
  if (resolved.kind === 'builtin') {
    if (isSkinSoundPack(resolved.id)) return resolved.id
    switch (resolved.id) {
      case 'spring':
        return 'summer'
      case 'autumn':
        return 'warcraft'
      case 'synthwave':
        return 'gta-6'
      case 'blueprint':
        return 'star-trek-tng'
      case 'obsidian':
        return 'warcraft'
      case 'oceanic':
        return 'winter'
      case 'arcade':
        return 'terminal'
      default:
        return 'default'
    }
  }
  const explicit = resolved.skin.soundPack
  if (explicit && isSkinSoundPack(explicit)) return explicit
  if (resolved.skin.backdrop === 'scanlines' || resolved.skin.chromeStyle === 'sharp') {
    return 'terminal'
  }
  if (resolved.skin.backdrop === 'starfield') return 'star-trek-tng'
  if (resolved.skin.backdrop === 'sunbeam' || resolved.skin.particles.kind === 'fireflies') {
    return 'summer'
  }
  if (resolved.skin.particles.kind === 'embers') return 'warcraft'
  if (resolved.skin.particles.kind === 'snow') return 'winter'
  return 'default'
}

export function skinSoundRecipe(pack: SkinSoundPack, event: SkinSoundEvent): SkinSoundCueRecipe {
  return soundPackRecipes[pack][event]
}

export function skinSoundSpace(pack: SkinSoundPack): SkinSpaceProfile {
  return soundPackSpaces[pack]
}

export function skinSoundPackLabel(pack: SkinSoundPack): string {
  switch (pack) {
    case 'winter':
      return 'Alpine ice chimes'
    case 'summer':
      return 'Riviera warm marimba'
    case 'terminal':
      return 'CRT phosphor & switches'
    case 'warcraft':
      return 'Forge & great-hall brass'
    case 'call-of-duty':
      return 'Tactical comms & sonar'
    case 'gta-6':
      return 'Vice City analog synth'
    case 'star-trek-tng':
      return 'Federation LCARS chirps'
    default:
      return 'Clean studio glass'
  }
}

type WebAudioEngine = {
  masterIn: GainNode
  noiseBuffer: AudioBuffer
  reverbs: Partial<Record<SkinSpaceProfile['reverbTier'], GainNode>>
}

let sharedContext: AudioContext | null = null
const audioEngines = new WeakMap<AudioContext, WebAudioEngine>()
let lastClickAt = 0
let lastCueKey = ''
let lastCueAt = 0
let clickVariationStep = 0

function getAudioContext(): AudioContext | null {
  if (typeof globalThis === 'undefined') return null
  const Ctor =
    (
      globalThis as unknown as {
        AudioContext?: typeof AudioContext
        webkitAudioContext?: typeof AudioContext
      }
    ).AudioContext ??
    (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!sharedContext) {
    try {
      sharedContext = new Ctor()
    } catch {
      return null
    }
  }
  if (sharedContext.state === 'suspended') {
    void sharedContext.resume().catch(() => undefined)
  }
  return sharedContext
}

function createNoiseBuffer(context: AudioContext): AudioBuffer {
  const length = Math.floor(context.sampleRate * 0.65)
  const buffer = context.createBuffer(1, length, context.sampleRate)
  const data = buffer.getChannelData(0)
  // Deterministic PRNG noise so audio synthesis is reproducible and click-free.
  let seed = 0x51a7c3
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    data[i] = (seed / 0xffffffff) * 2 - 1
  }
  return buffer
}

function createStereoReverbIr(
  context: AudioContext,
  tier: SkinSpaceProfile['reverbTier'],
): AudioBuffer {
  const duration = tier === 'cathedral' ? 1.25 : tier === 'hall' ? 0.78 : 0.36
  const dampHz = tier === 'cathedral' ? 4200 : tier === 'hall' ? 3400 : 4000
  const sr = context.sampleRate
  const length = Math.max(256, Math.floor(sr * duration))
  const preDelaySamples = Math.floor(sr * 0.011)
  const buffer = context.createBuffer(2, length, sr)
  const alpha = Math.min(1, (2 * Math.PI * dampHz) / (2 * Math.PI * dampHz + sr))

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let seed = (0x9e3779b1 ^ (ch * 0x85ebca6b) ^ (tier.length * 0xc2b2ae35)) >>> 0
    let lp = 0
    let energy = 0
    for (let i = preDelaySamples; i < length; i++) {
      const progress = (i - preDelaySamples) / Math.max(1, length - preDelaySamples)
      const decay = Math.pow(1 - progress, 2.8) * Math.exp(-progress * 3.8)
      seed = (seed * 1664525 + 1013904223) >>> 0
      const white = (seed / 0xffffffff) * 2 - 1
      // Progressive lowpass damping keeps late reverb smooth and velvety.
      const dynAlpha = Math.max(0.06, alpha * (1 - progress * 0.65))
      lp += dynAlpha * (white - lp)
      const sample = lp * decay
      data[i] = sample
      energy += sample * sample
    }
    const rms = Math.sqrt(energy / Math.max(1, length)) || 1
    const norm = 0.24 / rms
    for (let i = 0; i < length; i++) data[i] = Math.max(-1, Math.min(1, data[i]! * norm))
  }
  return buffer
}

function createWarmSoftClipCurve(): Float32Array<ArrayBuffer> {
  const size = 256
  const curve = new Float32Array(new ArrayBuffer(size * 4))
  const drive = 1.35
  const norm = Math.tanh(drive)
  for (let i = 0; i < size; i++) {
    const x = (i * 2) / (size - 1) - 1
    curve[i] = Math.tanh(x * drive) / norm
  }
  return curve
}

function getAudioEngine(context: AudioContext): WebAudioEngine {
  const cached = audioEngines.get(context)
  if (cached) return cached

  const masterIn = context.createGain()
  masterIn.gain.setValueAtTime(1, context.currentTime)

  let tail: AudioNode = masterIn
  if (typeof context.createWaveShaper === 'function') {
    const shaper = context.createWaveShaper()
    shaper.curve = createWarmSoftClipCurve()
    shaper.oversample = '2x'
    tail.connect(shaper)
    tail = shaper
  }
  if (typeof context.createDynamicsCompressor === 'function') {
    const comp = context.createDynamicsCompressor()
    comp.threshold.setValueAtTime(-14, context.currentTime)
    comp.knee.setValueAtTime(18, context.currentTime)
    comp.ratio.setValueAtTime(4, context.currentTime)
    comp.attack.setValueAtTime(0.003, context.currentTime)
    comp.release.setValueAtTime(0.12, context.currentTime)
    tail.connect(comp)
    tail = comp
  }
  tail.connect(context.destination)

  const engine: WebAudioEngine = {
    masterIn,
    noiseBuffer: createNoiseBuffer(context),
    reverbs: {},
  }
  audioEngines.set(context, engine)
  return engine
}

function getReverbInput(
  context: AudioContext,
  engine: WebAudioEngine,
  tier: SkinSpaceProfile['reverbTier'],
): GainNode | null {
  const existing = engine.reverbs[tier]
  if (existing) return existing
  if (typeof context.createConvolver !== 'function') return null
  const input = context.createGain()
  input.gain.setValueAtTime(1, context.currentTime)
  const convolver = context.createConvolver()
  convolver.buffer = createStereoReverbIr(context, tier)
  input.connect(convolver)
  convolver.connect(engine.masterIn)
  engine.reverbs[tier] = input
  return input
}

/** Perceptual gain scaling calibrated for clear, comfortable studio listening. */
function masterGainForVolume(volume: number): number {
  const clamped = Math.max(
    0,
    Math.min(1, Number.isFinite(volume) ? volume : defaultStudioSkinAudioVolume),
  )
  return Math.pow(clamped, 1.65) * 0.56
}

export type PlaySkinSoundOptions = {
  pack: SkinSoundPack
  volume?: number
  /** Minimum ms between rapid click sounds (default 65ms for clicks). */
  minIntervalMs?: number
}

function clampFreq(freq: number, sampleRate: number): number {
  return Math.max(20, Math.min(sampleRate * 0.45, freq))
}

function buildCueSpatialBus(
  context: AudioContext,
  engine: WebAudioEngine,
  space: SkinSpaceProfile,
  isClick: boolean,
  startBase: number,
): GainNode {
  const cueIn = context.createGain()
  cueIn.gain.setValueAtTime(1, startBase)
  cueIn.connect(engine.masterIn)

  const spatialScale = isClick ? 0.36 : 1
  const reverbSend = space.reverbSend * spatialScale
  if (reverbSend > 0.01) {
    const reverbInput = getReverbInput(context, engine, space.reverbTier)
    if (reverbInput) {
      const sendGain = context.createGain()
      sendGain.gain.setValueAtTime(reverbSend, startBase)
      cueIn.connect(sendGain)
      sendGain.connect(reverbInput)
    }
  }

  const delaySend = space.delaySend * spatialScale
  if (delaySend > 0.01 && typeof context.createDelay === 'function') {
    const dt1 = Math.max(0.03, Math.min(0.45, space.delayTime))
    const dt2 = Math.min(0.85, dt1 * 1.48)
    const echoFilter =
      typeof context.createBiquadFilter === 'function' ? context.createBiquadFilter() : null
    if (echoFilter) {
      echoFilter.type = 'lowpass'
      echoFilter.frequency.setValueAtTime(
        clampFreq(space.delayCutoff, context.sampleRate),
        startBase,
      )
      echoFilter.Q.setValueAtTime(0.8, startBase)
      cueIn.connect(echoFilter)
    }
    const echoSrc: AudioNode = echoFilter ?? cueIn

    const taps: readonly [number, number, number][] = [
      [dt1, delaySend, -0.42],
      [dt2, delaySend * Math.max(0.1, space.delayFeedback), 0.42],
    ]
    for (const [delaySec, gainAmount, panPos] of taps) {
      const delayNode = context.createDelay(1)
      delayNode.delayTime.setValueAtTime(delaySec, startBase)
      const tapGain = context.createGain()
      tapGain.gain.setValueAtTime(gainAmount, startBase)
      echoSrc.connect(delayNode)
      delayNode.connect(tapGain)
      if (typeof context.createStereoPanner === 'function') {
        const panner = context.createStereoPanner()
        panner.pan.setValueAtTime(panPos, startBase)
        tapGain.connect(panner)
        panner.connect(engine.masterIn)
      } else {
        tapGain.connect(engine.masterIn)
      }
    }
  }

  return cueIn
}

/** Play an original synthesized sound cue via Web Audio API. Returns true if scheduled. */
export function playSkinSound(event: SkinSoundEvent, options: PlaySkinSoundOptions): boolean {
  const master = masterGainForVolume(options.volume ?? defaultStudioSkinAudioVolume)
  if (master <= 0.0005) return false

  const nowMs = Date.now()
  if (event === 'click') {
    const throttle = options.minIntervalMs ?? 65
    if (nowMs - lastClickAt < throttle) return false
    lastClickAt = nowMs
  } else if (options.minIntervalMs !== 0) {
    const cueKey = `${options.pack}:${event}`
    const dedupe = options.minIntervalMs ?? 45
    if (cueKey === lastCueKey && nowMs - lastCueAt < dedupe) return false
    lastCueKey = cueKey
    lastCueAt = nowMs
  }

  const context = getAudioContext()
  if (!context) return false

  const engine = getAudioEngine(context)
  const recipe = soundPackRecipes[options.pack][event]
  const space = soundPackSpaces[options.pack]
  const startBase = context.currentTime + 0.004
  const cueBus = buildCueSpatialBus(context, engine, space, event === 'click', startBase)

  // Subtle golden-ratio micro-detune on clicks keeps repeated UI interactions organic.
  let clickDetuneCents = 0
  if (event === 'click') {
    clickVariationStep = (clickVariationStep + 1) % 7
    const offsets = [-16, 8, -6, 18, -12, 12, 0] as const
    clickDetuneCents = offsets[clickVariationStep] ?? 0
  }

  for (const step of recipe) {
    const stepStart = startBase + step.at
    const stepEnd = stepStart + step.duration
    const attack = Math.min(step.attack ?? 0.005, step.duration * 0.45)
    const hold = Math.min(step.hold ?? 0, Math.max(0, step.duration - attack - 0.006))
    const releaseStart = stepStart + attack + hold
    const releaseDur = Math.max(0.005, stepEnd - releaseStart)
    const unisonCount = step.wave === 'noise' ? 1 : Math.max(1, Math.min(3, step.unison ?? 1))
    const spreadCents = step.spread ?? 10
    const voicePeak = Math.max(0.0002, (master * step.gain) / Math.sqrt(unisonCount))

    for (let voiceIdx = 0; voiceIdx < unisonCount; voiceIdx++) {
      const voiceOffset = unisonCount === 1 ? 0 : (voiceIdx / (unisonCount - 1)) * 2 - 1 // -1 .. +1
      const voiceDetune =
        (step.detune ?? 0) +
        voiceOffset * spreadCents +
        (step.wave === 'noise' ? 0 : clickDetuneCents)
      const voicePan = Math.max(
        -0.9,
        Math.min(0.9, (step.pan ?? 0) + (unisonCount > 1 ? voiceOffset * 0.36 : 0)),
      )

      const env = context.createGain()
      env.gain.setValueAtTime(0.0001, stepStart)
      env.gain.linearRampToValueAtTime(voicePeak, stepStart + attack)
      if (hold > 0) {
        env.gain.setValueAtTime(voicePeak, releaseStart)
      }
      if (step.curve === 'linear') {
        env.gain.linearRampToValueAtTime(0.0001, stepEnd)
      } else if (step.curve === 'punch') {
        env.gain.exponentialRampToValueAtTime(
          Math.max(0.0001, voicePeak * 0.14),
          releaseStart + releaseDur * 0.28,
        )
        env.gain.exponentialRampToValueAtTime(0.0001, stepEnd)
      } else {
        env.gain.exponentialRampToValueAtTime(0.0001, stepEnd)
      }

      let outNode: AudioNode = env
      if (Math.abs(voicePan) > 0.01 && typeof context.createStereoPanner === 'function') {
        const panner = context.createStereoPanner()
        panner.pan.setValueAtTime(voicePan, stepStart)
        env.connect(panner)
        outNode = panner
      }
      outNode.connect(cueBus)

      let voiceDest: AudioNode = env
      if (step.cutoff && typeof context.createBiquadFilter === 'function') {
        const filter = context.createBiquadFilter()
        filter.type = step.filterType ?? 'lowpass'
        const c0 = clampFreq(step.cutoff, context.sampleRate)
        filter.frequency.setValueAtTime(c0, stepStart)
        if (step.cutoffEnd && step.cutoffEnd !== step.cutoff) {
          filter.frequency.exponentialRampToValueAtTime(
            clampFreq(step.cutoffEnd, context.sampleRate),
            stepEnd,
          )
        }
        filter.Q.setValueAtTime(step.q ?? 1.0, stepStart)
        if (filter.type === 'peaking') filter.gain.setValueAtTime(6, stepStart)
        filter.connect(env)
        voiceDest = filter
      }

      if (step.wave === 'noise') {
        const src = context.createBufferSource()
        src.buffer = engine.noiseBuffer
        src.connect(voiceDest)
        src.start(stepStart)
        src.stop(stepEnd + 0.015)
        continue
      }

      const osc = context.createOscillator()
      osc.type = step.wave === 'fm' ? 'sine' : step.wave
      const f0 = clampFreq(step.freq, context.sampleRate)
      const f1 = clampFreq(step.freqEnd ?? step.freq, context.sampleRate)
      osc.frequency.setValueAtTime(f0, stepStart)
      if (f1 !== f0) {
        osc.frequency.exponentialRampToValueAtTime(f1, stepEnd)
      }
      if (voiceDetune !== 0) {
        osc.detune.setValueAtTime(voiceDetune, stepStart)
      }

      if (step.wave === 'fm') {
        const fmRatio = step.fmRatio ?? 2
        const fmIndex = step.fmIndex ?? 1
        const fmDecay = Math.max(0.5, step.fmDecay ?? 2.4)
        const modOsc = context.createOscillator()
        modOsc.type = 'sine'
        const m0 = clampFreq(f0 * fmRatio, context.sampleRate)
        const m1 = clampFreq(f1 * fmRatio, context.sampleRate)
        modOsc.frequency.setValueAtTime(m0, stepStart)
        if (m1 !== m0) modOsc.frequency.exponentialRampToValueAtTime(m1, stepEnd)
        if (voiceDetune !== 0) modOsc.detune.setValueAtTime(voiceDetune, stepStart)

        const modGain = context.createGain()
        const peakDev = Math.min(context.sampleRate * 0.22, Math.max(1, m0 * fmIndex))
        const endDev = Math.max(0.5, peakDev * 0.04)
        const modEnd = Math.min(stepEnd, stepStart + Math.max(0.015, step.duration / fmDecay))
        modGain.gain.setValueAtTime(peakDev, stepStart)
        modGain.gain.exponentialRampToValueAtTime(endDev, modEnd)

        modOsc.connect(modGain)
        modGain.connect(osc.frequency)
        modOsc.start(stepStart)
        modOsc.stop(stepEnd + 0.015)
      }

      if (step.vibratoHz && step.vibratoCents && step.duration > 0.08) {
        const lfo = context.createOscillator()
        lfo.type = 'sine'
        lfo.frequency.setValueAtTime(step.vibratoHz, stepStart)
        const lfoGain = context.createGain()
        lfoGain.gain.setValueAtTime(0.001, stepStart)
        lfoGain.gain.linearRampToValueAtTime(
          step.vibratoCents,
          stepStart + Math.min(0.08, step.duration * 0.3),
        )
        lfo.connect(lfoGain)
        lfoGain.connect(osc.detune)
        lfo.start(stepStart)
        lfo.stop(stepEnd + 0.015)
      }

      osc.connect(voiceDest)
      osc.start(stepStart)
      osc.stop(stepEnd + 0.015)
    }
  }
  return true
}

type BiquadState = {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
  z1: number
  z2: number
}

function updateBiquadCoeffs(
  state: BiquadState,
  type: SoundFilterType,
  fc: number,
  q: number,
  sampleRate: number,
): void {
  const clampedFc = Math.max(20, Math.min(sampleRate * 0.44, fc))
  const clampedQ = Math.max(0.3, Math.min(18, q))
  const w0 = (2 * Math.PI * clampedFc) / sampleRate
  const cosW = Math.cos(w0)
  const sinW = Math.sin(w0)
  const alpha = sinW / (2 * clampedQ)

  let b0 = 1
  let b1 = 0
  let b2 = 0
  let a0 = 1
  let a1 = 0
  let a2 = 0

  if (type === 'lowpass') {
    b0 = (1 - cosW) * 0.5
    b1 = 1 - cosW
    b2 = (1 - cosW) * 0.5
    a0 = 1 + alpha
    a1 = -2 * cosW
    a2 = 1 - alpha
  } else if (type === 'highpass') {
    b0 = (1 + cosW) * 0.5
    b1 = -(1 + cosW)
    b2 = (1 + cosW) * 0.5
    a0 = 1 + alpha
    a1 = -2 * cosW
    a2 = 1 - alpha
  } else if (type === 'bandpass') {
    b0 = alpha
    b1 = 0
    b2 = -alpha
    a0 = 1 + alpha
    a1 = -2 * cosW
    a2 = 1 - alpha
  } else {
    // Peaking EQ (+6 dB resonant presence boost)
    const A = 1.41421356
    b0 = 1 + alpha * A
    b1 = -2 * cosW
    b2 = 1 - alpha * A
    a0 = 1 + alpha / A
    a1 = -2 * cosW
    a2 = 1 - alpha / A
  }

  state.b0 = b0 / a0
  state.b1 = b1 / a0
  state.b2 = b2 / a0
  state.a1 = a1 / a0
  state.a2 = a2 / a0
}

function stepBiquad(state: BiquadState, x: number): number {
  const y = state.b0 * x + state.z1
  state.z1 = state.b1 * x - state.a1 * y + state.z2
  state.z2 = state.b2 * x - state.a2 * y
  return y
}

function applyAlgorithmicReverb(
  input: Float32Array,
  sampleRate: number,
  decaySeconds: number,
  dampHz: number,
): Float32Array {
  const n = input.length
  const combTimesMs = [29.7, 37.1, 41.3, 47.9] as const
  const dampAlpha = Math.min(0.95, (2 * Math.PI * dampHz) / (2 * Math.PI * dampHz + sampleRate))
  const preDelay = Math.floor(sampleRate * 0.011)
  const wet = new Float32Array(n)

  for (const ms of combTimesMs) {
    const delayLen = Math.max(8, Math.round((ms / 1000) * sampleRate))
    const feedback = Math.min(0.9, Math.pow(10, (-3 * (ms / 1000)) / Math.max(0.12, decaySeconds)))
    const buf = new Float32Array(delayLen)
    let pos = 0
    let lp = 0
    for (let i = 0; i < n; i++) {
      const delayed = buf[pos]!
      lp += dampAlpha * (delayed - lp)
      const src = i >= preDelay ? input[i - preDelay]! : 0
      buf[pos] = src + lp * feedback
      wet[i]! += delayed * 0.28
      pos = pos + 1 >= delayLen ? 0 : pos + 1
    }
  }

  // Two short Schroeder allpass diffusers smooth the early reflection comb density.
  const allpassMs = [5.1, 1.7] as const
  let current = wet
  for (const ms of allpassMs) {
    const delayLen = Math.max(4, Math.round((ms / 1000) * sampleRate))
    const buf = new Float32Array(delayLen)
    const next = new Float32Array(n)
    const g = 0.5
    let pos = 0
    for (let i = 0; i < n; i++) {
      const x = current[i]!
      const delayed = buf[pos]!
      const y = -x * g + delayed
      buf[pos] = x + delayed * g
      next[i] = y
      pos = pos + 1 >= delayLen ? 0 : pos + 1
    }
    current = next
  }

  return current
}

/**
 * Pure TypeScript 16-bit mono PCM synthesizer for a skin sound cue.
 * Renders the full FM, unison, resonant RBJ biquad sweep, multi-tap echo,
 * algorithmic Schroeder reverb, and soft-limiter mastering chain for deterministic
 * unit tests, offline media export, and native mobile WAV playback via expo-audio.
 */
export function synthesizeSkinSoundPcm(
  pack: SkinSoundPack,
  event: SkinSoundEvent,
  volume = defaultStudioSkinAudioVolume,
  sampleRate = 22050,
): Int16Array {
  const recipe = soundPackRecipes[pack][event]
  const space = soundPackSpaces[pack]
  const isClick = event === 'click'
  const dryEnd = Math.max(0.05, ...recipe.map((step) => step.at + step.duration))
  const spatialScale = isClick ? 0.36 : 1
  const reverbSend = space.reverbSend * spatialScale
  const delaySend = space.delaySend * spatialScale
  const tailSeconds = isClick
    ? 0.1
    : Math.min(
        0.92,
        (reverbSend > 0.01 ? space.reverbDecay * 0.62 : 0.05) +
          (delaySend > 0.01 ? space.delayTime * 1.9 : 0),
      )
  const totalSeconds = dryEnd + tailSeconds + 0.02
  const sampleCount = Math.ceil(totalSeconds * sampleRate)
  const master = masterGainForVolume(volume)
  if (master <= 0.0005) return new Int16Array(sampleCount)

  const dry = new Float32Array(sampleCount)

  let noiseSeed = 0x51a7c3
  const nextNoise = () => {
    noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0
    return (noiseSeed / 0xffffffff) * 2 - 1
  }

  for (const step of recipe) {
    const startIdx = Math.floor(step.at * sampleRate)
    const length = Math.max(1, Math.floor(step.duration * sampleRate))
    const attackSamples = Math.max(
      1,
      Math.floor(Math.min(step.attack ?? 0.005, step.duration * 0.45) * sampleRate),
    )
    const holdSamples = Math.min(
      Math.max(0, length - attackSamples - 1),
      Math.floor((step.hold ?? 0) * sampleRate),
    )
    const releaseSamples = Math.max(1, length - attackSamples - holdSamples)
    const unisonCount = step.wave === 'noise' ? 1 : Math.max(1, Math.min(3, step.unison ?? 1))
    const spreadCents = step.spread ?? 10
    const voiceGain = (step.gain * master) / Math.sqrt(unisonCount)
    const hasFilter = Boolean(step.cutoff)
    const filterType: SoundFilterType = step.filterType ?? 'lowpass'
    const c0 = step.cutoff ?? sampleRate * 0.4
    const c1 = step.cutoffEnd ?? c0
    const q = step.q ?? 1.0
    const fmRatio = step.fmRatio ?? 2
    const fmIndex = step.fmIndex ?? 1
    const fmDecay = Math.max(0.5, step.fmDecay ?? 2.4)
    const vibHz = step.vibratoHz ?? 0
    const vibCents = step.vibratoCents ?? 0

    for (let voiceIdx = 0; voiceIdx < unisonCount; voiceIdx++) {
      const voiceOffset = unisonCount === 1 ? 0 : (voiceIdx / (unisonCount - 1)) * 2 - 1
      const totalCents = (step.detune ?? 0) + voiceOffset * spreadCents
      const detuneRatio = Math.pow(2, totalCents / 1200)
      const f0 = step.freq * detuneRatio
      const f1 = (step.freqEnd ?? step.freq) * detuneRatio
      const logFreqRatio = f0 > 0 && f1 > 0 ? Math.log(f1 / f0) : 0
      const logCutoffRatio = c0 > 0 && c1 > 0 ? Math.log(c1 / c0) : 0

      let phase = 0
      let modPhase = 0
      let vibPhase = 0
      const biquad: BiquadState = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, z1: 0, z2: 0 }
      if (hasFilter) updateBiquadCoeffs(biquad, filterType, c0, q, sampleRate)

      for (let i = 0; i < length; i++) {
        const idx = startIdx + i
        if (idx >= sampleCount) break
        const t = i / length

        let env: number
        if (i < attackSamples) {
          env = i / attackSamples
        } else if (i < attackSamples + holdSamples) {
          env = 1
        } else {
          const rel = (i - attackSamples - holdSamples) / releaseSamples
          if (step.curve === 'linear') {
            env = 1 - rel
          } else if (step.curve === 'punch') {
            env = Math.pow(1 - rel, 3.6)
          } else {
            env = Math.pow(1 - rel, 2.3)
          }
        }

        let raw: number
        if (step.wave === 'noise') {
          raw = nextNoise()
        } else {
          let freq = logFreqRatio !== 0 ? f0 * Math.exp(logFreqRatio * t) : f0
          if (vibHz > 0 && vibCents > 0) {
            vibPhase += (2 * Math.PI * vibHz) / sampleRate
            const vibRamp = Math.min(1, t * 3.5)
            freq *= Math.pow(2, (Math.sin(vibPhase) * vibCents * vibRamp) / 1200)
          }
          phase += (2 * Math.PI * freq) / sampleRate
          if (step.wave === 'fm') {
            const modFreq = freq * fmRatio
            modPhase += (2 * Math.PI * modFreq) / sampleRate
            // Keep FM sidebands safely below Nyquist even at 22.05 kHz mobile/test rates.
            const nyquistMargin = Math.max(
              0.15,
              Math.min(1, (sampleRate * 0.34) / Math.max(1, modFreq)),
            )
            const curIndex = fmIndex * nyquistMargin * Math.exp(-t * fmDecay * 2.4)
            raw = Math.sin(phase + curIndex * Math.sin(modPhase))
          } else {
            const norm = (phase / (2 * Math.PI)) % 1
            if (step.wave === 'sine') raw = Math.sin(phase)
            else if (step.wave === 'square') raw = norm < 0.5 ? 0.8 : -0.8
            else if (step.wave === 'sawtooth') raw = 2 * norm - 1
            else raw = 4 * Math.abs(norm - 0.5) - 1
          }
        }

        if (hasFilter) {
          if (c1 !== c0 && (i & 15) === 0) {
            const fc = c0 * Math.exp(logCutoffRatio * t)
            updateBiquadCoeffs(biquad, filterType, fc, q, sampleRate)
          }
          raw = stepBiquad(biquad, raw)
        }

        dry[idx]! += raw * env * voiceGain
      }
    }
  }

  const mix = new Float32Array(dry)

  if (delaySend > 0.01) {
    const dt1 = Math.max(1, Math.round(space.delayTime * sampleRate))
    const dt2 = Math.max(1, Math.round(space.delayTime * 1.48 * sampleRate))
    const dt3 = Math.max(1, Math.round(space.delayTime * 2.12 * sampleRate))
    const fb = space.delayFeedback
    const lpAlpha = Math.min(
      1,
      (2 * Math.PI * space.delayCutoff) / (2 * Math.PI * space.delayCutoff + sampleRate),
    )
    let lp1 = 0
    let lp2 = 0
    let lp3 = 0
    for (let i = 0; i < sampleCount; i++) {
      let echo = 0
      if (i >= dt1) {
        lp1 += lpAlpha * (dry[i - dt1]! - lp1)
        echo += lp1 * delaySend
      }
      if (i >= dt2) {
        lp2 += lpAlpha * (dry[i - dt2]! - lp2)
        echo += lp2 * delaySend * fb
      }
      if (i >= dt3) {
        lp3 += lpAlpha * (dry[i - dt3]! - lp3)
        echo += lp3 * delaySend * fb * fb
      }
      mix[i]! += echo
    }
  }

  if (reverbSend > 0.01) {
    const reverbWet = applyAlgorithmicReverb(dry, sampleRate, space.reverbDecay, space.reverbDamp)
    for (let i = 0; i < sampleCount; i++) {
      mix[i]! += reverbWet[i]! * reverbSend
    }
  }

  // Gentle studio soft-limiter + smooth 10ms end fade guarantees click-free, clip-free WAVs.
  const drive = 1.2 + space.warmth * 1.4
  const norm = Math.tanh(drive)
  const fadeOutSamples = Math.min(sampleCount, Math.max(16, Math.floor(sampleRate * 0.01)))
  const pcm = new Int16Array(sampleCount)
  for (let i = 0; i < sampleCount; i++) {
    let sample = Math.tanh(mix[i]! * drive) / norm
    const remaining = sampleCount - 1 - i
    if (remaining < fadeOutSamples) {
      sample *= remaining / fadeOutSamples
    }
    const clamped = Math.max(-0.98, Math.min(0.98, sample))
    pcm[i] = Math.round(clamped * 32767)
  }
  return pcm
}

const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function encodeBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
    return btoa(binary)
  }
  let output = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!
    const b = bytes[i + 1] ?? 0
    const c = bytes[i + 2] ?? 0
    const triple = (a << 16) | (b << 8) | c
    output += base64Alphabet[(triple >> 18) & 63]
    output += base64Alphabet[(triple >> 12) & 63]
    output += i + 1 < bytes.length ? base64Alphabet[(triple >> 6) & 63] : '='
    output += i + 2 < bytes.length ? base64Alphabet[triple & 63] : '='
  }
  return output
}

const wavCache = new Map<string, string>()

/** Encode a synthesized skin sound cue as a standalone RIFF/WAVE base64 data URI. */
export function synthesizeSkinSoundWavDataUri(
  pack: SkinSoundPack,
  event: SkinSoundEvent,
  volume = defaultStudioSkinAudioVolume,
  sampleRate = 22050,
): string {
  const volumeBucket = Math.round(Math.max(0, Math.min(1, volume)) * 20)
  const key = `${pack}:${event}:${volumeBucket}:${sampleRate}`
  const cached = wavCache.get(key)
  if (cached) return cached

  const pcm = synthesizeSkinSoundPcm(pack, event, volumeBucket / 20, sampleRate)
  const dataBytes = pcm.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }

  writeString(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // Byte rate
  view.setUint16(32, 2, true) // Block align
  view.setUint16(34, 16, true) // Bits per sample
  writeString(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(44 + i * 2, pcm[i]!, true)
  }

  const uri = `data:audio/wav;base64,${encodeBase64(new Uint8Array(buffer))}`
  if (wavCache.size > 64) wavCache.clear()
  wavCache.set(key, uri)
  return uri
}
