import { requireNativeView, requireOptionalNativeModule } from 'expo'
import { Directory, File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import {
  ActivityIndicator,
  Alert,
  Image,
  PanResponder,
  Platform,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type ViewProps,
} from 'react-native'
import { randomUUID, attachmentReadSchema, isImageAttachment } from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/context'
import { useSelectedRuntime } from '../../../runtime/connection/selector'
import { userErrorMessage } from '../../../runtime/diagnostics/error-message'
import { Text } from '../../../ui/content/text'
import { Action } from '../../../ui/controls/action'
import { IconButton } from '../../../ui/controls/icon-button'
import { useTheme } from '../../../ui/theme'
import {
  applyScreenPanDelta,
  computePinchScale,
  imagePanTransform,
  resolveGallerySwipeHandoff,
} from './image-gallery-pan'
import type { NativeImageGalleryProps } from './native-image-gallery.types'

const selectCallEffect = (runtime: Runtime) => runtime.callEffect

type ImageItem = { id: string; name: string; uri?: string; error?: string }
type GalleryViewProps = ViewProps & {
  images: ImageItem[]
  selectedID: string
  editable: boolean
  labels: Record<string, string>
  onClose: () => void
  onSelect: (event: { nativeEvent: { id: string } }) => void
  onEdit: (event: { nativeEvent: { id: string } }) => void
  onRetry: (event: { nativeEvent: { id: string } }) => void
  /** Android only. The iOS view opens its own share sheet. */
  onShare: (event: { nativeEvent: { id: string } }) => void
}
const available =
  (Platform.OS === 'ios' || Platform.OS === 'android') &&
  requireOptionalNativeModule('DovoImageGallery')
const GalleryView: ComponentType<GalleryViewProps> | null = available
  ? requireNativeView('DovoImageGallery')
  : null
const retentionMs = 24 * 60 * 60 * 1000

function touchDistance(event: GestureResponderEvent): number | null {
  const touches = event.nativeEvent.touches
  if (!touches || touches.length < 2) return null
  const dx = touches[0].pageX - touches[1].pageX
  const dy = touches[0].pageY - touches[1].pageY
  return Math.hypot(dx, dy)
}

function AndroidGallery({
  items,
  selectedID,
  editable,
  onClose,
  onSelect,
  onEdit,
  onRetry,
}: {
  items: ImageItem[]
  selectedID: string
  editable: boolean
  onClose: () => void
  onSelect: (id: string) => void
  onEdit?: (id: string) => void
  onRetry: (id: string) => void
}) {
  const uiText = useInterfaceText()
  const { styles, colors } = useTheme()
  const { width: windowWidth, height: windowHeight } = useWindowDimensions()
  const [viewport, setViewport] = useState({
    width: Math.max(1, windowWidth),
    height: Math.max(1, windowHeight - 120),
  })
  const [transform, setTransform] = useState({ scale: 1, tx: 0, ty: 0 })
  const transformRef = useRef(transform)
  transformRef.current = transform
  const currentIndex = Math.max(
    0,
    items.findIndex((item) => item.id === selectedID),
  )
  const currentItem = items[currentIndex]

  // Reset zoom and pan whenever the selected image changes.
  useEffect(() => {
    setTransform({ scale: 1, tx: 0, ty: 0 })
  }, [selectedID])

  const gestureRef = useRef<{
    startTx: number
    startTy: number
    startScale: number
    startedAtLeftEdge: boolean
    startedAtRightEdge: boolean
    pinchStartDistance: number | null
    overscrollX: number
    lastTapAt: number
  }>({
    startTx: 0,
    startTy: 0,
    startScale: 1,
    startedAtLeftEdge: true,
    startedAtRightEdge: true,
    pinchStartDistance: null,
    overscrollX: 0,
    lastTapAt: 0,
  })

  const stateRef = useRef({ items, currentIndex, viewport, onSelect })
  stateRef.current = { items, currentIndex, viewport, onSelect }

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_event, gestureState) =>
          Math.abs(gestureState.dx) > 4 || Math.abs(gestureState.dy) > 4,
        onPanResponderTerminationRequest: () => transformRef.current.scale <= 1.01,
        onPanResponderGrant: (event) => {
          const current = transformRef.current
          const { viewport: vp } = stateRef.current
          const initialBounds = applyScreenPanDelta({
            tx: current.tx,
            ty: current.ty,
            dx: 0,
            dy: 0,
            viewportWidth: vp.width,
            viewportHeight: vp.height,
            scale: current.scale,
          })
          gestureRef.current = {
            ...gestureRef.current,
            startTx: current.tx,
            startTy: current.ty,
            startScale: current.scale,
            startedAtLeftEdge: initialBounds.atLeftEdge,
            startedAtRightEdge: initialBounds.atRightEdge,
            pinchStartDistance: touchDistance(event),
            overscrollX: 0,
          }
        },
        onPanResponderMove: (event, gestureState) => {
          const { viewport: vp } = stateRef.current
          const distance = touchDistance(event)
          if (distance !== null) {
            if (gestureRef.current.pinchStartDistance === null) {
              gestureRef.current.pinchStartDistance = distance
              gestureRef.current.startScale = transformRef.current.scale
            }
            const nextScale = computePinchScale({
              initialScale: gestureRef.current.startScale,
              initialDistance: gestureRef.current.pinchStartDistance,
              currentDistance: distance,
              minScale: 1,
              maxScale: 4,
            })
            const clamped = applyScreenPanDelta({
              tx: transformRef.current.tx,
              ty: transformRef.current.ty,
              dx: 0,
              dy: 0,
              viewportWidth: vp.width,
              viewportHeight: vp.height,
              scale: nextScale,
            })
            setTransform({ scale: nextScale, tx: clamped.tx, ty: clamped.ty })
            return
          }
          gestureRef.current.pinchStartDistance = null
          const activeScale = transformRef.current.scale
          if (activeScale > 1.01) {
            // Pan strictly in screen coordinates so dragging 100 px moves 100 screen pixels.
            const next = applyScreenPanDelta({
              tx: gestureRef.current.startTx,
              ty: gestureRef.current.startTy,
              dx: gestureState.dx,
              dy: gestureState.dy,
              viewportWidth: vp.width,
              viewportHeight: vp.height,
              scale: activeScale,
            })
            gestureRef.current.overscrollX = next.overscrollX
            setTransform({ scale: activeScale, tx: next.tx, ty: next.ty })
          }
        },
        onPanResponderRelease: (_event, gestureState) => {
          const {
            items: list,
            currentIndex: idx,
            viewport: vp,
            onSelect: select,
          } = stateRef.current
          const now = Date.now()
          if (Math.abs(gestureState.dx) < 6 && Math.abs(gestureState.dy) < 6) {
            if (now - gestureRef.current.lastTapAt < 300) {
              gestureRef.current.lastTapAt = 0
              const zoomed = transformRef.current.scale > 1.01
              setTransform({ scale: zoomed ? 1 : 2.5, tx: 0, ty: 0 })
              return
            }
            gestureRef.current.lastTapAt = now
            return
          }
          const decision = resolveGallerySwipeHandoff({
            scale: transformRef.current.scale,
            startedAtLeftEdge: gestureRef.current.startedAtLeftEdge,
            startedAtRightEdge: gestureRef.current.startedAtRightEdge,
            dx: gestureState.dx,
            dy: gestureState.dy,
            vx: gestureState.vx,
            overscrollX: gestureRef.current.overscrollX,
            viewportWidth: vp.width,
            currentIndex: idx,
            itemCount: list.length,
          })
          if (
            (decision.action === 'next' || decision.action === 'prev') &&
            list[decision.nextIndex]
          ) {
            select(list[decision.nextIndex].id)
          }
        },
      }),
    [],
  )

  return (
    <View style={styles.screen}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingHorizontal: 16,
          paddingVertical: 10,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.text, { fontWeight: '600' }]}
          >
            {currentItem?.name ?? uiText('Image')}
          </Text>
          {items.length > 1 && (
            <Text style={[styles.muted, { fontSize: 12, fontVariant: ['tabular-nums'] }]}>
              {`${currentIndex + 1} / ${items.length}`}
            </Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {editable && currentItem && onEdit && (
            <IconButton
              label={uiText('Edit')}
              icon="edit"
              variant="bordered"
              onPress={() => onEdit(currentItem.id)}
            />
          )}
          <IconButton
            label={uiText('Close preview')}
            icon="close"
            variant="bordered"
            onPress={onClose}
          />
        </View>
      </View>
      <View
        style={{ flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}
        onLayout={({ nativeEvent: { layout } }) => {
          if (layout.width > 0 && layout.height > 0) {
            setViewport({ width: layout.width, height: layout.height })
          }
        }}
        {...panResponder.panHandlers}
      >
        {currentItem?.error ? (
          <View style={{ alignItems: 'center', gap: 10, padding: 16 }}>
            <Text accessibilityRole="alert" style={styles.muted}>
              {currentItem.error}
            </Text>
            <Action secondary label={uiText('Retry')} onPress={() => onRetry(currentItem.id)} />
          </View>
        ) : currentItem?.uri ? (
          <Image
            source={{ uri: currentItem.uri }}
            accessibilityLabel={currentItem.name}
            resizeMode="contain"
            style={{
              width: viewport.width,
              height: viewport.height,
              transform: imagePanTransform(transform),
            }}
          />
        ) : (
          <ActivityIndicator color={colors.muted} accessibilityLabel={uiText('Image preview')} />
        )}
      </View>
    </View>
  )
}

function Gallery({ taskId, files, initial, onClose, onEdit }: NativeImageGalleryProps) {
  const uiText = useInterfaceText()
  const callEffect = useSelectedRuntime(runtimeProvider, selectCallEffect)
  const [selectedID, setSelectedID] = useState(initial.attachment.id)
  const [cacheVersion, setCacheVersion] = useState(0)
  const [items, setItems] = useState<ImageItem[]>(() =>
    files.filter(isImageAttachment).map(({ id, name }) => ({ id, name })),
  )
  const owner = useRef<{ directory: Directory; active: boolean; pending: Set<string> } | null>(null)
  useEffect(() => {
    try {
      const root = new Directory(Paths.cache, 'image-gallery')
      root.create({ intermediates: true, idempotent: true })
      // Exports remain readable while a system share extension uses them.
      for (const entry of root.list()) {
        if (!(entry instanceof Directory)) continue
        const modified = entry.info().modificationTime
        if (modified != null && Date.now() - modified > retentionMs) {
          try {
            entry.delete()
          } catch (error) {
            console.warn('Could not prune image preview', error)
          }
        }
      }
      const directory = new Directory(root, randomUUID())
      directory.create()
      const current = { directory, active: true, pending: new Set<string>() }
      owner.current = current
      setItems((images) => images.map((image) => ({ ...image, error: undefined })))
      return () => {
        current.active = false
        owner.current = null
      }
    } catch (error) {
      setItems((images) =>
        images.map((image) => ({ ...image, error: userErrorMessage(error, uiText) })),
      )
    }
  }, [cacheVersion])
  const load = (id: string, retry = false) => {
    const current = owner.current
    if (!current?.active || current.pending.has(id)) return
    const item = items.find((image) => image.id === id)
    if (!item || (item.uri && !retry)) return
    current.pending.add(id)
    if (retry)
      setItems((images) =>
        images.map((image) =>
          image.id === id ? { ...image, uri: undefined, error: undefined } : image,
        ),
      )
    void (async () => {
      try {
        const result =
          id === initial.attachment.id && !retry
            ? initial
            : await runClientEffect(
                callEffect('/api/attachments/read', { taskId, id }, attachmentReadSchema),
              )
        if (!current.active) return
        if (result.attachment.id !== id) throw new Error('Image identity does not match')
        // A new URI also invalidates a failed native decode of the previous file.
        const folder = new Directory(current.directory, id, randomUUID())
        folder.create({ intermediates: true })
        const name =
          result.attachment.name.replace(/[/\\]|\p{Cc}/gu, '_').replace(/^\.+$/, '_') || 'image'
        const file = new File(folder, name)
        await file.write(result.data, { encoding: 'base64' })
        if (current.active)
          setItems((images) =>
            images.map((image) =>
              image.id === id ? { ...image, uri: file.uri, error: undefined } : image,
            ),
          )
      } catch (error) {
        if (current.active)
          setItems((images) =>
            images.map((image) =>
              image.id === id ? { ...image, error: userErrorMessage(error, uiText) } : image,
            ),
          )
      } finally {
        current.pending.delete(id)
      }
    })()
  }
  const shareImage = (id: string) => {
    const uri = items.find((image) => image.id === id)?.uri
    if (!uri) return
    Sharing.shareAsync(uri).catch((error: unknown) =>
      Alert.alert(uiText('Could not share image'), userErrorMessage(error, uiText)),
    )
  }
  useEffect(() => {
    const index = items.findIndex((image) => image.id === selectedID)
    for (const item of items.slice(Math.max(0, index - 1), index + 2))
      if (!item.uri && !item.error) load(item.id)
  }, [selectedID, items])
  if (!GalleryView) {
    if (Platform.OS !== 'android') return null
    return (
      <AndroidGallery
        items={items}
        selectedID={selectedID}
        editable={!!onEdit}
        onClose={onClose}
        onSelect={setSelectedID}
        onEdit={
          onEdit
            ? (id) => {
                onClose()
                onEdit(id)
              }
            : undefined
        }
        onRetry={(id) => {
          if (!owner.current) setCacheVersion((version) => version + 1)
          else load(id, true)
        }}
      />
    )
  }
  return (
    <GalleryView
      style={{ flex: 1 }}
      images={items}
      selectedID={selectedID}
      editable={!!onEdit}
      labels={{
        close: uiText('Close preview'),
        share: uiText('Share file'),
        save: uiText('Save'),
        edit: uiText('Edit'),
        retry: uiText('Retry'),
        previous: uiText('Previous'),
        next: uiText('Next'),
        loading: uiText('Loading image'),
        decodeFailed: uiText(
          'Could not show this image. Retry, or share it to open it in another app.',
        ),
        saved: uiText('Saved to Pictures/Dovo'),
        saveFailed: uiText('Could not save this image. Free some space and try again.'),
      }}
      onClose={onClose}
      onSelect={({ nativeEvent }) => setSelectedID(nativeEvent.id)}
      onEdit={({ nativeEvent }) => {
        onClose()
        onEdit?.(nativeEvent.id)
      }}
      onRetry={({ nativeEvent }) => {
        if (!owner.current) setCacheVersion((version) => version + 1)
        else load(nativeEvent.id, true)
      }}
      onShare={({ nativeEvent }) => shareImage(nativeEvent.id)}
    />
  )
}
export const NativeImageGallery: ComponentType<NativeImageGalleryProps> | null =
  GalleryView || Platform.OS === 'android' ? Gallery : null
