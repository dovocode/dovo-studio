import { containerSandboxEnabled, taskContainerSandbox } from '@dovo/protocol'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { HarnessModelPicker } from '../../agents/harness-model-picker'
import { useHarnessHandoff } from '@dovo/studio-core/harness-handoff'
import { runClientEffect } from '@dovo/client-runtime'
import {
  taskModelSelectionDifficultySchema,
  automaticDifficultyChoices,
  selectPermissionPreset,
  permissionPolicyLabel,
  changeTaskModelSelection,
  canChangeTaskCheckout,
  applyTurnSettings,
  agentTurnSettings,
  queuedModelAgent,
  type TurnSettings,
  taskHarnessSchema,
  responses,
} from '@dovo/protocol'
import { mobileWorkflow } from '../../runtime/state/native-effect'
import { workspacePatchResultSchema } from '@dovo/protocol'
import { resolveScopedAgents, decode, harnessDisplayName, harnessShortName } from '@dovo/protocol'
import { useEffect, useRef, useState } from 'react'
import { Action } from '../../ui/controls/action'
import { View } from 'react-native'
import { Text } from '../../ui/content/text'
import {
  selectableAccessModes,
  claudeAutoRestrictionText,
  defaultTaskHarness,
  canChangeTaskProvider,
  lockedTaskProvider,
  resolveTaskAgent,
  supportsAccess,
  agentSchema,
  type Task,
  type Agent,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import {
  PermissionPolicyControls,
  permissionPolicyUIIssue,
} from '../../agents/permission-policy-controls'
import { ModelSettings } from '../../agents/model-settings'
import { useHarnessAvailability } from '../../agents/use-harness-availability'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { useTheme } from '../../ui/theme'
import { useAction } from '../../ui/controls/use-action'
import {
  harnessNames,
  taskHarnessChanges,
  taskHarnessChoices,
  taskHarnessSelection,
  harnessHandoffSelectionTask,
} from '../creation/harness-choices'
export function HarnessSettings({
  task,
  onClose,
  inline = false,
  onBusyChange,
  turn,
}: {
  task: Task
  onClose: () => void
  inline?: boolean
  onBusyChange?: (busy: boolean) => void
  turn?: {
    value: TurnSettings | null
    onChange: (value: TurnSettings | null) => void
    beforeMessageId?: string
  }
}) {
  const uiText = useInterfaceText()

  const { styles, colors } = useTheme()
  const [turnError, setTurnError] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const sheet = useRef<SheetHandle>(null)
  const completed = useRef(false)

  const { snapshot, connected, profile, callEffect, previewTaskEffect } = useSelectedRuntime(
      runtimeProvider,
      (runtime) => ({
        snapshot: runtime.snapshot,
        connected: runtime.connected,
        profile: runtime.profile,
        callEffect: runtime.callEffect,
        previewTaskEffect: runtime.previewTaskEffect,
      }),
      (left, right) => {
        if (
          left.connected !== right.connected ||
          left.profile !== right.profile ||
          left.callEffect !== right.callEffect ||
          left.previewTaskEffect !== right.previewTaskEffect
        )
          return false
        const ls = left.snapshot
        const rs = right.snapshot
        if (ls === rs) return true
        if (!ls || !rs) return false
        return (
          ls.threadHandoffsSupported === rs.threadHandoffsSupported &&
          ls.pendingBotHarnessSupported === rs.pendingBotHarnessSupported &&
          ls.persistentTurnModelsSupported === rs.persistentTurnModelsSupported &&
          ls.permissionPolicySupported === rs.permissionPolicySupported &&
          ls.smartModelSelectionEnabled === rs.smartModelSelectionEnabled &&
          ls.defaults === rs.defaults &&
          ls.acpInstallations === rs.acpInstallations &&
          ls.workspace.agents === rs.workspace.agents &&
          ls.workspace.repositories.find((repo) => repo.id === task.repositoryId) ===
            rs.workspace.repositories.find((repo) => repo.id === task.repositoryId)
        )
      },
    ),
    { act, busy, error } = useAction()
  const handoff = useHarnessHandoff({
    task: turn?.value ? { ...task, draftTurnSettings: task.draftTurnSettings ?? turn.value } : task,
    scope: JSON.stringify([profile?.id, profile?.connection]),
    supported: snapshot?.threadHandoffsSupported === true && !turn?.beforeMessageId,
    connected,
    request: (input) =>
      runClientEffect(callEffect('/api/tasks/continue-harness', input, responses.ok)),
    defer:
      task.bot && snapshot?.pendingBotHarnessSupported
        ? (input) => runClientEffect(callEffect('/api/tasks/pending-harness', input, responses.ok))
        : undefined,
  })
  useEffect(() => {
    // A completed switch returns to the composer. Do not leave a success panel over input.
    if (!handoff.notice) {
      completed.current = false
      return
    }
    if (completed.current) return
    completed.current = true
    if (inline) onClose()
    else sheet.current?.dismiss()
  }, [handoff.notice, inline, onClose])
  useEffect(() => {
    // An inline editor must keep its enclosing sheet mounted until saving finishes.
    onBusyChange?.(busy || handoff.busy)
    return () => onBusyChange?.(false)
  }, [busy, handoff.busy, onBusyChange])
  const agents = resolveScopedAgents(
    snapshot?.defaults,
    task.bot
      ? undefined
      : snapshot?.workspace.repositories.find((repo) => repo.id === task.repositoryId),
    snapshot?.workspace.agents ?? [],
  )
  const threadAgent = resolveTaskAgent(task, agents) ?? {
    ...defaultTaskHarness('codex'),
    id: 'task',
    name: 'Codex',
  }
  const defaultAgent = task.pendingHarness
    ? { ...threadAgent, ...task.pendingHarness.harness }
    : turn && snapshot?.persistentTurnModelsSupported
      ? queuedModelAgent(threadAgent, task.queue, turn.beforeMessageId)
      : threadAgent
  const agent = applyTurnSettings(defaultAgent, turn?.value ?? undefined)
  const selectionTask = task.pendingHarness
    ? { ...task, agentId: '', harness: task.pendingHarness.harness, agentOverrides: undefined }
    : turn?.value
      ? {
          ...task,
          agentId: '',
          agentOverrides: undefined,
          harness: agent,
          modelSelection: undefined,
        }
      : task
  const selection = taskHarnessSelection(selectionTask)
  const pickerTask = handoff.available
    ? harnessHandoffSelectionTask(selectionTask, agent)
    : selectionTask
  const custom = selection.startsWith('agent:')
  const installations = snapshot?.acpInstallations ?? []
  const availability = useHarnessAvailability(
    task.bot ? undefined : task.repositoryId,
    agents,
    containerSandboxEnabled(
      taskContainerSandbox(
        task,
        snapshot?.defaults,
        snapshot?.workspace.repositories.find((repo) => repo.id === task.repositoryId),
      ),
    ),
    { taskId: task.id },
  )
  const autoLimit =
    agent.provider === 'claude'
      ? availability.claudeAutoLimits.get(task.agentId ? `agent:${task.agentId}` : 'harness:claude')
      : undefined
  const accessItems = selectableAccessModes(
    agent.permission,
    agent.provider,
    agent.acpInstallationId,
  )
    .filter((mode) => supportsAccess(agent.provider, mode.id))
    .map((mode) => ({
      id: mode.id,
      name: uiText(mode.name),
      disabled: mode.id === 'auto' && !!autoLimit,
    }))
  const choices = taskHarnessChoices(
    pickerTask,
    agents,
    installations,
    snapshot?.defaults?.modelPreferences,
    availability.available,
    true,
  )
  const lockedProvider = lockedTaskProvider(task, agents)
  const providerLocked = !canChangeTaskProvider(task)
  const selectionAllowed = choices.some(
    (choice) => choice.id === selection && choice.provider === agent.provider,
  )
  const controlsDisabled =
    busy ||
    handoff.busy ||
    (!turn && task.status === 'running' && !(task.bot && snapshot?.pendingBotHarnessSupported)) ||
    !!task.archivedAt ||
    !connected
  const save = (next: Agent, nextSelection = selection) => {
    if (controlsDisabled) return
    if (
      task.bot &&
      snapshot?.pendingBotHarnessSupported &&
      (task.status === 'running' || task.pendingHarness)
    ) {
      const issue = permissionPolicyUIIssue(next, snapshot?.permissionPolicySupported === true)
      if (issue) {
        setTurnError(issue)
        return
      }
      void handoff.choose(decode(taskHarnessSchema, next))
      return
    }
    if (
      handoff.available &&
      (next.provider !== defaultAgent.provider ||
        (next.provider === 'acp' &&
          (next.acpInstallationId ?? '') !== (defaultAgent.acpInstallationId ?? '')))
    ) {
      const issue = permissionPolicyUIIssue(next, snapshot?.permissionPolicySupported === true)
      if (issue) {
        setTurnError(issue)
        return
      }
      if (!supportsAccess(next.provider, next.permission)) {
        setTurnError('This access mode is unavailable for this harness.')
        return
      }
      setTurnError('')
      void handoff.choose(decode(taskHarnessSchema, next))
      return
    }
    if (turn) {
      const issue = permissionPolicyUIIssue(next, snapshot?.permissionPolicySupported === true)
      if (issue) {
        setTurnError(issue)
        return
      }
      if (
        next.provider !== defaultAgent.provider ||
        next.acpInstallationId !== defaultAgent.acpInstallationId
      )
        return
      setTurnError('')
      turn.onChange(agentTurnSettings(next, true))
      return
    }
    act(() =>
      mobileWorkflow(function* () {
        if (
          !choices.some(
            (choice) => choice.id === nextSelection && choice.provider === next.provider,
          )
        )
          throw new Error('Choose an available harness or agent.')
        const issue = permissionPolicyUIIssue(next, snapshot?.permissionPolicySupported === true)
        if (issue) throw new Error(issue)
        if (!supportsAccess(next.provider, next.permission))
          throw new Error('This access mode is unavailable for this harness.')
        if (!profile) throw new Error('This computer is no longer saved.')
        const changes = taskHarnessChanges(task, nextSelection, next)
        yield* previewTaskEffect(
          profile,
          task.id,
          {
            agentId: changes.agentId.after,
            harness: changes.harness.after,
            harnessCustomized: changes.harnessCustomized.after,
            modelSelection: undefined,
            agentOverrides: changes.agentOverrides.after ?? undefined,
          },
          callEffect(
            '/api/workspace',
            { collection: 'tasks', id: task.id, changes },
            workspacePatchResultSchema,
            'PATCH',
          ),
        )
      }),
    )
  }
  const content = (
    <>
      {task.pendingHarness && (
        <View style={{ gap: 8 }}>
          <Text>
            <InterfaceText
              values={{
                value0: harnessDisplayName(task.pendingHarness.harness, installations),
                value1: task.pendingHarness.harness.model || uiText('Default model'),
              }}
            >
              {'After this turn: {value0} · {value1}'}
            </InterfaceText>
          </Text>
          <Action
            secondary
            label={uiText('Cancel pending change')}
            disabled={busy || handoff.busy || !connected}
            onPress={() => void handoff.cancelDeferred()}
          />
        </View>
      )}
      {/* The selection mode decides whether the picker below applies, so it leads. */}
      {!turn && canChangeTaskCheckout(task) && !task.delegation && (
        <Choice
          row
          label={uiText('Model selection')}
          value={task.modelSelection ?? 'fixed'}
          disabled={controlsDisabled}
          items={[
            { id: 'fixed', name: uiText('Specific harness/model') },
            { id: 'inherit', name: uiText('Inherit') },
            ...(snapshot?.smartModelSelectionEnabled === true
              ? [
                  { id: 'auto', name: 'Tune', icon: 'tune' as const },
                  { id: 'smart', name: 'Maestro', icon: 'maestro' as const },
                ]
              : []),
          ]}
          onChange={(value) => {
            if (value === 'fixed') {
              act(() =>
                mobileWorkflow(function* () {
                  if (!profile) throw new Error('This computer is no longer saved.')
                  yield* previewTaskEffect(
                    profile,
                    task.id,
                    { modelSelection: undefined, harnessCustomized: true },
                    callEffect(
                      '/api/workspace',
                      {
                        collection: 'tasks',
                        id: task.id,
                        changes: {
                          modelSelection: { before: task.modelSelection ?? null, after: null },
                          harnessCustomized: {
                            before: task.harnessCustomized ?? null,
                            after: true,
                          },
                        },
                      },
                      workspacePatchResultSchema,
                      'PATCH',
                    ),
                  )
                }),
              )
              return
            }
            if (value !== 'inherit' && value !== 'auto' && value !== 'smart') return
            act(() =>
              mobileWorkflow(function* () {
                if (!profile) throw new Error('This computer is no longer saved.')
                const next = changeTaskModelSelection(
                  task,
                  value,
                  task.bot
                    ? undefined
                    : snapshot?.workspace.repositories.find(
                        (repo) => repo.id === task.repositoryId,
                      ),
                  snapshot?.defaults,
                )
                yield* previewTaskEffect(
                  profile,
                  task.id,
                  {
                    modelSelection: value,
                    harness: next.harness,
                    agentId: '',
                    agentOverrides: undefined,
                    harnessCustomized: next.harnessCustomized,
                  },
                  callEffect(
                    '/api/workspace',
                    {
                      collection: 'tasks',
                      id: task.id,
                      changes: {
                        modelSelection: { before: task.modelSelection ?? null, after: value },
                        harness: { before: task.harness ?? null, after: next.harness },
                        agentId: { before: task.agentId, after: '' },
                        agentOverrides: { before: task.agentOverrides ?? null, after: null },
                        harnessCustomized: {
                          before: task.harnessCustomized ?? null,
                          after: next.harnessCustomized ?? null,
                        },
                      },
                    },
                    workspacePatchResultSchema,
                    'PATCH',
                  ),
                )
              }),
            )
          }}
        />
      )}
      {!turn && (task.modelSelection === 'auto' || task.modelSelection === 'smart') && (
        <Choice
          row
          label={uiText('Difficulty')}
          value={task.modelSelectionDifficulty ?? 'auto'}
          items={[...automaticDifficultyChoices]}
          disabled={controlsDisabled}
          onChange={(reasoning) =>
            act(() =>
              mobileWorkflow(function* () {
                if (!profile) throw new Error('This computer is no longer saved.')
                const difficulty = decode(taskModelSelectionDifficultySchema, reasoning)
                yield* previewTaskEffect(
                  profile,
                  task.id,
                  { modelSelectionDifficulty: difficulty },
                  callEffect(
                    '/api/workspace',
                    {
                      collection: 'tasks',
                      id: task.id,
                      changes: {
                        modelSelectionDifficulty: {
                          before: task.modelSelectionDifficulty ?? null,
                          after: difficulty,
                        },
                      },
                    },
                    workspacePatchResultSchema,
                    'PATCH',
                  ),
                )
              }),
            )
          }
        />
      )}
      {!!(error || turnError) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error || turnError}
        </Text>
      )}
      {handoff.pending && (
        <View style={{ gap: 8 }}>
          <Text style={styles.muted}>
            <InterfaceText values={{ value0: harnessShortName(handoff.pending, installations) }}>
              {'Continue with {value0}. Your saved conversation stays in this thread.'}
            </InterfaceText>
          </Text>
          <Action
            label={
              handoff.busy
                ? uiText('Switching…')
                : task.status === 'running'
                  ? uiText('Stop and switch harness')
                  : uiText('Retry harness switch')
            }
            disabled={!connected || handoff.busy}
            onPress={() => {
              void handoff.confirm()
            }}
          />
          <Action
            label={uiText('Cancel harness switch')}
            secondary
            disabled={handoff.busy}
            onPress={handoff.cancel}
          />
        </View>
      )}
      {!!handoff.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {handoff.error}
        </Text>
      )}
      {(turn || (task.modelSelection !== 'auto' && task.modelSelection !== 'smart')) && (
        <>
          {!advanced && (
            <>
              <HarnessModelPicker
                task={pickerTask}
                agents={agents}
                choices={choices}
                selection={selection}
                agent={agent}
                disabled={controlsDisabled}
                options={
                  <Choice
                    row
                    label={uiText('Access mode')}
                    value={permissionPolicyLabel(agent) === 'Custom' ? 'custom' : agent.permission}
                    selectedLabel={uiText(permissionPolicyLabel(agent))}
                    disabled={controlsDisabled || !selectionAllowed}
                    items={accessItems}
                    onChange={(value) =>
                      save(
                        selectPermissionPreset(agent, decode(agentSchema.fields.permission, value)),
                      )
                    }
                  />
                }
                onChange={(value, next) => save(next, value)}
              />
              {autoLimit && (
                <Text style={styles.muted}>{uiText(claudeAutoRestrictionText[autoLimit])}</Text>
              )}
              {availability.sandboxNotes.map((item) => {
                const label =
                  choices.find((choice) => choice.id === item.id)?.name ??
                  agents.find((entry) => `agent:${entry.id}` === item.id)?.name ??
                  item.id.replace(/^(harness|agent):/, '')
                return (
                  <Text
                    key={item.id}
                    style={item.supported ? styles.muted : [styles.muted, { color: colors.error }]}
                  >
                    {uiText('Sandbox')} · {label}: {item.note}
                  </Text>
                )
              })}
              {(availability.loading || availability.error || !choices.length) && (
                <Text style={styles.muted}>
                  {availability.loading
                    ? uiText('Checking available providers…')
                    : availability.error
                      ? uiText('Could not check available providers: {value0}', {
                          value0: availability.error,
                        })
                      : !choices.length
                        ? uiText(
                            'No providers available on this runtime. Configure agents in Settings.',
                          )
                        : ''}
                </Text>
              )}
            </>
          )}
          <Action
            secondary
            label={advanced ? uiText('Back to models') : uiText('More settings')}
            onPress={() => setAdvanced(!advanced)}
          />
          {advanced && (
            <>
              <Text style={styles.muted}>
                {custom
                  ? uiText(
                      '{value0} uses its saved instructions, skills and MCP servers. Model and access changes apply only to this task.',
                      { value0: agent.name },
                    )
                  : uiText(
                      'Choose a built-in provider, installed ACP agent or saved custom agent.',
                    )}
              </Text>
              {providerLocked && !handoff.available && (
                <Text style={styles.muted}>
                  {lockedProvider
                    ? uiText(
                        'This thread uses {value0}. Choose any {value1} agent or model; start a new task to change provider.',
                        {
                          value0: harnessNames[lockedProvider],
                          value1: harnessNames[lockedProvider],
                        },
                      )
                    : uiText(
                        'The provider is fixed after the first message. Start a new task to choose another provider.',
                      )}
                </Text>
              )}
              <ModelSettings
                selectionControls={false}
                agent={agent}
                onChange={save}
                disabled={controlsDisabled || !selectionAllowed}
              />
              <Choice
                row
                label={uiText('Access mode')}
                value={permissionPolicyLabel(agent) === 'Custom' ? 'custom' : agent.permission}
                selectedLabel={uiText(permissionPolicyLabel(agent))}
                disabled={controlsDisabled || !selectionAllowed}
                items={accessItems}
                onChange={(value) =>
                  save(selectPermissionPreset(agent, decode(agentSchema.fields.permission, value)))
                }
              />
              <Text style={styles.muted}>
                {autoLimit
                  ? uiText(claudeAutoRestrictionText[autoLimit])
                  : selectableAccessModes(
                      agent.permission,
                      agent.provider,
                      agent.acpInstallationId,
                    ).find((mode) => mode.id === agent.permission)?.description}
              </Text>
              <PermissionPolicyControls
                value={agent}
                supported={snapshot?.permissionPolicySupported === true}
                disabled={controlsDisabled || !selectionAllowed}
                onChange={(policy) => save({ ...agent, ...policy })}
              />
              {!custom &&
                (agent.provider === 'opencode' ||
                  ['hermes', 'vibe', 'copilot', 'grok', 'muse'].includes(agent.provider) ||
                  (agent.provider === 'acp' && !agent.acpInstallationId)) && (
                  <Field
                    label={
                      agent.provider === 'hermes'
                        ? uiText('Hermes executable')
                        : agent.provider === 'acp'
                          ? uiText('ACP executable')
                          : agent.provider === 'opencode'
                            ? uiText('OpenCode server URL')
                            : uiText('Executable')
                    }
                    key={`${selection}:endpoint`}
                    defaultValue={agent.endpoint}
                    editable={!controlsDisabled && selectionAllowed}
                    onEndEditing={({ nativeEvent: { text: endpoint } }) =>
                      save({
                        ...agent,
                        endpoint,
                      })
                    }
                  />
                )}
              {!custom &&
                (['hermes', 'vibe', 'copilot', 'grok', 'muse'].includes(agent.provider) ||
                  (agent.provider === 'acp' && !agent.acpInstallationId)) && (
                  <Field
                    label={uiText('Arguments (one per line)')}
                    key={`${selection}:args`}
                    defaultValue={agent.args?.join('\n') ?? ''}
                    multiline
                    editable={!controlsDisabled && selectionAllowed}
                    onEndEditing={({ nativeEvent: { text: value } }) =>
                      save({
                        ...agent,
                        args: value.split('\n').filter(Boolean),
                      })
                    }
                  />
                )}
            </>
          )}
          {!turn && task.status === 'running' ? (
            <Text style={styles.muted}>
              <InterfaceText>{'Stop the active turn to change model settings.'}</InterfaceText>
            </Text>
          ) : (
            <Text style={styles.muted}>
              {turn && snapshot?.persistentTurnModelsSupported
                ? uiText('Other settings apply only to this message.')
                : uiText('Applies to {value0}.', {
                    value0: turn ? 'this message only' : 'the next turn',
                  })}
            </Text>
          )}
          {turn?.value && (
            <Action
              secondary
              label={uiText('Use thread defaults')}
              onPress={() => turn.onChange(null)}
              disabled={controlsDisabled}
            />
          )}
          {!selectionAllowed && (
            <Text accessibilityRole="alert" style={styles.error}>
              <InterfaceText
                values={{ value0: lockedProvider ? harnessNames[lockedProvider] : '' }}
              >
                {'Choose an available {value0} harness or custom agent.'}
              </InterfaceText>
            </Text>
          )}
          {busy && (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              <InterfaceText>{'Saving model settings…'}</InterfaceText>
            </Text>
          )}
        </>
      )}
    </>
  )
  return inline ? (
    <View
      style={{
        gap: 12,
      }}
    >
      {content}
    </View>
  ) : (
    <Sheet
      ref={sheet}
      title={advanced ? uiText('Model settings') : uiText('Agent & model')}
      onClose={onClose}
      busy={busy || handoff.busy}
    >
      {content}
    </Sheet>
  )
}
