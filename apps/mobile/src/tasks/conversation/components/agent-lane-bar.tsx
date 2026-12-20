import { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  agentThreadPageSchema,
  agentThreadStatusLine,
  type AgentThreadEvent,
  type Task,
  type ThreadLane,
} from '@dovo/protocol'
import { Effect } from 'effect'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { triggerSelectionHaptic } from '../../../ui/haptics'
import { sameRuntimeFields, useRuntimeSelector } from '../../../runtime/connection/provider'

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
  activeSubagents,
  needsApproval,
  needsInput,
  onToggleLane,
}: {
  task: Task
  lane: ThreadLane
  activeSubagents: number
  needsApproval?: boolean
  needsInput?: boolean
  onToggleLane: (next: ThreadLane) => void
}) {
  const { colors, styles } = useTheme()
  const { connected, callEffect } = useRuntimeSelector(
    (runtime) => ({ connected: runtime.connected, callEffect: runtime.callEffect }),
    sameRuntimeFields,
  )
  const [events, setEvents] = useState<AgentThreadEvent[]>([])
  const [expanded, setExpanded] = useState(true)

  useEffect(() => {
    if (lane !== 'agent' || !connected) return
    let live = true
    void Effect.runPromise(
      callEffect('/api/tasks/agent-thread', { id: task.id, limit: 30 }, agentThreadPageSchema),
    )
      .then((page) => {
        if (live) setEvents(page.events)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [lane, connected, callEffect, task.id, task.agentThreadRevision, task.agentThreadEventCount])

  const statusLine = agentThreadStatusLine({
    working: task.status === 'running' || activeSubagents > 0,
    activeSubagents,
    fileCount: task.files.length,
    needsApproval,
    needsInput,
    status: task.status,
    activity: task.activity,
  })

  const nextLane: ThreadLane = lane === 'user' ? 'agent' : 'user'
  const pillLabel =
    lane === 'user'
      ? `Agent · ${connected ? statusLine || 'Activity' : 'Offline'}`
      : 'Agent view · Return to User thread'

  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pillLabel}
        onPress={() => {
          triggerSelectionHaptic()
          onToggleLane(nextLane)
        }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 12,
          paddingVertical: 8,
        }}
      >
        <Text
          numberOfLines={1}
          style={[styles.muted, { flex: 1, fontSize: 12, fontWeight: '600', color: colors.text }]}
        >
          {pillLabel}
        </Text>
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {lane === 'user' ? 'Inspect ›' : 'User ‹'}
        </Text>
      </Pressable>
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
              {events.slice(-8).map((event) => {
                const { label, body } = formatEventSummary(event)
                return (
                  <View
                    key={event.id}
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
                    <Text numberOfLines={3} style={[styles.muted, { fontSize: 11 }]}>
                      {body}
                    </Text>
                  </View>
                )
              })}
            </View>
          )}
        </View>
      )}
    </View>
  )
}
