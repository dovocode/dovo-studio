import { ThreadSuggestions } from './thread-suggestions'
import { useMemo, useState } from 'react'
import { Share2 } from 'lucide-react'
import {
  useAccount,
  useAppPreferences,
  useStudioHost,
  sharedContentSchema,
  sharingStatusSchema,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import type { AccountStorage, SharingWriterConfig } from '@dovo/protocol'
import { SharingPanel } from './sharing-panel'

export function ThreadSharing({ taskId, title }: { taskId: string; title: string }) {
  const host = useStudioHost()
  if (!host.accountStorage || !host.openExternalLink) return null
  return (
    <SignedInThreadSharing
      taskId={taskId}
      title={title}
      storage={host.accountStorage}
      openUrl={host.openExternalLink}
    />
  )
}
function SignedInThreadSharing({
  taskId,
  title,
  storage,
  openUrl,
}: {
  taskId: string
  title: string
  storage: AccountStorage
  openUrl: (url: string) => Promise<void>
}) {
  const account = useAccount(storage, openUrl, useAppPreferences())
  const [open, setOpen] = useState(false)
  if (!account.directory || account.deletionPending) return null
  return (
    <>
      <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => setOpen(true)}>
        <Share2 className="size-3.5" />
        Share thread
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Share thread</DialogTitle>
          <DialogDescription className="shrink-0">
            Choose who can access “{title}”.
          </DialogDescription>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {open && <Content taskId={taskId} account={account} />}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
const selectSharingContent = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
  activeRuntimeId: store.activeRuntimeId,
})
const selectActiveRuntimeId = (store: WorkspaceContextValue) => store.activeRuntimeId
function Content({ taskId, account }: { taskId: string; account: ReturnType<typeof useAccount> }) {
  const { request, connected, activeRuntimeId } = useSelectedWorkspace(selectSharingContent)
  const runtime = useMemo(
    () =>
      connected
        ? {
            taskId,
            preview: () => request('/api/sharing/preview', { taskId }, sharedContentSchema),
            enable: (config: SharingWriterConfig) =>
              request('/api/sharing/enable', config, sharingStatusSchema),
            status: (id: string) =>
              request('/api/sharing/status', { taskId, id }, sharingStatusSchema),
            stop: (id: string) => request('/api/sharing/stop', { taskId, id }, sharingStatusSchema),
          }
        : undefined,
    [request, taskId, connected, activeRuntimeId],
  )
  return (
    <SharingPanel
      key={`${account.client.sessionId()}:${activeRuntimeId}:${taskId}`}
      client={account.client}
      sourceId={`${activeRuntimeId}:${taskId}`}
      kind="thread"
      runtime={runtime}
    />
  )
}

export function InlineThreadSuggestions(props: {
  taskId: string
  active: boolean
  onUseSuggestion: (text: string) => void
}) {
  const host = useStudioHost()
  if (!host.accountStorage || !host.openExternalLink) return null
  return <InlineContent {...props} storage={host.accountStorage} open={host.openExternalLink} />
}
function InlineContent({
  taskId,
  active,
  onUseSuggestion,
  storage,
  open,
}: {
  taskId: string
  active: boolean
  onUseSuggestion: (text: string) => void
  storage: AccountStorage
  open: (url: string) => Promise<void>
}) {
  const account = useAccount(storage, open, useAppPreferences())
  const activeRuntimeId = useSelectedWorkspace(selectActiveRuntimeId)
  if (!account.directory || account.deletionPending) return null
  return (
    <ThreadSuggestions
      client={account.client}
      sourceId={`${activeRuntimeId}:${taskId}`}
      active={active}
      onUseSuggestion={onUseSuggestion}
    />
  )
}
