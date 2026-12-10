import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  taskModelSelectionDifficultySchema,
  builtInAgentDefinition,
  claudeAutoRestrictionText,
  selectPermissionPreset,
  permissionPolicyLabel,
  modelDisplayName,
  reasoningShortLabel,
  isAntigravityHarness,
} from '@dovo/protocol'
import { Pressable, View } from 'react-native'
import { Sheet } from '../../ui/layout/sheet'
import { HarnessIcon } from '../../agents/harness-icon'
import { Icon } from '../../ui/controls/icon'
import { useState, type ComponentProps } from 'react'
import { Action } from '../../ui/controls/action'
import {
  automaticDifficultyChoices,
  resolveScopedAgents,
  decode,
  taskHarnessSchema,
  defaultTaskHarness,
  selectableAccessModes,
  supportsAccess,
  createLauncherTask,
  type LauncherAgent,
  type RuntimeSnapshot,
  type Repository,
} from '@dovo/protocol'
import { PermissionPolicyControls } from '../../agents/permission-policy-controls'
import { HarnessModelPicker } from '../../agents/harness-model-picker'
import { ModelSettings } from '../../agents/model-settings'
import { useHarnessAvailability } from '../../agents/use-harness-availability'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { Choice } from '../../ui/controls/choice'
import { taskHarnessChoices, taskHarnessSelection } from './harness-choices'

export function TaskLauncherPicker(
  props: ComponentProps<typeof TaskLauncherControls> & {
    compact?: boolean
    onOpenChange?: (open: boolean) => void
  },
) {
  const uiText = useInterfaceText()

  const [open, setOpen] = useState(false)
  const { colors } = useTheme()
  const { selection, disabled } = props
  const brand = {
    ...selection.harness,
    provider: selection.provider,
    acpInstallationId: selection.harness?.acpInstallationId ?? selection.acpInstallationId,
    id: selection.agentId,
  }
  const name = isAntigravityHarness(brand) ? 'Antigravity' : selection.name
  const customName =
    selection.agentId && !builtInAgentDefinition(selection.agentId) ? selection.name : ''
  const rawModel = modelDisplayName(selection.model ?? selection.harness?.model ?? '')
  const model =
    selection.modelSelection === 'auto'
      ? 'Tune'
      : selection.modelSelection === 'smart'
        ? 'Maestro'
        : selection.modelSelection === 'inherit'
          ? 'Inherit'
          : rawModel || 'Provider default'
  const automatic = selection.modelSelection === 'auto' || selection.modelSelection === 'smart'
  const displayLabel =
    props.compact && (automatic || selection.modelSelection === 'inherit')
      ? model
      : customName
        ? [customName, rawModel || model].filter(Boolean).join(' · ')
        : rawModel || name
  const reasoning =
    (automatic ? selection.modelSelectionDifficulty : selection.harness?.reasoning) ||
    (automatic ? 'auto' : 'default')
  const effort = reasoningShortLabel(reasoning)
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Choose agent and model')}
        accessibilityState={{ expanded: open, disabled }}
        accessibilityValue={{ text: `${model}, ${effort}` }}
        disabled={disabled}
        onPress={() => {
          setOpen(true)
          props.onOpenChange?.(true)
        }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: props.compact ? 3 : 8,
          minHeight: 44,
          padding: props.compact ? 0 : 12,
          borderRadius: 12,
          borderWidth: props.compact ? 0 : 1,
          borderColor: colors.border,
        }}
      >
        {props.compact && automatic ? (
          <Icon
            name={selection.modelSelection === 'auto' ? 'tune' : 'maestro'}
            size={15}
            color={colors.muted}
          />
        ) : (
          <HarnessIcon
            provider={selection.provider}
            harness={brand}
            size={props.compact ? 15 : 18}
          />
        )}
        {(!props.compact || !automatic) && (
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              color: props.compact ? colors.muted : colors.text,
              fontSize: props.compact ? 13 : undefined,
            }}
          >
            {displayLabel}
          </Text>
        )}
        {props.compact && <Text style={{ color: colors.muted, fontSize: 11 }}>{effort}</Text>}
        <Icon name="down" size={10} color={colors.muted} />
      </Pressable>
      {open && (
        <Sheet
          title={uiText('Agent & model')}
          onClose={() => {
            setOpen(false)
            props.onOpenChange?.(false)
          }}
        >
          <TaskLauncherControls {...props} />
        </Sheet>
      )}
    </>
  )
}

