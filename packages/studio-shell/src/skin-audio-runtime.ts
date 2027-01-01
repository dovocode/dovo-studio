import { useEffect, useRef } from 'react'
import { readAppPreferences, useAppPreferences } from '@dovo/studio-core'
import {
  playSkinSoundLazy,
  type SkinSoundEvent,
  type SkinSoundPack,
} from '@dovo/studio-core/skin-audio-defaults'

const audioPrefKeys = ['skin', 'skinAudio', 'skinAudioVolume', 'customSkins'] as const

const clickSelector = [
  '.studio-navigation-item',
  '.studio-thread-card',
  '.studio-browser-tab-select',
  '.studio-command-palette-item',
  '.studio-segmented > [role="tab"]',
  '.studio-segmented > [role="radio"]',
  '[data-skin-segmented] > button',
  '.studio-filter-chip',
].join(', ')

/** Play a skin audio cue using the active device preferences (or explicit preview overrides).
 * Loads the synthesis engine on demand only when audio is actually enabled or previewed. */
export function playActiveSkinSound(
  event: SkinSoundEvent,
  overrides?: {
    pack?: SkinSoundPack
    volume?: number
    forcePreview?: boolean
  },
): boolean {
  const prefs = readAppPreferences()
  const enabled = overrides?.forcePreview ? true : Boolean(prefs.skinAudio)
  if (!enabled) return false
  const volume = overrides?.volume ?? prefs.skinAudioVolume ?? 0.5
  if (volume <= 0) return false
  playSkinSoundLazy(event, {
    skin: prefs.skin ?? 'none',
    customSkins: prefs.customSkins ?? [],
    pack: overrides?.pack,
    volume,
  })
  return true
}

/**
 * Listens for live skin switches and subtle Studio navigation clicks while
 * Settings -> Appearance -> Skin -> Sound effects is enabled.
 */
export function useSkinAudioRuntime() {
  const {
    skin = 'none',
    skinAudio = false,
    skinAudioVolume = 0.5,
    customSkins = [],
  } = useAppPreferences(audioPrefKeys)
  const previousSkin = useRef<string | null>(null)

  useEffect(() => {
    if (previousSkin.current === null) {
      previousSkin.current = skin
      return
    }
    if (previousSkin.current === skin) return
    previousSkin.current = skin
    if (!skinAudio || skinAudioVolume <= 0) return
    playSkinSoundLazy('activate', {
      skin,
      customSkins,
      volume: skinAudioVolume,
    })
  }, [skin, skinAudio, skinAudioVolume, customSkins])

  useEffect(() => {
    if (!skinAudio || skinAudioVolume <= 0) return
    const onPointerDown = (event: MouseEvent) => {
      if (event.button !== 0) return
      const target = event.target instanceof Element ? event.target : null
      if (!target || target.closest('[data-skin-audio-preview], [data-skin-audio-audition]')) return
      if (!target.closest(clickSelector)) return
      playSkinSoundLazy('click', {
        skin,
        customSkins,
        volume: skinAudioVolume,
      })
    }
    document.addEventListener('pointerdown', onPointerDown, { passive: true })
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [skin, skinAudio, skinAudioVolume, customSkins])
}
