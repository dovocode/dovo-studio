import { lazy, Suspense } from 'react'
import { useAppPreferences } from '@dovo/studio-core'

const skinKeys = ['skin'] as const
const StudioSkinOverlay = lazy(() =>
  import('./skin-overlay').then((module) => ({ default: module.StudioSkinOverlay })),
)

/** Mounts the 3,200-line character skin overlay bundle only when a non-default skin is active (#61). */
export function LazySkinOverlay() {
  const { skin } = useAppPreferences(skinKeys)
  if (!skin || skin === 'none') return null
  return (
    <Suspense fallback={null}>
      <StudioSkinOverlay />
    </Suspense>
  )
}
