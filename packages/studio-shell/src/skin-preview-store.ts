import { useSyncExternalStore } from 'react'
import type { CustomStudioSkin } from '@dovo/studio-core/skins'

// Lightweight ephemeral store so Skin Studio can live-preview draft edits without mutating
// persisted preferences; clearing on cancel/unmount restores the saved skin immediately.
let previewSkinOverride: CustomStudioSkin | null = null
const previewListeners = new Set<() => void>()

export function setSkinPreviewOverride(skin: CustomStudioSkin | null) {
  previewSkinOverride = skin
  for (const listener of previewListeners) listener()
}

export function useSkinPreviewOverride(): CustomStudioSkin | null {
  return useSyncExternalStore(
    (listener) => {
      previewListeners.add(listener)
      return () => {
        previewListeners.delete(listener)
      }
    },
    () => previewSkinOverride,
    () => null,
  )
}
