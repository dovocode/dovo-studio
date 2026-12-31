import type { ComponentType } from 'react'

export interface DesktopUnlockProps {
  id: string
  onClose: () => void
  unlockUrl: (id: string) => Promise<string>
  username?: string
}

type DesktopUnlockLoader = () => Promise<ComponentType<DesktopUnlockProps>>

let registeredLoader: DesktopUnlockLoader | null = null

export function registerDesktopUnlockLoader(loader: DesktopUnlockLoader): void {
  registeredLoader = loader
}

export function getDesktopUnlockLoader(): DesktopUnlockLoader | null {
  return registeredLoader
}
