import { useEffect, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import {
  agentThreadPageSchema,
  deriveAgentSubthreadBarState,
  formatWorkerStatusLabel,
  nativeAgentWorking,
  responses,
  type AgentThreadEvent,
  type Task,
  type ThreadLane,
} from '@dovo/protocol'
import { Effect } from 'effect'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { triggerSelectionHaptic } from '../../../ui/haptics'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

function formatEventSummary(event: AgentThreadEvent): { label: string; body: string } {
  switch (event.kind) {
    case 'child-result':
      return {
        label: `Subagent · ${event.childTitle} (${event.status})`,
        body: event.text,
      }
    case 'child-question':
      return {
        label: `Subagent question · ${event.childTitle}`,
        body: event.text,
      }
    case 'watch-update':
      return {
        label: `Watched thread · ${event.title}`,
        body: event.text,
      }
    case 'mid-turn-fork':
      return {
        label:
          event.delivery === 'queued'
            ? 'Queued for next Agent turn'
            : event.steered
              ? 'Passed to Agent'
              : 'Mid-turn reply',
        body:
          event.directive ??
          (event.delivery === 'queued'
            ? 'Queued update for the next Agent turn.'
            : event.steered
              ? 'Forwarded mid-turn update to the running Agent.'
              : 'Answered while the Agent turn continued; context synced to the next turn.'),
      }
    case 'agent-routed':
      return {
        label:
          event.delivery === 'started'
            ? 'Routed to Agent subthread'
            : event.delivery === 'steered'
              ? 'Steered Agent subthread'
              : event.delivery === 'queued'
                ? 'Queued on Agent subthread'
                : event.delivery === 'answered'
                  ? 'Answered on Main Thread'
                  : event.delivery === 'failed'
                    ? 'Agent subthread failed'
                    : 'Recombined reply',
        body: event.summary || 'Updated Main Thread from Agent subthread.',
      }
    case 'assistant-message':
      return {
        label: event.trigger === 'subagent' ? 'Agent wakeup' : 'Agent turn',
        body: 'Published settled reply to Main thread.',
      }
  }
}

export function AgentLaneBar({
  task,
  agentSubthread,
  routingEnabled = false,
  lane,
  connected,
  callEffect,
  activeSubagents,
  needsApproval,
  needsInput,
  onToggleLane,
  onOpenAgentThread,
}: {
  task: Task
  agentSubthread?: Task
  routingEnabled?: boolean
  lane: ThreadLane
  connected: boolean
  callEffect: <A, I = A>(
    path: string,
    input: unknown,
    schema: import('effect').Schema.Codec<A, I>,
  ) => Effect.Effect<A, unknown>
  activeSubagents: number
  needsApproval?: boolean
  needsInput?: boolean
  onToggleLane: (next: ThreadLane) => void
  onOpenAgentThread?: (threadId: string) => void
}) {
  const { colors, styles } = useTheme()
  const uiText = useInterfaceText()
  const [events, setEvents] = useState<readonly AgentThreadEvent[]>([])
  const [expanded, setExpanded] = useState(false)
  const [showAllEvents, setShowAllEvents] = useState(false)
  const [expandedEventIds, setExpandedEventIds] = useState<ReadonlySet<string>>(() => new Set())
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState<string | null>(null)

  useEffect(() => {
    setEvents([])
    setExpanded(false)
    setShowAllEvents(false)
    setExpandedEventIds(new Set())
    setStopError(null)
  }, [task.id])

  useEffect(() => {
    if (lane !== 'agent' || !connected) return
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
  }, [lane, connected, callEffect, task.id, task.agentThreadRevision, task.agentThreadEventCount])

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
  const working = barState.agentWorking
  const subagents = agentSubthread?.subagents?.length
    ? agentSubthread.subagents
    : (task.subagents ?? [])
  const agentBadge = activeSubagents > 0 ? activeSubagents : (task.agentThreadEventCount ?? 0)
  const visibleEvents = showAllEvents ? events : events.slice(-8)
  const dotColor =
    barState.phase === 'needs-approval' || barState.phase === 'needs-input'
      ? colors.warning
      : barState.phase === 'failed'
        ? colors.error
        : barState.phase === 'routing' || barState.phase === 'working'
          ? colors.accent
          : barState.phase === 'ready'
            ? colors.success
            : colors.muted

  const toggleEventExpanded = (id: string) => {
    setExpandedEventIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <View
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        gap: 8,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        backgroundColor: colors.surface,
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
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 4,
              backgroundColor: dotColor,
            }}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
              {connected ? barState.headline || 'Agent ready' : 'Offline'}
            </Text>
            {connected && !!barState.detail && (
              <Text numberOfLines={1} style={[styles.muted, { fontSize: 11 }]}>
                {barState.detail}
              </Text>
            )}
          </View>
        </View>
        {agentSubthread && agentSubthread.status === 'running' && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Stop Agent subthread')}
            disabled={!connected || stopping}
            onPress={() => {
              if (!connected || stopping) return
              triggerSelectionHaptic()
              setStopping(true)
              setStopError(null)
              void Effect.runPromise(
                callEffect(
                  '/api/tasks/cancel',
                  { id: agentSubthread.id, runId: agentSubthread.activeRunId },
                  responses.ok,
                ),
              )
                .catch((cause: unknown) => {
                  setStopError(
                    cause instanceof Error ? cause.message : 'Could not stop Agent subthread.',
                  )
                })
                .finally(() => setStopping(false))
            }}
            style={{
              minHeight: 44,
              justifyContent: 'center',
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.error,
              backgroundColor: colors.background,
              paddingHorizontal: 10,
              opacity: !connected || stopping ? 0.5 : 1,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.error }}>
              {stopping ? uiText('Stopping…') : uiText('Stop')}
            </Text>
          </Pressable>
        )}
        {agentSubthread && onOpenAgentThread && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Open Agent subthread')}
            onPress={() => {
              triggerSelectionHaptic()
              onOpenAgentThread(agentSubthread.id)
            }}
            style={{
              minHeight: 44,
              justifyContent: 'center',
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.background,
              paddingHorizontal: 12,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
              {uiText('Open')}
            </Text>
          </Pressable>
        )}
        <View
          accessibilityRole="tablist"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            borderRadius: 8,
            backgroundColor: colors.background,
            borderWidth: 1,
            borderColor: colors.border,
            padding: 2,
            gap: 2,
          }}
        >
          {(['user', 'agent'] as const).map((target) => {
            const selected = lane === target
            const label = target === 'user' ? 'Main' : 'Agent'
            return (
              <Pressable
                key={target}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={
                  target === 'user' ? uiText('Main thread') : uiText('Agent thread')
                }
                onPress={() => {
                  if (lane === target) return
                  triggerSelectionHaptic()
                  onToggleLane(target)
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  minHeight: 44,
                  gap: 5,
                  borderRadius: 6,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  backgroundColor: selected ? colors.surface : 'transparent',
                }}
              >
                {target === 'agent' && working && (
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: colors.accent,
                    }}
                  />
                )}
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: selected ? '600' : '500',
                    color: selected ? colors.text : colors.muted,
                  }}
                >
                  {label}
                </Text>
                {target === 'agent' && agentBadge > 0 && !selected && (
                  <Text style={[styles.muted, { fontSize: 10, fontWeight: '600' }]}>
                    {agentBadge}
                  </Text>
                )}
              </Pressable>
            )
          })}
        </View>
      </View>

      {stopError && (
        <Text style={{ fontSize: 11, color: colors.error }} numberOfLines={2}>
          {stopError}
        </Text>
      )}

      {lane === 'agent' && subagents.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {subagents.map((worker) => {
            const workerWorking = nativeAgentWorking(worker) || worker.status === 'working'
            return (
              <View
                key={worker.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: workerWorking
                      ? colors.accent
                      : worker.status === 'failed'
                        ? colors.error
                        : colors.success,
                  }}
                />
                <Text
                  numberOfLines={1}
                  style={{ fontSize: 11, fontWeight: '600', color: colors.text, maxWidth: 140 }}
                >
                  {worker.name}
                </Text>
                <Text style={[styles.muted, { fontSize: 10 }]}>
                  {formatWorkerStatusLabel(worker.status)}
                </Text>
              </View>
            )
          })}
        </View>
      )}

      {lane === 'agent' && events.length > 0 && (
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
            onPress={() => setExpanded((value) => !value)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
          >
            <Text style={[styles.muted, { fontSize: 11, fontWeight: '600' }]}>
              {`Coordination log (${events.length})`}
            </Text>
            <Text style={[styles.muted, { fontSize: 11 }]}>{expanded ? 'Hide' : 'Show'}</Text>
          </Pressable>
          {expanded && (
            <ScrollView
              nestedScrollEnabled
              style={{ maxHeight: 220 }}
              contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 10, gap: 6 }}
            >
              {events.length > 8 && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowAllEvents((value) => !value)}
                  style={{ minHeight: 36, justifyContent: 'center' }}
                >
                  <Text style={{ fontSize: 11, fontWeight: '600', color: colors.accent }}>
                    {showAllEvents ? 'Show latest 8 events' : `Show all ${events.length} events`}
                  </Text>
                </Pressable>
              )}
              {visibleEvents.map((event) => {
                const { label, body } = formatEventSummary(event)
                const isExpanded = expandedEventIds.has(event.id)
                const long = body.length > 160
                return (
                  <Pressable
                    key={event.id}
                    disabled={!long}
                    onPress={() => toggleEventExpanded(event.id)}
                    style={{
                      borderTopWidth: 1,
                      borderTopColor: colors.border,
                      paddingTop: 6,
                      gap: 2,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                      {label}
                    </Text>
                    <Text
                      numberOfLines={long && !isExpanded ? 3 : undefined}
                      style={[styles.muted, { fontSize: 11 }]}
                    >
                      {body}
                    </Text>
                    {long && (
                      <Text style={{ fontSize: 10, fontWeight: '600', color: colors.accent }}>
                        {isExpanded ? 'Show less' : 'Show more'}
                      </Text>
                    )}
                  </Pressable>
                )
              })}
            </ScrollView>
          )}
        </View>
      )}

      {lane === 'agent' && events.length === 0 && subagents.length === 0 && (
        <View
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          <Text style={[styles.muted, { fontSize: 11 }]}>
            {uiText(
              'No coordination events yet. Subagent updates and mid-turn syncs appear here while full Agent turns show above.',
            )}
          </Text>
        </View>
      )}
    </View>
  )
}
