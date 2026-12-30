import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  type FlatList as RNFlatList,
  Image,
  useWindowDimensions,
  View,
} from 'react-native'
import { AppFlatList as FlatList, AppScrollView as ScrollView } from '../../../ui/layout/scroll'
import { clientTaskScope } from '@dovo/client-runtime'
import { Effect } from 'effect'
import {
  taskImageReadSchema,
  toolImageReferences,
  toolImages,
  toolPresentation,
} from '@dovo/protocol'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/context'
import { sameRuntimeSlice, useSelectedRuntime } from '../../../runtime/connection/selector'
import { ServerImage } from '../../../ui/content/server-image'
import { Text } from '../../../ui/content/text'
import { Action } from '../../../ui/controls/action'
import { IconButton } from '../../../ui/controls/icon-button'
import { SafeModal } from '../../../ui/layout/safe-modal'
import { useTheme } from '../../../ui/theme'
import { EditChatImage } from '../../composer/chat-image-edit-context'
import {
  buildToolResultGalleryItems,
  clampGalleryIndex,
  galleryPreloadIndices,
  type ToolResultGalleryItem,
} from './tool-result-gallery'

const selectGalleryRuntime = (runtime: Runtime) => ({
  readEffect: runtime.readEffect,
  connected: runtime.connected,
  connection: runtime.connection,
})

type LoadedGallerySlide = { uri?: string; error?: string; loading: boolean }

