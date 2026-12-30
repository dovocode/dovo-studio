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
import { HeaderBackButton, ScreenHeader } from '../../ui/layout/screen-header'
import { AppFlatList as FlatList } from '../../ui/layout/scroll'
import { useTheme } from '../../ui/theme'
import { applyOlderReplicaPage, olderReplicaPageFit, replacedReplicaWindow } from './replica-window'

type Message = Task['messages'][number]
/** Within this distance of the newest message, new replies keep the reader at the live end. */
const followDistance = 48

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

const preserveReadingPosition = { minIndexForVisible: 0 }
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
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
  const [scrolling, setScrolling] = useState(false)
  const scrollingRef = useRef(false)
  const momentumFallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clearMomentumFallback = useCallback(() => {
    if (momentumFallback.current !== undefined) {
      clearTimeout(momentumFallback.current)
      momentumFallback.current = undefined
    }
  }, [])
  useEffect(() => clearMomentumFallback, [clearMomentumFallback])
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
  const list = useRef<RNFlatList<Message>>(null)
  const shown = useRef(view.messages)
  const shownView = useRef(view)
  useLayoutEffect(() => {
    shownView.current = view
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
  const newestFirst = useMemo(() => [...view.messages].reverse(), [view.messages])
  // A gap reset or history rewrite replaces the window; the reader returns to its newest message.
  useEffect(() => {
    const previous = shown.current
    shown.current = view.messages
    if (!replacedReplicaWindow(previous, view.messages)) return
    clearMomentumFallback()
    syncScrolling(false)
    syncFollowing(true)
    list.current?.scrollToOffset({ offset: 0, animated: false })
  }, [view.messages, clearMomentumFallback, syncScrolling, syncFollowing])
  const recordScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) =>
      syncFollowing(nativeEvent.contentOffset.y <= followDistance),
    [syncFollowing],
  )
  const beginDrag = useCallback(() => {
    clearMomentumFallback()
    syncScrolling(true)
  }, [clearMomentumFallback, syncScrolling])
  const beginMomentum = useCallback(() => {
    clearMomentumFallback()
    syncScrolling(true)
  }, [clearMomentumFallback, syncScrolling])
  const endDrag = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = nativeEvent.contentOffset.y
      const velocity = nativeEvent.velocity?.y ?? 0
      const target = nativeEvent.targetContentOffset?.y ?? y
      syncFollowing(y <= followDistance)
      const decelerating = Math.abs(velocity) > 0.01 || Math.abs(target - y) > 1
      clearMomentumFallback()
      if (decelerating) {
        momentumFallback.current = setTimeout(() => {
          momentumFallback.current = undefined
          syncScrolling(false)
        }, 150)
      } else {
        syncScrolling(false)
      }
    },
    [clearMomentumFallback, syncFollowing, syncScrolling],
  )
  const endMomentum = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      clearMomentumFallback()
      syncFollowing(nativeEvent.contentOffset.y <= followDistance)
      syncScrolling(false)
    },
    [clearMomentumFallback, syncFollowing, syncScrolling],
  )
  const loadOlder = useCallback(() => {
    if (connected && !error) void older()
  }, [connected, error, older])
  const listFooter = useMemo(
    () =>
      before ? (
        <Action
          label={uiText('Load older messages')}
          disabled={!connected || paging}
          onPress={() => void older()}
        />
      ) : undefined,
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
      <FlatList
        ref={list}
        style={{ flex: 1 }}
        contentContainerStyle={listContentStyle}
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
        onScrollBeginDrag={beginDrag}
        onMomentumScrollBegin={beginMomentum}
        onScroll={recordScroll}
        onScrollEndDrag={endDrag}
        onMomentumScrollEnd={endMomentum}
        scrollEventThrottle={100}
        onEndReached={loadOlder}
        onEndReachedThreshold={1.5}
        // An inverted list renders its footer above the oldest loaded message.
        ListFooterComponent={listFooter}
      />
    </View>
  )
}
