import { useEffect, useRef, useState } from 'react'
import {
  decode,
  invalidateRuntimeRoute,
  MAX_SERVER_UPLOAD_BYTES,
  randomUUID,
  resolveRuntimeUploadEndpoint,
  serverFileUploadResultSchema,
  type RuntimeConnection,
  type ServerFileUploadResult,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'

export type ServerFileUploadItem = {
  id: string
  name: string
  size: number
  loaded: number
  total: number
  owner: string
}

class UploadTransportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UploadTransportError'
  }
}

async function sendFileOnce(
  url: string,
  token: string | undefined,
  file: File,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal,
): Promise<ServerFileUploadResult> {
  if (typeof XMLHttpRequest === 'undefined') {
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: file,
        signal,
      })
    } catch (cause) {
      if (signal.aborted) throw new Error('Upload cancelled.')
      throw new UploadTransportError(
        cause instanceof Error ? cause.message : 'Connection lost while uploading file.',
      )
    }
    const text = await response.text()
    if (!response.ok) throw new Error(parseUploadError(text, response.status))
    return decode(serverFileUploadResultSchema, JSON.parse(text))
  }

  return await new Promise<ServerFileUploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    signal.addEventListener('abort', abort, { once: true })
    const cleanup = () => signal.removeEventListener('abort', abort)

    xhr.open('POST', url, true)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable && event.total > 0 ? event.total : file.size
      onProgress(Math.min(event.loaded, total), total)
    }
    xhr.onabort = () => {
      cleanup()
      reject(new Error('Upload cancelled.'))
    }
    xhr.onerror = () => {
      cleanup()
      reject(new UploadTransportError('Connection lost while uploading file.'))
    }
    xhr.onload = () => {
      cleanup()
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(parseUploadError(xhr.responseText, xhr.status)))
        return
      }
      try {
        resolve(decode(serverFileUploadResultSchema, JSON.parse(xhr.responseText)))
      } catch (cause) {
        reject(cause instanceof Error ? cause : new Error('Runtime returned invalid upload data.'))
      }
    }
    xhr.send(file)
  })
}

async function streamFileToServer(
  connection: RuntimeConnection,
  taskId: string,
  file: File,
  id: string,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal,
): Promise<ServerFileUploadResult> {
  const params = new URLSearchParams({ taskId, name: file.name, id })
  const path = `/api/tasks/files/upload?${params.toString()}`
  const hasFallbackRoute = !!connection.internet || (connection.alternateAddresses?.length ?? 0) > 0
  let attemptedOrigin: string | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    const { url, token, origin } = await resolveRuntimeUploadEndpoint(connection, path, signal)
    if (signal.aborted) throw new Error('Upload cancelled.')
    try {
      return await sendFileOnce(url, token, file, onProgress, signal)
    } catch (cause) {
      if (cause instanceof UploadTransportError && !signal.aborted) {
        invalidateRuntimeRoute(connection, undefined, origin)
        if (attempt === 0 && hasFallbackRoute && origin !== attemptedOrigin) {
          attemptedOrigin = origin
          onProgress(0, file.size)
          continue
        }
      }
      throw cause
    }
  }
  throw new Error('Connection lost while uploading file.')
}

function parseUploadError(text: string, status: number) {
  try {
    const parsed: unknown = JSON.parse(text)
    if (
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof parsed.error === 'string' &&
      parsed.error
    )
      return parsed.error
  } catch {
    // Plain-text gateway or runtime error response.
  }
  return `File upload failed (${status}).`
}

export function useServerFileUploads(
  taskId: string,
  onUploaded: (result: ServerFileUploadResult) => void,
) {
  const { connection, connected, supported } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      connection: store.connection,
      connected: store.connected,
      supported: store.snapshot?.serverFileUploadsSupported === true,
    }),
  )
  const scope = JSON.stringify([
    connection?.address,
    connection?.token,
    connection?.runtimeId,
    taskId,
  ])
  const currentScope = useRef(scope)
  currentScope.current = scope
  const onUploadedRef = useRef(onUploaded)
  onUploadedRef.current = onUploaded

  const [items, setItems] = useState<ServerFileUploadItem[]>([])
  const [error, setError] = useState('')
  const controllers = useRef(new Map<string, AbortController>())

  useEffect(() => {
    currentScope.current = scope
    setError('')
    return () => {
      for (const controller of controllers.current.values()) controller.abort()
      controllers.current.clear()
      setItems((current) => current.filter((item) => item.owner !== scope))
    }
  }, [scope])

  const cancel = (id: string) => {
    const controller = controllers.current.get(id)
    if (!controller) return
    controllers.current.delete(id)
    controller.abort()
    setItems((current) => current.filter((item) => item.id !== id))
  }

  const upload = async (files: File[]) => {
    if (!files.length) return
    setError('')
    if (!connected || !connection) {
      setError('Connect a computer before uploading files.')
      return
    }
    if (!supported) {
      setError('Update this computer’s runtime to upload files to the server.')
      return
    }

    const accepted: Array<{ id: string; file: File }> = []
    const rejected: string[] = []
    for (const file of files) {
      if (file.size > MAX_SERVER_UPLOAD_BYTES) {
        rejected.push(`${file.name}: must be 1 GB or smaller.`)
        continue
      }
      accepted.push({ id: randomUUID(), file })
    }
    if (rejected.length) setError(rejected.join('\n'))
    if (!accepted.length) return

    const batchOwner = scope
    const batchControllers = new Map<string, AbortController>()
    for (const { id } of accepted) {
      const controller = new AbortController()
      controllers.current.set(id, controller)
      batchControllers.set(id, controller)
    }
    setItems((current) => [
      ...current,
      ...accepted.map(({ id, file }) => ({
        id,
        name: file.name,
        size: file.size,
        loaded: 0,
        total: file.size,
        owner: batchOwner,
      })),
    ])

    const failures: string[] = []
    for (const { id, file } of accepted) {
      const controller = batchControllers.get(id)
      if (!controller || controller.signal.aborted || currentScope.current !== batchOwner) {
        controllers.current.delete(id)
        setItems((current) => current.filter((item) => item.id !== id))
        continue
      }
      try {
        const result = await streamFileToServer(
          connection,
          taskId,
          file,
          id,
          (loaded, total) => {
            if (currentScope.current !== batchOwner) return
            setItems((current) =>
              current.map((item) => (item.id === id ? { ...item, loaded, total } : item)),
            )
          },
          controller.signal,
        )
        if (currentScope.current === batchOwner && !controller.signal.aborted)
          onUploadedRef.current(result)
      } catch (cause) {
        if (!controller.signal.aborted && currentScope.current === batchOwner) {
          const message = cause instanceof Error ? cause.message : String(cause)
          failures.push(`${file.name}: ${message}`)
        }
      } finally {
        controllers.current.delete(id)
        setItems((current) => current.filter((item) => item.id !== id))
      }
    }
    if (failures.length && currentScope.current === batchOwner) {
      setError((current) => [current, ...failures].filter(Boolean).join('\n'))
    }
  }

  const activeUploads = items.filter((item) => item.owner === scope)
  return {
    supported,
    uploads: activeUploads,
    busy: activeUploads.length > 0,
    error,
    clearError: () => setError(''),
    upload,
    cancel,
  }
}
