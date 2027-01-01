import { useEffect } from 'react'
import { useStudioHost } from '@dovo/studio-core'
import { dispatchStudioShortcut } from '../electron/studio-shortcuts'
import { useGlobalShortcuts } from './desktop-settings'
import { ShadowPairPanel } from './shadow-pair-panel'

export function DesktopActions({
  report,
  closePalette,
}: {
  report: () => void
  closePalette: () => void
}) {
  const { navigate } = useStudioHost()
  const enabled = useGlobalShortcuts()
  useEffect(
    () =>
      window.dovo.onStudioShortcut((action) => {
        closePalette()
        dispatchStudioShortcut(action, report, navigate)
      }),
    [closePalette, navigate, report],
  )
  useEffect(
    () =>
      window.dovo.onTrayAction?.((action) => {
        if (action === 'new-thread') {
          closePalette()
          navigate({ viewId: 'tasks' })
          window.dispatchEvent(new CustomEvent('dovo:focus-composer'))
        }
      }),
    [closePalette, navigate],
  )
  useEffect(() => {
    void window.dovo
      .configureStudioShortcuts(enabled)
      .then((unavailable) => {
        if (unavailable.length) console.warn('Global shortcut unavailable', unavailable)
      })
      .catch(console.error)
    return () => {
      void window.dovo.configureStudioShortcuts(false).catch(console.error)
    }
  }, [enabled])
  return <ShadowPairPanel />
}
