import { useEffect, useState } from 'react'
import { ApplicationStateProvider } from '@dovo/studio-core/state'
import { LauncherWorkspaceProvider } from '@dovo/studio-core'
import {
  TooltipProvider,
  ErrorBoundary,
  StudioConfirmationProvider,
  StudioToastProvider,
} from '@dovo/studio-ui'
import {
  decode,
  runtimeRegistrySchema,
  type RuntimeRegistry,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import { useAppearance } from './appearance'
import { DesktopPaletteView } from './desktop-palette-view'
import { TaskLauncherForm } from './task-launcher'

function Content({ bridge }: { bridge: TaskLauncherBridge }) {
  useAppearance()
  const [target, setTarget] = useState<Awaited<ReturnType<TaskLauncherBridge['paletteTarget']>>>()
  const [revision, setRevision] = useState(0)
  const [registry, setRegistry] = useState<RuntimeRegistry | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let mounted = true
    let sequence = 0
    const load = () => {
      const current = ++sequence
      void Promise.all([bridge.current(), bridge.paletteTarget()])
        .then(([value, next]) => {
          if (mounted && current === sequence) {
            setTarget(next)
            setRevision((n) => n + 1)
            setRegistry(decode(runtimeRegistrySchema, value))
            setError('')
          }
        })
        .catch((cause: unknown) => {
          if (mounted) setError(String(cause))
        })
    }
    const hide = () => {
      if (document.hidden) {
        sequence++
        setTarget(undefined)
      }
    }
    document.addEventListener('visibilitychange', hide)
    const unsubscribe = bridge.subscribe(load)
    load()
    return () => {
      mounted = false
      document.removeEventListener('visibilitychange', hide)
      unsubscribe()
    }
  }, [bridge])
  return (
    <main className="h-screen rounded-xl border bg-background text-foreground">
      {error && (
        <p role="alert" className="p-6 text-sm text-destructive">
          {error}
        </p>
      )}
      {registry ? (
        <LauncherWorkspaceProvider registry={registry}>
          <StudioConfirmationProvider>
            <StudioToastProvider>
              <TaskLauncherForm
                bridge={bridge}
                active={typeof target === 'object'}
                prefill={typeof target === 'object' ? target : undefined}
              />
              {typeof target === 'string' && (
                <DesktopPaletteView
                  key={revision}
                  bridge={bridge}
                  target={target}
                  prompt={(prompt) => setTarget({ prompt })}
                />
              )}
            </StudioToastProvider>
          </StudioConfirmationProvider>
        </LauncherWorkspaceProvider>
      ) : (
        !error && <p className="p-6 text-sm text-muted-foreground">Loading computers…</p>
      )}
    </main>
  )
}
export function TaskLauncherWindow({ bridge }: { bridge: TaskLauncherBridge }) {
  return (
    <ApplicationStateProvider>
      <TooltipProvider>
        <ErrorBoundary scope="view">
          <Content bridge={bridge} />
        </ErrorBoundary>
      </TooltipProvider>
    </ApplicationStateProvider>
  )
}
