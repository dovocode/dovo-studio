import { useEffect, useRef, useState } from 'react'
import { Keyboard } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { File, UploadTask, UploadType } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import {
  decode,
  MAX_SERVER_UPLOAD_BYTES,
  resolveRuntimeUploadEndpoint,
  serverFileUploadResultSchema,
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

  const uploadAssets = async (assets: AttachmentAsset[]) => {
    if (!assets.length) return
    setError('')
    if (!connected || !profile) {
      setError('Connect a computer before uploading files.')
      return
    }
    if (!supported) {
      setError('Update this computer’s runtime to upload files to the server.')
      return
    }

    const accepted: Array<{ id: string; asset: AttachmentAsset; file: File; size: number }> = []
    const rejected: string[] = []
    for (const asset of assets) {
      try {
        const file = new File(asset.uri)
        const size = file.size
        if (size > MAX_SERVER_UPLOAD_BYTES) {
          rejected.push(`${asset.name}: must be 1 GB or smaller.`)
          continue
        }
        accepted.push({ id: asset.id ?? randomUUID(), asset, file, size })
      } catch (cause) {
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

    const failures: string[] = []
    for (const { id, asset, file, size } of accepted) {
      const controller = batchControllers.get(id)
      if (!controller || controller.signal.aborted || currentScope.current !== batchOwner) {
        tasks.current.delete(id)
        setItems((current) => current.filter((item) => item.id !== id))
        continue
      }
      let uploadTask: UploadTask | undefined
      try {
        const params = new URLSearchParams({ taskId, name: asset.name, id })
        const { url, token } = await resolveRuntimeUploadEndpoint(
          profile.connection,
          `/api/tasks/files/upload?${params.toString()}`,
          controller.signal,
        )
        if (controller.signal.aborted || currentScope.current !== batchOwner) continue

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

        const response = await uploadTask.uploadAsync()
        if (response.status < 200 || response.status >= 300) {
          throw new Error(parseUploadError(response.body, response.status))
        }
        const parsed = decode(serverFileUploadResultSchema, JSON.parse(response.body))
        if (currentScope.current === batchOwner && !controller.signal.aborted) {
          onUploadedRef.current(parsed)
        }
      } catch (cause) {
        if (!controller.signal.aborted && currentScope.current === batchOwner) {
          const message = cause instanceof Error ? cause.message : String(cause)
          failures.push(`${asset.name}: ${message}`)
        }
      } finally {
        uploadTask?.release()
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
