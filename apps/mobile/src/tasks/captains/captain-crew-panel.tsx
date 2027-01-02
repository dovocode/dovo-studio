import { useEffect, useMemo, useState } from 'react'
import { Alert, Pressable, View } from 'react-native'
import { Schema } from 'effect'
import {
  CAPTAIN_MAX_ATTACHED,
  CAPTAIN_MAX_RULES_CHARS,
  briefListResponseSchema,
  captainCrewDecisions,
  captainCrewMembers,
  captainPeerGrantResultSchema,
  captainResultSchema,
  captainWakeResultSchema,
  formatCaptainOfflineReason,
  hasCaptainRecord,
  isCaptain,
  mutableArray,
  mutableStruct,
  runtimeComputerName,
  sameCaptainCrewRef,
  type BriefSummary,
  type CaptainCrewMember,
  type CaptainCrewSource,
  type CaptainWakeMode,
  type Task,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { router } from 'expo-router'
import { useRuntime } from '../../runtime/connection/provider'
import { taskHref } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { Switch } from '../../ui/controls/switch'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { CaptainDecisionList } from './captain-decision-list'

const captainPeerListSchema = mutableStruct({
  ok: Schema.Literal(true),
  peers: mutableArray(
    mutableStruct({
      runtimeId: Schema.String,
      name: Schema.String,
      address: Schema.String,
      durable: Schema.Boolean,
      updatedAt: Schema.String,
    }),
  ),
})
type CaptainPeerInfo = (typeof captainPeerListSchema.Type.peers)[number]
type MissionOption = { id: string; title: string; paused: boolean }

const NONE_VALUE = '__none__'

export function mobileCrewSourcesFromRuntime(runtime: ReturnType<typeof useRuntime>): {
  localRuntimeId: string
  localComputerName: string
  localProfileId: string | undefined
  fleetSources: CaptainCrewSource[]
} {
  const localProfileId = runtime.profile?.id ?? runtime.activeId ?? undefined
  const localRuntimeId =
    runtime.snapshot?.runtimeId ??
    runtime.profile?.connection.runtimeId ??
    localProfileId ??
    'local'
  const localComputerName = runtimeComputerName({
    profile: runtime.profile,
    snapshot: runtime.snapshot,
  })
  const fleetSources: CaptainCrewSource[] = runtime.overviews.map((entry) => ({
    profileId: entry.profile.id,
    runtimeId: entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId ?? entry.profile.id,
    name: runtimeComputerName(entry),
    online: entry.connected,
    snapshot: entry.snapshot,
  }))
  return { localRuntimeId, localComputerName, localProfileId, fleetSources }
}

function phaseLabel(phase: CaptainCrewMember['phase']) {
  switch (phase) {
    case 'running':
      return 'Running'
    case 'needs-input':
      return 'Needs input'
    case 'failed':
      return 'Failed'
    case 'completed':
      return 'Done'
    case 'offline':
      return 'Offline'
    case 'stopped':
      return 'Stopped'
    case 'draft':
      return 'Draft'
    default:
      return 'Waiting'
  }
}

/** Mobile Crew cockpit: toggle Captain mode, inline decisions, Watching threads, and Crew Rules. */
export function CaptainCrewPanel({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const runtime = useRuntime()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [rulesDraft, setRulesDraft] = useState(task.captain?.rules ?? '')
  const [rulesOpen, setRulesOpen] = useState(() => Boolean(task.captain?.rules))
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachQuery, setAttachQuery] = useState('')
  const [briefs, setBriefs] = useState<readonly BriefSummary[]>([])
  const [missions, setMissions] = useState<readonly MissionOption[]>([])
  const [peers, setPeers] = useState<readonly CaptainPeerInfo[]>([])
  const [peersOpen, setPeersOpen] = useState(false)

  useEffect(() => {
    setRulesDraft(task.captain?.rules ?? '')
  }, [task.id, task.captain?.revision, task.captain?.rules])

  const active = isCaptain(task)
  const captainsSupported = runtime.snapshot?.captainsSupported === true
  const attachSupported = runtime.snapshot?.captainAttachSupported === true
  const { localRuntimeId, localComputerName, localProfileId, fleetSources } = useMemo(
    () => mobileCrewSourcesFromRuntime(runtime),
    [runtime],
  )

  const roster = useMemo(
    () =>
      captainCrewMembers({
        captainTask: task,
        localRuntimeId,
        localComputerName,
        localProfileId,
        localSnapshot: runtime.snapshot,
        fleetSources,
      }),
    [task, localRuntimeId, localComputerName, localProfileId, runtime.snapshot, fleetSources],
  )

  const decisions = useMemo(
    () =>
      active
        ? captainCrewDecisions({
            captainTask: task,
            localRuntimeId,
            localComputerName,
            localProfileId,
            localSnapshot: runtime.snapshot,
            fleetSources,
          })
        : [],
    [
      active,
      task,
      localRuntimeId,
      localComputerName,
      localProfileId,
      runtime.snapshot,
      fleetSources,
    ],
  )

  useEffect(() => {
    if (!runtime.connected || !active || !rulesOpen) return
    let cancelled = false
    if (runtime.snapshot?.briefsSupported) {
      void runtime
        .call(
          '/api/briefs/list',
          task.repositoryId ? { repositoryId: task.repositoryId } : {},
          briefListResponseSchema,
        )
        .then((res) => {
          if (!cancelled) setBriefs(res.briefs)
        })
        .catch(() => {})
    }
    void runtime
      .call('/api/missions', undefined, Schema.Unknown, 'GET')
      .then((res) => {
        if (cancelled) return
        const programs = (
          res as {
            programs?: Array<{ id?: string; title?: string; charter?: { paused?: boolean } }>
          }
        )?.programs
        if (Array.isArray(programs)) {
          setMissions(
            programs
              .filter(
                (p): p is { id: string; title?: string; charter?: { paused?: boolean } } =>
                  typeof p?.id === 'string',
              )
              .map((p) => ({
                id: p.id,
                title: p.title || p.id,
                paused: p.charter?.paused === true,
              })),
          )
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [runtime, active, rulesOpen, task.repositoryId])

  useEffect(() => {
    if (!runtime.connected || !active || !peersOpen) return
    let cancelled = false
    void runtime
      .call('/api/tasks/captain/peers', {}, captainPeerListSchema)
      .then((res) => {
        if (!cancelled) setPeers(res.peers)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [runtime, active, peersOpen])

  const attachCandidates = useMemo(() => {
    if (!attachSupported || !active) return []
    const attached = task.captain?.attached ?? []
    const q = attachQuery.trim().toLowerCase()
    const list: Array<{
      key: string
      runtimeId: string
      computerName: string
      threadId: string
      title: string
      status: string
    }> = []
    for (const source of fleetSources) {
      if (!source.online || !source.snapshot) continue
      for (const candidate of source.snapshot.workspace.tasks) {
        if (candidate.bot || candidate.replica || candidate.archivedAt) continue
        if (source.runtimeId === localRuntimeId && candidate.id === task.id) continue
        if (
          attached.some((ref) =>
            sameCaptainCrewRef(ref, { runtimeId: source.runtimeId, threadId: candidate.id }),
          )
        )
          continue
        if (
          q &&
          !candidate.title.toLowerCase().includes(q) &&
          !source.name.toLowerCase().includes(q)
        )
          continue
        list.push({
          key: `${source.runtimeId}:${candidate.id}`,
          runtimeId: source.runtimeId,
          computerName: source.name,
          threadId: candidate.id,
          title: candidate.title,
          status: candidate.status,
        })
      }
    }
    return list.slice(0, 20)
  }, [
    attachSupported,
    active,
    fleetSources,
    task.id,
    task.captain?.attached,
    localRuntimeId,
    attachQuery,
  ])

  if (task.bot || task.replica || task.archivedAt) return null
  if (!captainsSupported && !hasCaptainRecord(task)) return null

  const runAction = async (key: string, fn: () => Promise<unknown>) => {
    if (!runtime.connected || busy) return
    setBusy(key)
    setError('')
    try {
      await fn()
      if (runtime.profile) await runtime.refreshRuntime(runtime.profile).catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const toggleCaptain = () => {
    const nextEnabled = !active
    void runAction('toggle', async () => {
      const updated = await runtime.call(
        '/api/tasks/captain',
        {
          taskId: task.id,
          enabled: nextEnabled,
          expectedRevision: task.captain?.revision,
        },
        captainResultSchema,
      )
      Alert.alert(
        nextEnabled ? uiText('Thread is now a Captain') : uiText('Captain mode turned off'),
        nextEnabled
          ? uiText('Rules and watched threads are ready here.')
          : uiText('Rules and watched threads stay saved if you turn it back on.'),
        [
          {
            text: uiText('Undo'),
            onPress: () => {
              void runtime
                .call(
                  '/api/tasks/captain',
                  {
                    taskId: task.id,
                    enabled: !nextEnabled,
                    expectedRevision: updated.revision,
                  },
                  captainResultSchema,
                )
                .then(() =>
                  runtime.profile
                    ? runtime.refreshRuntime(runtime.profile).catch(() => undefined)
                    : undefined,
                )
            },
          },
          { text: uiText('OK') },
        ],
      )
    })
  }

  const savePatch = (patch: {
    rules?: string | null
    wake?: CaptainWakeMode
    briefId?: string | null
    missionProgramId?: string | null
  }) =>
    void runAction('save', () =>
      runtime.call(
        '/api/tasks/captain',
        {
          taskId: task.id,
          enabled: true,
          expectedRevision: task.captain?.revision,
          ...patch,
        },
        captainResultSchema,
      ),
    )

  const togglePeerGrant = (peer: CaptainPeerInfo) =>
    void runAction(`peer:${peer.runtimeId}`, async () => {
      const match = runtime.overviews.find(
        (entry) =>
          entry.snapshot?.runtimeId === peer.runtimeId ||
          entry.profile.connection.runtimeId === peer.runtimeId ||
          entry.profile.id === peer.runtimeId,
      )
      const result = await runtime.call(
        '/api/tasks/captain/peer-grant',
        {
          runtimeId: peer.runtimeId,
          grant: peer.durable ? 'revoke' : 'enable',
          ...(!peer.durable && match
            ? {
                peer: {
                  runtimeId: peer.runtimeId,
                  name: match.profile.name || peer.name,
                  address: match.profile.connection.address,
                  token: match.profile.connection.token,
                  ...(match.profile.connection.alternateAddresses?.length
                    ? { alternateAddresses: [...match.profile.connection.alternateAddresses] }
                    : {}),
                },
              }
            : {}),
        },
        captainPeerGrantResultSchema,
      )
      setPeers(result.peers)
    })

  if (!active) {
    return (
      <View style={[styles.card, { padding: 12, gap: 8, marginBottom: 12 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="agents" size={16} color={colors.accent} />
          <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>
            {uiText('Captain mode')}
          </Text>
        </View>
        <Text style={styles.muted}>
          {hasCaptainRecord(task)
            ? uiText('Saved rules and watched threads are ready if you turn Captain back on.')
            : uiText('Coordinate parallel subagents and watch other threads in this project.')}
        </Text>
        <Action
          secondary
          disabled={!runtime.connected || !captainsSupported || Boolean(busy)}
          label={busy === 'toggle' ? uiText('Saving…') : uiText('Make Captain')}
          onPress={toggleCaptain}
        />
        {error ? (
          <Text accessibilityRole="alert" style={[styles.muted, { color: colors.error }]}>
            {error}
          </Text>
        ) : null}
      </View>
    )
  }

  const rulesDirty = rulesDraft.trim() !== (task.captain?.rules ?? '').trim()

  return (
    <View style={{ gap: 12, marginBottom: 16 }}>
      <View style={[styles.card, { padding: 12, gap: 8 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="agents" size={16} color={colors.accent} />
          <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>
            {uiText('Captain')} · {roster.counts.crewTotal} {uiText('crew')} ·{' '}
            {roster.counts.watchingTotal} {uiText('watching')}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(roster.counts.crewTotal > 0 || roster.counts.watchingTotal > 0) && (
            <Action
              secondary
              disabled={!runtime.connected || Boolean(busy)}
              label={busy === 'wake:all' ? uiText('Asking…') : uiText('Ask Captain to review')}
              onPress={() =>
                void runAction('wake:all', () =>
                  runtime.call(
                    '/api/tasks/captain/wake',
                    { taskId: task.id },
                    captainWakeResultSchema,
                  ),
                )
              }
            />
          )}
          <Action
            secondary
            disabled={!runtime.connected || Boolean(busy)}
            label={busy === 'toggle' ? uiText('Saving…') : uiText('Stop being a Captain')}
            onPress={toggleCaptain}
          />
        </View>
        {error ? (
          <Text accessibilityRole="alert" style={[styles.muted, { color: colors.error }]}>
            {error}
          </Text>
        ) : null}
      </View>

      <CaptainDecisionList decisions={decisions} />

      <View style={[styles.card, { padding: 12, gap: 8 }]}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="preview" size={15} color={colors.muted} />
            <Text style={[styles.text, { fontWeight: '600' }]}>
              {uiText('Watching')} ({roster.watching.length})
            </Text>
          </View>
          {attachSupported && roster.watching.length < CAPTAIN_MAX_ATTACHED && (
            <Action
              secondary
              disabled={!runtime.connected || Boolean(busy)}
              label={uiText('Watch thread')}
              onPress={() => setAttachOpen(true)}
            />
          )}
        </View>
        {roster.watching.length === 0 ? (
          <Text style={styles.muted}>
            {uiText(
              'Watched threads keep their own permissions and are never stopped by Stop all subagents.',
            )}
          </Text>
        ) : (
          roster.watching.map((member) => {
            const offlineText = member.offline
              ? formatCaptainOfflineReason(member.offlineReason)
              : undefined
            return (
              <View
                key={member.key}
                style={{
                  borderTopWidth: 0.5,
                  borderTopColor: colors.border,
                  paddingTop: 8,
                  gap: 6,
                }}
              >
                <Pressable
                  onPress={() => {
                    const targetRuntimeId =
                      member.profileId ??
                      runtime.overviews.find(
                        (entry) =>
                          entry.snapshot?.runtimeId === member.runtimeId ||
                          entry.profile.id === member.runtimeId,
                      )?.profile.id ??
                      runtime.activeId
                    if (targetRuntimeId) router.push(taskHref(targetRuntimeId, member.threadId))
                  }}
                >
                  <Text style={[styles.text, { fontWeight: '600' }]}>{member.title}</Text>
                  <Text style={styles.muted}>
                    {member.computerName} · {uiText(phaseLabel(member.phase))}
                    {member.needsInputCount > 0
                      ? ` · ${member.needsInputCount} ${uiText('needs input')}`
                      : ''}
                  </Text>
                </Pressable>
                {offlineText ? (
                  <Text style={[styles.muted, { color: colors.warning }]}>
                    {uiText(offlineText)}
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Action
                    secondary
                    disabled={!runtime.connected || Boolean(busy)}
                    label={busy === `wake:${member.key}` ? uiText('Asking…') : uiText('Review')}
                    onPress={() =>
                      void runAction(`wake:${member.key}`, () =>
                        runtime.call(
                          '/api/tasks/captain/wake',
                          {
                            taskId: task.id,
                            ref: { runtimeId: member.runtimeId, threadId: member.threadId },
                          },
                          captainWakeResultSchema,
                        ),
                      )
                    }
                  />
                  <Action
                    secondary
                    disabled={!runtime.connected || Boolean(busy)}
                    label={uiText('Stop watching')}
                    onPress={() =>
                      void runAction(`remove:${member.key}`, () =>
                        runtime.call(
                          '/api/tasks/captain/crew',
                          {
                            taskId: task.id,
                            expectedRevision: task.captain?.revision,
                            action: 'remove',
                            ref: { runtimeId: member.runtimeId, threadId: member.threadId },
                          },
                          captainResultSchema,
                        ),
                      )
                    }
                  />
                </View>
              </View>
            )
          })
        )}
      </View>

      <View style={[styles.card, { padding: 12, gap: 10 }]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setRulesOpen((value) => !value)}
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text style={[styles.text, { fontWeight: '600' }]}>
            {uiText('Crew rules and coordination')}
          </Text>
          <Icon name={rulesOpen ? 'down' : 'next'} size={15} color={colors.muted} />
        </Pressable>

        {rulesOpen && (
          <View style={{ gap: 10 }}>
            <Field
              label={`${uiText('Crew rules')} (${rulesDraft.length}/${CAPTAIN_MAX_RULES_CHARS})`}
              placeholder={uiText(
                'Shared rules for this Captain and its spawned crew (for example: run tests before finishing).',
              )}
              multiline
              value={rulesDraft}
              onChangeText={(value) => setRulesDraft(value.slice(0, CAPTAIN_MAX_RULES_CHARS))}
            />
            <Text style={styles.muted}>
              {uiText('Inherited by spawned crew only. Never sent to watched threads.')}
            </Text>
            <Action
              disabled={!runtime.connected || !rulesDirty || busy === 'save'}
              label={busy === 'save' ? uiText('Saving…') : uiText('Save rules')}
              onPress={() => savePatch({ rules: rulesDraft.trim() ? rulesDraft.trim() : null })}
            />

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.text}>{uiText('Wake on watched finish')}</Text>
                <Text style={styles.muted}>
                  {uiText(
                    'Ask this Captain to review automatically when a watched thread finishes.',
                  )}
                </Text>
              </View>
              <Switch
                accessibilityLabel={uiText('Wake on watched finish')}
                value={task.captain?.wake === 'on-finish'}
                disabled={!runtime.connected || busy === 'save'}
                onValueChange={(checked) => savePatch({ wake: checked ? 'on-finish' : 'manual' })}
              />
            </View>

            {runtime.snapshot?.briefsSupported && briefs.length > 0 && (
              <Choice
                label={uiText('Shared plan (Brief)')}
                value={task.captain?.briefId ?? NONE_VALUE}
                items={[
                  { id: NONE_VALUE, name: uiText('No Brief attached') },
                  ...briefs.map((entry) => ({
                    id: entry.brief.id,
                    name: entry.brief.title,
                  })),
                ]}
                onChange={(value) => savePatch({ briefId: value === NONE_VALUE ? null : value })}
              />
            )}

            {missions.length > 0 && (
              <Choice
                label={uiText('Mission guardrail')}
                value={task.captain?.missionProgramId ?? NONE_VALUE}
                items={[
                  { id: NONE_VALUE, name: uiText('No Mission guardrail') },
                  ...missions.map((mission) => ({
                    id: mission.id,
                    name: mission.paused ? `${mission.title} (${uiText('Paused')})` : mission.title,
                  })),
                ]}
                onChange={(value) =>
                  savePatch({ missionProgramId: value === NONE_VALUE ? null : value })
                }
              />
            )}

            {runtime.overviews.length > 1 && (
              <View style={{ gap: 8 }}>
                <Action
                  secondary
                  label={
                    peersOpen
                      ? uiText('Hide headless peer grants')
                      : uiText('Headless peer grants (LAN and VPN)')
                  }
                  onPress={() => setPeersOpen((value) => !value)}
                />
                {peersOpen && (
                  <View style={{ gap: 8 }}>
                    <Text style={styles.muted}>
                      {uiText(
                        'Allow this computer to keep polling paired LAN or VPN peers when Studio is closed. Revoke any peer at any time.',
                      )}
                    </Text>
                    {peers.map((peer) => (
                      <View
                        key={peer.runtimeId}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.text}>{peer.name}</Text>
                          <Text numberOfLines={1} style={styles.muted}>
                            {peer.address}
                          </Text>
                        </View>
                        <Switch
                          accessibilityLabel={uiText('Headless peer grant for {value0}', {
                            value0: peer.name,
                          })}
                          value={peer.durable}
                          disabled={!runtime.connected || busy === `peer:${peer.runtimeId}`}
                          onValueChange={() => togglePeerGrant(peer)}
                        />
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}
          </View>
        )}
      </View>

      {attachOpen && (
        <Sheet title={uiText('Watch thread')} onClose={() => setAttachOpen(false)}>
          <Field
            hideLabel
            label={uiText('Search threads to watch')}
            placeholder={uiText('Search threads across computers…')}
            value={attachQuery}
            onChangeText={setAttachQuery}
          />
          {attachCandidates.length === 0 ? (
            <Text style={styles.muted}>{uiText('No matching threads to watch.')}</Text>
          ) : (
            attachCandidates.map((candidate) => (
              <Action
                key={candidate.key}
                secondary
                disabled={Boolean(busy)}
                label={`${candidate.title} · ${candidate.computerName}`}
                onPress={() =>
                  void runAction(`attach:${candidate.threadId}`, async () => {
                    await runtime.call(
                      '/api/tasks/captain/crew',
                      {
                        taskId: task.id,
                        expectedRevision: task.captain?.revision,
                        action: 'attach',
                        ref: { runtimeId: candidate.runtimeId, threadId: candidate.threadId },
                      },
                      captainResultSchema,
                    )
                    setAttachOpen(false)
                    setAttachQuery('')
                  })
                }
              />
            ))
          )}
        </Sheet>
      )}
    </View>
  )
}
