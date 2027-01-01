import { NativeImageGallery } from './native-image-gallery'
import { ImageOcr } from './image-ocr'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { AttachmentArchive } from './attachment-archive'
import { SafeModal } from '../../../ui/layout/safe-modal'
import { EditChatImage, ChatImageEditContext } from '../../composer/chat-image-edit-context'
import { nativeEffect, mobileWorkflow } from '../../../runtime/state/native-effect'
import { useContext, useEffect, useMemo, useRef } from 'react'
import { runClientEffect, clientTaskScope } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { useApplicationState } from '../../../runtime/state/application-state'
import { AppState, Image, Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../../ui/layout/scroll'
import { useIsFocused } from 'expo-router'
import { WebView } from 'react-native-webview'
import { Text } from '../../../ui/content/text'
import { shareAttachment } from './attachment-share'
import {
  attachmentDocumentKind,
  attachmentReadSchema,
  attachmentTextPreview,
  taskImageReadSchema,
  isImageAttachment,
  isZipAttachment,
  fileSizeLabel,
  responses,
  type Attachment,
  type AttachmentRead,
} from '@dovo/protocol'
import { sameRuntimeFields, useRuntimeSelector } from '../../../runtime/connection/provider'
import { IconButton } from '../../../ui/controls/icon-button'
import { Icon, type IconName } from '../../../ui/controls/icon'
import { useTheme } from '../../../ui/theme'
import { ConversationVisibilityContext } from '../../../ui/content/conversation-visibility'
import { useWebViewRecovery } from '../../../ui/content/use-webview-recovery'
import { Markdown } from '../../../ui/content/markdown'
export function MessageAttachments({
  taskId,
  files = [],
  removable,
  edit,
  remove,
  disabled,
  onBusy,
  draftAttachmentDisabled,
  attachText,
}: {
  taskId: string
  attachText?: (text: string, name: string) => Promise<void>
  files?: Attachment[]
  removable?: boolean
  edit?: (id: string) => Promise<void>
  remove?: (id: string) => void
  disabled?: boolean
  onBusy?: (busy: boolean) => void
  draftAttachmentDisabled?: boolean
}) {
  const chatImageEdit = useContext(ChatImageEditContext)
  const uiText = useInterfaceText()

  const { styles, colors, highContrast } = useTheme()
  const generation = useRef(0)

  const { connected, callEffect, documentAttachmentPreviewSupported } = useRuntimeSelector(
    (runtime) => ({
      connected: runtime.connected,
      callEffect: runtime.callEffect,
      documentAttachmentPreviewSupported:
        runtime.snapshot?.documentAttachmentPreviewSupported === true,
    }),
    sameRuntimeFields,
  )
  const [archive, setArchive] = useApplicationState<Attachment | null>(null)
  const [preview, setPreview] = useApplicationState<AttachmentRead | null>(null),
    [busy, setBusy] = useApplicationState(false),
    [readingPreview, setReadingPreview] = useApplicationState(false),
    [error, setError] = useApplicationState(''),
    [previewSize, setPreviewSize] = useApplicationState({ width: 0, height: 0 })
  const text = useMemo(
    () =>
      preview &&
      preview.documentPreview === undefined &&
      !isImageAttachment(preview.attachment) &&
      !/^(audio|video)\//.test(preview.attachment.mime)
        ? attachmentTextPreview(preview.attachment.name, preview.data)
        : undefined,
    [preview],
  )
  useEffect(() => {
    setPreview(null)
    return () => {
      generation.current++
    }
  }, [taskId])
  const act = (operation: () => Promise<void>) => {
    return runClientEffect(
      mobileWorkflow(function* () {
        setBusy(true)
        onBusy?.(true)
        setError('')
        return yield* mobileWorkflow(function* () {
          yield* nativeEffect(() => operation())
        }).pipe(
          Effect.catch((error) =>
            nativeEffect(() => {
              setError(String(error))
            }),
          ),
          Effect.ensuring(
            nativeEffect(() => {
              setBusy(false)
              onBusy?.(false)
            }).pipe(Effect.orDie),
          ),
        )
      }),
    )
  }
  if (!files.length) return null
  const imageFiles = files.filter(isImageAttachment)
  const otherFiles = files.filter((file) => !isImageAttachment(file))
  const openAttachment = (file: Attachment) => {
    const previewDocument =
      documentAttachmentPreviewSupported && !!attachmentDocumentKind(file.name)
    if (!previewDocument && isZipAttachment(file)) {
      setArchive(file)
      return
    }
    setReadingPreview(true)
    void act(() =>
      runClientEffect(
        mobileWorkflow(function* () {
          const current = generation.current
          const result = yield* callEffect(
            '/api/attachments/read',
            { taskId, id: file.id, ...(previewDocument ? { previewDocument } : {}) },
            attachmentReadSchema,
          )
          if (current === generation.current && AppState.currentState === 'active')
            setPreview(result)
        }),
      ),
    ).finally(() => setReadingPreview(false))
  }
  const removeAttachment = (file: Attachment) =>
    void act(async () => {
      if (remove) {
        remove(file.id)
        return
      }
      return runClientEffect(
        mobileWorkflow(function* () {
          yield* callEffect(
            '/api/attachments/remove',
            {
              taskId,
              id: file.id,
            },
            responses.ok,
          )
        }),
      )
    })
  const attachmentItems = (
    <>
      {imageFiles.length > 0 && (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: removable ? 'nowrap' : 'wrap',
            gap: 8,
          }}
        >
          {imageFiles.map((file) => {
            const canEditImage =
              removable && !!edit && ['image/png', 'image/jpeg', 'image/webp'].includes(file.mime)
            return (
              <View
                key={file.id}
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 12,
                  borderWidth: highContrast ? 1 : 0,
                  borderColor: colors.border,
                  backgroundColor: colors.elevated,
                  overflow: 'hidden',
                  position: 'relative',
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Preview {value0}', { value0: file.name })}
                  accessibilityState={{ disabled: !connected || busy || disabled }}
                  disabled={!connected || busy || disabled}
                  style={({ pressed }) => ({
                    width: '100%',
                    height: '100%',
                    backgroundColor: pressed ? colors.selection : 'transparent',
                    opacity: !connected || busy || disabled ? 0.4 : 1,
                    transform: [{ scale: pressed ? 0.98 : 1 }],
                  })}
                  onPress={() => openAttachment(file)}
                >
                  <AttachmentThumbnail taskId={taskId} file={file} size={72} radius={11} />
                </Pressable>
                {removable && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Remove {value0}', { value0: file.name })}
                    accessibilityState={{ disabled: !connected || busy || disabled }}
                    disabled={!connected || busy || disabled}
                    hitSlop={11}
                    onPress={() => removeAttachment(file)}
                    style={({ pressed }) => ({
                      position: 'absolute',
                      top: 4,
                      right: 4,
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: pressed ? colors.selection : colors.background,
                      borderWidth: 0.5,
                      borderColor: colors.border,
                      opacity: !connected || busy || disabled ? 0.4 : 0.92,
                    })}
                  >
                    <Icon name="close" size={12} color={colors.text} />
                  </Pressable>
                )}
                <View
                  style={{
                    position: 'absolute',
                    left: 4,
                    right: 4,
                    bottom: 4,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 2,
                    borderRadius: 8,
                    paddingVertical: 1,
                    paddingHorizontal: 3,
                    backgroundColor: colors.background,
                    borderWidth: 0.5,
                    borderColor: colors.border,
                    opacity: 0.92,
                  }}
                >
                  <ImageOcr
                    compact
                    taskId={taskId}
                    file={file}
                    disabled={disabled || busy}
                    attachText={attachText}
                  />
                  {canEditImage && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Edit {value0}', { value0: file.name })}
                      accessibilityState={{ disabled: !connected || busy || disabled }}
                      disabled={!connected || busy || disabled}
                      hitSlop={10}
                      onPress={() => void edit(file.id)}
                      style={({ pressed }) => ({
                        width: 24,
                        height: 24,
                        borderRadius: 6,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: pressed ? colors.selection : 'transparent',
                        opacity: !connected || busy || disabled ? 0.4 : 1,
                      })}
                    >
                      <Icon name="edit" size={13} color={colors.text} />
                    </Pressable>
                  )}
                  {!removable && (
                    <EditChatImage source={{ taskId, attachmentId: file.id }} label={file.name} />
                  )}
                </View>
              </View>
            )
          })}
        </View>
      )}
      {otherFiles.map((file) => (
        <View
          key={file.id}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            width: removable ? undefined : '100%',
            maxWidth: removable ? 220 : undefined,
            flexShrink: 0,
            borderWidth: highContrast ? 1 : 0,
            borderColor: colors.border,
            borderRadius: 10,
            backgroundColor: colors.surface,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Preview {value0}', { value0: file.name })}
            accessibilityState={{ disabled: !connected || busy || disabled }}
            disabled={!connected || busy || disabled}
            style={({ pressed }) => ({
              flex: 1,
              minWidth: 0,
              minHeight: 44,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 10,
              borderRadius: 10,
              backgroundColor: pressed ? colors.selection : 'transparent',
              opacity: !connected || busy || disabled ? 0.4 : 1,
            })}
            onPress={() => openAttachment(file)}
          >
            <Icon name="file" size={18} color={colors.muted} />
            <View
              style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={{ flex: 1, color: colors.text, fontSize: 12, fontWeight: '500' }}
              >
                {file.name}
              </Text>
              <Text numberOfLines={1} style={{ flexShrink: 0, color: colors.muted, fontSize: 12 }}>
                {fileSizeLabel(file.size)}
              </Text>
            </View>
          </Pressable>
          {removable && (
            <AttachmentAction
              icon="close"
              label={uiText('Remove {value0}', { value0: file.name })}
              disabled={!connected || busy || disabled}
              onPress={() => removeAttachment(file)}
            />
          )}
        </View>
      ))}
    </>
  )
  return (
    <View
      style={{
        gap: 4,
      }}
    >
      {(readingPreview || preview) && (
        <PreviewLifecycle
          onDeactivate={() => {
            generation.current++
            setPreview(null)
          }}
        />
      )}
      {removable ? (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          style={{ flexGrow: 0 }}
          contentContainerStyle={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 6,
            paddingTop: 6,
            paddingBottom: 2,
          }}
          accessibilityLabel={uiText('Draft attachments')}
        >
          {attachmentItems}
        </ScrollView>
      ) : (
        <View
          style={{ gap: 6, paddingBottom: 2 }}
          accessibilityLabel={uiText('Message attachments')}
        >
          {attachmentItems}
        </View>
      )}
      {!!error && !preview && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {archive && (
        <AttachmentArchive
          key={archive.id}
          taskId={taskId}
          attachment={archive}
          onClose={() => setArchive(null)}
          onBusy={onBusy}
          disabled={draftAttachmentDisabled}
        />
      )}
      <SafeModal visible={!!preview} animationType="slide" onRequestClose={() => setPreview(null)}>
        {preview &&
        isImageAttachment(preview.attachment) &&
        preview.attachment.mime !== 'image/gif' &&
        NativeImageGallery ? (
          <NativeImageGallery
            taskId={taskId}
            files={files.filter((file) => file.mime !== 'image/gif')}
            initial={preview}
            onClose={() => setPreview(null)}
            onEdit={
              removable
                ? edit
                : chatImageEdit && !chatImageEdit.busy && !chatImageEdit.disabled && connected
                  ? (id) => {
                      const file = files.find((file) => file.id === id)
                      if (file) void chatImageEdit.edit({ taskId, attachmentId: id }, file.name)
                    }
                  : undefined
            }
          />
        ) : (
          <View style={styles.screen}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingHorizontal: 16,
                paddingVertical: 8,
              }}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 15,
                  fontWeight: '600',
                  color: colors.text,
                }}
              >
                {preview?.attachment.name}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, flexShrink: 0 }}>
                {preview && !removable && isImageAttachment(preview.attachment) && (
                  <EditChatImage
                    source={{ taskId, attachmentId: preview.attachment.id }}
                    bordered
                    label={preview.attachment.name}
                    onEdit={() => setPreview(null)}
                  />
                )}
                <IconButton
                  label={uiText('Share file')}
                  icon="share"
                  variant="bordered"
                  disabled={busy}
                  onPress={() =>
                    void act(() => {
                      return runClientEffect(
                        mobileWorkflow(function* () {
                          if (!preview) return
                          yield* nativeEffect(() =>
                            shareAttachment(
                              preview.attachment.name,
                              preview.attachment.mime,
                              preview.data,
                            ),
                          )
                        }),
                      )
                    })
                  }
                />
                <IconButton
                  label={uiText('Close preview')}
                  icon="close"
                  variant="bordered"
                  onPress={() => setPreview(null)}
                />
              </View>
            </View>
            {!!error && (
              <Text accessibilityRole="alert" style={[styles.error, { paddingHorizontal: 16 }]}>
                {error}
              </Text>
            )}
            <View
              style={{ flex: 1, minHeight: 0 }}
              onLayout={({ nativeEvent: { layout } }) =>
                setPreviewSize({ width: layout.width, height: layout.height })
              }
            >
              {preview &&
                (isImageAttachment(preview.attachment) ? (
                  <ScrollView
                    key={preview.attachment.id}
                    accessibilityLabel={uiText('Image preview')}
                    style={{ flex: 1 }}
                    contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
                    maximumZoomScale={4}
                    minimumZoomScale={1}
                    centerContent
                    showsHorizontalScrollIndicator={false}
                    showsVerticalScrollIndicator={false}
                  >
                    <Image
                      source={{ uri: `data:${preview.attachment.mime};base64,${preview.data}` }}
                      accessibilityLabel={preview.attachment.name}
                      style={{ width: previewSize.width, height: previewSize.height }}
                      resizeMode="contain"
                    />
                  </ScrollView>
                ) : /^(audio|video)\//.test(preview.attachment.mime) ? (
                  <AttachmentMedia key={preview.attachment.id} {...preview} />
                ) : (
                  <ScrollView
                    accessibilityLabel={uiText('File preview')}
                    style={{ flex: 1 }}
                    contentContainerStyle={styles.content}
                  >
                    {text?.markdown ? (
                      <Markdown taskId={taskId} text={text.text} variant="chat" />
                    ) : (
                      <Text selectable style={styles.text}>
                        {preview.documentPreview ??
                          text?.text ??
                          'Share this file to open it in another app.'}
                      </Text>
                    )}
                  </ScrollView>
                ))}
            </View>
          </View>
        )}
      </SafeModal>
    </View>
  )
}

