import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { RuntimeProfile, TerminalInfo } from '@dovo/protocol'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Input,
} from '@dovo/studio-ui'

type TerminalRenameProps = {
  owner?: { profile: RuntimeProfile; connected: boolean }
  session: TerminalInfo
  onError: (message: string) => void
  children: (open: () => void) => ReactNode
}

const selectTerminalRenameConnection = (store: WorkspaceContextValue) => store.connection
const selectTerminalRenameConnected = (store: WorkspaceContextValue) => store.connected
export function TerminalRename(props: TerminalRenameProps) {
  const connection = useSelectedWorkspace(selectTerminalRenameConnection)
  return (
    <TerminalRenameEditor
      key={JSON.stringify([props.owner?.profile.connection ?? connection, props.session.id])}
      {...props}
    />
  )
}

function TerminalRenameEditor({ owner, session, onError, children }: TerminalRenameProps) {
  const uiText = useInterfaceText()

  const workspaceRef = useWorkspaceLiveRef()
  const storeConnected = useSelectedWorkspace(selectTerminalRenameConnected)
  const connected = owner?.connected ?? storeConnected
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const save = async (next: string | null) => {
    if (pendingRef.current || !connected) return
    pendingRef.current = true
    setPending(true)
    setError('')
    onError('')
    try {
      const store = workspaceRef.current
      const profile =
        owner?.profile ??
        store.runtimes.find((entry) => entry.profile.id === store.activeRuntimeId)?.profile
      if (!profile) throw new Error('This computer is no longer saved.')
      if (owner)
        await store.readRuntime(
          owner.profile,
          '/api/terminals/update',
          { id: session.id, title: next },
          responses.terminal,
          'POST',
        )
      else
        await store.request(
          '/api/terminals/update',
          { id: session.id, title: next },
          responses.terminal,
        )
      if (!mounted.current) return
      await workspaceRef.current.refreshRuntime(profile).catch((cause: unknown) => {
        if (mounted.current)
          onError(`Terminal renamed, but its status could not refresh: ${String(cause)}`)
      })
      if (mounted.current) setOpen(false)
    } catch (cause: unknown) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      pendingRef.current = false
      if (mounted.current) setPending(false)
    }
  }
  return (
    <>
      {children(() => {
        setTitle(session.title)
        setError('')
        setOpen(true)
      })}
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Rename terminal</DialogTitle>
          <DialogDescription className="shrink-0">
            Choose a name, or let the shell and its programs update it automatically.
          </DialogDescription>
          <form
            className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden"
            onSubmit={(event) => {
              event.preventDefault()
              if (title.trim()) void save(title.trim())
            }}
          >
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain py-1">
              <Input
                aria-label="Terminal title"
                autoFocus
                maxLength={256}
                value={title}
                disabled={pending}
                onChange={(event) => setTitle(event.target.value)}
              />
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={pending || !connected}
                onClick={() => void save(null)}
              >
                Use automatic title
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                {uiText('Cancel')}
              </Button>
              <Button type="submit" disabled={pending || !connected || !title.trim()}>
                {uiText('Save')}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
