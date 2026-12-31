import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ImageViewer } from '@dovo/studio-ui/image-viewer'
import { useState } from 'react'
import { useImageRead } from '../use-image-read'
import { ChatImageFrame, EditChatImage } from '../composer/chat-image-edit-context'
import { useWorkspaceSelector, sameWorkspaceFields } from '@dovo/studio-core'
import { selectConversationConnection } from './workspace-selection'
import {
  taskImageReadSchema,
  toolImageReferences,
  toolImages,
  toolPresentation,
  type ToolImageReference,
} from '@dovo/protocol'
import { Button, Dialog, DialogContent, DialogTitle } from '@dovo/studio-ui'

function ResultImage({
  taskId,
  label,
  reference,
  uri,
}: {
  taskId: string
  label: string
  reference?: ToolImageReference
  uri?: string
}) {
  const uiText = useInterfaceText()

  const { request, connected, connection } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const [open, setOpen] = useState(false)
  const identity = JSON.stringify([
    taskId,
    reference?.eventId,
    reference?.index,
    connection?.runtimeId,
    connection?.address,
    connection?.token,
  ])
  const load = async (maxSize: number) =>
    (
      await request(
        '/api/tasks/images/read',
        { taskId, eventId: reference?.eventId, index: reference?.index, maxSize },
        taskImageReadSchema,
      )
    ).uri
  const enabled = !uri && !!reference?.eventId
  const preview = useImageRead({ identity, connected, enabled, load: () => load(1024) })
  const expanded = useImageRead({
    identity,
    connected,
    enabled: enabled && open,
    load: () => load(2048),
  })
  const current = preview
  const image = uri || expanded.uri || preview.uri
  const content =
    !uri && !connected ? (
      <p>Reconnect to load {label}.</p>
    ) : current?.error ? (
      <div role="alert">
        {current.error}{' '}
        <Button size="sm" onClick={current.retry}>
          {uiText('Retry')} {label}
        </Button>
      </div>
    ) : image ? (
      <img src={image} alt={label} className="max-h-96 max-w-full object-contain" />
    ) : (
      <p role="status">
        {uiText('Loading')} {label}…
      </p>
    )
  return (
    <div className="my-2 min-w-0">
      {image ? (
        <ChatImageFrame
          source={
            reference
              ? { taskId, eventId: reference.eventId, index: reference.index }
              : { uri: image }
          }
          label={label}
        >
          <button
            type="button"
            disabled={!uri && !connected}
            aria-label={`Preview ${label}`}
            onClick={() => setOpen(true)}
          >
            {content}
          </button>
        </ChatImageFrame>
      ) : (
        content
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[90dvh] max-w-5xl flex-col overflow-hidden">
          <DialogTitle className="shrink-0">{label}</DialogTitle>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
            {expanded.error && (
              <div role="alert">
                {expanded.error}{' '}
                <Button size="sm" onClick={expanded.retry}>
                  {uiText('Retry')} {label}
                </Button>
              </div>
            )}
            {image ? (
              <ImageViewer src={image} alt={label} className="h-[55dvh] min-h-48" />
            ) : (
              content
            )}
          </div>
          {image && (
            <div className="shrink-0">
              <EditChatImage
                source={
                  reference
                    ? { taskId, eventId: reference.eventId, index: reference.index }
                    : { uri: image }
                }
                label={label}
                onEdit={() => setOpen(false)}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function ToolResultImages({
  tools,
}: {
  tools: readonly {
    id: string
    scope: string
    payload: string
    summary: string
    inputPayload?: string
  }[]
}) {
  return tools.map((tool) => {
    const references = toolImageReferences(tool.payload, tool.id)
    const images = references.length ? [] : toolImages(tool.payload)
    const label = toolPresentation(tool.payload, tool.summary, tool.inputPayload).title
    return (
      <div key={tool.id}>
        {references.map((reference, index) => (
          <ResultImage
            key={`${reference.eventId}:${reference.index}`}
            taskId={tool.scope}
            reference={reference}
            label={`${label} image ${index + 1}`}
          />
        ))}
        {images.map((image, index) => (
          <ResultImage
            key={index}
            taskId={tool.scope}
            uri={image.uri}
            label={`${label} image ${index + 1}`}
          />
        ))}
      </div>
    )
  })
}
