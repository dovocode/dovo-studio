import { useEffect, useRef, useState } from 'react'
import { Keyboard } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { File, UploadTask, UploadType } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import {
  decode,
  decodeResult,
  invalidateRuntimeRoute,
  MAX_SERVER_UPLOAD_BYTES,
  resolveRuntimeUploadEndpoint,
  serverFileUploadResultSchema,
  uuidSchema,
  type ServerFileUploadResult,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import type { AttachmentAsset } from './attachment-picker'

export type MobileServerFileUploadItem = {
  id: string
  name: string
  size: number
  loaded: number
  total: number
  owner: string
}

const selectServerUploadsRuntime = (runtime: Runtime) => ({
  connected: runtime.connected,
  profile: runtime.profile,
  supported: runtime.snapshot?.serverFileUploadsSupported === true,
})

function parseUploadError(body: string, status: number) {
  try {
    const parsed: unknown = JSON.parse(body)
    if (
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof parsed.error === 'string' &&
      parsed.error
    )
      return parsed.error
  } catch {
    // Plain-text error from gateway or runtime.
  }
  return `File upload failed (${status}).`
}

function validUploadId(candidate: string | undefined) {
  return candidate && decodeResult(uuidSchema, candidate).success ? candidate : randomUUID()
}

function safeDeleteCachedFile(file: File | undefined) {
  if (!file) return
  try {
    if (file.exists) file.delete()
  } catch {
    // The OS may already have evicted a cached picker copy.
  }
}

class MobileUploadTransportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MobileUploadTransportError'
  }
}

