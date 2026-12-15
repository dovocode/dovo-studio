import { expect, it, vi } from 'vite-plus/test'
import {
  defaultStudioSkinAudio,
  defaultStudioSkinAudioVolume,
  isSkinSoundPack,
  playSkinSound,
  resolveSkinSoundPack,
  skinAudioCredits,
  skinSoundEvents,
  skinSoundPackLabel,
  skinSoundPacks,
  skinSoundRecipe,
  skinSoundSpace,
  synthesizeSkinSoundPcm,
  synthesizeSkinSoundWavDataUri,
} from './skin-audio'
import { parseCustomStudioSkin, studioSkinIds } from './skins'

it('defaults skin audio to quiet opt-in off with CC0 original synthesis attribution', () => {
  expect(defaultStudioSkinAudio).toBe(false)
  expect(defaultStudioSkinAudioVolume).toBe(0.5)
  expect(skinAudioCredits.license).toContain('CC0')
  expect(skinAudioCredits.summary).toMatch(/no copyrighted/i)
})

it('maps every built-in skin and custom skin to a valid sound pack and space profile', () => {
  for (const id of studioSkinIds) {
    const pack = resolveSkinSoundPack(id)
    expect(isSkinSoundPack(pack)).toBe(true)
    expect(skinSoundPackLabel(pack).trim()).toBeTruthy()
    const space = skinSoundSpace(pack)
    expect(space.reverbSend).toBeGreaterThanOrEqual(0)
    expect(space.reverbDecay).toBeGreaterThan(0.1)
    expect(space.warmth).toBeGreaterThanOrEqual(0)
  }
  expect(resolveSkinSoundPack('none')).toBe('default')
  expect(resolveSkinSoundPack('warcraft')).toBe('warcraft')
  expect(resolveSkinSoundPack('call-of-duty')).toBe('call-of-duty')
  expect(resolveSkinSoundPack('gta-6')).toBe('gta-6')
  expect(resolveSkinSoundPack('star-trek-tng')).toBe('star-trek-tng')

  const customWithPack = parseCustomStudioSkin({
    name: 'Cyber Retro',
    description: 'Neon skyline',
    badgeIcon: 'zap',
    typography: 'mono',
    chromeStyle: 'sharp',
    backdrop: 'scanlines',
    composerTop: 'glow-rail',
    windowBottom: 'bezel',
    particles: { kind: 'stars' },
    soundPack: 'gta-6',
    dark: {
      accent: '#ff3ea5',
      secondary: '#22d3ee',
      surfaceTint: '#1b0f2c',
      border: '#9d2d7b',
      particle: '#67e8f9',
      rim: '#fda4af',
    },
    light: {
      accent: '#db2777',
      secondary: '#0891b2',
      surfaceTint: '#fff1f2',
      border: '#f9a8d4',
      particle: '#06b6d4',
      rim: '#ffffff',
    },
  })
  expect(resolveSkinSoundPack(customWithPack.id, [customWithPack])).toBe('gta-6')
})

