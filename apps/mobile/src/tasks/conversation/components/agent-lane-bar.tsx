import { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  agentThreadPageSchema,
  agentThreadStatusLine,
  nativeAgentWorking,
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
        label: event.steered ? 'Passed to Agent' : 'Mid-turn User reply',
        body:
          event.directive ??
          (event.steered
            ? 'Forwarded mid-turn update to the running Agent.'
            : 'Answered while the Agent turn continued; context synced to the next turn.'),
      }
    case 'assistant-message':
      return {
        label: event.trigger === 'subagent' ? 'Agent wakeup' : 'Agent turn',
        body: `Message ${event.messageId}`,
      }
  }
}

export function AgentLaneBar({
  task,
  lane,
  connected,
  callEffect,
  activeSubagents,
  needsApproval,
  needsInput,
  onToggleLane,
}: {
  task: Task
  lane: ThreadLane
  connected: boolean
  callEffect: (
    path: string,
    input: unknown,
    schema: typeof agentThreadPageSchema,
  ) => Effect.Effect<{ readonly events: readonly AgentThreadEvent[] }, unknown>
  activeSubagents: number
  needsApproval?: boolean
  needsInput?: boolean
  onToggleLane: (next: ThreadLane) => void
}) {
  const { colors, styles } = useTheme()
  const uiText = useInterfaceText()
  const [events, setEvents] = useState<readonly AgentThreadEvent[]>([])
  const [expanded, setExpanded] = useState(true)
  const [showAllEvents, setShowAllEvents] = useState(false)
  const [expandedEventIds, setExpandedEventIds] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    setEvents([])
    setShowAllEvents(false)
    setExpandedEventIds(new Set())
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

  const working = task.status === 'running' || activeSubagents > 0
  const statusLine = agentThreadStatusLine({
    working,
    activeSubagents,
    fileCount: task.files.length,
    needsApproval,
    needsInput,
    status: task.status,
    activity: task.activity,
  })
  const subagents = task.subagents ?? []
  const agentBadge = activeSubagents > 0 ? activeSubagents : (task.agentThreadEventCount ?? 0)
  const visibleEvents = showAllEvents ? events : events.slice(-8)

  const toggleEventExpanded = (id: string) => {
    setExpandedEventIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 8,
          paddingVertical: 6,
        }}
      >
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
            const label = target === 'user' ? 'User' : 'Agent'
            return (
              <Pressable
                key={target}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={
                  target === 'user' ? uiText('User thread') : uiText('Agent thread')
                }
                onPress={() => {
                  if (lane === target) return
                  triggerSelectionHaptic()
                  onToggleLane(target)
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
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
        <Text
          numberOfLines={1}
          style={[styles.muted, { flex: 1, textAlign: 'right', fontSize: 11 }]}
        >
          {connected ? statusLine || 'Ready' : 'Offline'}
        </Text>
      </View>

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
                <Text style={[styles.muted, { fontSize: 10 }]}>{worker.status}</Text>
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
            <View style={{ paddingHorizontal: 12, paddingBottom: 10, gap: 6 }}>
              {events.length > 8 && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowAllEvents((value) => !value)}
                  style={{ paddingVertical: 2 }}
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
            </View>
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