export function ToolResultImages({
  event,
}: {
  event: { id: string; scope: string; payload: string; summary: string; inputPayload?: string }
}) {
  const uiText = useInterfaceText()
  const { styles, colors } = useTheme()
  const { width: windowWidth, height: windowHeight } = useWindowDimensions()
  const { readEffect, connected, connection } = useSelectedRuntime(
    runtimeProvider,
    selectGalleryRuntime,
    sameRuntimeSlice,
  )

  const references = useMemo(
    () => toolImageReferences(event.payload, event.id),
    [event.payload, event.id],
  )
  const images = useMemo(
    () => (references.length ? [] : toolImages(event.payload)),
    [event.payload, references],
  )
  const label = toolPresentation(event.payload, event.summary, event.inputPayload).title
  const galleryItems = useMemo(
    () =>
      buildToolResultGalleryItems({
        taskId: event.scope,
        title: label,
        references,
        images,
        formatLabel: (title, oneBasedIndex) =>
          uiText('{value0} image {value1}', { value0: title, value1: oneBasedIndex }),
      }),
    [event.scope, label, references, images, uiText],
  )

  const [galleryIndex, setGalleryIndex] = useState<number | null>(null)
  const [slides, setSlides] = useState<Record<string, LoadedGallerySlide>>({})
  const listRef = useRef<RNFlatList<ToolResultGalleryItem>>(null)
  const pendingRef = useRef<Set<string>>(new Set())
  const connectionKey = `${connection?.address ?? ''}:${connection?.token ?? ''}:${event.scope}`
  const scopeRef = useRef(connectionKey)

  useEffect(() => {
    if (scopeRef.current !== connectionKey) {
      scopeRef.current = connectionKey
      pendingRef.current.clear()
      setSlides({})
      setGalleryIndex(null)
    }
  }, [connectionKey])

  const loadSlide = useCallback(
    (item: ToolResultGalleryItem, forceRetry = false) => {
      if (item.kind === 'uri') {
        setSlides((current) =>
          current[item.key]?.uri === item.uri
            ? current
            : { ...current, [item.key]: { uri: item.uri, loading: false } },
        )
        return
      }
      if (!forceRetry && (pendingRef.current.has(item.key) || slides[item.key]?.uri)) return
      if (!connected) {
        setSlides((current) => ({
          ...current,
          [item.key]: {
            loading: false,
            error: uiText('Reconnect to the image’s computer to load it.'),
          },
        }))
        return
      }
      pendingRef.current.add(item.key)
      const activeScope = scopeRef.current
      setSlides((current) => ({
        ...current,
        [item.key]: { uri: forceRetry ? undefined : current[item.key]?.uri, loading: true },
      }))
      const requests = clientTaskScope()
      void requests.run(
        readEffect(
          '/api/tasks/images/read',
          {
            taskId: item.taskId,
            eventId: item.reference.eventId,
            index: item.reference.index,
            maxSize: 2048,
          },
          taskImageReadSchema,
        ).pipe(
          Effect.tap((result) =>
            Effect.sync(() => {
              pendingRef.current.delete(item.key)
              if (scopeRef.current !== activeScope) return
              setSlides((current) => ({
                ...current,
                [item.key]: { uri: result.uri, loading: false },
              }))
            }),
          ),
          Effect.catch((reason) =>
            Effect.sync(() => {
              pendingRef.current.delete(item.key)
              if (scopeRef.current !== activeScope) return
              const message = reason instanceof Error ? reason.message : String(reason)
              setSlides((current) => ({
                ...current,
                [item.key]: { error: message, loading: false },
              }))
            }),
          ),
        ),
      )
    },
    [connected, readEffect, slides, uiText],
  )

  useEffect(() => {
    if (galleryIndex === null) return
    for (const index of galleryPreloadIndices(galleryIndex, galleryItems.length)) {
      const item = galleryItems[index]
      if (!item) continue
      const existing = slides[item.key]
      if (!existing?.uri && !existing?.loading && !existing?.error) {
        loadSlide(item, false)
      }
    }
  }, [galleryIndex, galleryItems, slides, loadSlide])

  if (!galleryItems.length) return null

  const activeIndex =
    galleryIndex !== null ? clampGalleryIndex(galleryIndex, galleryItems.length) : 0
  const activeItem = galleryIndex !== null ? galleryItems[activeIndex] : undefined
  const jumpTo = (nextIndex: number) => {
    const clamped = clampGalleryIndex(nextIndex, galleryItems.length)
    setGalleryIndex(clamped)
    listRef.current?.scrollToIndex({ index: clamped, animated: true })
  }
  const slideWidth = Math.max(240, windowWidth)
  const slideHeight = Math.max(260, windowHeight - 160)

  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {galleryItems.map((item, index) => (
          <ServerImage
            compact
            taskId={event.scope}
            key={item.key}
            source={
              item.kind === 'reference'
                ? { taskId: item.taskId, reference: item.reference }
                : { uri: item.uri }
            }
            label={item.label}
            onPress={() => setGalleryIndex(index)}
          />
        ))}
      </View>
      <SafeModal
        visible={galleryIndex !== null}
        animationType="slide"
        onRequestClose={() => setGalleryIndex(null)}
      >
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
              <Text numberOfLines={1} style={[styles.text, { fontSize: 14, fontWeight: '600' }]}>
                {activeItem?.label ?? label}
              </Text>
              {galleryItems.length > 1 && (
                <Text
                  accessibilityLiveRegion="polite"
                  style={[styles.muted, { fontSize: 12, fontVariant: ['tabular-nums'] }]}
                >
                  {`${activeIndex + 1} / ${galleryItems.length}`}
                </Text>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {galleryItems.length > 1 && (
                <>
                  <IconButton
                    label={uiText('Previous')}
                    icon="back"
                    variant="bordered"
                    disabled={activeIndex <= 0}
                    onPress={() => jumpTo(activeIndex - 1)}
                  />
                  <IconButton
                    label={uiText('Next')}
                    icon="next"
                    variant="bordered"
                    disabled={activeIndex >= galleryItems.length - 1}
                    onPress={() => jumpTo(activeIndex + 1)}
                  />
                </>
              )}
              {activeItem && (
                <EditChatImage
                  bordered
                  source={
                    activeItem.kind === 'reference'
                      ? {
                          taskId: activeItem.taskId,
                          eventId: activeItem.reference.eventId,
                          index: activeItem.reference.index,
                        }
                      : { uri: activeItem.uri }
                  }
                  label={activeItem.label}
                  onEdit={() => setGalleryIndex(null)}
                />
              )}
              <IconButton
                label={uiText('Close image')}
                icon="close"
                variant="bordered"
                onPress={() => setGalleryIndex(null)}
              />
            </View>
          </View>
          {galleryIndex !== null && (
            <FlatList
              ref={listRef}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              data={galleryItems}
              keyExtractor={(item) => item.key}
              initialScrollIndex={activeIndex}
              getItemLayout={(_, index) => ({
                length: slideWidth,
                offset: slideWidth * index,
                index,
              })}
              onScrollToIndexFailed={() => undefined}
              onMomentumScrollEnd={({ nativeEvent }) => {
                const next = clampGalleryIndex(
                  Math.round(nativeEvent.contentOffset.x / slideWidth),
                  galleryItems.length,
                )
                setGalleryIndex(next)
              }}
              renderItem={({ item }) => {
                const slide =
                  item.kind === 'uri'
                    ? { uri: item.uri, loading: false }
                    : (slides[item.key] ?? { loading: true })
                return (
                  <View
                    style={{
                      width: slideWidth,
                      flex: 1,
                      alignItems: 'center',
                      justifyContent: 'center',
                      paddingHorizontal: 12,
                    }}
                  >
                    {slide.error ? (
                      <View style={{ alignItems: 'center', gap: 10, padding: 16 }}>
                        <Text accessibilityRole="alert" style={styles.muted}>
                          {slide.error}
                        </Text>
                        <Action
                          secondary
                          label={uiText('Retry {value0}', { value0: item.label })}
                          onPress={() => loadSlide(item, true)}
                        />
                      </View>
                    ) : slide.uri ? (
                      <ScrollView
                        style={{ width: slideWidth, height: slideHeight }}
                        contentContainerStyle={{
                          flexGrow: 1,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                        maximumZoomScale={4}
                        minimumZoomScale={1}
                        centerContent
                      >
                        <Image
                          source={{ uri: slide.uri }}
                          accessibilityLabel={item.label}
                          resizeMode="contain"
                          style={{ width: slideWidth - 24, height: slideHeight }}
                        />
                      </ScrollView>
                    ) : (
                      <ActivityIndicator
                        color={colors.muted}
                        accessibilityLabel={uiText('Loading {value0}', { value0: item.label })}
                      />
                    )}
                  </View>
                )
              }}
            />
          )}
        </View>
      </SafeModal>
    </>
  )
}