it('synthesizes clip-free, click-free PCM with spatial tails and valid WAV headers for every pack and cue', () => {
  const zeroCrossingRates = new Map<string, number>()

  for (const pack of skinSoundPacks) {
    for (const event of skinSoundEvents) {
      const recipe = skinSoundRecipe(pack, event)
      expect(recipe.length).toBeGreaterThan(0)
      const pcm = synthesizeSkinSoundPcm(pack, event, 0.7)
      expect(pcm.length).toBeGreaterThan(400)
      let peak = 0
      let sum = 0
      let crossings = 0
      for (let i = 0; i < pcm.length; i++) {
        const value = pcm[i]!
        peak = Math.max(peak, Math.abs(value))
        sum += value
        if (i > 0 && ((pcm[i - 1]! >= 0 && value < 0) || (pcm[i - 1]! < 0 && value >= 0))) {
          crossings++
        }
      }
      // Audible headroom without digital hard-clipping, zero severe DC offset, smooth tail fade.
      expect(peak).toBeGreaterThan(600)
      expect(peak).toBeLessThan(32400)
      expect(Math.abs(sum / pcm.length)).toBeLessThan(400)
      expect(Math.abs(pcm[pcm.length - 1]!)).toBeLessThanOrEqual(40)

      if (event === 'activate') {
        zeroCrossingRates.set(pack, (crossings / pcm.length) * 22050 * 0.5)
      }
    }
  }

  // Winter ice chimes sit brighter in frequency than Warcraft forged-steel brass horns.
  expect(zeroCrossingRates.get('winter')!).toBeGreaterThan(zeroCrossingRates.get('warcraft')!)

  // Spatial packs render an audible reverb/echo tail past the dry cue duration.
  const dryEnd = Math.max(...skinSoundRecipe('gta-6', 'activate').map((s) => s.at + s.duration))
  const gtaPcm = synthesizeSkinSoundPcm('gta-6', 'activate', 0.75, 22050)
  const tailStart = Math.floor((dryEnd + 0.05) * 22050)
  let tailPeak = 0
  for (let i = tailStart; i < gtaPcm.length; i++) {
    tailPeak = Math.max(tailPeak, Math.abs(gtaPcm[i]!))
  }
  expect(tailPeak).toBeGreaterThan(80)

  // Volume 0 yields complete silence.
  const muted = synthesizeSkinSoundPcm('star-trek-tng', 'activate', 0)
  expect(muted.every((sample) => sample === 0)).toBe(true)

  // WAV output starts with a valid RIFF/WAVE header at both 22.05 kHz and 44.1 kHz (mobile).
  const wavUri = synthesizeSkinSoundWavDataUri('warcraft', 'done', 0.6)
  expect(wavUri.startsWith('data:audio/wav;base64,')).toBe(true)
  const raw = Buffer.from(wavUri.slice('data:audio/wav;base64,'.length), 'base64')
  expect(raw.subarray(0, 4).toString('ascii')).toBe('RIFF')
  expect(raw.subarray(8, 12).toString('ascii')).toBe('WAVE')
  expect(raw.readUInt32LE(24)).toBe(22050)
  expect(raw.length).toBeGreaterThan(1000)

  const hiResWav = synthesizeSkinSoundWavDataUri('gta-6', 'activate', 1, 44100)
  const hiResRaw = Buffer.from(hiResWav.slice('data:audio/wav;base64,'.length), 'base64')
  expect(hiResRaw.readUInt32LE(24)).toBe(44100)
})

it('schedules Web Audio synthesis cleanly and deduplicates back-to-back non-preview cues', () => {
  const param = () => ({
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  })
  const node = () => ({
    connect: () => undefined,
    disconnect: () => undefined,
    gain: param(),
    frequency: param(),
    detune: param(),
    Q: param(),
    pan: param(),
    delayTime: param(),
    threshold: param(),
    knee: param(),
    ratio: param(),
    attack: param(),
    release: param(),
    start: () => undefined,
    stop: () => undefined,
    type: 'sine',
    curve: null as Float32Array | null,
    oversample: 'none',
    buffer: null as unknown,
  })
  let oscCount = 0
  class FakeAudioContext {
    sampleRate = 48000
    currentTime = 1
    state = 'running'
    destination = node()
    resume = async () => undefined
    createGain = () => node()
    createOscillator = () => {
      oscCount++
      return node()
    }
    createBiquadFilter = () => node()
    createStereoPanner = () => node()
    createWaveShaper = () => node()
    createDynamicsCompressor = () => node()
    createConvolver = () => node()
    createDelay = () => node()
    createBufferSource = () => node()
    createBuffer = (channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return {
        sampleRate,
        length,
        getChannelData: (ch: number) => data[ch]!,
      }
    }
  }

  const prev = (globalThis as { AudioContext?: unknown }).AudioContext
  ;(globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-15T12:00:00.000Z'))
  try {
    expect(playSkinSound('activate', { pack: 'warcraft', volume: 0.7 })).toBe(true)
    expect(oscCount).toBeGreaterThan(5)
    // Back-to-back identical non-preview cue within 45ms is deduplicated.
    expect(playSkinSound('activate', { pack: 'warcraft', volume: 0.7 })).toBe(false)
    // Explicit preview overrides (minIntervalMs: 0) always fire immediately.
    expect(playSkinSound('activate', { pack: 'warcraft', volume: 0.7, minIntervalMs: 0 })).toBe(
      true,
    )
    // Muted volume schedules nothing.
    expect(playSkinSound('done', { pack: 'gta-6', volume: 0, minIntervalMs: 0 })).toBe(false)
  } finally {
    vi.useRealTimers()
    if (prev === undefined) delete (globalThis as { AudioContext?: unknown }).AudioContext
    else (globalThis as { AudioContext?: unknown }).AudioContext = prev
  }
})
