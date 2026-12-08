import {
  playSkinSound,
  synthesizeSkinSoundWavDataUri,
  type SkinSoundEvent,
  type SkinSoundPack,
} from '@dovo/studio-core/skin-audio'

type ExpoAudioPlayer = {
  volume?: number
  play: () => void
  remove?: () => void
}

type ExpoAudioModule = {
  createAudioPlayer?: (source: { uri: string } | string) => ExpoAudioPlayer
}

/**
 * Play a procedural skin sound cue on mobile.
 * Uses Web Audio API when running on web, and falls back to expo-audio with an
 * in-memory generated WAV data URI on native iOS/Android.
 */
export async function playMobileSkinSound(
  event: SkinSoundEvent,
  options: { pack: SkinSoundPack; volume: number },
): Promise<boolean> {
  if (options.volume <= 0) return false
  if (playSkinSound(event, { pack: options.pack, volume: options.volume, minIntervalMs: 0 })) {
    return true
  }
  try {
    const mod = (await import('expo-audio')) as unknown as ExpoAudioModule
    if (typeof mod.createAudioPlayer !== 'function') return false
    // Synthesize at full 16-bit studio level (44.1 kHz) and apply volume once on the native player
    // so mobile audio avoids double attenuation and maximizes WAV cache reuse.
    const uri = synthesizeSkinSoundWavDataUri(options.pack, event, 1, 44100)
    const player = mod.createAudioPlayer({ uri })
    const clamped = Math.max(0, Math.min(1, options.volume))
    if ('volume' in player) player.volume = Math.pow(clamped, 1.35)
    player.play()
    setTimeout(() => {
      try {
        player.remove?.()
      } catch {
        // Ignore teardown errors on already-released native players.
      }
    }, 2400)
    return true
  } catch {
    return false
  }
}
