import { useMemo, useState } from 'react'
import { Alert, Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  DIRECTOR_MAX_ATTACHED,
  collectDirectorCrew,
  directorConfig,
  directorTakeoverSupported,
  directorWatchingSupported,
  directorWorkerClaim,
  directorsSupported,
  formatDirectorOfflineReason,
  hasDirectorRecord,
  isDirector,
  sameDirectorCrewRef,
  type DirectorCrewMember,
  type Task,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { router } from 'expo-router'
import { useRuntime } from '../../runtime/connection/provider'
import { useForegroundInterval } from '../../runtime/state/app-active'
import { taskHref } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Field } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import {
  claimDirectorThreads,
  directorClientFromRuntime,
  findOverviewForRuntime,
  mobileDirectorCrewSources,
  releaseDirectorThread,
  setDirectorMode,
  targetTakeoverSupported,
  updateDirectorCrew,
  wakeDirector,
} from './director-api'
import {
  DIRECTOR_PREVIEW_LIMIT,
  DIRECTOR_SEARCH_THRESHOLD,
  collectMobileDirectorDecisions,
  filterDirectorThreads,
  formatElapsedCompact,
  groupDirectorThreads,
  memberRoleKind,
  sharedDirectorModel,
  type DirectorThreadGroupKey,
} from './director-helpers'
import { DirectorSettingsSheet } from './director-settings-sheet'

/**
 * Grouped Crew / Managed / Watched cockpit for a Director thread.
 * Orders groups Needs you -> Failed -> Working -> Waiting -> Done -> Stopped,
 * auto-folds Done/Stopped/Failed during live work, searches at >= 8, previews 8 + "Show N more".
 */
