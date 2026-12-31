import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  type FlatList as RNFlatList,
  Platform,
  View,
  type ListRenderItem,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import { mergeThreadReplicaPage, threadReplicaPageSchema, type Task } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Pill } from '../../ui/controls/pill'
import { HeaderBackButton, ScreenHeader } from '../../ui/layout/screen-header'
import { AppFlatList as FlatList } from '../../ui/layout/scroll'
import { useTheme } from '../../ui/theme'
import {
  createConversationScroll,
  invertedReadingAnchorMinIndex,
} from '../conversation/state/scroll'
import { applyOlderReplicaPage, olderReplicaPageFit, replacedReplicaWindow } from './replica-window'

type Message = Task['messages'][number]

const ReplicaMessage = memo(function ReplicaMessage({ message }: { message: Message }) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()
  return (
    <View style={{ paddingVertical: 12 }}>
      <Text style={styles.muted}>
        {message.role === 'user' ? uiText('You') : uiText('Assistant')}
      </Text>
      <Text selectable>{message.text}</Text>
    </View>
  )
})
const renderMessage: ListRenderItem<Message> = ({ item }) => <ReplicaMessage message={item} />
const messageKey = (message: Message) => message.id

const readingPositionConfigs = [
  { minIndexForVisible: 0 },
  { minIndexForVisible: 1 },
  { minIndexForVisible: 2 },
] as const
const listContentStyle = { paddingHorizontal: 16, paddingVertical: 8 }

const selectReplicatedRuntime = (runtime: Runtime) => ({
  read: runtime.read,
  connected: runtime.connected,
})

