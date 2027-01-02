import {
  OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE,
  activeNestedSubagents,
  formatThreadAge,
  threadInputSummary,
  threadNeedsInput,
  threadPhaseLabel,
  type ActiveNestedSubagentRow,
  type NestedThread,
} from '@dovo/protocol'
import { threadInputLabel, useInterfaceText } from '@dovo/studio-core/interface-language'
import { memo, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import * as runtimeContext from '../../runtime/connection/context'
import { useRuntimeLiveRef } from '../../runtime/connection/selector'
import type { OpenThreadInInspector } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { AppScrollView } from '../../ui/layout/scroll'
import { useTheme } from '../../ui/theme'
import { openNestedThread } from './open-nested-thread'
import { Pressable } from './thread-pressable'

const ACTIVE_SUBAGENT_ROW_HEIGHT = 36
const ACTIVE_SUBAGENT_ROW_GAP = 2
const ACTIVE_SUBAGENT_SCROLL_PADDING = 2
const ACTIVE_SUBAGENT_MAX_HEIGHT =
  OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE * ACTIVE_SUBAGENT_ROW_HEIGHT +
  (OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE - 1) * ACTIVE_SUBAGENT_ROW_GAP +
  ACTIVE_SUBAGENT_SCROLL_PADDING * 2

function ActiveNestedSubagentsView({
  thread,
  disabled = false,
  selectedKey,
  onOpenChild,
}: {
  thread?: NestedThread
  disabled?: boolean
  selectedKey?: string
  onOpenChild?: OpenThreadInInspector
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtimeRef = useRuntimeLiveRef(runtimeContext)
  const items = useMemo(() => activeNestedSubagents(thread), [thread])
  if (!thread || !items.length) return null
  const scrollable = items.length > OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE

  const openChild = (item: ActiveNestedSubagentRow) => {
    openNestedThread(
      item.thread,
      item.parent,
      runtimeRef.current.profiles,
      runtimeRef.current.overviews,
      onOpenChild,
    )
  }

  const renderRow = (item: ActiveNestedSubagentRow) => {
    const { thread: child, depth } = item
    const isSelected = selectedKey === child.key
    const needsInput = child.online && !child.paused && threadNeedsInput(child)
    const inputLabel = needsInput ? threadInputLabel(threadInputSummary(child, false), uiText) : ''
    const age =
      child.statusAt && Number.isFinite(Date.parse(child.statusAt))
        ? formatThreadAge(Math.max(0, Date.now() - Date.parse(child.statusAt)))
        : ''
    const statusLabel = needsInput
      ? inputLabel || uiText('Needs input')
      : !child.online
        ? uiText('Offline')
        : child.paused
          ? uiText('Paused')
          : child.phase === 'running'
            ? age || uiText('Working')
            : threadPhaseLabel(child) || age
    const statusHint = [
      inputLabel || threadPhaseLabel(child),
      child.computerName !== thread.computerName ? child.computerName : '',
      child.activity,
    ]
      .filter(Boolean)
      .join(' · ')
    const dotColor = needsInput
      ? colors.warning
      : child.phase === 'running' || child.phase === 'waiting'
        ? colors.accent
        : colors.muted
    const statusColor = needsInput
      ? colors.warning
      : child.phase === 'running'
        ? colors.accent
        : colors.muted
    return (
      <Pressable
        key={child.key}
        testID={`Active subagent ${child.threadId}`}
        accessibilityRole="button"
        accessibilityLabel={uiText('Open child thread {value0}', { value0: child.title })}
        accessibilityHint={statusHint || undefined}
        accessibilityState={{ disabled, selected: isSelected }}
        disabled={disabled}
        onPress={() => openChild(item)}
        style={({ pressed }) => ({
          height: ACTIVE_SUBAGENT_ROW_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          borderRadius: 8,
          paddingLeft: 8 + Math.min(depth, 3) * 12,
          paddingRight: 8,
          backgroundColor: isSelected || pressed ? colors.selection : 'transparent',
        })}
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: dotColor,
            flexShrink: 0,
          }}
        />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 17,
            fontWeight: '500',
            color: colors.text,
          }}
        >
          {child.title}
        </Text>
        {!!statusLabel && (
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 0,
              maxWidth: '45%',
              fontSize: 12,
              lineHeight: 16,
              fontWeight: needsInput ? '600' : '400',
              fontVariant: ['tabular-nums'],
              color: statusColor,
            }}
          >
            {statusLabel}
          </Text>
        )}
      </Pressable>
    )
  }

  return (
    <View
      testID="Active subagents"
      accessibilityLabel={uiText('Active subagents for {value0}', { value0: thread.title })}
      style={{
        marginLeft: 20,
        marginRight: 10,
        marginBottom: 6,
        borderLeftWidth: highContrast ? 1 : StyleSheet.hairlineWidth,
        borderLeftColor: colors.border,
        paddingLeft: 8,
      }}
    >
      {scrollable ? (
        <AppScrollView
          testID="Active subagents list"
          nestedScrollEnabled
          showsVerticalScrollIndicator
          style={{ maxHeight: ACTIVE_SUBAGENT_MAX_HEIGHT }}
          contentContainerStyle={{
            gap: ACTIVE_SUBAGENT_ROW_GAP,
            paddingVertical: ACTIVE_SUBAGENT_SCROLL_PADDING,
          }}
        >
          {items.map(renderRow)}
        </AppScrollView>
      ) : (
        <View testID="Active subagents list" style={{ gap: ACTIVE_SUBAGENT_ROW_GAP }}>
          {items.map(renderRow)}
        </View>
      )}
      {scrollable && (
        <Text
          testID="Active subagents count"
          style={[
            styles.muted,
            {
              fontSize: 12,
              lineHeight: 16,
              paddingLeft: 8,
              paddingTop: 2,
              fontVariant: ['tabular-nums'],
            },
          ]}
        >
          {uiText('{value0} active', { value0: items.length })}
        </Text>
      )}
    </View>
  )
}

export const ActiveNestedSubagents = memo(ActiveNestedSubagentsView)