export function DirectorThreadsPanel({
  task,
  onSelectDecision,
}: {
  task: Task
  onSelectDecision?: (decisionKeyOrThreadId: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const hairline = highContrast ? 1 : 0.5

  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [foldOverrides, setFoldOverrides] = useState<Record<string, boolean>>({})
  const [expandedLimits, setExpandedLimits] = useState<Record<string, number>>({})
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachQuery, setAttachQuery] = useState('')
  const [attachAsManaged, setAttachAsManaged] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const active = isDirector(task)
  const supported = directorsSupported(runtime.snapshot)
  const watchingOk = directorWatchingSupported(runtime.snapshot)
  const takeoverOk = directorTakeoverSupported(runtime.snapshot)
  const config = directorConfig(task)

  const { localRuntimeId, localComputerName, localProfileId, fleetSources } = useMemo(
    () => mobileDirectorCrewSources(runtime),
    [runtime],
  )

  const roster = useMemo(
    () =>
      collectDirectorCrew({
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
        ? collectMobileDirectorDecisions(
            {
              captainTask: task,
              localRuntimeId,
              localComputerName,
              localProfileId,
              localSnapshot: runtime.snapshot,
              fleetSources,
              includeSelf: false,
              includeWatching: true,
            },
            now,
          )
        : [],
    [
      active,
      task,
      localRuntimeId,
      localComputerName,
      localProfileId,
      runtime.snapshot,
      fleetSources,
      now,
    ],
  )

  const allMembers = useMemo(
    () => [...roster.crew, ...roster.watching],
    [roster.crew, roster.watching],
  )

  const hasRunning = allMembers.some((m) => m.phase === 'running')
  useForegroundInterval(() => setNow(Date.now()), hasRunning ? 5000 : null)

  const sharedModel = useMemo(() => sharedDirectorModel(allMembers), [allMembers])
  const filteredMembers = useMemo(
    () => filterDirectorThreads(allMembers, search),
    [allMembers, search],
  )
  const { groups } = useMemo(() => groupDirectorThreads(filteredMembers), [filteredMembers])

  const attachCandidates = useMemo(() => {
    if ((!watchingOk && !takeoverOk) || !active) return []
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
      if (
        attachAsManaged &&
        !targetTakeoverSupported(runtime.overviews, {
          runtimeId: source.runtimeId,
          profileId: source.profileId,
        })
      ) {
        continue
      }
      for (const candidate of source.snapshot.workspace?.tasks ?? []) {
        if (candidate.bot || candidate.replica || candidate.archivedAt) continue
        if (attachAsManaged && (isDirector(candidate) || candidate.delegation)) continue
        if (source.runtimeId === localRuntimeId && candidate.id === task.id) continue
        if (
          attached.some((ref) =>
            sameDirectorCrewRef(ref, { runtimeId: source.runtimeId, threadId: candidate.id }),
          )
        ) {
          continue
        }
        if (
          q &&
          !candidate.title.toLowerCase().includes(q) &&
          !source.name.toLowerCase().includes(q)
        ) {
          continue
        }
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
    watchingOk,
    takeoverOk,
    active,
    fleetSources,
    task.id,
    task.captain?.attached,
    localRuntimeId,
    attachQuery,
    attachAsManaged,
    runtime.overviews,
  ])

  if (task.bot || task.replica || task.archivedAt) return null
  if (!supported && !hasDirectorRecord(task)) return null

  const client = directorClientFromRuntime(runtime)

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

  const toggleDirector = () => {
    const nextEnabled = !active
    void runAction('toggle', () =>
      setDirectorMode(client, {
        taskId: task.id,
        enabled: nextEnabled,
        expectedRevision: config?.revision,
      }),
    )
  }

  const askDirectorToReview = () => {
    void runAction('wake', async () => {
      const res = await wakeDirector(client, { taskId: task.id })
      if (!res.queued && res.reason) {
        Alert.alert(uiText('Director review'), res.reason)
      }
    })
  }

  const addCandidate = (candidate: { runtimeId: string; threadId: string }) => {
    if (attachAsManaged && takeoverOk) {
      void runAction(`claim:${candidate.runtimeId}:${candidate.threadId}`, async () => {
        const res = await claimDirectorThreads(client, {
          taskId: task.id,
          targets: [{ runtimeId: candidate.runtimeId, threadId: candidate.threadId }],
          expectedRevision: config?.revision,
        })
        const failed = res.results.find((r) => !r.ok)
        if (failed && !failed.ok) throw new Error(failed.reason)
        setAttachOpen(false)
      })
      return
    }
    void runAction(`attach:${candidate.runtimeId}:${candidate.threadId}`, async () => {
      await updateDirectorCrew(client, {
        taskId: task.id,
        action: 'attach',
        ref: { runtimeId: candidate.runtimeId, threadId: candidate.threadId },
        expectedRevision: config?.revision,
      })
      setAttachOpen(false)
    })
  }

  const removeOrReleaseMember = (member: DirectorCrewMember) => {
    const role = memberRoleKind(member)
    if (role === 'managed' && takeoverOk) {
      void runAction(`release:${member.key}`, async () => {
        const res = await releaseDirectorThread(client, {
          taskId: task.id,
          target: { runtimeId: member.runtimeId, threadId: member.threadId },
          claimId: member.claimId,
        })
        if (!res.released) {
          throw new Error(uiText('Could not update thread'))
        }
      })
      return
    }
    void runAction(`remove:${member.key}`, () =>
      updateDirectorCrew(client, {
        taskId: task.id,
        action: 'remove',
        ref: { runtimeId: member.runtimeId, threadId: member.threadId },
        expectedRevision: config?.revision,
      }),
    )
  }

  const openMember = (member: DirectorCrewMember) => {
    if (member.phase === 'needs-input' && onSelectDecision) {
      const match = decisions.find((d) => d.threadId === member.threadId)
      onSelectDecision(match?.key ?? member.threadId)
      return
    }
    const overview = findOverviewForRuntime(runtime.overviews, member.runtimeId, member.profileId)
    const targetRuntimeId = overview?.profile.id ?? member.profileId ?? runtime.activeId
    if (!targetRuntimeId) return
    router.push(taskHref(targetRuntimeId, member.threadId))
  }

  const groupLabel = (key: DirectorThreadGroupKey) => {
    switch (key) {
      case 'needs-input':
        return uiText('Needs you')
      case 'failed':
        return uiText('Failed')
      case 'running':
        return uiText('Working')
      case 'waiting':
        return uiText('Waiting')
      case 'completed':
        return uiText('Done')
      case 'stopped':
        return uiText('Stopped')
    }
  }

  if (!active) {
    if (directorWorkerClaim(task)) return null
    return (
      <View style={[styles.card, { padding: 14, gap: 10, marginBottom: 12 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="agents" size={16} color={colors.accent} />
          <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>
            {uiText('Director mode')}
          </Text>
        </View>
        <Text style={styles.muted}>
          {hasDirectorRecord(task)
            ? uiText(
                'Director mode is paused on this thread. Your instructions, crew rules, and watched threads are still saved.',
              )
            : uiText(
                'Turn this thread into a Director to coordinate crew threads, manage workers, and watch work across paired computers.',
              )}
        </Text>
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action
            label={
              busy === 'toggle'
                ? uiText('Updating…')
                : hasDirectorRecord(task)
                  ? uiText('Restore Director')
                  : uiText('Promote to Director')
            }
            disabled={!runtime.connected || !!busy || !supported}
            onPress={toggleDirector}
          />
        </View>
      </View>
    )
  }

  return (
    <View testID="Director threads panel" style={{ gap: 12, marginBottom: 12 }}>
      <View style={[styles.card, { padding: 14, gap: 10 }]}>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
            <Icon name="agents" size={16} color={colors.accent} />
            <Text style={[styles.text, { fontWeight: '700' }]}>{uiText('Director')}</Text>
            {sharedModel && (
              <Text
                numberOfLines={1}
                style={[
                  styles.muted,
                  {
                    fontSize: 12,
                    paddingHorizontal: 6,
                    paddingVertical: 2,
                    borderRadius: 6,
                    backgroundColor: colors.elevated,
                  },
                ]}
              >
                {sharedModel}
              </Text>
            )}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Director settings')}
            onPress={() => setSettingsOpen(true)}
            style={({ pressed }) => ({
              minWidth: 44,
              minHeight: 44,
              paddingHorizontal: 10,
              borderRadius: designTokens.radius.control,
              borderWidth: hairline,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.selection : colors.elevated,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
            })}
          >
            <Icon name="settings" size={14} color={colors.text} />
            <Text style={[styles.text, { fontSize: 12, fontWeight: '600' }]}>
              {uiText('Settings')}
            </Text>
          </Pressable>
        </View>

        {!!config?.description && (
          <Text numberOfLines={2} style={styles.muted}>
            {config.description}
          </Text>
        )}

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action
            compact
            secondary
            label={busy === 'wake' ? uiText('Waking…') : uiText('Ask Director to review')}
            disabled={!runtime.connected || !!busy}
            onPress={askDirectorToReview}
          />
          {(watchingOk || takeoverOk) &&
            (task.captain?.attached?.length ?? 0) < DIRECTOR_MAX_ATTACHED && (
              <Action
                compact
                secondary
                label={takeoverOk ? uiText('Add thread') : uiText('Watch thread')}
                disabled={!runtime.connected || !!busy}
                onPress={() => {
                  setAttachAsManaged(takeoverOk)
                  setAttachQuery('')
                  setAttachOpen(true)
                }}
              />
            )}
          <Action
            compact
            secondary
            label={busy === 'toggle' ? uiText('Updating…') : uiText('Stop being a Director')}
            disabled={!runtime.connected || !!busy}
            onPress={toggleDirector}
          />
        </View>

        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
      </View>

      {allMembers.length >= DIRECTOR_SEARCH_THRESHOLD && (
        <Field
          hideLabel
          label={uiText('Search Director threads')}
          value={search}
          onChangeText={setSearch}
          placeholder={uiText('Search crew and watched threads')}
        />
      )}

      {!allMembers.length ? (
        <View style={[styles.card, { padding: 14, gap: 6 }]}>
          <Text style={[styles.text, { fontWeight: '600' }]}>
            {uiText('No crew or watched threads yet')}
          </Text>
          <Text style={styles.muted}>
            {uiText(
              'Ask the Director to start work, or add existing threads for it to manage or watch.',
            )}
          </Text>
        </View>
      ) : !groups.length ? (
        <View style={[styles.card, { padding: 14, gap: 6 }]}>
          <Text style={styles.muted}>{uiText('No threads match your search.')}</Text>
        </View>
      ) : (
        groups.map((group) => {
          const folded =
            group.key in foldOverrides ? foldOverrides[group.key]! : group.defaultFolded
          const limit = expandedLimits[group.key] ?? DIRECTOR_PREVIEW_LIMIT
          const visibleMembers = group.members.slice(0, limit)
          const remaining = Math.max(0, group.members.length - visibleMembers.length)
          return (
            <View key={group.key} style={[styles.card, { overflow: 'hidden', padding: 0 }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('{value0} ({value1})', {
                  value0: groupLabel(group.key),
                  value1: group.members.length,
                })}
                onPress={() => setFoldOverrides((prev) => ({ ...prev, [group.key]: !folded }))}
                style={({ pressed }) => ({
                  minHeight: 44,
                  paddingHorizontal: 12,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  backgroundColor: pressed ? colors.selection : colors.elevated,
                  borderBottomWidth: folded ? 0 : hairline,
                  borderBottomColor: colors.border,
                })}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      backgroundColor:
                        group.key === 'needs-input'
                          ? colors.warning
                          : group.key === 'failed'
                            ? colors.error
                            : group.key === 'running'
                              ? colors.accent
                              : colors.muted,
                    }}
                  />
                  <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                    {groupLabel(group.key)}
                  </Text>
                  <Text style={[styles.muted, { fontSize: 12 }]}>{group.members.length}</Text>
                </View>
                <Icon name={folded ? 'next' : 'down'} size={14} color={colors.muted} />
              </Pressable>
              {!folded && (
                <View>
                  {visibleMembers.map((member, index) => {
                    const role = memberRoleKind(member)
                    const elapsed = formatElapsedCompact(member.startedAt, now, member.finishedAt)
                    const offlineReason = member.offline
                      ? formatDirectorOfflineReason(member.offlineReason)
                      : undefined
                    return (
                      <View
                        key={member.key}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 10,
                          borderTopWidth: index === 0 ? 0 : hairline,
                          borderTopColor: colors.border,
                          gap: 6,
                        }}
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            member.phase === 'needs-input'
                              ? uiText('Review request for {value0}', { value0: member.title })
                              : uiText('Open {value0}', { value0: member.title })
                          }
                          onPress={() => openMember(member)}
                          style={({ pressed }) => ({
                            minHeight: 44,
                            justifyContent: 'center',
                            borderRadius: 8,
                            backgroundColor: pressed ? colors.selection : 'transparent',
                            gap: 4,
                          })}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                            }}
                          >
                            <Text
                              numberOfLines={1}
                              style={[styles.text, { flex: 1, fontWeight: '600' }]}
                            >
                              {member.title}
                            </Text>
                            {elapsed && (
                              <Text style={[styles.muted, { fontSize: 12 }]}>{elapsed}</Text>
                            )}
                          </View>
                          <View
                            style={{
                              flexDirection: 'row',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              gap: 6,
                            }}
                          >
                            <Text
                              style={[
                                styles.muted,
                                {
                                  fontSize: 12,
                                  fontWeight: '600',
                                  color: role === 'watching' ? colors.muted : colors.accent,
                                },
                              ]}
                            >
                              {role === 'crew'
                                ? uiText('Crew')
                                : role === 'managed'
                                  ? uiText('Managed')
                                  : uiText('Watching')}
                            </Text>
                            <Text style={[styles.muted, { fontSize: 12 }]}>
                              {member.computerName}
                            </Text>
                            {!sharedModel && member.model && (
                              <Text style={[styles.muted, { fontSize: 12 }]}>{member.model}</Text>
                            )}
                            {member.pull && (
                              <Text style={[styles.muted, { fontSize: 12, color: colors.accent }]}>
                                {uiText('PR #{value0}', { value0: member.pull.number })}
                              </Text>
                            )}
                            {member.pausedByUser && (
                              <Text style={[styles.muted, { fontSize: 12, color: colors.warning }]}>
                                {uiText('Paused by you')}
                              </Text>
                            )}
                          </View>
                          {offlineReason && (
                            <Text style={[styles.muted, { fontSize: 12, color: colors.warning }]}>
                              {uiText(offlineReason)}
                            </Text>
                          )}
                        </Pressable>
                        {member.canRemoveWatch && (
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            <Action
                              compact
                              variant="ghost"
                              label={
                                role === 'managed' ? uiText('Give back') : uiText('Stop watching')
                              }
                              disabled={!runtime.connected || !!busy}
                              onPress={() => removeOrReleaseMember(member)}
                            />
                          </View>
                        )}
                      </View>
                    )
                  })}
                  {remaining > 0 && (
                    <View
                      style={{
                        padding: 10,
                        borderTopWidth: hairline,
                        borderTopColor: colors.border,
                      }}
                    >
                      <Action
                        compact
                        secondary
                        label={uiText('Show {value0} more', { value0: remaining })}
                        onPress={() =>
                          setExpandedLimits((prev) => ({
                            ...prev,
                            [group.key]: limit + DIRECTOR_PREVIEW_LIMIT,
                          }))
                        }
                      />
                    </View>
                  )}
                </View>
              )}
            </View>
          )
        })
      )}

      {settingsOpen && <DirectorSettingsSheet task={task} onClose={() => setSettingsOpen(false)} />}

      {attachOpen && (
        <Sheet
          title={takeoverOk ? uiText('Add thread to Director') : uiText('Watch thread')}
          onClose={() => setAttachOpen(false)}
        >
          <View style={{ padding: 16, gap: 12 }}>
            {takeoverOk && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Action
                  compact
                  secondary={!attachAsManaged}
                  label={uiText('Manage thread')}
                  onPress={() => setAttachAsManaged(true)}
                />
                <Action
                  compact
                  secondary={attachAsManaged}
                  label={uiText('Watch only')}
                  onPress={() => setAttachAsManaged(false)}
                />
              </View>
            )}
            <Field
              hideLabel
              label={uiText('Search threads')}
              value={attachQuery}
              onChangeText={setAttachQuery}
              placeholder={uiText('Filter threads across paired computers')}
            />
            {!attachCandidates.length ? (
              <Text style={styles.muted}>{uiText('No eligible threads found.')}</Text>
            ) : (
              attachCandidates.map((candidate) => (
                <Pressable
                  key={candidate.key}
                  accessibilityRole="button"
                  accessibilityLabel={candidate.title}
                  disabled={!!busy}
                  onPress={() => addCandidate(candidate)}
                  style={({ pressed }) => ({
                    minHeight: 48,
                    padding: 10,
                    borderRadius: designTokens.radius.control,
                    borderWidth: hairline,
                    borderColor: colors.border,
                    backgroundColor: pressed ? colors.selection : colors.surface,
                    gap: 2,
                  })}
                >
                  <Text numberOfLines={1} style={[styles.text, { fontWeight: '600' }]}>
                    {candidate.title}
                  </Text>
                  <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                    {candidate.computerName}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        </Sheet>
      )}
    </View>
  )
}
