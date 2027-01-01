import { useSyncExternalStore } from 'react'
import type { CustomStudioSkin } from '@dovo/studio-core/skins'

// Lightweight ephemeral store so Skin Studio can live-preview draft edits without mutating
// persisted preferences; clearing on cancel/unmount restores the saved skin immediately.
let previewSkinOverride: CustomStudioSkin | null = null
let previewModeOverride: 'dark' | 'light' | null = null
const previewListeners = new Set<() => void>()

function emitPreviewChange() {
  for (const listener of previewListeners) listener()
}

export function setSkinPreviewOverride(skin: CustomStudioSkin | null) {
  previewSkinOverride = skin
  emitPreviewChange()
}

export function setSkinPreviewModeOverride(mode: 'dark' | 'light' | null) {
  previewModeOverride = mode
  emitPreviewChange()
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

export function useSkinPreviewModeOverride(): 'dark' | 'light' | null {
  return useSyncExternalStore(
    (listener) => {
      previewListeners.add(listener)
      return () => {
        previewListeners.delete(listener)
      }
    },
    () => previewModeOverride,
    () => null,
  )
}
