import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Image, View, Pressable, useWindowDimensions } from 'react-native'
import { AppScrollView as ScrollView } from '../layout/scroll'
import { clientTaskScope } from '@dovo/client-runtime'
import { Effect } from 'effect'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { sameRuntimeSlice, useSelectedRuntime } from '../../runtime/connection/selector'
import { useTheme } from '../theme'
import { Text } from './text'
import { Action } from '../controls/action'
import { IconButton } from '../controls/icon-button'
import { useAction } from '../controls/use-action'
import { SafeModal } from '../layout/safe-modal'
import { EditChatImage } from '../../tasks/composer/chat-image-edit-context'
import {
  taskImageReadSchema,
  type ToolImageReference,
  classifyImageReadError,
  imageReadRetryKey,
  planImageRead,
  type ImageErrorKind,
} from '@dovo/protocol'

type Source =
  | { taskId: string; path: string }
  | { taskId: string; reference: ToolImageReference }
  | { uri: string }
const selectServerImageRuntime = (runtime: Runtime) => ({
  readEffect: runtime.readEffect,
  connected: runtime.connected,
  connection: runtime.connection,
})
const MAX_IMAGE_CACHE = 64
const imageUriCache = new Map<string, string>()

function readCachedImageUri(key: string): string | undefined {
  const value = imageUriCache.get(key)
  if (value === undefined) return undefined
  imageUriCache.delete(key)
  imageUriCache.set(key, value)
  return value
}

