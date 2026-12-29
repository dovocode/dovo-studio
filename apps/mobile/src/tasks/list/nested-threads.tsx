import { threadInputLabel, useInterfaceText } from '@dovo/studio-core/interface-language'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { memo, useState } from 'react'
import { View } from 'react-native'
import { Pressable } from './thread-pressable'
import {
  formatThreadAge,
  modelDisplayName,
  threadTreeSummary,
  threadInputSummary,
  threadChildRows,
  visibleThreadChildren,
  nativeOverflowFailures,
  threadNeedsInput,
  threadPhaseLabel,
  type NestedThread,
} from '@dovo/protocol'
import * as runtimeContext from '../../runtime/connection/context'
import { useRuntimeLiveRef } from '../../runtime/connection/selector'
import { openNestedThread } from './open-nested-thread'
import type { OpenThreadInInspector } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { useTheme } from '../../ui/theme'
import { compareChildModelMetadata } from './child-model-comparison'

/** Reuse the saved relationship when navigating, including when the peer is offline. */
export const NestedThreads = memo(function NestedThreads({
  thread,
  disabled = false,
  searching = false,
  acknowledgedFailures = [],
  onAcknowledgeFailure,
  hideSummary = false,
  showFinished,
  hideFinishedToggle = false,
  selectedKey,
  beforeNavigate,
  onOpenChild,
}: {
  thread: NestedThread
  disabled?: boolean
  searching?: boolean
  acknowledgedFailures?: readonly string[]
  onAcknowledgeFailure?: (key: string) => void
  beforeNavigate?: (open: () => void) => void
  onOpenChild?: OpenThreadInInspector
  hideSummary?: boolean
  showFinished?: boolean
  hideFinishedToggle?: boolean
  selectedKey?: string
}) {
  const uiText = useInterfaceText()

  thread = {
    ...thread,
    children: threadChildRows({ ...thread, nativeAgents: undefined }),
    nativeAgents: undefined,
    linkedThreads: undefined,
  }
  const { colors, styles, highContrast } = useTheme()
  const runtimeRef = useRuntimeLiveRef(runtimeContext)
  const [expanded, setExpanded] = useState(true)
  const [finishedExpanded, setFinishedExpanded] = useState(false)
  const navigate = (child: NestedThread) => {
    const open = () =>
      openNestedThread(
        child,
        thread,
        runtimeRef.current.profiles,
        runtimeRef.current.overviews,
        onOpenChild,
      )
    if (beforeNavigate) beforeNavigate(open)
    else open()
  }
  const summary = threadTreeSummary(thread.children, acknowledgedFailures)
  if (!summary.total) return null
  const findFirstAttentionChild = (nodes: readonly NestedThread[]): NestedThread | undefined => {
    for (const node of nodes) {
      if (node.phase === 'needs-input' || threadNeedsInput(node)) return node
      const nested = findFirstAttentionChild(node.children)
      if (nested) return nested
    }
    return undefined
  }
  const firstAttentionChild = summary.attention
    ? findFirstAttentionChild(thread.children)
    : undefined
  const activeKeys = new Set(
    visibleThreadChildren(thread.children, true, acknowledgedFailures).map((child) => child.key),
  )
  const activeThreads = thread.children.filter((child) => activeKeys.has(child.key))
  const finishedThreads = thread.children.filter((child) => !activeKeys.has(child.key))
  const finishedOpen = searching || (showFinished ?? finishedExpanded)
  const open = hideSummary || searching || expanded
  const dotColor = (child: NestedThread) =>
    child.phase === 'failed'
      ? colors.error
      : child.phase === 'needs-input'
        ? colors.warning
        : child.phase === 'running' || child.phase === 'waiting'
          ? colors.accent
          : colors.muted
  const parts = [
    `${summary.total} spawned ${summary.total === 1 ? 'thread' : 'threads'}`,
    summary.running ? `${summary.running} running` : '',
    summary.attention && (open || !firstAttentionChild) ? `${summary.attention} needs input` : '',
    summary.waiting ? `${summary.waiting} waiting` : '',
    summary.failed ? `${summary.failed} failed` : '',
    summary.offline ? `${summary.offline} offline` : '',
  ].filter(Boolean)
  const renderChild = (child: NestedThread) => {
    const isSelected = selectedKey === child.key
    return (
      <View key={child.key}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Open child thread {value0}', { value0: child.title })}
          accessibilityHint={
            threadInputLabel(threadInputSummary(child, false), uiText) || undefined
          }
          disabled={disabled}
          style={({ pressed }) => ({
            paddingVertical: 8,
            paddingHorizontal: isSelected ? 8 : 2,
            borderRadius: 8,
            backgroundColor: isSelected || pressed ? colors.selection : 'transparent',
            gap: 3,
          })}
          onPress={() => {
            navigate(child)
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: dotColor(child),
                flexShrink: 0,
              }}
            />
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                fontWeight: '600',
                fontSize: 15,
                lineHeight: 19,
                color: child.phase === 'failed' ? colors.error : colors.text,
              }}
            >
              {child.title}
            </Text>
          </View>
          <Text
            numberOfLines={2}
            style={[styles.muted, { fontSize: 13, lineHeight: 17, paddingLeft: 13 }]}
          >
            {[
              child.computerName,
              child.projectName,
              child.executedModel ? modelDisplayName(child.executedModel) : '',
              child.nativeAgentKey && child.activity
                ? child.activity
                : threadInputLabel(threadInputSummary(child, false), uiText) ||
                  threadPhaseLabel(child) ||
                  (child.statusAt && formatThreadAge(Date.now() - Date.parse(child.statusAt))),
              child.nativeAgentKey ? 'Transcript only' : '',
              !child.online
                ? 'Offline · saved state'
                : child.paused && !child.nativeAgentKey
                  ? 'Monitor stopped'
                  : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {(child.requestedModel ||
            child.requestedEffort ||
            child.executedModel ||
            child.reportedEffort) &&
            (() => {
              const comparison = compareChildModelMetadata({
                requestedProvider: child.requestedProvider,
                requestedModel: child.requestedModel,
                requestedEffort: child.requestedEffort,
                reportedModel: child.executedModel,
                reportedEffort: child.reportedEffort,
                computerName: child.computerName,
              })
              return (
                <Text
                  numberOfLines={2}
                  style={[
                    styles.muted,
                    {
                      fontSize: 12,
                      lineHeight: 16,
                      paddingLeft: 13,
                      color:
                        comparison.relation === 'verified-fallback' ? colors.warning : colors.muted,
                    },
                  ]}
                >
                  {comparison.detailLine}
                </Text>
              )
            })()}
          {threadNeedsInput(child) && child.phase !== 'needs-input' && (
            <Text style={[styles.muted, { fontSize: 13, lineHeight: 17 }]}>
              <InterfaceText>{'Needs input in child work'}</InterfaceText>
            </Text>
          )}
          {child.partial && (
            <Text style={[styles.muted, { fontSize: 13, lineHeight: 17 }]}>
              <InterfaceText>{'Some child details unavailable'}</InterfaceText>
            </Text>
          )}
          {!!child.activity && !child.nativeAgentKey && (
            <Text numberOfLines={1} style={[styles.muted, { fontSize: 13, lineHeight: 17 }]}>
              {child.activity}
            </Text>
          )}
        </Pressable>
        {child.phase === 'failed' &&
          child.failureKey &&
          onAcknowledgeFailure &&
          !acknowledgedFailures.includes(child.failureKey) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Acknowledge failure')}
              disabled={disabled}
              style={{ minHeight: 44, paddingVertical: 12 }}
              onPress={() => onAcknowledgeFailure(child.failureKey!)}
            >
              <Text style={[styles.muted, { fontSize: 13, lineHeight: 18 }]}>
                <InterfaceText>{'Acknowledge failure'}</InterfaceText>
              </Text>
            </Pressable>
          )}
        {!!child.nativeAgentOverflow?.total && (
          <View style={{ paddingLeft: 12, gap: 4 }}>
            <Pressable
              accessibilityRole="button"
              disabled={disabled}
              onPress={() => navigate(child)}
              style={{ minHeight: 44, paddingVertical: 12 }}
            >
              <Text style={[styles.muted, { fontSize: 13, lineHeight: 18 }]}>
                <InterfaceText
                  values={{ value0: child.nativeAgentOverflow.total, value1: child.title }}
                >
                  {'Open {value0} additional agents in {value1}'}
                </InterfaceText>
              </Text>
            </Pressable>
            {!!child.nativeAgentOverflow.working && (
              <Text style={styles.muted}>
                <InterfaceText values={{ value0: child.nativeAgentOverflow.working }}>
                  {'{value0} working'}
                </InterfaceText>
              </Text>
            )}
            {nativeOverflowFailures(child, acknowledgedFailures) > 0 && (
              <Text style={{ color: colors.error }}>
                <InterfaceText
                  values={{ value0: nativeOverflowFailures(child, acknowledgedFailures) }}
                >
                  {'{value0} additional failures'}
                </InterfaceText>
              </Text>
            )}
            {child.nativeAgentOverflow.failureKey &&
              nativeOverflowFailures(child, acknowledgedFailures) > 0 &&
              onAcknowledgeFailure && (
                <Pressable
                  accessibilityRole="button"
                  disabled={disabled}
                  style={{ minHeight: 44, paddingVertical: 12 }}
                  onPress={() => onAcknowledgeFailure(child.nativeAgentOverflow!.failureKey!)}
                >
                  <Text style={[styles.muted, { fontSize: 13, lineHeight: 18 }]}>
                    <InterfaceText
                      values={{ value0: child.nativeAgentOverflow.failed, value1: child.title }}
                    >
                      {'Acknowledge {value0} additional failures in {value1}'}
                    </InterfaceText>
                  </Text>
                </Pressable>
              )}
          </View>
        )}
        <NestedThreads
          thread={child}
          beforeNavigate={beforeNavigate}
          onOpenChild={onOpenChild}
          disabled={disabled}
          searching={searching}
          showFinished={showFinished}
          hideFinishedToggle={hideFinishedToggle}
          selectedKey={selectedKey}
          acknowledgedFailures={acknowledgedFailures}
          onAcknowledgeFailure={onAcknowledgeFailure}
        />
      </View>
    )
  }
  return (
    <View style={{ paddingHorizontal: hideSummary ? 0 : 12, paddingBottom: 4 }}>
      {!hideSummary && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Spawned threads for {value0}', { value0: thread.title })}
            accessibilityState={{ expanded: open }}
            aria-expanded={open}
            disabled={searching}
            onPress={() => setExpanded(!open)}
            style={[disclosureStyle, { flex: 1 }]}
          >
            <Text style={[styles.muted, { flexShrink: 1 }]}>{parts.join(' · ')}</Text>
            <Icon name={open ? 'down' : 'next'} size={12} color={colors.muted} />
          </Pressable>
          {!open && firstAttentionChild && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Needs input')}
              disabled={disabled}
              onPress={() => navigate(firstAttentionChild)}
              style={{
                minHeight: 32,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: colors.selection,
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.warning }}>
                {`${summary.attention} needs input`}
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {open && (
        <View
          style={{
            borderLeftWidth: highContrast ? 1 : 0.5,
            borderColor: colors.border,
            paddingLeft: 10,
          }}
        >
          {activeThreads.map(renderChild)}
          {!!finishedThreads.length && !hideFinishedToggle && (
            <View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('Finished threads for {value0}', {
                  value0: thread.title,
                })}
                accessibilityState={{ expanded: finishedOpen }}
                aria-expanded={finishedOpen}
                disabled={searching}
                onPress={() => setFinishedExpanded(!finishedOpen)}
                style={disclosureStyle}
              >
                <Text style={[styles.muted, { flexShrink: 1 }]}>
                  {uiText('{value0} Finished threads · {value1}', {
                    value0: '',
                    value1: finishedThreads.length,
                  }).trim()}
                </Text>
                <Icon name={finishedOpen ? 'down' : 'next'} size={12} color={colors.muted} />
              </Pressable>
              {finishedOpen && (
                <View style={{ paddingLeft: 10 }}>{finishedThreads.map(renderChild)}</View>
              )}
            </View>
          )}
          {!!finishedThreads.length && hideFinishedToggle && finishedOpen && (
            <View>{finishedThreads.map(renderChild)}</View>
          )}
        </View>
      )}
    </View>
  )
})

const disclosureStyle = {
  minHeight: 44,
  flexDirection: 'row',
  alignItems: 'center',
  gap: 6,
} as const