export function TaskLauncherControls({
  selection,
  onChange,
  snapshot,
  repository,
  disabled,
}: {
  selection: LauncherAgent
  onChange: (selection: LauncherAgent) => void
  snapshot: RuntimeSnapshot
  repository: Repository
  disabled: boolean
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()
  const [advanced, setAdvanced] = useState(false)

  const harness = selection.harness ?? defaultTaskHarness(selection.provider)
  const task = createLauncherTask(snapshot, repository, selection, '', 'launcher-selection')
  const agents = resolveScopedAgents(snapshot.defaults, repository, snapshot.workspace.agents)
  const agent = { ...harness, id: selection.agentId ?? 'launcher', name: selection.name }
  const availability = useHarnessAvailability(repository.id, agents, false, {})
  const autoLimit =
    agent.provider === 'claude'
      ? availability.claudeAutoLimits.get(
          selection.agentId ? `agent:${selection.agentId}` : 'harness:claude',
        )
      : undefined
  return (
    <View style={{ gap: 12 }}>
      {/* The selection mode decides whether the picker below applies, so it leads. */}
      <Choice
        label={uiText('Model selection')}
        value={selection.modelSelection ?? 'fixed'}
        disabled={disabled}
        items={[
          { id: 'fixed', name: uiText('Specific harness/model') },
          { id: 'inherit', name: uiText('Inherit') },
          ...(snapshot.smartModelSelectionEnabled === true
            ? [
                { id: 'auto', name: 'Tune', icon: 'tune' as const },
                { id: 'smart', name: 'Maestro', icon: 'maestro' as const },
              ]
            : []),
        ]}
        onChange={(mode) => {
          if (!disabled && mode === 'fixed') {
            onChange({ ...selection, modelSelection: undefined, harnessCustomized: true })
            return
          }
          if (!disabled && (mode === 'inherit' || mode === 'auto' || mode === 'smart'))
            onChange({
              ...selection,
              modelSelection: mode,
              agentId: undefined,
              harnessCustomized: true,
            })
        }}
      />
      {!advanced && selection.modelSelection !== 'auto' && selection.modelSelection !== 'smart' && (
        <>
          <HarnessModelPicker
            task={task}
            agents={agents}
            selection={taskHarnessSelection(task)}
            agent={agent}
            choices={taskHarnessChoices(
              task,
              agents,
              snapshot.acpInstallations,
              snapshot.defaults?.modelPreferences,
              availability.available,
            )}
            disabled={disabled}
            options={
              <Choice
                row
                label={uiText('Access mode')}
                selectedLabel={uiText(permissionPolicyLabel(agent))}
                value={permissionPolicyLabel(agent) === 'Custom' ? 'custom' : agent.permission}
                disabled={disabled}
                items={selectableAccessModes(
                  agent.permission,
                  agent.provider,
                  agent.acpInstallationId,
                )
                  .filter((mode) => supportsAccess(agent.provider, mode.id))
                  .map((mode) => ({
                    id: mode.id,
                    name: uiText(mode.name),
                    disabled: mode.id === 'auto' && !!autoLimit,
                  }))}
                onChange={(permission) => {
                  const mode = selectableAccessModes(
                    agent.permission,
                    agent.provider,
                    agent.acpInstallationId,
                  ).find((mode) => mode.id === permission)
                  if (mode && !disabled && supportsAccess(agent.provider, mode.id))
                    onChange({ ...selection, harness: selectPermissionPreset(harness, mode.id) })
                }}
              />
            }
            onChange={(id, next) => {
              if (disabled) return
              if (next)
                onChange({
                  key: id,
                  name: next.name,
                  agentId: id.startsWith('agent:') ? next.id : undefined,
                  provider: next.provider,
                  model: next.model,
                  acpInstallationId: next.acpInstallationId,
                  harness: decode(taskHarnessSchema, next),
                  modelSelection: undefined,
                  harnessCustomized: true,
                })
            }}
          />
          {(availability.loading || availability.error || !availability.available.size) && (
            <Text style={styles.muted}>
              {availability.loading
                ? uiText('Checking available providers…')
                : availability.error
                  ? uiText('Could not check available providers: {value0}', {
                      value0: availability.error,
                    })
                  : uiText('No providers available on this runtime. Configure agents in Settings.')}
            </Text>
          )}
        </>
      )}
      <Action
        secondary
        label={advanced ? uiText('Back to models') : uiText('More settings')}
        onPress={() => setAdvanced(!advanced)}
      />
      {(advanced ||
        selection.modelSelection === 'auto' ||
        selection.modelSelection === 'smart') && (
        <>
          {(selection.modelSelection === 'auto' || selection.modelSelection === 'smart') && (
            <Choice
              label={uiText('Difficulty')}
              value={selection.modelSelectionDifficulty ?? 'auto'}
              items={[...automaticDifficultyChoices]}
              disabled={disabled}
              onChange={(reasoning) => {
                if (!disabled)
                  onChange({
                    ...selection,
                    modelSelectionDifficulty: decode(taskModelSelectionDifficultySchema, reasoning),
                  })
              }}
            />
          )}
          {selection.modelSelection !== 'auto' && selection.modelSelection !== 'smart' && (
            <ModelSettings
              selectionControls={false}
              agent={agent}
              disabled={disabled}
              onChange={(next) => {
                if (!disabled)
                  onChange({
                    ...selection,
                    modelSelection: undefined,
                    harnessCustomized: true,
                    model: next.model,
                    harness: decode(taskHarnessSchema, next),
                  })
              }}
            />
          )}
          <Choice
            label={uiText('Access mode')}
            selectedLabel={uiText(permissionPolicyLabel(agent))}
            value={permissionPolicyLabel(agent) === 'Custom' ? 'custom' : agent.permission}
            disabled={disabled}
            items={selectableAccessModes(agent.permission, agent.provider, agent.acpInstallationId)
              .filter((mode) => supportsAccess(agent.provider, mode.id))
              .map((mode) => ({
                id: mode.id,
                name: uiText(mode.name),
                disabled: mode.id === 'auto' && !!autoLimit,
              }))}
            onChange={(permission) => {
              const mode = selectableAccessModes(
                agent.permission,
                agent.provider,
                agent.acpInstallationId,
              ).find((mode) => mode.id === permission)
              if (mode && !disabled && supportsAccess(agent.provider, mode.id))
                onChange({ ...selection, harness: selectPermissionPreset(harness, mode.id) })
            }}
          />
          <PermissionPolicyControls
            value={agent}
            supported={snapshot.permissionPolicySupported === true}
            disabled={disabled}
            onChange={(policy) => {
              if (!disabled) onChange({ ...selection, harness: { ...harness, ...policy } })
            }}
          />
        </>
      )}
      {autoLimit && (
        <Text style={styles.muted}>{uiText(claudeAutoRestrictionText[autoLimit])}</Text>
      )}
    </View>
  )
}
