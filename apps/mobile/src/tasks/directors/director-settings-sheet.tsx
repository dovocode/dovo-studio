import { useEffect, useState } from 'react'
import { Alert, Pressable, View } from 'react-native'
import { Schema } from 'effect'
import { designTokens } from '@dovo/design'
import {
  DIRECTOR_MAX_DESCRIPTION_CHARS,
  DIRECTOR_MAX_GOAL_TEXT_CHARS,
  DIRECTOR_MAX_INSTRUCTIONS_CHARS,
  DIRECTOR_MAX_RULES_CHARS,
  briefListResponseSchema,
  directorConfig,
  directorV2Supported,
  isDirector,
  type BriefSummary,
  type DirectorCrewDefaults,
  type DirectorExecutionMode,
  type DirectorGoalInput,
  type DirectorWakeMode,
  type Task,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { Switch } from '../../ui/controls/switch'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import {
  directorClientFromRuntime,
  initDirectorBrief,
  listDirectorPeers,
  manageDirectorNotes,
  mergeDirectorPeerGrantResult,
  setDirectorMode,
  setDirectorPeerGrant,
  type DirectorPeerInfo,
} from './director-api'
import {
  followOwnDirectorSettingsRevision,
  goalProgressRatio,
  markDirectorSettingsDraftRejected,
  resolveDirectorExecutionMode,
  resolveDirectorSettingsDraft,
  updateDirectorSettingsDraft,
  type DirectorSettingsDraft,
} from './director-helpers'

type SettingsTab = 'general' | 'instructions' | 'goal' | 'access'
type MissionOption = { id: string; title: string; paused: boolean }
type GeneralFormValues = {
  description: string
  executionMode: DirectorExecutionMode
  crewModel: string
}
type InstructionsFormValues = {
  instructions: string
  rules: string
}
type GoalFormValues = {
  kind: 'metric' | 'outcome'
  title: string
  status: 'active' | 'paused' | 'achieved'
  baseline: string
  current: string
  target: string
  operator: 'gte' | 'lte'
  unit: string
  criteria: string
  guardrail: string
}

const NONE_VALUE = '__none__'

export function DirectorSettingsSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const config = directorConfig(task)
  const active = isDirector(task)
  const v2 = directorV2Supported(runtime.snapshot)
  const hairline = highContrast ? 1 : 0.5

  const [tab, setTab] = useState<SettingsTab>('general')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Dirty drafts per section: preserve unsaved edits and freeze expectedRevision across
  // background revision updates, resetting only on task change or after a successful save.
  const [generalDraft, setGeneralDraft] = useState<
    DirectorSettingsDraft<GeneralFormValues> | undefined
  >(undefined)
  const [instructionsDraft, setInstructionsDraft] = useState<
    DirectorSettingsDraft<InstructionsFormValues> | undefined
  >(undefined)
  const [goalDraft, setGoalDraft] = useState<DirectorSettingsDraft<GoalFormValues> | undefined>(
    undefined,
  )

  const savedGeneral: GeneralFormValues = {
    description: config?.description ?? '',
    executionMode: resolveDirectorExecutionMode(config),
    crewModel: config?.crewDefaults?.model ?? '',
  }
  const savedInstructions: InstructionsFormValues = {
    instructions: config?.instructions ?? '',
    rules: config?.rules ?? '',
  }
  const savedGoal: GoalFormValues = {
    kind: config?.goal?.kind ?? 'outcome',
    title: config?.goal?.title ?? '',
    status: config?.goal?.status ?? 'active',
    baseline: config?.goal?.baseline !== undefined ? String(config.goal.baseline) : '',
    current: config?.goal?.current !== undefined ? String(config.goal.current) : '',
    target: config?.goal?.target !== undefined ? String(config.goal.target) : '',
    operator: config?.goal?.targetOperator ?? 'gte',
    unit: config?.goal?.unit ?? '',
    criteria: config?.goal?.acceptanceCriteria ?? '',
    guardrail: config?.goal?.guardrail ?? '',
  }

  const general = resolveDirectorSettingsDraft(savedGeneral, generalDraft, config?.revision)
  const instructionsForm = resolveDirectorSettingsDraft(
    savedInstructions,
    instructionsDraft,
    config?.revision,
  )
  const goalForm = resolveDirectorSettingsDraft(savedGoal, goalDraft, config?.revision)

  const { description, executionMode, crewModel } = general.value
  const { instructions, rules } = instructionsForm.value
  const {
    kind: goalKind,
    title: goalTitle,
    status: goalStatus,
    baseline: goalBaseline,
    current: goalCurrent,
    target: goalTarget,
    operator: goalOperator,
    unit: goalUnit,
    criteria: goalCriteria,
    guardrail: goalGuardrail,
  } = goalForm.value

  // Briefs & private notes
  const [briefs, setBriefs] = useState<readonly BriefSummary[]>([])
  const [notesMarkdown, setNotesMarkdown] = useState('')
  const [notesRevision, setNotesRevision] = useState<number>(0)
  const [notesLoaded, setNotesLoaded] = useState(false)

  // Access & wake
  const [missions, setMissions] = useState<readonly MissionOption[]>([])
  const [peers, setPeers] = useState<readonly DirectorPeerInfo[]>([])

  useEffect(() => {
    setGeneralDraft(undefined)
    setInstructionsDraft(undefined)
    setGoalDraft(undefined)
    setNotesLoaded(false)
    setNotesMarkdown('')
    setNotesRevision(0)
  }, [task.id])

  const patchGeneral = (patch: Partial<GeneralFormValues>) =>
    setGeneralDraft((current) => updateDirectorSettingsDraft(current, patch, config?.revision))
  const patchInstructions = (patch: Partial<InstructionsFormValues>) =>
    setInstructionsDraft((current) => updateDirectorSettingsDraft(current, patch, config?.revision))
  const patchGoal = (patch: Partial<GoalFormValues>) =>
    setGoalDraft((current) => updateDirectorSettingsDraft(current, patch, config?.revision))

  const followOwnRevision = (from: string | undefined, to: string | undefined) => {
    if (!from || !to) return
    setGeneralDraft((current) => followOwnDirectorSettingsRevision(current, from, to))
    setInstructionsDraft((current) => followOwnDirectorSettingsRevision(current, from, to))
    setGoalDraft((current) => followOwnDirectorSettingsRevision(current, from, to))
  }

  // Load briefs and private Director notes on Instructions tab.
  useEffect(() => {
    if (!runtime.connected || tab !== 'instructions') return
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
    if (v2 && !notesLoaded) {
      void manageDirectorNotes(directorClientFromRuntime(runtime), {
        taskId: task.id,
        action: 'read',
      })
        .then((res) => {
          if (!cancelled) {
            setNotesMarkdown(res.markdown)
            setNotesRevision(res.revision)
            setNotesLoaded(true)
          }
        })
        .catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [runtime, tab, task.id, task.repositoryId, v2, notesLoaded])

  // Load missions and peers on Access tab.
  useEffect(() => {
    if (!runtime.connected || tab !== 'access') return
    let cancelled = false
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
    void listDirectorPeers(directorClientFromRuntime(runtime))
      .then((res) => {
        if (!cancelled) setPeers(res.peers)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [runtime, tab])

  const runAction = async (
    key: string,
    fn: () => Promise<void>,
    successMessage?: string,
    onError?: () => void,
  ) => {
    if (!runtime.connected || busy) return
    setBusy(key)
    setError('')
    setNotice('')
    try {
      await fn()
      if (runtime.profile) await runtime.refreshRuntime(runtime.profile).catch(() => undefined)
      if (successMessage) setNotice(successMessage)
    } catch (cause) {
      onError?.()
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }

  const client = directorClientFromRuntime(runtime)

  const saveGeneral = () => {
    const trimmedModel = crewModel.trim()
    const restDefaults: DirectorCrewDefaults | undefined = config?.crewDefaults
      ? {
          ...config.crewDefaults,
          execution: undefined,
          model: trimmedModel || undefined,
        }
      : trimmedModel
        ? { model: trimmedModel }
        : undefined
    const hasDefaults =
      restDefaults && Object.values(restDefaults).some((value) => value !== undefined)
    const nextCrewDefaults: DirectorCrewDefaults | null = hasDefaults ? restDefaults : null
    const expectedRevision = general.expectedRevision
    const executionModeEdited = generalDraft?.changes.executionMode !== undefined
    void runAction(
      'general',
      async () => {
        const res = await setDirectorMode(client, {
          taskId: task.id,
          enabled: active,
          ...(v2
            ? {
                description: description.trim() || null,
                ...(executionModeEdited ? { executionMode } : {}),
                crewDefaults: nextCrewDefaults,
              }
            : {}),
          expectedRevision,
        })
        setGeneralDraft(undefined)
        followOwnRevision(expectedRevision, res.revision)
      },
      uiText('General settings saved.'),
      () => setGeneralDraft(markDirectorSettingsDraftRejected),
    )
  }

  const saveInstructionsAndRules = () => {
    const expectedRevision = instructionsForm.expectedRevision
    void runAction(
      'instructions',
      async () => {
        const res = await setDirectorMode(client, {
          taskId: task.id,
          enabled: active,
          rules: rules.trim() || null,
          ...(v2 ? { instructions: instructions.trim() || null } : {}),
          expectedRevision,
        })
        setInstructionsDraft(undefined)
        followOwnRevision(expectedRevision, res.revision)
      },
      uiText('Instructions and crew rules saved.'),
      () => setInstructionsDraft(markDirectorSettingsDraftRejected),
    )
  }

  const createPlaybookBrief = () => {
    if (!v2) return
    void runAction(
      'init-brief',
      async () => {
        await initDirectorBrief(client, {
          taskId: task.id,
          title: `${task.title} Playbook`,
        })
      },
      uiText('Playbook Brief created and attached.'),
    )
  }

  const saveNotes = () => {
    if (!v2) return
    void runAction(
      'notes',
      async () => {
        const res = await manageDirectorNotes(client, {
          taskId: task.id,
          action: 'replace',
          expectedRevision: notesRevision,
          markdown: notesMarkdown,
        })
        setNotesRevision(res.revision)
        setNotesMarkdown(res.markdown)
      },
      uiText('Director notes saved.'),
    )
  }

  const parseOptionalNumber = (raw: string): number | undefined => {
    const trimmed = raw.trim()
    if (!trimmed) return undefined
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : undefined
  }

  const saveGoal = (overrideStatus?: 'active' | 'paused' | 'achieved') => {
    if (!v2) return
    const trimmedTitle = goalTitle.trim()
    if (!trimmedTitle) {
      setError(uiText('Add a goal title before saving.'))
      return
    }
    const nextStatus = overrideStatus ?? goalStatus
    const nextGoal: DirectorGoalInput = {
      kind: goalKind,
      title: trimmedTitle.slice(0, 240),
      status: nextStatus,
      ...(goalKind === 'metric'
        ? {
            baseline: parseOptionalNumber(goalBaseline),
            current: parseOptionalNumber(goalCurrent),
            target: parseOptionalNumber(goalTarget),
            targetOperator: goalOperator,
            ...(goalUnit.trim() ? { unit: goalUnit.trim().slice(0, 32) } : {}),
          }
        : {
            ...(goalCriteria.trim()
              ? { acceptanceCriteria: goalCriteria.trim().slice(0, DIRECTOR_MAX_GOAL_TEXT_CHARS) }
              : {}),
          }),
      ...(goalGuardrail.trim() ? { guardrail: goalGuardrail.trim().slice(0, 400) } : {}),
    }
    const expectedRevision = goalForm.expectedRevision
    void runAction(
      'goal',
      async () => {
        const res = await setDirectorMode(client, {
          taskId: task.id,
          enabled: active,
          goal: nextGoal,
          expectedRevision,
        })
        setGoalDraft(undefined)
        followOwnRevision(expectedRevision, res.revision)
      },
      uiText('Director goal saved.'),
      () => setGoalDraft(markDirectorSettingsDraftRejected),
    )
  }

  const clearGoal = () => {
    if (!v2) return
    const expectedRevision = goalForm.expectedRevision
    void runAction(
      'clear-goal',
      async () => {
        const res = await setDirectorMode(client, {
          taskId: task.id,
          enabled: active,
          goal: null,
          expectedRevision,
        })
        setGoalDraft(undefined)
        followOwnRevision(expectedRevision, res.revision)
      },
      uiText('Goal cleared.'),
    )
  }

  const updateWake = (wake: DirectorWakeMode) => {
    const expectedRevision = config?.revision
    void runAction('wake', async () => {
      const res = await setDirectorMode(client, {
        taskId: task.id,
        enabled: active,
        wake,
        expectedRevision,
      })
      followOwnRevision(expectedRevision, res.revision)
    })
  }

  const updateBriefBinding = (briefId: string | null) => {
    const expectedRevision = config?.revision
    void runAction('brief', async () => {
      const res = await setDirectorMode(client, {
        taskId: task.id,
        enabled: active,
        briefId,
        expectedRevision,
      })
      followOwnRevision(expectedRevision, res.revision)
    })
  }

  const updateMissionBinding = (missionProgramId: string | null) => {
    const expectedRevision = config?.revision
    void runAction('mission', async () => {
      const res = await setDirectorMode(client, {
        taskId: task.id,
        enabled: active,
        missionProgramId,
        expectedRevision,
      })
      followOwnRevision(expectedRevision, res.revision)
    })
  }

  const togglePeerGrant = (peer: DirectorPeerInfo) => {
    void runAction(`peer:${peer.runtimeId}`, async () => {
      const profile = runtime.profiles.find(
        (entry) => entry.connection.runtimeId === peer.runtimeId || entry.id === peer.runtimeId,
      )
      const res = await setDirectorPeerGrant(client, {
        runtimeId: peer.runtimeId,
        grant: peer.durable ? 'revoke' : 'enable',
        ...(!peer.durable && profile
          ? {
              peer: {
                runtimeId: peer.runtimeId,
                name: profile.name || peer.name,
                address: profile.connection.address,
                token: profile.connection.token,
                ...(profile.connection.alternateAddresses?.length
                  ? { alternateAddresses: [...profile.connection.alternateAddresses] }
                  : {}),
              },
            }
          : {}),
      })
      setPeers((prev) => mergeDirectorPeerGrantResult(prev, res))
    })
  }

  const confirmDemote = () => {
    Alert.alert(
      uiText('Stop being a Director?'),
      uiText(
        'Your Director instructions, crew rules, notes, and watched thread list stay saved so you can turn Director mode back on later.',
      ),
      [
        { text: uiText('Cancel'), style: 'cancel' },
        {
          text: uiText('Stop being a Director'),
          style: 'destructive',
          onPress: () => {
            void runAction('demote', async () => {
              await setDirectorMode(client, {
                taskId: task.id,
                enabled: false,
                expectedRevision: config?.revision,
              })
              onClose()
            })
          },
        },
      ],
    )
  }

  const progressRatio = goalProgressRatio({
    kind: goalKind,
    baseline: parseOptionalNumber(goalBaseline),
    current: parseOptionalNumber(goalCurrent),
    target: parseOptionalNumber(goalTarget),
    targetOperator: goalOperator,
  })

  const tabs: readonly { id: SettingsTab; label: string }[] = [
    { id: 'general', label: uiText('General') },
    { id: 'instructions', label: uiText('Instructions') },
    { id: 'goal', label: uiText('Goal') },
    { id: 'access', label: uiText('Access') },
  ]

  return (
    <Sheet size="full" title={uiText('Director settings')} onClose={onClose}>
      <View style={{ padding: 16, gap: 14 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {tabs.map((item) => {
            const selected = tab === item.id
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => {
                  setTab(item.id)
                  setError('')
                  setNotice('')
                }}
                style={({ pressed }) => ({
                  minHeight: 44,
                  paddingHorizontal: 12,
                  borderRadius: designTokens.radius.control,
                  borderWidth: hairline,
                  borderColor: selected ? colors.accent : colors.border,
                  backgroundColor: pressed
                    ? colors.selection
                    : selected
                      ? colors.selection
                      : colors.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                })}
              >
                <Text
                  style={[
                    styles.text,
                    {
                      fontSize: 13,
                      fontWeight: selected ? '600' : '500',
                      color: selected ? colors.accent : colors.text,
                    },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            )
          })}
        </View>

        {!!notice && (
          <Text accessibilityRole="status" style={[styles.muted, { color: colors.accent }]}>
            {notice}
          </Text>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}

        {tab === 'general' && (
          <View style={{ gap: 14 }}>
            {!v2 && (
              <Text style={styles.muted}>
                {uiText(
                  'Update this computer to configure Director description, mode, and crew defaults.',
                )}
              </Text>
            )}
            <Field
              label={uiText('Description')}
              value={description}
              editable={v2 && !busy}
              onChangeText={(value) =>
                patchGeneral({ description: value.slice(0, DIRECTOR_MAX_DESCRIPTION_CHARS) })
              }
              placeholder={uiText('What this Director owns and coordinates')}
              multiline
            />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.text, { fontWeight: '600' }]}>
                  {uiText('Coordinates only')}
                </Text>
                <Text style={styles.muted}>
                  {executionMode === 'coordinator'
                    ? uiText('Director delegates code edits to crew instead of editing directly.')
                    : uiText(
                        'Hybrid mode allows the Director to make direct edits as well as delegate.',
                      )}
                </Text>
              </View>
              <Switch
                accessibilityLabel={uiText('Coordinates only')}
                disabled={!v2 || !!busy}
                value={executionMode === 'coordinator'}
                onValueChange={(next) =>
                  patchGeneral({ executionMode: next ? 'coordinator' : 'hybrid' })
                }
              />
            </View>
            <Field
              label={uiText('Default crew model (optional)')}
              value={crewModel}
              editable={v2 && !busy}
              onChangeText={(value) => patchGeneral({ crewModel: value })}
              placeholder={uiText('Leave blank to use computer default')}
            />
            {general.conflict && (
              <View style={[styles.card, { padding: 10, gap: 8 }]}>
                <Text style={styles.muted}>
                  {uiText('Discard and reload to use the latest saved settings.')}
                </Text>
                <Action
                  compact
                  secondary
                  label={uiText('Discard and reload')}
                  onPress={() => {
                    setGeneralDraft(undefined)
                    setError('')
                  }}
                />
              </View>
            )}
            <Action
              label={
                busy === 'general'
                  ? uiText('Saving…')
                  : general.conflict
                    ? uiText('Save my draft over this version')
                    : uiText('Save general settings')
              }
              disabled={!v2 || !runtime.connected || !!busy}
              onPress={saveGeneral}
            />
          </View>
        )}

        {tab === 'instructions' && (
          <View style={{ gap: 14 }}>
            <View style={{ gap: 4 }}>
              <Field
                label={uiText('Director instructions')}
                value={instructions}
                editable={v2 && !busy}
                onChangeText={(value) =>
                  patchInstructions({
                    instructions: value.slice(0, DIRECTOR_MAX_INSTRUCTIONS_CHARS),
                  })
                }
                placeholder={uiText('How the Director should plan, delegate, and report back.')}
                multiline
              />
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {uiText(
                  'Applied only to the Director thread. Never sent to crew or watched threads.',
                )}
              </Text>
            </View>

            <View style={{ gap: 4 }}>
              <Field
                label={uiText('Crew rules')}
                value={rules}
                editable={!busy}
                onChangeText={(value) =>
                  patchInstructions({ rules: value.slice(0, DIRECTOR_MAX_RULES_CHARS) })
                }
                placeholder={uiText('Keep diffs small, run tests before reporting back.')}
                multiline
              />
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {uiText(
                  'Inherited by crew threads spawned by this Director. Watched threads stay untouched.',
                )}
              </Text>
            </View>

            {instructionsForm.conflict && (
              <View style={[styles.card, { padding: 10, gap: 8 }]}>
                <Text style={styles.muted}>
                  {uiText('Discard and reload to use the latest saved settings.')}
                </Text>
                <Action
                  compact
                  secondary
                  label={uiText('Discard and reload')}
                  onPress={() => {
                    setInstructionsDraft(undefined)
                    setError('')
                  }}
                />
              </View>
            )}

            <Action
              label={
                busy === 'instructions'
                  ? uiText('Saving…')
                  : instructionsForm.conflict
                    ? uiText('Save my draft over this version')
                    : uiText('Save instructions and rules')
              }
              disabled={!runtime.connected || !!busy}
              onPress={saveInstructionsAndRules}
            />

            <View style={[styles.card, { padding: 12, gap: 10 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="fileText" size={15} color={colors.accent} />
                <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>
                  {uiText('Playbook Brief')}
                </Text>
              </View>
              {config?.briefId ? (
                <Text style={styles.muted}>
                  {uiText('Attached brief: {value0}', {
                    value0:
                      briefs.find((b) => b.brief.id === config.briefId)?.brief.title ??
                      config.briefId,
                  })}
                </Text>
              ) : (
                <Text style={styles.muted}>
                  {uiText(
                    'Create a Playbook Brief to store durable workflows and references for this Director.',
                  )}
                </Text>
              )}
              {v2 && !config?.briefId && (
                <Action
                  secondary
                  label={
                    busy === 'init-brief'
                      ? uiText('Creating Brief…')
                      : uiText('Create Playbook Brief')
                  }
                  disabled={!runtime.connected || !!busy}
                  onPress={createPlaybookBrief}
                />
              )}
              {briefs.length > 0 && (
                <Choice
                  label={uiText('Select existing Brief')}
                  value={config?.briefId ?? NONE_VALUE}
                  items={[
                    { id: NONE_VALUE, name: uiText('None') },
                    ...briefs.map((entry) => ({ id: entry.brief.id, name: entry.brief.title })),
                  ]}
                  onChange={(value) => updateBriefBinding(value === NONE_VALUE ? null : value)}
                />
              )}
            </View>

            {v2 && (
              <View style={[styles.card, { padding: 12, gap: 10 }]}>
                <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Director notes')}</Text>
                <Text style={[styles.muted, { fontSize: 12 }]}>
                  {uiText(
                    'Private working notes kept on this Director thread (revision {value0}).',
                    {
                      value0: notesRevision,
                    },
                  )}
                </Text>
                <Field
                  hideLabel
                  label={uiText('Director notes')}
                  value={notesMarkdown}
                  editable={!busy}
                  onChangeText={setNotesMarkdown}
                  placeholder={uiText('Decisions, open questions, or handoff notes in Markdown.')}
                  multiline
                />
                <Action
                  secondary
                  label={busy === 'notes' ? uiText('Saving notes…') : uiText('Save Director notes')}
                  disabled={!runtime.connected || !!busy}
                  onPress={saveNotes}
                />
              </View>
            )}
          </View>
        )}

        {tab === 'goal' && (
          <View style={{ gap: 14 }}>
            {!v2 ? (
              <Text style={styles.muted}>
                {uiText('Update this computer to track metric or outcome goals on a Director.')}
              </Text>
            ) : (
              <>
                <View style={[styles.card, { padding: 12, gap: 10 }]}>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Text style={[styles.text, { fontWeight: '600' }]}>
                      {config?.goal ? config.goal.title : uiText('No goal set yet')}
                    </Text>
                    {config?.goal && (
                      <Text
                        style={[
                          styles.muted,
                          {
                            fontSize: 12,
                            fontWeight: '600',
                            color:
                              config.goal.status === 'achieved'
                                ? (colors.success ?? colors.accent)
                                : config.goal.status === 'paused'
                                  ? colors.warning
                                  : colors.accent,
                          },
                        ]}
                      >
                        {config.goal.status === 'achieved'
                          ? uiText('Achieved')
                          : config.goal.status === 'paused'
                            ? uiText('Paused')
                            : uiText('Active')}
                      </Text>
                    )}
                  </View>
                  {progressRatio !== undefined && (
                    <View style={{ gap: 4 }}>
                      <View
                        style={{
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: colors.elevated,
                          overflow: 'hidden',
                          borderWidth: hairline,
                          borderColor: colors.border,
                        }}
                      >
                        <View
                          style={{
                            height: '100%',
                            width: `${Math.round(progressRatio * 100)}%`,
                            backgroundColor: colors.accent,
                          }}
                        />
                      </View>
                      <Text style={[styles.muted, { fontSize: 12 }]}>
                        {uiText('{value0}% toward target ({value1} {value2} {value3})', {
                          value0: Math.round(progressRatio * 100),
                          value1: goalCurrent || '0',
                          value2: goalOperator === 'lte' ? '<=' : '>=',
                          value3: `${goalTarget}${goalUnit ? ` ${goalUnit}` : ''}`,
                        })}
                      </Text>
                    </View>
                  )}
                  {config?.goal && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {config.goal.status === 'paused' ? (
                        <Action
                          compact
                          secondary
                          label={uiText('Resume goal')}
                          disabled={!runtime.connected || !!busy}
                          onPress={() => saveGoal('active')}
                        />
                      ) : (
                        <Action
                          compact
                          secondary
                          label={uiText('Pause goal')}
                          disabled={!runtime.connected || !!busy}
                          onPress={() => saveGoal('paused')}
                        />
                      )}
                      {config.goal.status !== 'achieved' ? (
                        <Action
                          compact
                          secondary
                          label={uiText('Mark achieved')}
                          disabled={!runtime.connected || !!busy}
                          onPress={() => saveGoal('achieved')}
                        />
                      ) : (
                        <Action
                          compact
                          secondary
                          label={uiText('Reopen goal')}
                          disabled={!runtime.connected || !!busy}
                          onPress={() => saveGoal('active')}
                        />
                      )}
                      <Action
                        compact
                        variant="ghost"
                        destructive
                        label={uiText('Clear goal')}
                        disabled={!runtime.connected || !!busy}
                        onPress={clearGoal}
                      />
                    </View>
                  )}
                </View>

                <Choice
                  label={uiText('Goal type')}
                  value={goalKind}
                  items={[
                    { id: 'outcome', name: uiText('Outcome criteria') },
                    { id: 'metric', name: uiText('Metric target') },
                  ]}
                  onChange={(value) => {
                    if (value === 'outcome' || value === 'metric') patchGoal({ kind: value })
                  }}
                />
                <Field
                  label={uiText('Goal title')}
                  value={goalTitle}
                  editable={!busy}
                  onChangeText={(value) => patchGoal({ title: value.slice(0, 240) })}
                  placeholder={uiText('Ship Directors v2 with zero regressions')}
                />
                {goalKind === 'metric' ? (
                  <View style={{ gap: 10 }}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <View style={{ flex: 1, minWidth: 100 }}>
                        <Field
                          label={uiText('Baseline')}
                          value={goalBaseline}
                          keyboardType="numeric"
                          onChangeText={(value) => patchGoal({ baseline: value })}
                          placeholder="0"
                        />
                      </View>
                      <View style={{ flex: 1, minWidth: 100 }}>
                        <Field
                          label={uiText('Current')}
                          value={goalCurrent}
                          keyboardType="numeric"
                          onChangeText={(value) => patchGoal({ current: value })}
                          placeholder="0"
                        />
                      </View>
                      <View style={{ flex: 1, minWidth: 100 }}>
                        <Field
                          label={uiText('Target')}
                          value={goalTarget}
                          keyboardType="numeric"
                          onChangeText={(value) => patchGoal({ target: value })}
                          placeholder="100"
                        />
                      </View>
                    </View>
                    <Choice
                      label={uiText('Direction')}
                      value={goalOperator}
                      items={[
                        { id: 'gte', name: uiText('At least (>=)') },
                        { id: 'lte', name: uiText('At most (<=)') },
                      ]}
                      onChange={(value) => {
                        if (value === 'gte' || value === 'lte') patchGoal({ operator: value })
                      }}
                    />
                    <Field
                      label={uiText('Unit (optional)')}
                      value={goalUnit}
                      onChangeText={(value) => patchGoal({ unit: value.slice(0, 32) })}
                      placeholder={uiText('ms, %, tests')}
                    />
                  </View>
                ) : (
                  <Field
                    label={uiText('Acceptance criteria')}
                    value={goalCriteria}
                    onChangeText={(value) =>
                      patchGoal({ criteria: value.slice(0, DIRECTOR_MAX_GOAL_TEXT_CHARS) })
                    }
                    placeholder={uiText('What must be verified before this goal is achieved.')}
                    multiline
                  />
                )}
                <Field
                  label={uiText('Guardrail (optional)')}
                  value={goalGuardrail}
                  onChangeText={(value) => patchGoal({ guardrail: value.slice(0, 400) })}
                  placeholder={uiText('Do not merge breaking changes or weaken tests.')}
                />
                {goalForm.conflict && (
                  <View style={[styles.card, { padding: 10, gap: 8 }]}>
                    <Text style={styles.muted}>
                      {uiText('Discard and reload to use the latest saved settings.')}
                    </Text>
                    <Action
                      compact
                      secondary
                      label={uiText('Discard and reload')}
                      onPress={() => {
                        setGoalDraft(undefined)
                        setError('')
                      }}
                    />
                  </View>
                )}
                <Action
                  label={
                    busy === 'goal'
                      ? uiText('Saving goal…')
                      : goalForm.conflict
                        ? uiText('Save my draft over this version')
                        : uiText('Save goal')
                  }
                  disabled={!runtime.connected || !!busy}
                  onPress={() => saveGoal()}
                />
              </>
            )}
          </View>
        )}

        {tab === 'access' && (
          <View style={{ gap: 14 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.text, { fontWeight: '600' }]}>
                  {uiText('Wake on watched finish')}
                </Text>
                <Text style={styles.muted}>
                  {uiText('Automatically wake this Director when a watched thread finishes.')}
                </Text>
              </View>
              <Switch
                accessibilityLabel={uiText('Wake on watched finish')}
                disabled={!runtime.connected || !!busy}
                value={config?.wake === 'on-finish'}
                onValueChange={(next) => updateWake(next ? 'on-finish' : 'manual')}
              />
            </View>

            {missions.length > 0 && (
              <Choice
                label={uiText('Mission guardrail')}
                value={config?.missionProgramId ?? NONE_VALUE}
                items={[
                  { id: NONE_VALUE, name: uiText('None') },
                  ...missions.map((mission) => ({
                    id: mission.id,
                    name: mission.paused
                      ? uiText('{value0} (paused)', { value0: mission.title })
                      : mission.title,
                  })),
                ]}
                onChange={(value) => updateMissionBinding(value === NONE_VALUE ? null : value)}
              />
            )}

            <View style={[styles.card, { padding: 12, gap: 10 }]}>
              <Text style={[styles.text, { fontWeight: '600' }]}>
                {uiText('Headless peer continuity')}
              </Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {uiText(
                  'Allow this Director to keep watching paired LAN or VPN computers when your phone is closed. HTTP connections remain supported.',
                )}
              </Text>
              {!peers.length ? (
                <Text style={styles.muted}>{uiText('No paired peer computers found.')}</Text>
              ) : (
                peers.map((peer) => (
                  <View
                    key={peer.runtimeId}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[styles.text, { fontWeight: '600' }]}>
                        {peer.name}
                      </Text>
                      <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                        {peer.address}
                      </Text>
                    </View>
                    <Action
                      compact
                      secondary={!peer.durable}
                      label={peer.durable ? uiText('Revoke') : uiText('Enable')}
                      disabled={!runtime.connected || !!busy}
                      onPress={() => togglePeerGrant(peer)}
                    />
                  </View>
                ))
              )}
            </View>

            {active && (
              <View style={[styles.card, { padding: 12, gap: 8, borderColor: colors.error }]}>
                <Text style={[styles.text, { fontWeight: '600' }]}>
                  {uiText('Demote Director')}
                </Text>
                <Text style={styles.muted}>
                  {uiText(
                    'Turn off Director mode on this thread. Your instructions, crew rules, notes, and watched threads stay saved if you turn it back on.',
                  )}
                </Text>
                <Action
                  secondary
                  destructive
                  label={uiText('Stop being a Director')}
                  disabled={!runtime.connected || !!busy}
                  onPress={confirmDemote}
                />
              </View>
            )}
          </View>
        )}
      </View>
    </Sheet>
  )
}