function PreviewLifecycle({ onDeactivate }: { onDeactivate: () => void }) {
  const focused = useIsFocused()
  const visible = useContext(ConversationVisibilityContext)
  const deactivate = useRef(onDeactivate)
  deactivate.current = onDeactivate
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') deactivate.current()
    })
    if (AppState.currentState !== 'active') deactivate.current()
    return () => subscription.remove()
  }, [])
  useEffect(() => {
    if (!focused || !visible) deactivate.current()
  }, [focused, visible])
  return null
}

const MAX_INLINE_MEDIA_BASE64_CHARS = 20 * 1024 * 1024

function AttachmentMedia({ attachment, data }: { attachment: Attachment; data: string }) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const [status, setStatus] = useApplicationState<'loading' | 'ready' | 'error'>('loading')
  const recovery = useWebViewRecovery(attachment.id, {
    onAutoReload: () => setStatus('loading'),
    onGiveUp: () => setStatus('error'),
  })
  const tooLargeForInlinePlayback = data.length > MAX_INLINE_MEDIA_BASE64_CHARS
  const tag = attachment.mime.startsWith('video/') ? 'video' : 'audio'
  const encoded = tooLargeForInlinePlayback ? '""' : JSON.stringify(data).replace(/</g, '\\u003c')
  const mime = JSON.stringify(attachment.mime).replace(/</g, '\\u003c')
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:${colors.background};display:flex;align-items:center;justify-content:center;height:100vh"><${tag} controls playsinline preload="metadata" aria-label="Media playback" style="width:100%;max-height:100%"></${tag}><script>
const media=document.querySelector('${tag}');
const notify=state=>window.ReactNativeWebView.postMessage(state);
let timer;let objectUrl='';
const clear=()=>clearTimeout(timer);
const ready=()=>{clear();notify('ready')};
const failed=()=>{clear();notify('error')};
const waiting=()=>{clear();notify('loading');timer=setTimeout(failed,10000)};
media.onloadedmetadata=ready;media.onplaying=ready;media.onpause=ready;
media.onerror=failed;media.onwaiting=waiting;media.onstalled=waiting;
window.addEventListener('pagehide',()=>{clear();media.pause();if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=''}},{once:true});
waiting();
fetch('data:'+${mime}+';base64,'+${encoded}).then(r=>r.blob()).then(blob=>{
  objectUrl=URL.createObjectURL(blob);
  media.src=objectUrl;
}).catch(failed);
</script></body></html>`
  if (tooLargeForInlinePlayback || recovery.failed) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
        <Text accessibilityRole="alert" style={styles.error}>
          <InterfaceText>{'Unable to play this file. Share it to open elsewhere.'}</InterfaceText>
        </Text>
      </View>
    )
  }
  return (
    <View style={{ flex: 1 }}>
      <WebView
        key={recovery.generation}
        accessibilityLabel={uiText('Play {value0}', { value0: attachment.name })}
        source={{ html }}
        originWhitelist={['about:blank']}
        onShouldStartLoadWithRequest={(request) => request.url === 'about:blank'}
        mediaPlaybackRequiresUserAction
        allowsInlineMediaPlayback
        // Android needs this for the fullscreen button. It rotates freely until fullscreen ends.
        allowsFullscreenVideo={tag === 'video'}
        onMessage={(event) => {
          if (
            event.nativeEvent.data === 'loading' ||
            event.nativeEvent.data === 'ready' ||
            event.nativeEvent.data === 'error'
          )
            setStatus(event.nativeEvent.data)
        }}
        onError={() => setStatus('error')}
        onHttpError={() => setStatus('error')}
        {...recovery.webViewProps}
      />
      {status === 'loading' && (
        <Text accessibilityRole="status">
          <InterfaceText>{'Loading media…'}</InterfaceText>
        </Text>
      )}
      {status === 'error' && (
        <Text accessibilityRole="alert" style={styles.error}>
          <InterfaceText>{'Unable to play this file. Share it to open elsewhere.'}</InterfaceText>
        </Text>
      )}
    </View>
  )
}

// Keep composer actions in the TextInput's responder tree so taps do not dismiss the keyboard.
function AttachmentAction({
  label,
  icon,
  disabled,
  onPress,
}: {
  label: string
  icon: IconName
  disabled?: boolean
  onPress: () => void
}) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        flexShrink: 0,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.selection : 'transparent',
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Icon name={icon} size={16} color={colors.muted} />
    </Pressable>
  )
}

function AttachmentThumbnail({
  taskId,
  file,
  size = 72,
  radius = 11,
}: {
  taskId: string
  file: Attachment
  size?: number
  radius?: number
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()

  const { connected, readEffect } = useRuntimeSelector(
    (runtime) => ({ connected: runtime.connected, readEffect: runtime.readEffect }),
    sameRuntimeFields,
  )
  const [uri, setUri] = useApplicationState('')
  const [thumbnailError, setThumbnailError] = useApplicationState('')
  useEffect(() => {
    setUri('')
    setThumbnailError('')
    if (!connected) return
    let cancelled = false
    const requests = clientTaskScope()
    void requests.run(
      readEffect(
        '/api/tasks/images/read',
        { taskId, attachmentId: file.id, maxSize: Math.max(128, size * 2) },
        taskImageReadSchema,
      ).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            if (!cancelled) setUri(result.uri)
          }),
        ),
        Effect.catch((reason) =>
          Effect.sync(() => {
            if (!cancelled) setThumbnailError(reason.message)
          }),
        ),
      ),
    )
    return () => {
      cancelled = true
      void requests.stop()
    }
  }, [connected, readEffect, taskId, file.id, file.mime, size])
  if (thumbnailError || !uri)
    return (
      <View
        style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
        accessibilityLabel={
          thumbnailError
            ? uiText('Preview unavailable: {value0}', { value0: thumbnailError })
            : uiText('Loading preview')
        }
      >
        <Icon name="fileImage" size={22} color={colors.muted} />
      </View>
    )
  return (
    <Image
      source={uri ? { uri } : undefined}
      accessibilityLabel={file.name}
      style={{ width: size, height: size, borderRadius: radius }}
      resizeMode="cover"
    />
  )
}
