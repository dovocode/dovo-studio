import { runClientEffect } from '@dovo/client-runtime'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useImageEditor } from './image-editor'
import { Effect, Schema } from 'effect'
import { useEffect, useRef, useState } from 'react'
import { clipboardImageData } from './clipboard-image'
import { nativeEffect, mobileWorkflow } from '../../runtime/state/native-effect'
import { Alert, Keyboard, Linking, Platform } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import * as Clipboard from 'expo-clipboard'
import { optimizeAttachmentImage } from './optimize-attachment-image'
import * as DocumentPicker from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import {
  attachmentReadSchema,
  attachmentPreparedSchema,
  attachmentCommitResultSchema,
  mutableStruct,
  isImageAttachment,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  type Attachment,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/provider'
import { useRuntimeLiveRef, useSelectedRuntime } from '../../runtime/connection/selector'
import { useAction } from '../../ui/controls/use-action'
import { copiedMessageImages } from '../../ui/content/copied-message-images'

export type AttachmentAsset = {
  id?: string
  uri: string
  name: string
  mimeType?: string | null
  prepared?: boolean
}

const selectAttachmentPickerRuntime = (runtime: Runtime) => ({
  connected: runtime.connected,
  callEffect: runtime.callEffect,
  profile: runtime.profile,
  attachmentPreparationSupported: runtime.snapshot?.attachmentPreparationSupported === true,
  requestAttachmentEffect: runtime.requestAttachmentEffect,
  reviewAttachments: runtime.reviewAttachments,
  readRuntimeEffect: runtime.readRuntimeEffect,
  localAttachmentDraft: runtime.localAttachmentDraft,
  refreshRuntimeEffect: runtime.refreshRuntimeEffect,
  finishAttachmentEffect: runtime.finishAttachmentEffect,
})

// This controller belongs to the conversation, not a button that moves when the keyboard closes.
export function useAttachmentPicker(
  taskId: string,
  editing?: {
    messageId: string
    files: Attachment[]
    uploaded: (file: Attachment, replaceId?: string) => boolean
  },
  detached?: {
    key: string
    files: Attachment[]
    count?: number
    uploaded: (file: Attachment) => boolean
  },
  serverUpload?: {
    supported: boolean
    upload: (assets: AttachmentAsset[]) => Promise<void>
  },
) {
  const uiText = useInterfaceText()
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const {
    connected,
    callEffect,
    profile,
    attachmentPreparationSupported,
    requestAttachmentEffect,
    reviewAttachments,
    readRuntimeEffect,
    localAttachmentDraft,
    refreshRuntimeEffect,
    finishAttachmentEffect,
  } = useSelectedRuntime(runtimeProvider, selectAttachmentPickerRuntime)
  const { busy, error, act, run } = useAction()
  const imageEditor = useImageEditor()
  const uploading = useRef(false)
  const activeUpload = useRef<{
    scope: string
    pending: boolean
    done: Promise<string | undefined>
  } | null>(null)
  const [pendingUploads, setPendingUploads] = useState<{
    scope: string
    files: Attachment[]
  } | null>(null)
  const failedUploads = useRef(new Map<string, AttachmentAsset & { replaceId?: string }>())
  const [, setFailureVersion] = useState(0)
  const [pasting, setPasting] = useState(false)
  const scopeKey = JSON.stringify([
    taskId,
    profile?.id,
    profile?.connection.address,
    profile?.connection.token,
    editing?.messageId,
    detached?.key,
  ])
  const ownership = useRef({ key: scopeKey, generation: 0, mounted: true })
  if (ownership.current.key !== scopeKey) {
    ownership.current.key = scopeKey
    ownership.current.generation++
  }
  useEffect(() => {
    ownership.current.mounted = true
    return () => {
      ownership.current.mounted = false
    }
  }, [])
  useEffect(
    () => () => {
      if (profile) reviewAttachments(profile)
    },
    [profile, reviewAttachments],
  )
  useEffect(() => {
    const retained = failedUploads.current
    return () => {
      for (const asset of retained.values()) {
        const file = new File(asset.uri)
        if (file.exists) file.delete()
      }
      retained.clear()
    }
  }, [scopeKey])
  const clearFailedUpload = (id: string) => {
    const asset = failedUploads.current.get(id)
    if (!asset) return
    const file = new File(asset.uri)
    if (file.exists) file.delete()
    failedUploads.current.delete(id)
    setFailureVersion((value) => value + 1)
  }
  const prepare = async (asset: AttachmentAsset, replacing: boolean, editChatImage: boolean) => {
    const temporary = new Set<string>()
    let prepared: AttachmentAsset | null = null
    try {
      const optimized = await optimizeAttachmentImage(asset)
      if (optimized.uri !== asset.uri) temporary.add(optimized.uri)
      const edited = await imageEditor.edit(optimized, editChatImage)
      if (!edited || (replacing && edited === optimized)) return null
      if (edited.uri !== optimized.uri) temporary.add(edited.uri)
      prepared = edited === optimized ? optimized : await optimizeAttachmentImage(edited)
      return prepared
    } finally {
      for (const uri of temporary) if (uri !== prepared?.uri) new File(uri).delete()
    }
  }
  const readDraftGuard = () =>
    readRuntimeEffect(
      profile!,
      '/api/attachments/draft-guard',
      { taskId },
      mutableStruct({ guard: Schema.String }),
    )
  // Saved drafts need their server guard before the editor or clipboard yields.
  // A local draft can wait until we have a file to attach.
  const captureDestination = () =>
    mobileWorkflow(function* () {
      if (editing || detached) return undefined
      const local = localAttachmentDraft?.(taskId)
      if (local) return { local }
      return { guard: (yield* readDraftGuard()).guard }
    })
  const uploadAssets = (
    assets: AttachmentAsset[],
    replaceId?: string,
    editChatImage = false,
    signal?: AbortSignal,
    destination?: { local?: Task; guard?: string },
    initialGeneration?: number,
    requireCommitted = false,
  ) => {
    let operation: NonNullable<typeof activeUpload.current> | undefined
    let complete: (failure?: string) => void = () => {}
    let failure: string | undefined
    const temporaryFiles: File[] = []
    return mobileWorkflow(function* () {
      if (!profile) throw new Error('Connect a computer first.')
      const generation = initialGeneration ?? ownership.current.generation
      const owns = () =>
        ownership.current.mounted &&
        ownership.current.key === scopeKey &&
        ownership.current.generation === generation &&
        !signal?.aborted
      if (!owns()) throw new Error('Attachment cancelled because the conversation changed.')
      const saved =
        runtimeRef.current.snapshot?.workspace.tasks.find((task) => task.id === taskId)
          ?.draftAttachments ?? []
      const count = detached
        ? (detached.count ?? detached.files.length)
        : editing
          ? editing.files.length
          : saved.length
      const unconfirmed: AttachmentAsset[] = []
      for (const asset of assets) {
        const id = asset.id
        if (!id || !saved.some((file) => file.id === id)) {
          unconfirmed.push(asset)
          continue
        }
        // A committed upload can appear in the snapshot after its response was lost.
        yield* finishAttachmentEffect(profile, id).pipe(
          Effect.catch(() => Effect.sync(() => reviewAttachments(profile))),
        )
        clearFailedUpload(id)
      }
      const captured = destination ?? (unconfirmed.length ? yield* captureDestination() : undefined)
      let guard = captured?.guard
      const batch: { file: File; attachment: Attachment }[] = []
      const oversized: AttachmentAsset[] = []
      const oversizedTemporaryFiles: File[] = []
      const rejected: string[] = []
      for (const asset of unconfirmed) {
        if (
          !replaceId &&
          !editing &&
          !detached &&
          !asset.mimeType?.startsWith('image/') &&
          serverUpload?.supported
        ) {
          const rawSize = yield* nativeEffect(() => new File(asset.uri).size).pipe(
            Effect.catch(() => Effect.succeed(0)),
          )
          if (rawSize > MAX_ATTACHMENT_BYTES) {
            oversized.push(asset)
            continue
          }
        }
        if (count - (replaceId ? 1 : 0) + batch.length >= MAX_ATTACHMENTS) {
          rejected.push(`${asset.name}: attach up to 5 files per message.`)
          continue
        }
        yield* mobileWorkflow(function* () {
          const prepared = asset.prepared
            ? asset
            : yield* nativeEffect(() => prepare(asset, !!replaceId, editChatImage))
          if (!prepared) return
          const file = new File(prepared.uri)
          const isTemporary = prepared.uri !== asset.uri
          const size = file.size
          if (size > MAX_ATTACHMENT_BYTES) {
            if (!replaceId && !editing && !detached && serverUpload?.supported) {
              oversized.push(prepared)
              if (isTemporary) oversizedTemporaryFiles.push(file)
              return
            }
            if (isTemporary) temporaryFiles.push(file)
            throw new Error(
              `${prepared.name} is larger than 5 MB${serverUpload && !replaceId && !editing && !detached ? '. Update this computer’s runtime to upload larger files to the server.' : ''}`,
            )
          }
          if (isTemporary) temporaryFiles.push(file)
          const id = asset.id ?? randomUUID()
          batch.push({
            file,
            attachment: {
              id,
              name: prepared.name,
              size,
              mime: prepared.mimeType ?? 'application/octet-stream',
            },
          })
        }).pipe(
          Effect.catch((cause) =>
            Effect.sync(() => {
              rejected.push(`${asset.name}: ${cause.message}`)
            }),
          ),
        )
      }
      if (oversized.length && serverUpload?.supported) {
        const tempForUpload = oversizedTemporaryFiles.splice(0)
        void Promise.resolve(serverUpload.upload(oversized)).finally(() => {
          for (const file of tempForUpload) {
            try {
              if (file.exists) file.delete()
            } catch {
              // The OS may already have evicted a temporary cache file.
            }
          }
        })
      }
      if (!owns()) throw new Error('Attachment cancelled because the conversation changed.')
      if (captured?.local && batch.length) {
        if (localAttachmentDraft?.(taskId) !== captured.local)
          throw new Error('The draft changed. Choose the attachment again.')
        guard = (yield* readDraftGuard()).guard
      }
      if (!editing && !detached && !replaceId && batch.length) {
        const done = new Promise<string | undefined>((resolve) => {
          complete = resolve
        })
        operation = { scope: scopeKey, pending: true, done }
        activeUpload.current = operation
        setPendingUploads({ scope: scopeKey, files: batch.map((item) => item.attachment) })
      }
      let held = 0
      let stopped = false
      for (const item of batch) {
        yield* mobileWorkflow(function* () {
          if (stopped)
            throw new Error('not uploaded because the previous attachment did not complete.')
          if (!owns()) throw new Error('Attachment cancelled because the conversation changed.')
          stopped = true
          if (item.file.size > MAX_ATTACHMENT_BYTES)
            throw new Error('The attachment is now larger than 5 MB.')
          const data = yield* nativeEffect(() => item.file.base64())
          if (!owns()) throw new Error('Attachment cancelled because the conversation changed.')
          const result = yield* requestAttachmentEffect(
            profile,
            {
              taskId,
              queuedMessageId: editing?.messageId,
              detached: !editing,
              id: item.attachment.id,
              name: item.attachment.name,
              data,
              ...(replaceId ? { replaceId } : {}),
            },
            !!replaceId,
          )
          if (!owns()) {
            held++
            reviewAttachments(profile)
          } else if (detached) {
            if (!detached.uploaded(result.attachment)) {
              held++
              reviewAttachments(profile)
            } else stopped = false
          } else if (editing) {
            if (!editing.uploaded(result.attachment, replaceId)) {
              held++
              reviewAttachments(profile)
            } else stopped = false
          } else {
            const committed = yield* Effect.result(
              readRuntimeEffect(
                profile,
                '/api/attachments/commit-upload',
                { id: result.attachment.id, guard },
                attachmentCommitResultSchema,
              ),
            )
            if (committed._tag === 'Failure') {
              held++
              reviewAttachments(profile)
              return yield* Effect.fail(committed.failure)
            }
            guard = committed.success.nextGuard
            stopped = false
            yield* refreshRuntimeEffect(profile)
            yield* finishAttachmentEffect(profile, result.attachment.id).pipe(
              Effect.catch(() => Effect.sync(() => reviewAttachments(profile))),
            )
          }
          clearFailedUpload(item.attachment.id)
        }).pipe(
          Effect.catch((cause) =>
            nativeEffect(async () => {
              rejected.push(`${item.attachment.name}: ${cause.message}`)
              if (owns() && !editing && !detached) {
                const previous = failedUploads.current.get(item.attachment.id)
                const file = previous
                  ? new File(previous.uri)
                  : new File(Paths.cache, `pending-attachment-${item.attachment.id}`)
                if (!previous && file.uri !== item.file.uri) {
                  if (file.exists) file.delete()
                  await item.file.copy(file)
                }
                failedUploads.current.set(item.attachment.id, {
                  uri: file.uri,
                  name: item.attachment.name,
                  mimeType: item.attachment.mime,
                  id: item.attachment.id,
                  prepared: true,
                  replaceId,
                })
                setFailureVersion((value) => value + 1)
              }
            }),
          ),
        )
      }
      if (held) {
        Alert.alert(
          uiText('Attachments saved for review'),
          uiText('Open connection status to attach them to the current draft of this task.'),
        )
        if (requireCommitted || operation)
          rejected.push(
            'Files need review before sending. Restore them in connection status, then try again.',
          )
      }
      if (rejected.length) throw new Error(rejected.join('\n'))
    }).pipe(
      Effect.tapError((cause) =>
        Effect.sync(() => {
          failure = cause.message
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          for (const file of temporaryFiles) {
            try {
              if (file.exists) file.delete()
            } catch {
              // The OS may already have evicted a temporary cache file.
            }
          }
          if (operation) {
            operation.pending = false
            complete(failure)
          }
          setPendingUploads((current) => (current?.scope === scopeKey ? null : current))
        }),
      ),
    )
  }
  const cleanupRejectedTemporaryAssets = (assets: AttachmentAsset[]) => {
    for (const asset of assets) {
      if (typeof asset.uri !== 'string' || !asset.uri.startsWith('file://')) continue
      if (!/\/(?:tmp|cache)\/.*\/?dovo-[^/]+$/i.test(asset.uri) && !asset.uri.includes('/dovo-'))
        continue
      try {
        const file = new File(asset.uri)
        if (file.exists) file.delete()
      } catch {
        // Ignore already-evicted temporary files.
      }
    }
  }
  const upload = (assets: AttachmentAsset[], editChatImage = false, replaceId?: string) => {
    if (!connected) {
      cleanupRejectedTemporaryAssets(assets)
      return Promise.reject(new Error('Reconnect to attach files.'))
    }
    if (busy || uploading.current) {
      cleanupRejectedTemporaryAssets(assets)
      return Promise.reject(new Error('Wait for the current attachment operation to finish.'))
    }
    uploading.current = true
    return run(() => uploadAssets(assets, replaceId, editChatImage)).finally(() => {
      uploading.current = false
    })
  }
  const uploadContext = async (
    assets: AttachmentAsset[],
    signal: AbortSignal,
    requireCommitted = false,
  ) => {
    if (signal.aborted || !ownership.current.mounted || ownership.current.key !== scopeKey)
      throw new Error('Attachment cancelled because the conversation changed.')
    if (!connected) throw new Error('Reconnect to attach files.')
    if (busy || uploading.current)
      throw new Error('Wait for the current attachment operation to finish.')
    uploading.current = true
    let failure: Error | undefined
    try {
      await run(() =>
        uploadAssets(assets, undefined, false, signal, undefined, undefined, requireCommitted).pipe(
          Effect.tapError((cause) =>
            Effect.sync(() => {
              failure = cause
            }),
          ),
        ),
      )
      if (failure) throw failure
    } finally {
      uploading.current = false
    }
  }
  const edit = (id: string) => {
    if (!connected || busy || uploading.current) return Promise.resolve()
    uploading.current = true
    return run(() =>
      mobileWorkflow(function* () {
        const generation = ownership.current.generation
        const destination = yield* captureDestination()
        const previous = yield* callEffect(
          '/api/attachments/read',
          { taskId, id },
          attachmentReadSchema,
        )
        const file = new File(Paths.cache, `image-edit-${randomUUID()}`)
        yield* mobileWorkflow(function* () {
          yield* nativeEffect(() => file.write(previous.data, { encoding: 'base64' }))
          yield* uploadAssets(
            [{ uri: file.uri, name: previous.attachment.name, mimeType: previous.attachment.mime }],
            id,
            false,
            undefined,
            destination,
            generation,
          )
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (file.exists) file.delete()
            }),
          ),
        )
      }),
    ).finally(() => {
      uploading.current = false
    })
  }
  const select = (source: 'photos' | 'files' | 'camera') => {
    if (!connected || busy || uploading.current) return
    act(() =>
      mobileWorkflow(function* () {
        Keyboard.dismiss()
        const generation = ownership.current.generation
        const destination = yield* captureDestination()
        const result = yield* nativeEffect(async () => {
          if (source === 'files')
            return DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })
          if (source === 'camera') {
            const permission = await ImagePicker.requestCameraPermissionsAsync()
            if (!permission.granted) {
              Alert.alert(
                uiText('Camera access needed'),
                uiText('Allow camera access in Settings to take a photo or record video.'),
                [
                  { text: uiText('Cancel'), style: 'cancel' },
                  { text: uiText('Open Settings'), onPress: () => void Linking.openSettings() },
                ],
              )
              return { canceled: true, assets: [] }
            }
          }
          const photos =
            source === 'camera'
              ? await ImagePicker.launchCameraAsync({
                  mediaTypes: ['images', 'videos'],
                  quality: 1,
                })
              : await ImagePicker.launchImageLibraryAsync({
                  mediaTypes: ['images', 'videos'],
                  allowsMultipleSelection: true,
                  quality: 1,
                })
          return {
            canceled: photos.canceled,
            assets:
              photos.assets?.map((asset) => ({
                uri: asset.uri,
                mimeType: asset.mimeType,
                name:
                  asset.fileName ??
                  asset.uri.split('/').pop() ??
                  (asset.type === 'video' ? 'video.mp4' : 'photo.jpg'),
              })) ?? [],
          }
        })
        if (!result.canceled)
          yield* uploadAssets(result.assets, undefined, false, undefined, destination, generation)
      }),
    )
  }
  const pick = () => {
    if (!connected || busy) return
    Keyboard.dismiss()
    const choices = [
      { text: uiText('Camera'), onPress: () => select('camera') },
      { text: uiText('Photos'), onPress: () => select('photos') },
      { text: uiText('Files'), onPress: () => select('files') },
    ]
    Alert.alert(
      uiText('Add attachment'),
      uiText('Take a photo, hold shutter for video, or choose an attachment'),
      Platform.OS === 'android'
        ? choices
        : [...choices, { text: uiText('Cancel'), style: 'cancel' }],
      { cancelable: true },
    )
  }
  const pasteImage = () => {
    if (!connected || busy || uploading.current || !profile) return
    uploading.current = true
    setPasting(true)
    const generation = ownership.current.generation
    void run(() =>
      mobileWorkflow(function* () {
        const destination = yield* captureDestination()
        const image = yield* nativeEffect(() => Clipboard.getImageAsync({ format: 'png' }))
        if (!image) throw new Error('No image found on the clipboard.')
        if (!ownership.current.mounted || ownership.current.generation !== generation)
          throw new Error('The conversation changed before the image was pasted.')
        const data = clipboardImageData(image.data)
        const file = new File(Paths.cache, `clipboard-${randomUUID()}.png`)
        try {
          yield* nativeEffect(() => file.write(data, { encoding: 'base64' }))
          yield* uploadAssets(
            [{ uri: file.uri, name: 'clipboard.png', mimeType: 'image/png' }],
            undefined,
            false,
            undefined,
            destination,
            generation,
          )
        } finally {
          if (file.exists) file.delete()
        }
      }),
    ).finally(() => {
      uploading.current = false
      setPasting(false)
    })
  }
  const pasteCopiedImages = (marker: string) => {
    const copied = copiedMessageImages(marker)
    if (!copied || !profile || !connected || busy || uploading.current) return
    const source = runtimeRef.current.overviews.find(
      ({ snapshot, profile }) =>
        (snapshot?.runtimeId ?? profile.connection.runtimeId) === copied.runtimeId,
    )?.profile
    if (!source) return
    uploading.current = true
    setPasting(true)
    const generation = ownership.current.generation
    void run(() =>
      mobileWorkflow(function* () {
        const destination = yield* captureDestination()
        const files: File[] = []
        try {
          const assets: AttachmentAsset[] = []
          for (const id of copied.ids.slice(0, MAX_ATTACHMENTS)) {
            const { attachment, data } = yield* readRuntimeEffect(
              source,
              '/api/attachments/read',
              { taskId: copied.taskId, id },
              attachmentReadSchema,
            )
            if (!isImageAttachment(attachment)) continue
            if (!ownership.current.mounted || ownership.current.generation !== generation)
              throw new Error('The conversation changed before the image was pasted.')
            const file = new File(Paths.cache, `copied-image-${randomUUID()}`)
            files.push(file)
            yield* nativeEffect(() => file.write(data, { encoding: 'base64' }))
            assets.push({
              uri: file.uri,
              name: attachment.name,
              mimeType: attachment.mime,
              prepared: true,
            })
          }
          if (assets.length)
            yield* uploadAssets(assets, undefined, false, undefined, destination, generation)
        } finally {
          for (const file of files) if (file.exists) file.delete()
        }
      }),
    ).finally(() => {
      uploading.current = false
      setPasting(false)
    })
  }
  const inFlightFiles = pendingUploads?.scope === scopeKey ? pendingUploads.files : []
  return {
    submissionFiles: inFlightFiles,
    canSubmitWhileUploading: !!inFlightFiles.length && !editing && !detached && !imageEditor.editor,
    failedUploads: [...failedUploads.current.values()].map((asset) => ({
      id: asset.id!,
      name: asset.name,
    })),
    retryUpload: (id: string) => {
      const asset = failedUploads.current.get(id)
      if (asset) void upload([asset], false, asset.replaceId)
    },
    discardFailedUpload: clearFailedUpload,
    waitForUploads: async (files: Attachment[] = []) => {
      const operation = activeUpload.current
      if (operation?.scope === scopeKey && operation.pending) {
        const failure = await operation.done
        if (failure) throw new Error(failure)
      }
      if (!ownership.current.mounted || ownership.current.key !== scopeKey)
        throw new Error('The conversation changed before attachments finished.')
      if (failedUploads.current.size)
        throw new Error('Retry or remove failed attachments before sending.')
      // Recoverable mobile uploads retain their bytes until acknowledged. Renew the
      // temporary edit/answer references without replaying or changing their ownership.
      if (files.length && connected && attachmentPreparationSupported) {
        const result = await runClientEffect(
          readRuntimeEffect(
            profile!,
            '/api/attachments/prepare',
            { taskId, ids: files.map((file) => file.id) },
            attachmentPreparedSchema,
          ),
        )
        if (result.missing.length)
          throw new Error(
            'This attachment is unavailable. Recover it in connection status or choose the file again. Your draft is unchanged.',
          )
      }
      if (!ownership.current.mounted || ownership.current.key !== scopeKey)
        throw new Error('The conversation changed before attachments finished.')
    },
    edit,
    editor: imageEditor.editor,
    busy: busy || pasting,
    error,
    pick,
    pasteImage,
    pasteCopiedImages,
    select,
    upload,
    attachText: async (text: string, name: string) => {
      const id = randomUUID()
      const file = new File(Paths.cache, `ocr-${id}.txt`)
      try {
        await file.write(text)
        await upload([{ id, uri: file.uri, name, mimeType: 'text/plain', prepared: true }])
      } finally {
        if (!failedUploads.current.has(id) && file.exists) file.delete()
      }
    },
    uploadContext,
  }
}
