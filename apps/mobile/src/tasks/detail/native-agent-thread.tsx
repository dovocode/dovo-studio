import { useNativeThreadHistory } from '@dovo/studio-core/native-thread-history'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Image,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import { AppScrollView as ScrollView, type AppScrollViewRef } from '../../ui/layout/scroll'
import { subagentMetadata, type Subagent } from '@dovo/protocol'
import { HeaderBackButton, ScreenHeader } from '../../ui/layout/screen-header'
import { Text } from '../../ui/content/text'
import { Markdown } from '../../ui/content/markdown'
import { Action } from '../../ui/controls/action'
import { Pill } from '../../ui/controls/pill'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useScreenActive } from '../../runtime/state/app-active'
import { useTheme } from '../../ui/theme'
import { createConversationScroll } from '../conversation/state/scroll'

function selectConnectedCall(runtime: Runtime) {
  return { connected: runtime.connected, call: runtime.call }
}

export function NativeAgentThread({
  taskId,
  agent,
  onClose,
  parentTitle,
}: {
  taskId: string
  agent: Subagent
  onClose: () => void
  parentTitle?: string
}) {
  const uiText = useInterfaceText()
  const { height: windowHeight } = useWindowDimensions()

  const { connected, call } = useSelectedRuntime(runtimeProvider, selectConnectedCall)
  const screenActive = useScreenActive()
  const { colors, styles, typography } = useTheme()
  const { page, error, busy, refresh, loadBefore } = useNativeThreadHistory(
    call,
    connected,
    taskId,
    agent,
    screenActive,
  )
  const scrollViewRef = useRef<AppScrollViewRef>(null)
  const scroll = useMemo(() => createConversationScroll(), [taskId, agent.id])
  const offset = useRef(0)
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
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
  const move = useCallback((destination: number | undefined) => {
    if (destination === undefined) return
    scrollViewRef.current?.scrollTo({ y: destination, animated: false })
  }, [])
  const latest = useCallback(() => {
    clearMomentumFallback()
    const destination = scroll.latest()
    syncFollowing(true)
    if (destination !== undefined) move(destination)
    else scrollViewRef.current?.scrollToEnd({ animated: false })
  }, [clearMomentumFallback, move, scroll, syncFollowing])
  const handleLayout = useCallback(
    ({ nativeEvent }: { nativeEvent: { layout: { height: number } } }) => {
      move(scroll.viewport(nativeEvent.layout.height))
    },
    [move, scroll],
  )
  const handleContentSizeChange = useCallback(
    (_width: number, height: number) => {
      move(scroll.content(height))
    },
    [move, scroll],
  )
  const handleScrollBeginDrag = useCallback(() => {
    clearMomentumFallback()
    scroll.beginInteraction()
  }, [clearMomentumFallback, scroll])
  const handleMomentumScrollBegin = useCallback(() => {
    clearMomentumFallback()
    scroll.beginMomentum()
  }, [clearMomentumFallback, scroll])
  const handleScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = nativeEvent.contentOffset.y
      offset.current = y
      scroll.scroll(y)
      syncFollowing(scroll.following)
    },
    [scroll, syncFollowing],
  )
  const handleScrollEndDrag = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = nativeEvent.contentOffset.y
      offset.current = y
      scroll.endDrag(y, nativeEvent.velocity?.y, nativeEvent.targetContentOffset?.y)
      syncFollowing(scroll.following)
      clearMomentumFallback()
      if (scroll.interacting) {
        momentumFallback.current = setTimeout(() => {
          momentumFallback.current = undefined
          scroll.settleDragFallback(offset.current)
          syncFollowing(scroll.following)
        }, 150)
      }
    },
    [clearMomentumFallback, scroll, syncFollowing],
  )
  const handleMomentumScrollEnd = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      clearMomentumFallback()
      const y = nativeEvent.contentOffset.y
      offset.current = y
      scroll.endInteraction(y)
      syncFollowing(scroll.following)
    },
    [clearMomentumFallback, scroll, syncFollowing],
  )
  return (
    <View style={{ flex: 1 }} accessibilityLabel={uiText('Native agent thread')}>
      <ScreenHeader
        title={agent.name}
        scrollUnder
        leading={<HeaderBackButton label={uiText('Back to agents')} onPress={onClose} />}
        buttons={[
          {
            label: uiText('Refresh thread'),
            icon: 'refresh',
            disabled: !connected || busy,
            onPress: refresh,
          },
        ]}
      />
      <View style={{ flex: 1 }}>
        <ScrollView
          ref={scrollViewRef}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, gap: 12 }}
          accessibilityLabel={uiText('Native agent thread')}
          onLayout={handleLayout}
          onContentSizeChange={handleContentSizeChange}
          onScrollBeginDrag={handleScrollBeginDrag}
          onMomentumScrollBegin={handleMomentumScrollBegin}
          onScroll={handleScroll}
          onScrollEndDrag={handleScrollEndDrag}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          scrollEventThrottle={64}
        >
          {!connected && (
            <Text style={styles.muted}>
              <InterfaceText>{'Reconnect to load this native thread.'}</InterfaceText>
            </Text>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={{ color: colors.error }}>
              {error}
            </Text>
          )}
          {!!page?.notice && <Text style={styles.muted}>{page.notice}</Text>}
          {!!page?.before && (
            <Action
              secondary
              label={uiText('Load older messages')}
              disabled={!connected || busy}
              onPress={() => loadBefore(page.before)}
            />
          )}
          {busy && (
            <Text style={styles.muted}>
              <InterfaceText>{'Loading thread…'}</InterfaceText>
            </Text>
          )}
          {page?.entries.map((entry) => (
            <View
              key={entry.id}
              style={
                entry.role === 'user'
                  ? {
                      alignSelf: 'flex-end',
                      maxWidth: '88%',
                      paddingHorizontal: 13,
                      paddingVertical: 9,
                      borderRadius: 18,
                      backgroundColor: colors.elevated,
                    }
                  : { gap: 5 }
              }
            >
              {entry.image && (
                <Image
                  source={{ uri: `data:${entry.image.mime};base64,${entry.image.data}` }}
                  accessibilityLabel={uiText('Generated image')}
                  style={{
                    width: '100%',
                    height: Math.max(160, Math.min(280, Math.round(windowHeight * 0.35))),
                  }}
                  resizeMode="contain"
                />
              )}
              {entry.role === 'tool' || entry.role === 'reasoning' ? (
                <>
                  <Text style={styles.muted}>
                    {entry.label ||
                      (entry.role === 'reasoning' ? uiText('Reasoning') : uiText('Tool'))}
                  </Text>
                  <Text
                    selectable
                    style={{
                      color: colors.muted,
                      fontFamily: typography?.monospaceFontFamily,
                      fontSize: 13,
                    }}
                  >
                    {entry.text}
                  </Text>
                </>
              ) : (
                <Markdown text={entry.text} taskId={taskId} />
              )}
            </View>
          ))}
          {page && !page.entries.length && (
            <Text style={styles.muted}>
              <InterfaceText>{'No conversation messages are available.'}</InterfaceText>
            </Text>
          )}
        </ScrollView>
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
      <Text
        style={[styles.muted, { padding: 16, borderTopWidth: 0.5, borderTopColor: colors.border }]}
      >
        <InterfaceText
          values={{
            value0: parentTitle && `${parentTitle} · `,
            value1: subagentMetadata(agent) || agent.provider,
            value2: agent.status,
          }}
        >
          {'{value0}{value1} · {value2} · Read only'}
        </InterfaceText>
      </Text>
    </View>
  )
}
