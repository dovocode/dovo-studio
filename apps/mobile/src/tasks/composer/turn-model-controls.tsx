import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { View } from 'react-native'
import { HarnessModelPicker } from '../../agents/harness-model-picker'
import {
  agentTurnSettings,
  builtInAgentDefinition,
  harnessChoiceId,
  harnessIconProvider,
  harnessShortName,
  applyTurnSettings,
  modelCatalogChoices,
  modelReasoningLevels,
  type Agent,
  type TurnSettings,
  type Task,
} from '@dovo/protocol'
import { useState } from 'react'
import { useModelCatalog } from '../../agents/use-model-catalog'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { Action } from '../../ui/controls/action'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'

const selectTurnModelRuntime = (runtime: Runtime) => ({
  persistentTurnModelsSupported: runtime.snapshot?.persistentTurnModelsSupported === true,
  acpInstallations: runtime.snapshot?.acpInstallations,
})

export function TurnModelControls({
  agent,
  value,
  onChange,
  disabled,
  task,
}: {
  agent: Agent
  value?: TurnSettings | null
  onChange: (value: TurnSettings | null) => void
  disabled?: boolean
  task?: Task
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()
  const { persistentTurnModelsSupported, acpInstallations } = useSelectedRuntime(
    runtimeProvider,
    selectTurnModelRuntime,
  )
  const [custom, setCustom] = useState(false)
  const [customId, setCustomId] = useState('')
  const selected = applyTurnSettings(agent, value ?? undefined)
  const { catalog, error, loading, refresh, canDiscover } = useModelCatalog(selected)
  const models = modelCatalogChoices(catalog?.models ?? []).filter(
    (m) => !m.hidden || m.id === selected.model,
  )
  const efforts = modelReasoningLevels(catalog, selected.model)
  const update = (change: Partial<Pick<TurnSettings, 'model' | 'reasoning'>>) =>
    onChange({ ...agentTurnSettings(selected), ...change })
  return (
    <View style={{ gap: 12 }}>
      {!persistentTurnModelsSupported && (
        <Text style={styles.muted}>
          <InterfaceText>
            {'Only this turn. The active run and thread defaults stay unchanged.'}
          </InterfaceText>
        </Text>
      )}
      {task ? (
        <HarnessModelPicker
          modelsOnly
          task={task}
          agents={[]}
          choices={[
            {
              id: harnessChoiceId(agent),
              name:
                task.agentId && !builtInAgentDefinition(task.agentId)
                  ? agent.name
                  : harnessShortName(agent, acpInstallations),
              provider: agent.provider,
              iconProvider: harnessIconProvider(agent),
            },
          ]}
          selection={harnessChoiceId(agent)}
          agent={selected}
          disabled={!!disabled}
          onChange={(_selection, next) => {
            if (
              !disabled &&
              next.provider === agent.provider &&
              next.acpInstallationId === agent.acpInstallationId
            )
              onChange(agentTurnSettings(next))
          }}
        />
      ) : (
        <>
          <Choice
            label={uiText('Turn model')}
            value={value ? selected.model : '__inherit__'}
            disabled={disabled}
            items={[
              { id: '__inherit__', name: uiText('Thread defaults') },
              { id: '', name: uiText('Provider default') },
              ...models,
              ...(selected.model && !models.some((m) => m.id === selected.model)
                ? [{ id: selected.model, name: `${selected.model} (saved/custom)` }]
                : []),
              { id: '__custom__', name: uiText('Custom model…') },
            ]}
            onChange={(model) => {
              if (model === '__inherit__') {
                onChange(null)
                setCustom(false)
              } else if (model === '__custom__') {
                setCustomId(selected.model)
                setCustom(true)
              } else {
                setCustom(false)
                update({
                  model,
                  reasoning: model === selected.model ? (selected.reasoning ?? '') : '',
                })
              }
            }}
          />
          {custom && (
            <View style={{ gap: 8 }}>
              <Field
                label={uiText('Turn custom model ID')}
                editable={!disabled}
                value={customId}
                maxLength={500}
                onChangeText={setCustomId}
              />
              <Action
                label={uiText('Use model')}
                disabled={disabled || !customId.trim()}
                onPress={() => {
                  update({ model: customId.trim(), reasoning: '' })
                  setCustom(false)
                }}
              />
            </View>
          )}
        </>
      )}
      {!task && (
        <Choice
          label={uiText('Turn reasoning level')}
          disabled={disabled}
          value={value ? (selected.reasoning ?? '') : '__inherit__'}
          items={[
            ...(!value ? [{ id: '__inherit__', name: uiText('Thread defaults') }] : []),
            { id: '', name: uiText('Provider default reasoning') },
            ...efforts,
            ...(selected.reasoning && !efforts.some((e) => e.id === selected.reasoning)
              ? [{ id: selected.reasoning, name: `${selected.reasoning} (saved)` }]
              : []),
          ].map((effort) => (effort.id === 'ultra' ? { ...effort, icon: 'ultra' } : effort))}
          onChange={(reasoning) =>
            reasoning === '__inherit__' ? onChange(null) : update({ reasoning })
          }
        />
      )}
      {!!value && (
        <Action
          secondary
          label={uiText('Use thread defaults')}
          disabled={disabled}
          onPress={() => onChange(null)}
        />
      )}
      {!task && (
        <>
          {loading && (
            <Text style={styles.muted}>
              <InterfaceText>{'Loading models…'}</InterfaceText>
            </Text>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          <Action
            secondary
            label={uiText('Refresh models')}
            disabled={loading || !canDiscover}
            onPress={refresh}
          />
        </>
      )}
    </View>
  )
}
