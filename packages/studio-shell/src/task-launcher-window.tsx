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
  resolveRuntimeTarget,
  type RuntimeRegistry,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import { useAppearance } from './appearance'
import { DesktopPaletteView } from './desktop-palette-view'
import type { AiChat } from './quick-ai-session'
import { TaskLauncherForm } from './task-launcher'

function Content({ bridge }: { bridge: TaskLauncherBridge }) {
  useAppearance()
  const [target, setTarget] = useState<Awaited<ReturnType<TaskLauncherBridge['paletteTarget']>>>()
  const [fromPalette, setFromPalette] = useState(false)
  const [recent, setRecent] = useState<AiChat[]>([])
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
            setFromPalette(false)
            setRevision((n) => n + 1)
            const registry = decode(runtimeRegistrySchema, value)
            setRecent((chats) =>
              chats.filter((chat) => resolveRuntimeTarget(registry.profiles, chat.profile)),
            )
            setRegistry(registry)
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
    <main className="studio-menu-surface flex h-screen flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-border-default bg-[var(--surface-overlay-effective)] text-ink-primary shadow-[var(--skin-shadow-elevation-4)]">
      {error && (
        <p
          role="alert"
          className="border-b border-border-hairline bg-surface-l2/60 px-4 py-2.5 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      {registry ? (
        <LauncherWorkspaceProvider registry={registry}>
          <StudioConfirmationProvider>
            <StudioToastProvider>
              <TaskLauncherForm
                bridge={bridge}
                active={typeof target === 'object' && 'prompt' in target}
                prefill={typeof target === 'object' && 'prompt' in target ? target : undefined}
                back={
                  fromPalette
                    ? () => {
                        setFromPalette(false)
                        setTarget('search')
                      }
                    : undefined
                }
              />
              {target && (typeof target === 'string' || !('prompt' in target)) && (
                <DesktopPaletteView
                  key={revision}
                  bridge={bridge}
                  target={typeof target === 'string' ? target : 'ai' in target ? 'ai' : 'search'}
                  selection={typeof target === 'object' && 'ai' in target && target.selection}
                  initialWorkflow={
                    typeof target === 'object' && 'ai' in target ? target.workflow : undefined
                  }
                  initialQuestion={typeof target === 'object' && 'ai' in target ? target.ai : ''}
                  initialTemplate={
                    typeof target === 'object' && 'template' in target ? target.template : undefined
                  }
                  initialLink={
                    typeof target === 'object' && 'link' in target ? target.link : undefined
                  }
                  registry={registry}
                  recent={recent}
                  remember={(chat) =>
                    setRecent((chats) =>
                      [chat, ...chats.filter((item) => item.id !== chat.id)].slice(0, 5),
                    )
                  }
                  clear={() => setRecent([])}
                  prompt={(prompt, runtimeId, delegate) => {
                    setFromPalette(true)
                    setTarget({ prompt, runtimeId, delegate })
                  }}
                />
              )}
            </StudioToastProvider>
          </StudioConfirmationProvider>
        </LauncherWorkspaceProvider>
      ) : (
        !error && (
          <div className="flex flex-1 items-center justify-center p-6 text-xs text-ink-secondary">
            Loading computers…
          </div>
        )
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
