import { ImageViewer } from '@dovo/studio-ui/image-viewer'
import {
  createRuntimeClient,
  filePreviewSchema,
  taskFileShareSchema,
  taskImageReadSchema,
} from '@dovo/protocol'
import { useImageRead } from '../chat/use-image-read'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button } from '@dovo/studio-ui'

function selectProjectImagePreviewWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    connection: store.connection,
    connected: store.connected,
  }
}

export function ProjectImagePreview({
  taskId,
  checkoutId,
  path,
  onOpenOriginal,
  refreshRevision,
}: {
  taskId: string
  checkoutId?: string
  path: string
  onOpenOriginal: () => void
  refreshRevision: number
}) {
  const { request, connection, connected } = useSelectedWorkspace(
    selectProjectImagePreviewWorkspace,
  )
  const current = useImageRead({
    identity: JSON.stringify([
      taskId,
      checkoutId,
      path,
      connection?.runtimeId,
      connection?.address,
      connection?.token,
      refreshRevision,
    ]),
    connected,
    enabled: !!connection,
    load: async () => {
      if (!connection) throw new Error('Reconnect to preview this image.')
      if (checkoutId) {
        const preview = await request(
          '/api/tasks/files/preview',
          { id: taskId, path, checkoutId },
          filePreviewSchema,
        )
        if (!preview.after?.image)
          throw new Error(preview.after?.notice ?? 'Image preview unavailable.')
        return preview.after.image
      }
      // Use bounded thumbnails for the formats supported by the runtime image decoder.
      if (/\.(png|jpe?g|gif|webp)$/i.test(path)) {
        const { uri } = await request(
          '/api/tasks/images/read',
          { taskId, path, maxSize: 2048 },
          taskImageReadSchema,
        )
        return uri
      }
      const { url } = await request('/api/tasks/files/share', { taskId, path }, taskFileShareSchema)
      return createRuntimeClient(connection).url(`${url}?content=1`)
    },
  })
  const error = !connected ? 'Reconnect to preview this image.' : current?.error
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex min-h-10 shrink-0 items-center gap-2 border-b px-3 text-xs">
        <span className="min-w-0 flex-1 truncate" title={path}>
          {path}
        </span>
        <Button
          variant="ghost"
          size="sm"
          disabled={!connected || !!checkoutId}
          onClick={onOpenOriginal}
        >
          Open original
        </Button>
      </header>
      {error ? (
        <div role="alert" className="space-y-3 p-4 text-sm">
          <p>{error}</p>
          <Button disabled={!connected} onClick={current.retry}>
            Retry file
          </Button>
        </div>
      ) : current?.uri ? (
        <ImageViewer
          src={current.uri}
          alt={path}
          className="min-h-48 flex-1 p-2"
          onError={() =>
            current.displayFailed('Could not load this image. Retry or open the original.')
          }
        />
      ) : (
        <p role="status" className="p-4 text-xs text-muted-foreground">
          Loading image…
        </p>
      )}
    </div>
  )
}