export function ReplicatedThread({ task, onBack }: { task: Task; onBack: () => void }) {
  const uiText = useInterfaceText()

  const { read, connected } = useSelectedRuntime(runtimeProvider, selectReplicatedRuntime)
  const { styles } = useTheme()
  const [view, setView] = useState(task)
  const [paging, setPaging] = useState(false)
  const pagingRef = useRef(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const scroll = useMemo(() => createConversationScroll({ inverted: true }), [task.id])
  const offset = useRef(0)
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
  const [scrolling, setScrolling] = useState(false)
  const scrollingRef = useRef(false)
  const draggingRef = useRef(false)
  const [frozenMessages, setFrozenMessages] = useState<readonly Message[] | null>(null)
  const frozenRef = useRef(false)
  const liveMessagesRef = useRef(view.messages)
  const unfreezeFrame = useRef<number | null>(null)
  const unfreezeSecondFrame = useRef<number | null>(null)
  const momentumFallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const momentumIdleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clearMomentumFallback = useCallback(() => {
    if (momentumFallback.current !== undefined) {
      clearTimeout(momentumFallback.current)
      momentumFallback.current = undefined
    }
  }, [])
  const clearMomentumIdle = useCallback(() => {
    if (momentumIdleTimer.current !== undefined) {
      clearTimeout(momentumIdleTimer.current)
      momentumIdleTimer.current = undefined
    }
  }, [])
  const cancelUnfreeze = useCallback(() => {
    if (unfreezeFrame.current !== null) {
      cancelAnimationFrame(unfreezeFrame.current)
      unfreezeFrame.current = null
    }
    if (unfreezeSecondFrame.current !== null) {
      cancelAnimationFrame(unfreezeSecondFrame.current)
      unfreezeSecondFrame.current = null
    }
  }, [])
  useEffect(
    () => () => {
      clearMomentumFallback()
      clearMomentumIdle()
      cancelUnfreeze()
    },
    [clearMomentumFallback, clearMomentumIdle, cancelUnfreeze],
  )
  const syncStreamFrozen = useCallback(
    (next: boolean) => {
      cancelUnfreeze()
      if (frozenRef.current === next) return
      frozenRef.current = next
      setFrozenMessages(next ? liveMessagesRef.current : null)
    },
    [cancelUnfreeze],
  )
  const syncFollowing = useCallback((next: boolean) => {
    if (followingRef.current === next) return
    followingRef.current = next
    setFollowing(next)
  }, [])
  const syncScrolling = useCallback((next: boolean) => {
    if (scrollingRef.current === next) return
    scrollingRef.current = next
    setScrolling(next)
  }, [])
  useEffect(() => {
    if (scrolling || !frozenMessages) return
    if (following) {
      syncStreamFrozen(false)
      return
    }
    cancelUnfreeze()
    unfreezeFrame.current = requestAnimationFrame(() => {
      unfreezeFrame.current = null
      unfreezeSecondFrame.current = requestAnimationFrame(() => {
        unfreezeSecondFrame.current = null
        if (!scrollingRef.current) syncStreamFrozen(false)
      })
    })
    return cancelUnfreeze
  }, [scrolling, frozenMessages, following, cancelUnfreeze, syncStreamFrozen])
  const list = useRef<RNFlatList<Message>>(null)
  const latest = useCallback(() => {
    draggingRef.current = false
    clearMomentumFallback()
    clearMomentumIdle()
    offset.current = 0
    const destination = scroll.latest() ?? 0
    syncScrolling(false)
    syncStreamFrozen(false)
    syncFollowing(true)
    list.current?.scrollToOffset({ offset: destination, animated: false })
  }, [
    clearMomentumFallback,
    clearMomentumIdle,
    scroll,
    syncScrolling,
    syncStreamFrozen,
    syncFollowing,
  ])
  const shown = useRef(view.messages)
  const shownView = useRef(view)
  useLayoutEffect(() => {
    shownView.current = view
    liveMessagesRef.current = view.messages
  })
  const readGeneration = useRef(0)
  const owner = task.replica
  useEffect(() => {
    setView((current) => mergeThreadReplicaPage(current, task))
  }, [task])
  useEffect(() => {
    if (!owner || !connected) return
    const generation = ++readGeneration.current
    let cancelled = false
    void read(
      '/api/threads/replica/read',
      { ownerRuntimeId: owner.ownerRuntimeId, threadId: owner.threadId },
      threadReplicaPageSchema,
    )
      .then(({ task: latest }) => {
        if (!cancelled && generation === readGeneration.current) {
          setView((current) => mergeThreadReplicaPage(current, latest))
          setError('')
        }
      })
      .catch((error: unknown) => {
        if (!cancelled && generation === readGeneration.current)
          setError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      cancelled = true
    }
  }, [owner?.ownerRuntimeId, owner?.threadId, task.historyRevision, reload, connected, read])
  const before = view.historyBefore
  const older = useCallback(async () => {
    // Reaching the start fires repeatedly while a page is in flight; request each page once.
    if (!owner || !before || pagingRef.current) return
    pagingRef.current = true
    // Never cancel a newest-page read: it may carry a gap reset that supersedes this page.
    setPaging(true)
    setError('')
    try {
      const result = await read(
        '/api/threads/replica/read',
        { ownerRuntimeId: owner.ownerRuntimeId, threadId: owner.threadId, before },
        threadReplicaPageSchema,
      )
      const fit = olderReplicaPageFit(shownView.current, result.task, before)
      if (fit === 'newer-revision') setReload((value) => value + 1)
      if (fit !== 'apply') return
      // The updater checks again against updates that are not committed yet.
      setView((current) => applyOlderReplicaPage(current, result.task, before))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      pagingRef.current = false
      setPaging(false)
    }
  }, [owner?.ownerRuntimeId, owner?.threadId, before, read])
  // The inverted list starts at the newest message; older pages append at its visual top.
  const displayedMessages = frozenMessages ?? view.messages
  const newestFirst = useMemo(() => [...displayedMessages].reverse(), [displayedMessages])
  const preserveReadingPosition =
    readingPositionConfigs[invertedReadingAnchorMinIndex(newestFirst.map((message) => message.id))]!
  // A gap reset or history rewrite replaces the window; the reader returns to its newest message.
  useEffect(() => {
    const previous = shown.current
    shown.current = view.messages
    if (!replacedReplicaWindow(previous, view.messages)) return
    latest()
  }, [view.messages, latest])
  const handleLayout = useCallback(
    ({ nativeEvent }: { nativeEvent: { layout: { height: number } } }) => {
      const destination = scroll.viewport(nativeEvent.layout.height)
      if (destination !== undefined)
        list.current?.scrollToOffset({ offset: destination, animated: false })
    },
    [scroll],
  )
  const handleContentSizeChange = useCallback(
    (_width: number, height: number) => {
      const destination = scroll.content(height)
      if (destination !== undefined)
        list.current?.scrollToOffset({ offset: destination, animated: false })
    },
    [scroll],
  )
  const scheduleMomentumIdle = useCallback(() => {
    clearMomentumIdle()
    momentumIdleTimer.current = setTimeout(() => {
      momentumIdleTimer.current = undefined
      if (draggingRef.current || !scrollingRef.current) return
      scroll.endInteraction(offset.current)
      syncFollowing(scroll.following)
      syncScrolling(false)
    }, 400)
  }, [clearMomentumIdle, scroll, syncFollowing, syncScrolling])
  const recordScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = nativeEvent.contentOffset.y
      offset.current = y
      scroll.scroll(y)
      syncFollowing(scroll.following)
      if (!draggingRef.current && scrollingRef.current) scheduleMomentumIdle()
      if (scroll.anchored && y > 1) list.current?.scrollToOffset({ offset: 0, animated: false })
    },
    [scroll, syncFollowing, scheduleMomentumIdle],
  )
  const beginDrag = useCallback(() => {
    draggingRef.current = true
    clearMomentumFallback()
    clearMomentumIdle()
    scroll.beginInteraction()
    syncStreamFrozen(true)
    syncScrolling(true)
  }, [clearMomentumFallback, clearMomentumIdle, scroll, syncStreamFrozen, syncScrolling])
  const beginMomentum = useCallback(() => {
    draggingRef.current = false
    clearMomentumFallback()
    scroll.beginMomentum()
    if (scroll.interacting) {
      syncStreamFrozen(true)
      scheduleMomentumIdle()
    } else {
      clearMomentumIdle()
    }
    syncScrolling(scroll.interacting)
  }, [
    clearMomentumFallback,
    clearMomentumIdle,
    scheduleMomentumIdle,
    scroll,
    syncStreamFrozen,
    syncScrolling,
  ])
  const endDrag = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      draggingRef.current = false
      const y = nativeEvent.contentOffset.y
      offset.current = y
      scroll.endDrag(y, nativeEvent.velocity?.y, nativeEvent.targetContentOffset?.y)
      syncFollowing(scroll.following)
      clearMomentumFallback()
      clearMomentumIdle()
      if (scroll.interacting) {
        syncScrolling(true)
        momentumFallback.current = setTimeout(() => {
          momentumFallback.current = undefined
          scroll.settleDragFallback(offset.current)
          syncFollowing(scroll.following)
          syncScrolling(false)
        }, 150)
      } else {
        syncScrolling(false)
      }
    },
    [clearMomentumFallback, clearMomentumIdle, scroll, syncFollowing, syncScrolling],
  )
  const endMomentum = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      draggingRef.current = false
      clearMomentumFallback()
      clearMomentumIdle()
      const y = nativeEvent.contentOffset.y
      offset.current = y
      scroll.endInteraction(y)
      syncFollowing(scroll.following)
      syncScrolling(false)
    },
    [clearMomentumFallback, clearMomentumIdle, scroll, syncFollowing, syncScrolling],
  )
  const loadOlder = useCallback(() => {
    if (connected && !error) void older()
  }, [connected, error, older])
  // Always keep a footer view mounted so MVCP with minIndexForVisible: 1 has a stable anchor
  // even when only one message is loaded in the inverted list.
  const listFooter = useMemo(
    () => (
      <View collapsable={false} style={{ minHeight: 1 }}>
        {before ? (
          <Action
            label={uiText('Load older messages')}
            disabled={!connected || paging}
            onPress={() => void older()}
          />
        ) : null}
      </View>
    ),
    [before, uiText, connected, paging, older],
  )
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={view.title}
        subtitle={owner?.ownerName}
        leading={<HeaderBackButton onPress={onBack} />}
      />
      <View style={[styles.content, { paddingBottom: 8 }]}>
        <Text style={styles.muted}>
          {owner?.projectName} · {view.status}
        </Text>
        <Text style={styles.muted}>
          <InterfaceText values={{ value0: owner?.ownerName }}>
            {'Stored recovery copy. Connect to {value0} to continue this thread.'}
          </InterfaceText>
        </Text>
        <View style={styles.row}>
          <Action
            label={uiText('Refresh messages')}
            disabled={!connected}
            onPress={() => setReload((value) => value + 1)}
          />
        </View>
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {!view.messages.length && (
          <Text style={styles.muted}>
            <InterfaceText>{'No messages are stored in this recovery copy.'}</InterfaceText>
          </Text>
        )}
      </View>
      <View style={{ flex: 1 }}>
        <FlatList
          ref={list}
          style={{ flex: 1 }}
          contentContainerStyle={listContentStyle}
          keyboardShouldPersistTaps="handled"
          data={newestFirst}
          inverted
          automaticallyAdjustContentInsets={false}
          scrollIndicatorInsets={{ top: 0, bottom: 0, right: 1 }}
          renderItem={renderMessage}
          keyExtractor={messageKey}
          initialNumToRender={12}
          maxToRenderPerBatch={4}
          updateCellsBatchingPeriod={60}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          // Keep native MVCP active while paused on older messages, but disable during
          // active drag/deceleration so Fabric never kills iOS scroll momentum mid-flick.
          maintainVisibleContentPosition={
            following || scrolling ? undefined : preserveReadingPosition
          }
          onLayout={handleLayout}
          onContentSizeChange={handleContentSizeChange}
          onScrollBeginDrag={beginDrag}
          onMomentumScrollBegin={beginMomentum}
          onScroll={recordScroll}
          onScrollEndDrag={endDrag}
          onMomentumScrollEnd={endMomentum}
          scrollEventThrottle={16}
          onEndReached={loadOlder}
          onEndReachedThreshold={1.5}
          // An inverted list renders its footer above the oldest loaded message.
          ListFooterComponent={listFooter}
        />
        {!following && (
          <View
            pointerEvents="box-none"
            style={{
              position: 'absolute',
              bottom: 12,
              left: 0,
              right: 0,
              alignItems: 'center',
            }}
          >
            <Pill
              testID="Latest message"
              icon="down"
              label={uiText('Latest message')}
              onPress={latest}
            />
          </View>
        )}
      </View>
    </View>
  )
}
