import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { File } from 'expo-file-system'
import { draftAttachments } from './draft-attachment-files'
import { randomUUID } from 'expo-crypto'
import { Alert } from 'react-native'
import { fetch } from 'expo/fetch'
import { runClientEffect } from '@dovo/client-runtime'
import {
  attachmentReadSchema,
  taskImageReadSchema,
  chatImageData,
  chatImageName,
  ATTACHMENT_IMAGE_MAX_SOURCE_BYTES,
  type ChatImageSource,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { sameRuntimeSlice, useSelectedRuntime } from '../../runtime/connection/selector'
import { ChatImageEditContext } from './chat-image-edit-context'
import type { AttachmentAsset } from './attachment-picker'
import { userErrorMessage } from '../../runtime/diagnostics/error-message'

const selectChatImageEditRuntime = (runtime: Runtime) => ({
  readEffect: runtime.readEffect,
  connected: runtime.connected,
  connection: runtime.connection,
})

export function ChatImageEditProvider({
  children,
  upload,
  disabled,
  busy,
  onBusy,
}: {
  children: ReactNode
  upload: (assets: AttachmentAsset[], editChatImage?: boolean) => Promise<void>
  disabled: boolean
  busy: boolean
  onBusy: (busy: boolean) => void
}) {
  const uiText = useInterfaceText()

  const { readEffect, connected, connection } = useSelectedRuntime(
    runtimeProvider,
    selectChatImageEditRuntime,
    sameRuntimeSlice,
  )
  const [working, setWorking] = useState(false)
  const locked = useRef(false)
  const current = useRef(true)
  useEffect(() => {
    current.current = true
    return () => {
      current.current = false
    }
  }, [])
  const identity = JSON.stringify([connection?.address, connection?.token])
  const route = useRef(identity)
  route.current = identity
  const editRef = useRef<(source: ChatImageSource, label: string) => Promise<void>>(async () => {})
  editRef.current = async (source: ChatImageSource, label: string) => {
    if (locked.current || busy || disabled) return
    locked.current = true
    setWorking(true)
    onBusy(true)
    let saved: ReturnType<typeof draftAttachments.open> | undefined
    try {
      if (!connected) throw new Error('Reconnect to edit and attach images.')
      let uri: string
      if ('uri' in source) uri = source.uri
      else if ('attachmentId' in source) {
        const result = await runClientEffect(
          readEffect(
            '/api/attachments/read',
            { taskId: source.taskId, id: source.attachmentId },
            attachmentReadSchema,
          ),
        )
        uri = `data:${result.attachment.mime};base64,${result.data}`
      } else
        uri = (
          await runClientEffect(readEffect('/api/tasks/images/read', source, taskImageReadSchema))
        ).uri
      let name: string
      let mime: string
      saved = draftAttachments.open(`chat-edit-${randomUUID()}`)
      const file = new File(saved.uri)
      if (uri.startsWith('data:')) {
        const data = chatImageData(uri)
        name = chatImageName(label, data.extension)
        mime = data.mime
        await file.write(data.data, { encoding: 'base64' })
      } else {
        if (!/^https?:\/\//i.test(uri)) throw new Error('This image URL cannot be edited.')
        const response = await fetch(uri, { credentials: 'omit' })
        if (!response.ok) throw new Error('Could not download this image for editing.')
        if (Number(response.headers.get('content-length')) > ATTACHMENT_IMAGE_MAX_SOURCE_BYTES)
          throw new Error('Choose an image up to 50 MB to edit.')
        const blob = await response.blob()
        if (blob.size > ATTACHMENT_IMAGE_MAX_SOURCE_BYTES)
          throw new Error('Choose an image up to 50 MB to edit.')
        mime = blob.type.split(';')[0] ?? ''
        if (!/^image\/(png|jpeg|webp|gif|heic|heif)$/.test(mime))
          throw new Error('This image format cannot be edited.')
        await file.write(new Uint8Array(await blob.arrayBuffer()))
        name = chatImageName(label, mime === 'image/jpeg' ? 'jpg' : mime.slice(6))
      }
      if (current.current && route.current === identity)
        await upload([{ uri: file.uri, name, mimeType: mime }], true)
    } catch (cause) {
      if (current.current)
        Alert.alert(uiText('Couldn’t attach image'), userErrorMessage(cause, uiText))
    } finally {
      saved?.release()
      locked.current = false
      if (current.current) {
        setWorking(false)
        onBusy(false)
      }
    }
  }
  const edit = useCallback(
    (source: ChatImageSource, label: string) => editRef.current(source, label),
    [],
  )
  const effectiveBusy = busy || working
  const contextValue = useMemo(
    () => ({ edit, busy: effectiveBusy, disabled }),
    [edit, effectiveBusy, disabled],
  )
  return <ChatImageEditContext value={contextValue}>{children}</ChatImageEditContext>
}
