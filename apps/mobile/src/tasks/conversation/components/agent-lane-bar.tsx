import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import {
  agentThreadPageSchema,
  checkpointFileCount,
  deriveAgentSubthreadBarState,
  formatWorkerStatusLabel,
  nativeAgentWorking,
  projectLinkedAgentRuns,
  responses,
  type AgentThreadEvent,
  type LinkedAgentRun,
  type Task,
} from '@dovo/protocol'
import { Effect } from 'effect'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { triggerSelectionHaptic } from '../../../ui/haptics'
import { Sheet } from '../../../ui/layout/sheet'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

function formatEventSummary(
  event: AgentThreadEvent,
  uiText: ReturnType<typeof useInterfaceText>,
): { label: string; body: string } {
  switch (event.kind) {
    case 'child-result':
      return {
        label: uiText('{value0} · {value1}', {
          value0: event.childTitle,
          value1: uiText(formatWorkerStatusLabel(event.status)),
        }),
        body: event.text,
      }
    case 'child-question':
      return {
        label: uiText('Helper question · {value0}', { value0: event.childTitle }),
        body: event.text,
      }
    case 'watch-update':
      return {
        label: uiText('Watched thread · {value0}', { value0: event.title }),
        body: event.text,
      }
    case 'mid-turn-fork':
      return {
        label:
          event.delivery === 'queued'
            ? uiText('Queued next')
            : event.steered
              ? uiText('Applied to current work')
              : uiText('Work kept running'),
        body:
          event.directive ??
          (event.delivery === 'queued'
            ? uiText('Queued for the next turn.')
            : event.steered
              ? uiText('Applied to the current work.')
              : uiText('Replied while work kept running.')),
      }
    case 'agent-routed':
      return {
        label:
          event.delivery === 'started'
            ? uiText('Started work')
            : event.delivery === 'steered'
              ? uiText('Applied to current work')
              : event.delivery === 'queued'
                ? uiText('Queued next')
                : event.delivery === 'answered'
                  ? uiText('Replied while working')
                  : event.delivery === 'failed'
                    ? uiText('Run failed')
                    : uiText('Completed'),
        body: event.summary || '',
      }
    case 'assistant-message':
      return {
        label: event.trigger === 'subagent' ? uiText('Helper wakeup') : uiText('Work step'),
        body: '',
      }
  }
}

/**
 * Single thumb-zone pill rendered right above the mobile composer whenever linked work is active,
 * waiting on a decision, or has settled provenance to inspect.
 */
export function MobileWorkPill({
  task,
  agentSubthread,
  routingEnabled = false,
  connected,
  activeSubagents,
  needsApproval,
  needsInput,
  onPress,
}: {
  task: Task
  agentSubthread?: Task
  routingEnabled?: boolean
  connected: boolean
  activeSubagents: number
  needsApproval?: boolean
  needsInput?: boolean
  onPress: () => void
}) {
  const { colors, styles } = useTheme()
  const uiText = useInterfaceText()

  const barState = deriveAgentSubthreadBarState({
    routingEnabled,
    mainTask: task,
    agentSubthread,
    activeSubagents,
    fileCount: agentSubthread?.files.length ?? task.files.length,
    needsApproval,
    needsInput,
    hasAgentEvents: (task.agentThreadEventCount ?? 0) > 0,
  })

  if (!barState.visible) return null

  const needsDecision = barState.phase === 'needs-approval' || barState.phase === 'needs-input'
  const dotColor = needsDecision
    ? colors.warning
    : barState.phase === 'failed'
      ? colors.error
      : barState.phase === 'routing' || barState.phase === 'working'
        ? colors.accent
        : barState.phase === 'ready'
          ? colors.success
          : colors.muted

  const label = connected ? barState.headline || uiText('Work') : uiText('Offline')

  return (
    <View style={{ paddingHorizontal: 14, paddingBottom: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={barState.detail ? `${label} · ${barState.detail}` : label}
        onPress={() => {
          triggerSelectionHaptic()
          onPress()
        }}
        style={{
          minHeight: 40,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: needsDecision ? colors.warning : colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 14,
          paddingVertical: 8,
        }}
      >
        <View
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: dotColor,
          }}
        />
        <Text
          numberOfLines={1}
          style={{ fontSize: 12, fontWeight: '600', color: colors.text, flexShrink: 0 }}
        >
          {label}
        </Text>
        {connected && !!barState.detail && (
          <Text numberOfLines={1} style={[styles.muted, { fontSize: 11, flex: 1 }]}>
            {barState.detail}
          </Text>
        )}
        <Text
          style={{
            fontSize: 11,
            fontWeight: '600',
            color: needsDecision ? colors.warning : colors.muted,
            marginLeft: 'auto',
          }}
        >
          {needsDecision ? uiText('Review') : uiText('Steps')}
        </Text>
      </Pressable>
    </View>
  )
}

/**
 * Native bottom sheet for inspecting live work (`NOW` + `Helpers`), run-scoped deduplicated steps
 * via `projectLinkedAgentRuns`, and an optional collapsible activity log.
 */
