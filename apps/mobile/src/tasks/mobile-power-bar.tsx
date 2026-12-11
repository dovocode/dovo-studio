import { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { Effect, Schema } from 'effect'
import type { HarnessSwitchRecord, RuntimeSnapshot, Task, ThreadWaitBarrier } from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import type { Runtime } from '../runtime/connection/provider'
import { MobileThreadBarriersPanel } from './daily-ergonomics-mobile'

export function MobilePowerBar({
  task,
  snapshot,
  connected,
  callEffect,
}: {
  task: Task
  snapshot: RuntimeSnapshot | null
  connected: boolean
  callEffect: Runtime['callEffect']
}) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [adopted, setAdopted] = useState(false)
  const [barriers, setBarriers] = useState<ThreadWaitBarrier[]>([])
  const [lastSwitch, setLastSwitch] = useState<HarnessSwitchRecord | null>(null)
  const [lastTrainId, setLastTrainId] = useState<string | null>(null)
  const [visualNote, setVisualNote] = useState('')
  const [selectedAgentId, setSelectedAgentId] = useState('')
  const [selectedParentId, setSelectedParentId] = useState('')

  const smartBots = snapshot?.smartBotsSupported === true
  const leapfrog = snapshot?.leapfrogFeaturesSupported === true
  const barriersSupported = snapshot?.threadBarriersSupported === true
  const parentLinking = snapshot?.threadParentLinkingSupported === true

  const canShowAny = (smartBots && !!task.botJob) || leapfrog || barriersSupported || parentLinking

  const runCall = useCallback(
    async (path: string, payload?: unknown) => {
      return Effect.runPromise(callEffect(path, payload ?? {}, Schema.Unknown))
    },
    [callEffect],
  )

  const refreshDetails = useCallback(async () => {
    if (!connected) return
    if (barriersSupported) {
      try {
        const res = (await runCall('/api/tasks/barriers/list', {})) as {
          barriers?: ThreadWaitBarrier[]
        }
        const relevant = (res.barriers ?? []).filter(
          (b) =>
            b.status === 'waiting' &&
            ((b.action.kind === 'send' && b.action.taskId === task.id) ||
              b.targets.some((t) => t.taskId === task.id)),
        )
        setBarriers(relevant)
      } catch {
        // Ignore transient refresh failure
      }
    }
    if (leapfrog) {
      try {
        const res = (await runCall('/api/leapfrog/harness/history', { taskId: task.id })) as {
          switches?: HarnessSwitchRecord[]
        }
        const active = (res.switches ?? []).find((s) => !s.reverted) ?? null
        setLastSwitch(active)
      } catch {
        // Ignore transient refresh failure
      }
    }
  }, [connected, barriersSupported, leapfrog, runCall, task.id])

  useEffect(() => {
    if (open) void refreshDetails()
  }, [open, refreshDetails])

  if (!canShowAny) return null

  const agents = snapshot?.workspace.agents ?? []
  const parentCandidates = (snapshot?.workspace.tasks ?? []).filter(
    (t) => t.id !== task.id && !t.archived && !t.bot && t.groupedParent?.threadId !== task.id,
  )
  const subthreads = (snapshot?.workspace.tasks ?? []).filter(
    (t) => t.groupedParent?.threadId === task.id && !t.archived,
  )

  const botPillLabel = adopted ? 'Adopted thread' : 'Started by Bot'
  const adoptLabel = adopted ? 'Undo adopt' : 'Adopt'
  const escalateLabel = 'Escalate'
  const toolsToggleLabel = open ? 'Hide thread tools' : 'Thread tools'
  const switchHeading = 'Switch harness'
  const switchBtnLabel = 'Switch'
  const revertSwitchLabel = 'Revert switch'
  const groupHeading = 'Group under parent'
  const groupBtnLabel = 'Link'
  const visualHeading = 'Point & Fix'
  const visualPlaceholder = 'Describe visual fix or element selector…'
  const visualBtnLabel = 'Queue fix'
  const saveEvalLabel = 'Save as Local Eval'
  const mergeTrainLabel = `Land Merge Train (${subthreads.length})`
  const rollbackTrainLabel = 'Rollback Merge Train'

  const runAction = async (fn: () => Promise<string>) => {
    if (!connected || busy) return
    setBusy(true)
    setStatus('')
    try {
      const msg = await fn()
      setStatus(msg)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 6, gap: 6 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        {smartBots && !!task.botJob && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 10,
              paddingHorizontal: 10,
              paddingVertical: 5,
            }}
          >
            <Text style={{ fontSize: 12, color: colors.muted }}>{botPillLabel}</Text>
            <Pressable
              disabled={!connected || busy}
              onPress={() =>
                void runAction(async () => {
                  if (adopted) {
                    await runCall('/api/bot-intel/thread/revert-adopt', { taskId: task.id })
                    setAdopted(false)
                    return 'Reverted thread adoption.'
                  }
                  await runCall('/api/bot-intel/thread/adopt', { taskId: task.id })
                  setAdopted(true)
                  return 'Adopted as regular thread.'
                })
              }
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                {adoptLabel}
              </Text>
            </Pressable>
            <Pressable
              disabled={!connected || busy}
              onPress={() =>
                void runAction(async () => {
                  await runCall('/api/bot-intel/tier/escalate', {
                    taskId: task.id,
                    reason: 'Manual mobile escalation',
                  })
                  return 'Escalated to Closer model.'
                })
              }
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
                {escalateLabel}
              </Text>
            </Pressable>
          </View>
        )}

        {(leapfrog || barriersSupported || parentLinking) && (
          <Pressable
            onPress={() => setOpen((prev) => !prev)}
            style={{
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 10,
              paddingHorizontal: 10,
              paddingVertical: 5,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted }}>
              {toolsToggleLabel}
            </Text>
          </Pressable>
        )}
      </View>

      {!!status && (
        <Text style={{ fontSize: 11, color: colors.muted }} numberOfLines={2}>
          {status}
        </Text>
      )}

      {open && (
        <View
          style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 12,
            padding: 10,
            gap: 10,
          }}
        >
          {barriersSupported && barriers.length > 0 && (
            <MobileThreadBarriersPanel
              barriers={barriers}
              onTriggerNow={(barrierId) =>
                void runAction(async () => {
                  await runCall('/api/tasks/barriers/trigger', { id: barrierId })
                  await refreshDetails()
                  return 'Triggered wait barrier.'
                })
              }
              onCancel={(barrierId) =>
                void runAction(async () => {
                  await runCall('/api/tasks/barriers/cancel', { id: barrierId })
                  await refreshDetails()
                  return 'Cancelled wait barrier.'
                })
              }
            />
          )}

          {parentLinking && !task.groupedParent && parentCandidates.length > 0 && (
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.muted }}>
                {groupHeading}
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {parentCandidates.slice(0, 8).map((candidate) => {
                    const active = selectedParentId === candidate.id
                    return (
                      <Pressable
                        key={candidate.id}
                        onPress={() => setSelectedParentId(active ? '' : candidate.id)}
                        style={{
                          borderWidth: 1,
                          borderColor: active ? colors.accent : colors.border,
                          borderRadius: 8,
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            color: active ? colors.accent : colors.text,
                          }}
                          numberOfLines={1}
                        >
                          {candidate.title}
                        </Text>
                      </Pressable>
                    )
                  })}
                </View>
              </ScrollView>
              {!!selectedParentId && (
                <Pressable
                  disabled={!connected || busy}
                  onPress={() =>
                    void runAction(async () => {
                      await runCall('/api/tasks/group-parent/link', {
                        parentTaskId: selectedParentId,
                        childTaskIds: [task.id],
                      })
                      setSelectedParentId('')
                      return 'Linked under parent thread.'
                    })
                  }
                  style={{
                    alignSelf: 'flex-start',
                    borderWidth: 1,
                    borderColor: colors.accent,
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                    {groupBtnLabel}
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          {leapfrog && agents.length > 0 && (
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.muted }}>
                {switchHeading}
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {agents.slice(0, 8).map((agent) => {
                    const active = selectedAgentId === agent.id
                    const label = `${agent.name} · ${agent.model}`
                    return (
                      <Pressable
                        key={agent.id}
                        onPress={() => setSelectedAgentId(active ? '' : agent.id)}
                        style={{
                          borderWidth: 1,
                          borderColor: active ? colors.accent : colors.border,
                          borderRadius: 8,
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            color: active ? colors.accent : colors.text,
                          }}
                          numberOfLines={1}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    )
                  })}
                </View>
              </ScrollView>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {!!selectedAgentId && (
                  <Pressable
                    disabled={!connected || busy}
                    onPress={() =>
                      void runAction(async () => {
                        const res = (await runCall('/api/leapfrog/harness/switch', {
                          taskId: task.id,
                          targetAgentId: selectedAgentId,
                          reason: 'Mobile mid-thread harness switch',
                        })) as { record?: HarnessSwitchRecord }
                        if (res.record) setLastSwitch(res.record)
                        setSelectedAgentId('')
                        return 'Switched harness with context brief.'
                      })
                    }
                    style={{
                      borderWidth: 1,
                      borderColor: colors.accent,
                      borderRadius: 8,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                      {switchBtnLabel}
                    </Text>
                  </Pressable>
                )}
                {lastSwitch && (
                  <Pressable
                    disabled={!connected || busy}
                    onPress={() =>
                      void runAction(async () => {
                        await runCall('/api/leapfrog/harness/revert', {
                          switchId: lastSwitch.id,
                        })
                        setLastSwitch(null)
                        return 'Reverted harness switch.'
                      })
                    }
                    style={{
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: 8,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: colors.text }}>{revertSwitchLabel}</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {leapfrog && (
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 11, fontWeight: '600', color: colors.muted }}>
                {visualHeading}
              </Text>
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <TextInput
                  value={visualNote}
                  onChangeText={setVisualNote}
                  placeholder={visualPlaceholder}
                  placeholderTextColor={colors.muted}
                  style={{
                    flex: 1,
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 8,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    color: colors.text,
                    fontSize: 12,
                  }}
                />
                <Pressable
                  disabled={!connected || busy || !visualNote.trim()}
                  onPress={() =>
                    void runAction(async () => {
                      await runCall('/api/leapfrog/visual-fix', {
                        taskId: task.id,
                        note: visualNote.trim(),
                        stageIntoDraft: true,
                      })
                      setVisualNote('')
                      return 'Staged Point & Fix note into thread.'
                    })
                  }
                  style={{
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
                    {visualBtnLabel}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          {leapfrog && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Pressable
                disabled={!connected || busy}
                onPress={() =>
                  void runAction(async () => {
                    await runCall('/api/leapfrog/distill', {
                      taskId: task.id,
                      target: 'local-eval',
                      name: `${task.title} eval`,
                    })
                    return 'Saved thread as Local Eval.'
                  })
                }
                style={{
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
                  {saveEvalLabel}
                </Text>
              </Pressable>

              {subthreads.length > 0 && (
                <Pressable
                  disabled={!connected || busy}
                  onPress={() =>
                    void runAction(async () => {
                      const res = (await runCall('/api/leapfrog/merge-train/run', {
                        parentTaskId: task.id,
                        subthreadIds: subthreads.map((s) => s.id),
                      })) as { id?: string; status?: string }
                      if (res.id) setLastTrainId(res.id)
                      return `Merge train finished (${res.status ?? 'ok'}).`
                    })
                  }
                  style={{
                    borderWidth: 1,
                    borderColor: colors.accent,
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                    {mergeTrainLabel}
                  </Text>
                </Pressable>
              )}

              {lastTrainId && (
                <Pressable
                  disabled={!connected || busy}
                  onPress={() =>
                    void runAction(async () => {
                      await runCall('/api/leapfrog/merge-train/rollback', {
                        trainId: lastTrainId,
                      })
                      setLastTrainId(null)
                      return 'Rolled back merge train.'
                    })
                  }
                  style={{
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                  }}
                >
                  <Text style={{ fontSize: 12, color: colors.text }}>{rollbackTrainLabel}</Text>
                </Pressable>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  )
}