function writeCachedImageUri(key: string, uri: string) {
  if (imageUriCache.has(key)) imageUriCache.delete(key)
  else if (imageUriCache.size >= MAX_IMAGE_CACHE) {
    const oldest = imageUriCache.keys().next().value
    if (oldest !== undefined) imageUriCache.delete(oldest)
  }
  imageUriCache.set(key, uri)
}
export function ServerImage({
  source,
  label: labelOverride,
  onOpenOriginal,
  onPress,
  compact = false,
  taskId,
}: {
  source: Source
  label?: string
  onOpenOriginal?: () => Promise<void>
  /** Override the tap action (e.g. to open a multi-image tool-result gallery). */
  onPress?: () => void
  compact?: boolean
  taskId?: string
}) {
  const uiText = useInterfaceText()
  const { height: windowHeight } = useWindowDimensions()
  const label = labelOverride ?? uiText('Image')

  const original = useAction()
  const { readEffect, connected, connection } = useSelectedRuntime(
      runtimeProvider,
      selectServerImageRuntime,
      sameRuntimeSlice,
    ),
    { styles, colors } = useTheme()
  const maxSize = compact ? 384 : 1024
  const identity = JSON.stringify([
      connection?.runtimeId,
      connection?.address,
      connection?.token,
      source,
      maxSize,
    ]),
    cacheKey = JSON.stringify([identity, maxSize]),
    expandedCacheKey = JSON.stringify([identity, 2048]),
    [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState<{ identity: string; uri: string; error?: string }>(() => {
      const cached = readCachedImageUri(cacheKey)
      return cached ? { identity, uri: cached } : { identity: '', uri: '' }
    }),
    [preview, setPreview] = useState(false)
  const uri = loaded?.identity === identity ? loaded.uri : undefined,
    error = loaded?.identity === identity ? loaded.error : undefined
  const lastAttemptRef = useRef<{
    retryKey: string
    errorKind?: ImageErrorKind
    offlineOnly?: boolean
  }>(undefined)
  const autoRetriedRef = useRef<Set<string>>(new Set())
  const previousConnectedRef = useRef(connected)
  const [expandedImage, setExpandedImage] = useState<{
    identity: string
    uri?: string
    error?: string
  }>()
  useEffect(() => {
    setPreview(false)
    setExpandedImage(undefined)
  }, [identity, revision])
  useEffect(() => {
    const reconnected = !previousConnectedRef.current && connected
    previousConnectedRef.current = connected
    // A connection transition does not invalidate an image already in memory.
    // Keep it visible offline and avoid downloading it again on every reconnect.
    if (loaded?.identity === identity && loaded.uri) return
    let active = true
    if ('uri' in source) {
      setLoaded({ identity, uri: source.uri })
      return
    }
    if (revision === 0) {
      const cached = readCachedImageUri(cacheKey)
      if (cached) {
        setLoaded({ identity, uri: cached })
        return
      }
    }
    const retryKey = imageReadRetryKey(identity, revision)
    if (!connected) {
      if (lastAttemptRef.current?.retryKey !== retryKey) {
        lastAttemptRef.current = { retryKey, offlineOnly: true }
        setLoaded({ identity, uri: '', error: 'Reconnect to the image’s computer to load it.' })
      }
      return
    }
    const plan = planImageRead({
      connected,
      hasLoadedUri: loaded?.identity === identity && Boolean(loaded.uri),
      lastAttempt: lastAttemptRef.current,
      autoRetriedKeys: autoRetriedRef.current,
      reconnected,
      identity,
      revision,
    })
    if (!plan.shouldFetch) return
    if (plan.isAutoReconnectRetry) autoRetriedRef.current.add(retryKey)
    setLoaded({ identity: '', uri: '' })
    const input =
      'reference' in source
        ? {
            taskId: source.taskId,
            eventId: source.reference.eventId,
            index: source.reference.index,
          }
        : { taskId: source.taskId, path: source.path }
    const requests = clientTaskScope()
    void requests.run(
      readEffect('/api/tasks/images/read', { ...input, maxSize }, taskImageReadSchema).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            if (!active) return
            lastAttemptRef.current = { retryKey }
            writeCachedImageUri(cacheKey, result.uri)
            setLoaded({ identity, uri: result.uri })
          }),
        ),
        Effect.catch((reason) =>
          Effect.sync(() => {
            if (!active) return
            const message = reason instanceof Error ? reason.message : String(reason)
            lastAttemptRef.current = {
              retryKey,
              errorKind: classifyImageReadError(message),
            }
            setLoaded({ identity, uri: '', error: message })
          }),
        ),
      ),
    )
    return () => {
      active = false
      void requests.stop()
    }
  }, [identity, cacheKey, maxSize, revision, connected, readEffect])
  useEffect(() => {
    if (!preview || !connected || 'uri' in source) return
    if (expandedImage?.identity === identity && expandedImage.uri) return
    const cachedExpanded = readCachedImageUri(expandedCacheKey)
    if (cachedExpanded) {
      setExpandedImage({ identity, uri: cachedExpanded })
      return
    }
    let active = true
    const requests = clientTaskScope()
    setExpandedImage(undefined)
    const input =
      'reference' in source
        ? {
            taskId: source.taskId,
            eventId: source.reference.eventId,
            index: source.reference.index,
          }
        : { taskId: source.taskId, path: source.path }
    void requests.run(
      readEffect('/api/tasks/images/read', { ...input, maxSize: 2048 }, taskImageReadSchema).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            writeCachedImageUri(expandedCacheKey, result.uri)
            if (active) setExpandedImage({ identity, uri: result.uri })
          }),
        ),
        Effect.catch((reason) =>
          Effect.sync(() => {
            if (active)
              setExpandedImage({
                identity,
                error: `Showing the smaller preview. ${reason.message}`,
              })
          }),
        ),
      ),
    )
    return () => {
      active = false
      void requests.stop()
    }
  }, [preview, identity, expandedCacheKey, connected, readEffect])
  const expanded = expandedImage?.identity === identity ? expandedImage : undefined
  const fail = () => {
    imageUriCache.delete(cacheKey)
    setLoaded((current) =>
      current?.identity === identity
        ? { identity, uri: '', error: 'Could not display this image. Retry to load it again.' }
        : current,
    )
  }
  return (
    <View style={{ width: compact ? 128 : '100%', gap: compact ? 4 : 8 }}>
      {error ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.muted}>{error}</Text>
          {onOpenOriginal && (
            <Action
              secondary
              label={uiText('Open original & download')}
              disabled={original.busy}
              onPress={() => original.act(onOpenOriginal)}
            />
          )}
          {!!original.error && (
            <Text accessibilityRole="alert" style={styles.muted}>
              {original.error}
            </Text>
          )}
          <Action
            secondary
            label={uiText('Retry {value0}', { value0: label })}
            onPress={() => setRevision((value) => value + 1)}
          />
        </View>
      ) : uri ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Open {value0}', { value0: label })}
          onPress={() => (onPress ? onPress() : setPreview(true))}
          style={({ pressed }) => ({
            borderRadius: 10,
            overflow: 'hidden',
            backgroundColor: pressed ? colors.selection : colors.surface,
          })}
        >
          <Image
            source={{ uri }}
            accessibilityLabel={label}
            style={{
              width: '100%',
              height: compact ? 96 : 280,
            }}
            resizeMode="contain"
            onError={fail}
          />
        </Pressable>
      ) : (
        <View style={{ height: compact ? 96 : 80, justifyContent: 'center' }}>
          <ActivityIndicator
            color={colors.muted}
            accessibilityLabel={uiText('Loading {value0}', { value0: label })}
          />
        </View>
      )}
      {compact && !error && (
        <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
          {label}
        </Text>
      )}
      <SafeModal
        visible={preview && !!uri}
        animationType="slide"
        onRequestClose={() => setPreview(false)}
      >
        <View style={styles.screen}>
          <ScrollView
            contentContainerStyle={[styles.content, { paddingTop: 68 }]}
            maximumZoomScale={4}
            minimumZoomScale={1}
          >
            {onOpenOriginal && (
              <Action
                secondary
                label={uiText('Open original & download')}
                disabled={original.busy}
                onPress={() => original.act(onOpenOriginal)}
              />
            )}
            {!!original.error && (
              <Text accessibilityRole="alert" style={styles.muted}>
                {original.error}
              </Text>
            )}
            {expanded?.error && <Text style={styles.muted}>{expanded.error}</Text>}
            {preview && connected && !('uri' in source) && !expanded && (
              <ActivityIndicator
                color={colors.muted}
                accessibilityLabel={uiText('Loading sharper image')}
              />
            )}
            {uri && (
              <Image
                source={{ uri: expanded?.uri ?? uri }}
                accessibilityLabel={label}
                resizeMode="contain"
                style={{
                  width: '100%',
                  height: Math.max(240, Math.min(600, Math.round(windowHeight * 0.68))),
                }}
                onError={() => {
                  if (expanded?.uri)
                    setExpandedImage({
                      identity,
                      error: 'Could not display the sharper image. Showing the smaller preview.',
                    })
                  else fail()
                }}
              />
            )}
          </ScrollView>
          <View
            style={{
              position: 'absolute',
              top: 12,
              right: 16,
              zIndex: 1,
              flexDirection: 'row',
              gap: 8,
            }}
          >
            {(taskId || 'taskId' in source) && (
              <EditChatImage
                bordered
                source={
                  'reference' in source
                    ? {
                        taskId: source.taskId,
                        eventId: source.reference.eventId,
                        index: source.reference.index,
                      }
                    : source
                }
                label={label}
                onEdit={() => setPreview(false)}
              />
            )}
            <IconButton
              label={uiText('Close image')}
              icon="close"
              variant="bordered"
              onPress={() => setPreview(false)}
            />
          </View>
        </View>
      </SafeModal>
    </View>
  )
}