export function MobileWorkSheet({
  task,
  agentSubthread,
  connected,
  callEffect,
  activeSubagents,
  needsApproval,
  needsInput,
  decisionContent,
  onOpenSubagent,
  onClose,
}: {
  task: Task
  agentSubthread?: Task
  connected: boolean
  callEffect: <A, I = A>(
    path: string,
    input: unknown,
    schema: import('effect').Schema.Codec<A, I>,
  ) => Effect.Effect<A, unknown>
  activeSubagents: number
  needsApproval?: boolean
  needsInput?: boolean
  decisionContent?: ReactNode
  onOpenSubagent?: (threadId: string) => void
  onClose: () => void
}) {
  const { colors, styles } = useTheme()
  const uiText = useInterfaceText()
  const [events, setEvents] = useState<readonly AgentThreadEvent[]>([])
  const [logOpen, setLogOpen] = useState(false)
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [stoppingId, setStoppingId] = useState<string | null>(null)
  const runs = useMemo<LinkedAgentRun[]>(
    () => projectLinkedAgentRuns(task, agentSubthread),
    [task, agentSubthread],
  )
  const [selectedRunId, setSelectedRunId] = useState<string | undefined>(undefined)

  useEffect(() => {
    setSelectedRunId(undefined)
    setEvents([])
    setLogOpen(false)
    setExpandedIds(new Set())
  }, [task.id])

  useEffect(() => {
    if (!connected) return
    let live = true
    void Effect.runPromise(
      callEffect('/api/tasks/agent-thread', { id: task.id, limit: 40 }, agentThreadPageSchema),
    )
      .then((page) => {
        if (live) setEvents(page.events)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [connected, callEffect, task.id, task.agentThreadRevision, task.agentThreadEventCount])

  const activeRun = useMemo(() => {
    if (!runs.length) return undefined
    if (selectedRunId) {
      const found = runs.find((run) => run.id === selectedRunId)
      if (found) return found
    }
    return runs.find((run) => run.status === 'running') ?? runs.at(-1)
  }, [runs, selectedRunId])

  const activeRunIndex = activeRun ? runs.findIndex((run) => run.id === activeRun.id) : -1
  const prevRun = activeRunIndex > 0 ? runs[activeRunIndex - 1] : undefined
  const nextRun =
    activeRunIndex >= 0 && activeRunIndex < runs.length - 1 ? runs[activeRunIndex + 1] : undefined

  const barState = deriveAgentSubthreadBarState({
    routingEnabled: Boolean(agentSubthread),
    mainTask: task,
    agentSubthread,
    activeSubagents,
    fileCount: agentSubthread?.files.length ?? task.files.length,
    needsApproval,
    needsInput,
    hasAgentEvents: (task.agentThreadEventCount ?? 0) > 0,
  })
  const subagents = agentSubthread?.subagents?.length
    ? agentSubthread.subagents
    : (task.subagents ?? [])
  const liveActivity = agentSubthread?.activity || task.activity

  const toggleExpanded = (id: string) => {
    setExpandedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <Sheet title={uiText('Work')} onClose={onClose}>
      <View style={{ gap: 14, paddingBottom: 20 }}>
        {!!decisionContent && <View style={{ gap: 10 }}>{decisionContent}</View>}
        {/* NOW summary card pinned at top */}
        <View
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            padding: 12,
            gap: 10,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
              {connected ? barState.headline || uiText('Work') : uiText('Offline')}
            </Text>
            {!!barState.detail && (
              <Text numberOfLines={1} style={[styles.muted, { fontSize: 11, flexShrink: 1 }]}>
                {barState.detail}
              </Text>
            )}
          </View>

          {!!liveActivity && barState.agentWorking && (
            <Text style={[styles.muted, { fontSize: 12 }]}>{liveActivity}</Text>
          )}

          {subagents.length > 0 && (
            <View style={{ gap: 8 }}>
              <Text style={[styles.muted, { fontSize: 11, fontWeight: '600' }]}>
                {uiText('Helpers')}
              </Text>
              <View style={{ gap: 6 }}>
                {subagents.map((worker) => {
                  const workerWorking = nativeAgentWorking(worker) || worker.status === 'working'
                  const targetId = worker.taskId
                  return (
                    <View
                      key={worker.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.background,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                      }}
                    >
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: workerWorking
                            ? colors.accent
                            : worker.status === 'failed'
                              ? colors.error
                              : colors.success,
                        }}
                      />
                      <Pressable
                        disabled={!targetId || !onOpenSubagent}
                        onPress={() => targetId && onOpenSubagent?.(targetId)}
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        <Text
                          numberOfLines={1}
                          style={{ fontSize: 12, fontWeight: '600', color: colors.text }}
                        >
                          {worker.name}
                        </Text>
                        <Text numberOfLines={1} style={[styles.muted, { fontSize: 11 }]}>
                          {worker.activity || formatWorkerStatusLabel(worker.status)}
                        </Text>
                      </Pressable>
                      {workerWorking && targetId && connected && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={uiText('Stop')}
                          disabled={stoppingId === targetId}
                          onPress={() => {
                            triggerSelectionHaptic()
                            setStoppingId(targetId)
                            void Effect.runPromise(
                              callEffect('/api/tasks/cancel', { id: targetId }, responses.ok),
                            )
                              .catch(() => {})
                              .finally(() =>
                                setStoppingId((cur) => (cur === targetId ? null : cur)),
                              )
                          }}
                          style={{
                            minHeight: 32,
                            justifyContent: 'center',
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: colors.border,
                            paddingHorizontal: 10,
                            opacity: stoppingId === targetId ? 0.5 : 1,
                          }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: '600', color: colors.error }}>
                            {uiText('Stop')}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )
                })}
              </View>
            </View>
          )}
        </View>

        {/* Run-scoped deduplicated steps */}
        {activeRun && (
          <View style={{ gap: 8 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
                {activeRun.checkpoint
                  ? checkpointFileCount(activeRun.checkpoint) === 1
                    ? uiText('Run {value0}/{value1} · 1 file', {
                        value0: activeRun.index,
                        value1: activeRun.total,
                      })
                    : uiText('Run {value0}/{value1} · {value2} files', {
                        value0: activeRun.index,
                        value1: activeRun.total,
                        value2: checkpointFileCount(activeRun.checkpoint),
                      })
                  : uiText('Run {value0}/{value1}', {
                      value0: activeRun.index,
                      value1: activeRun.total,
                    })}
              </Text>
              {runs.length > 1 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={!prevRun}
                    onPress={() => prevRun && setSelectedRunId(prevRun.id)}
                    style={{
                      minHeight: 32,
                      justifyContent: 'center',
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      paddingHorizontal: 10,
                      opacity: prevRun ? 1 : 0.35,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: colors.text }}>{uiText('Previous')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={!nextRun}
                    onPress={() => nextRun && setSelectedRunId(nextRun.id)}
                    style={{
                      minHeight: 32,
                      justifyContent: 'center',
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      paddingHorizontal: 10,
                      opacity: nextRun ? 1 : 0.35,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: colors.text }}>{uiText('Next')}</Text>
                  </Pressable>
                </View>
              )}
            </View>

            {activeRun.engineMessages.length > 0 ? (
              <View style={{ gap: 8 }}>
                {activeRun.engineMessages.map((msg) => {
                  const text = msg.text.trim()
                  if (!text) return null
                  const isExpanded = expandedIds.has(msg.id)
                  const long = text.length > 220
                  return (
                    <Pressable
                      key={msg.id}
                      disabled={!long}
                      onPress={() => toggleExpanded(msg.id)}
                      style={{
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        padding: 10,
                        gap: 4,
                      }}
                    >
                      <Text
                        numberOfLines={long && !isExpanded ? 5 : undefined}
                        style={[styles.muted, { fontSize: 12, lineHeight: 18 }]}
                      >
                        {text}
                      </Text>
                      {long && (
                        <Text style={{ fontSize: 11, fontWeight: '600', color: colors.accent }}>
                          {isExpanded ? uiText('Show less') : uiText('Show more')}
                        </Text>
                      )}
                    </Pressable>
                  )
                })}
              </View>
            ) : (
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {activeRun.status === 'running'
                  ? uiText('Live progress updates here while work is running.')
                  : uiText('Completed directly without extra intermediate steps.')}
              </Text>
            )}
          </View>
        )}

        {/* Collapsible Activity Log (uses native Sheet scroll, zero nested ScrollView) */}
        {events.length > 0 && (
          <View
            style={{
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              overflow: 'hidden',
            }}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => setLogOpen((value) => !value)}
              style={{
                minHeight: 42,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 12,
                paddingVertical: 10,
              }}
            >
              <Text style={[styles.muted, { fontSize: 12, fontWeight: '600' }]}>
                {`${uiText('Activity log')} (${events.length})`}
              </Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {logOpen ? uiText('Hide') : uiText('Show')}
              </Text>
            </Pressable>
            {logOpen && (
              <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
                {events.slice(-20).map((event) => {
                  const { label, body } = formatEventSummary(event, uiText)
                  const isExpanded = expandedIds.has(event.id)
                  const long = body.length > 160
                  return (
                    <Pressable
                      key={event.id}
                      disabled={!long}
                      onPress={() => toggleExpanded(event.id)}
                      style={{
                        borderTopWidth: 1,
                        borderTopColor: colors.border,
                        paddingTop: 8,
                        gap: 2,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
                        {label}
                      </Text>
                      {!!body && (
                        <Text
                          numberOfLines={long && !isExpanded ? 3 : undefined}
                          style={[styles.muted, { fontSize: 11 }]}
                        >
                          {body}
                        </Text>
                      )}
                    </Pressable>
                  )
                })}
              </View>
            )}
          </View>
        )}
      </View>
    </Sheet>
  )
}
