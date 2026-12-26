import {
  playSkinSound,
  synthesizeSkinSoundWavDataUri,
  type SkinSoundEvent,
  type SkinSoundPack,
} from '@dovo/studio-core/skin-audio'
import { isPowerConstrained } from '../runtime/state/power'

type ExpoAudioPlayer = {
  volume?: number
  play: () => void
  remove?: () => void
  addListener?: (
    eventName: 'playbackStatusUpdate',
    listener: (status: { didJustFinish?: boolean }) => void,
  ) => { remove: () => void }
}

type ExpoAudioModule = {
  createAudioPlayer?: (source: { uri: string } | string) => ExpoAudioPlayer
}

const wavFileUriCache = new Map<string, string>()

async function cachedWavUri(pack: SkinSoundPack, event: SkinSoundEvent): Promise<string> {
  const key = `${pack}:${event}`
  const existing = wavFileUriCache.get(key)
  if (existing) return existing
  // Synthesize at full 16-bit studio level (44.1 kHz) and apply volume once on the native player
  // so mobile audio avoids double attenuation and maximizes WAV cache reuse.
  const dataUri = synthesizeSkinSoundWavDataUri(pack, event, 1, 44100)
  const base64Prefix = 'data:audio/wav;base64,'
  if (dataUri.startsWith(base64Prefix)) {
    try {
      const [{ Directory, File, Paths }, { EncodingType, makeDirectoryAsync, writeAsStringAsync }] =
        await Promise.all([import('expo-file-system'), import('expo-file-system/legacy')])
      const dir = new Directory(Paths.cache, 'skin-audio-cache')
      if (!dir.exists) await makeDirectoryAsync(dir.uri, { intermediates: true })
      const safeName = `${pack}-${event}.wav`.replace(/[^a-z0-9._-]/gi, '_')
      const file = new File(dir, safeName)
      if (!file.exists) {
        await writeAsStringAsync(file.uri, dataUri.slice(base64Prefix.length), {
          encoding: EncodingType.Base64,
        })
      }
      wavFileUriCache.set(key, file.uri)
      return file.uri
    } catch {
      // Fall back to data URI when file caching is unavailable.
    }
  }
  return dataUri
}

/**
 * Play a procedural skin sound cue on mobile.
 * Uses Web Audio API when running on web, and falls back to expo-audio with a
 * cached WAV file in the app cache directory on native iOS/Android.
 */
export async function playMobileSkinSound(
  event: SkinSoundEvent,
  options: { pack: SkinSoundPack; volume: number },
): Promise<boolean> {
  if (options.volume <= 0 || isPowerConstrained()) return false
  if (playSkinSound(event, { pack: options.pack, volume: options.volume, minIntervalMs: 0 })) {
    return true
  }
  try {
    const mod = (await import('expo-audio')) as unknown as ExpoAudioModule
    if (typeof mod.createAudioPlayer !== 'function') return false
    const uri = await cachedWavUri(options.pack, event)
    const player = mod.createAudioPlayer({ uri })
    const clamped = Math.max(0, Math.min(1, options.volume))
    if ('volume' in player) player.volume = Math.pow(clamped, 1.35)
    let released = false
    let subscription: { remove: () => void } | undefined
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined
    const cleanup = () => {
      if (released) return
      released = true
      if (fallbackTimer !== undefined) {
        clearTimeout(fallbackTimer)
        fallbackTimer = undefined
      }
      try {
        subscription?.remove()
      } catch {
        // Ignore teardown errors on already-removed listeners.
      }
      try {
        player.remove?.()
      } catch {
        // Ignore teardown errors on already-released native players.
      }
    }
    subscription = player.addListener?.('playbackStatusUpdate', (status) => {
      if (status?.didJustFinish) cleanup()
    })
    player.play()
    fallbackTimer = setTimeout(cleanup, 1500)
    return true
  } catch {
    return false
  }
}