export function useServerFileUploads(
  taskId: string,
  onUploaded: (result: ServerFileUploadResult) => void,
) {
  const { connected, profile, supported } = useSelectedRuntime(
    runtimeProvider,
    selectServerUploadsRuntime,
  )
  const scope = JSON.stringify([
    profile?.id,
    profile?.connection.address,
    profile?.connection.token,
    taskId,
  ])
  const currentScope = useRef(scope)
  currentScope.current = scope
  const onUploadedRef = useRef(onUploaded)
  onUploadedRef.current = onUploaded

  const [items, setItems] = useState<MobileServerFileUploadItem[]>([])
  const [error, setError] = useState('')
  const tasks = useRef(new Map<string, { controller: AbortController; uploadTask?: UploadTask }>())

  useEffect(() => {
    currentScope.current = scope
    setError('')
    return () => {
      for (const entry of tasks.current.values()) {
        entry.controller.abort()
        entry.uploadTask?.cancel()
        entry.uploadTask?.release()
      }
      tasks.current.clear()
      setItems((current) => current.filter((item) => item.owner !== scope))
    }
  }, [scope])

  const cancel = (id: string) => {
    const entry = tasks.current.get(id)
    if (!entry) return
    tasks.current.delete(id)
    entry.controller.abort()
    entry.uploadTask?.cancel()
    entry.uploadTask?.release()
    setItems((current) => current.filter((item) => item.id !== id))
  }

  const uploadAssets = async (
    assets: AttachmentAsset[],
    options?: { cleanupCachedFiles?: boolean },
  ) => {
    const cleanupCachedFiles = options?.cleanupCachedFiles === true
    const cleanupAssets = (list: AttachmentAsset[]) => {
      if (!cleanupCachedFiles) return
      for (const asset of list) {
        try {
          safeDeleteCachedFile(new File(asset.uri))
        } catch {
          // Ignore invalid URIs during cleanup.
        }
      }
    }
    if (!assets.length) return
    setError('')
    if (!connected || !profile) {
      cleanupAssets(assets)
      setError('Connect a computer before uploading files.')
      return
    }
    if (!supported) {
      cleanupAssets(assets)
      setError('Update this computer’s runtime to upload files to the server.')
      return
    }

    const accepted: Array<{ id: string; asset: AttachmentAsset; file: File; size: number }> = []
    const rejected: string[] = []
    for (const asset of assets) {
      let file: File | undefined
      try {
        file = new File(asset.uri)
        const size = file.size
        if (size > MAX_SERVER_UPLOAD_BYTES) {
          if (cleanupCachedFiles) safeDeleteCachedFile(file)
          rejected.push(`${asset.name}: must be 1 GB or smaller.`)
          continue
        }
        accepted.push({ id: validUploadId(asset.id), asset, file, size })
      } catch (cause) {
        if (cleanupCachedFiles) safeDeleteCachedFile(file)
        rejected.push(
          `${asset.name}: ${cause instanceof Error ? cause.message : 'Could not open file.'}`,
        )
      }
    }
    if (rejected.length) setError(rejected.join('\n'))
    if (!accepted.length) return

    const batchOwner = scope
    const batchControllers = new Map<string, AbortController>()
    for (const { id } of accepted) {
      const controller = new AbortController()
      tasks.current.set(id, { controller })
      batchControllers.set(id, controller)
    }
    setItems((current) => [
      ...current,
      ...accepted.map(({ id, asset, size }) => ({
        id,
        name: asset.name,
        size,
        loaded: 0,
        total: size,
        owner: batchOwner,
      })),
    ])

    const hasFallbackRoute =
      !!profile.connection.internet || (profile.connection.alternateAddresses?.length ?? 0) > 0
    const failures: string[] = []
    for (const { id, asset, file, size } of accepted) {
      const controller = batchControllers.get(id)
      if (!controller || controller.signal.aborted || currentScope.current !== batchOwner) {
        if (cleanupCachedFiles) safeDeleteCachedFile(file)
        tasks.current.delete(id)
        setItems((current) => current.filter((item) => item.id !== id))
        continue
      }
      let uploadTask: UploadTask | undefined
      try {
        const params = new URLSearchParams({ taskId, name: asset.name, id })
        const path = `/api/tasks/files/upload?${params.toString()}`
        let attemptedOrigin: string | undefined
        for (let attempt = 0; attempt < 2; attempt++) {
          const { url, token, origin } = await resolveRuntimeUploadEndpoint(
            profile.connection,
            path,
            controller.signal,
          )
          if (controller.signal.aborted || currentScope.current !== batchOwner) break

          uploadTask?.release()
          uploadTask = new UploadTask(file, url, {
            httpMethod: 'POST',
            uploadType: UploadType.BINARY_CONTENT,
            headers: {
              'Content-Type': 'application/octet-stream',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            onProgress: ({ bytesSent, totalBytes }) => {
              if (currentScope.current !== batchOwner) return
              const total = totalBytes > 0 ? totalBytes : size
              setItems((current) =>
                current.map((item) =>
                  item.id === id ? { ...item, loaded: Math.min(bytesSent, total), total } : item,
                ),
              )
            },
            signal: controller.signal,
          })
          const activeEntry = tasks.current.get(id)
          if (activeEntry) activeEntry.uploadTask = uploadTask

          let response: Awaited<ReturnType<UploadTask['uploadAsync']>>
          try {
            response = await uploadTask.uploadAsync()
          } catch (cause) {
            if (!controller.signal.aborted) {
              invalidateRuntimeRoute(profile.connection, undefined, origin)
              if (attempt === 0 && hasFallbackRoute && origin !== attemptedOrigin) {
                attemptedOrigin = origin
                setItems((current) =>
                  current.map((item) => (item.id === id ? { ...item, loaded: 0 } : item)),
                )
                continue
              }
            }
            throw new MobileUploadTransportError(
              cause instanceof Error ? cause.message : 'Connection lost while uploading file.',
            )
          }
          if (response.status < 200 || response.status >= 300) {
            throw new Error(parseUploadError(response.body, response.status))
          }
          const parsed = decode(serverFileUploadResultSchema, JSON.parse(response.body))
          if (currentScope.current === batchOwner && !controller.signal.aborted) {
            onUploadedRef.current(parsed)
          }
          break
        }
      } catch (cause) {
        if (!controller.signal.aborted && currentScope.current === batchOwner) {
          const message = cause instanceof Error ? cause.message : String(cause)
          failures.push(`${asset.name}: ${message}`)
        }
      } finally {
        uploadTask?.release()
        if (cleanupCachedFiles) safeDeleteCachedFile(file)
        tasks.current.delete(id)
        setItems((current) => current.filter((item) => item.id !== id))
      }
    }
    if (failures.length && currentScope.current === batchOwner) {
      setError((current) => [current, ...failures].filter(Boolean).join('\n'))
    }
  }

  const pickFiles = () => {
    if (!connected || !profile) return
    Keyboard.dismiss()
    void DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })
      .then((result) => {
        if (result.canceled || !result.assets?.length) return
        return uploadAssets(
          result.assets.map((asset) => ({
            uri: asset.uri,
            name: asset.name,
            mimeType: asset.mimeType,
          })),
          { cleanupCachedFiles: true },
        )
      })
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : 'Could not open file picker.')
      })
  }

  const activeUploads = items.filter((item) => item.owner === scope)
  return {
    supported,
    uploads: activeUploads,
    busy: activeUploads.length > 0,
    error,
    clearError: () => setError(''),
    uploadAssets,
    pickFiles,
    cancel,
  }
}
