import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Disclosure } from './disclosure'
import {
  acpInstallationLabel,
  claudeAutoRestrictionText,
  harnessDisplayName,
  isAntigravityHarness,
  selectPermissionPreset,
  permissionPolicyLabel,
  type ClaudeAutoRestriction,
} from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import { changeHarnessProvider } from './harness-permissions'
import { PermissionPolicyFields } from './permission-policy-fields'
import { useCallback } from 'react'
import {
  providers,
  providerSchema,
  acpInstallationHarness,
  acpHarnessChoiceId,
  selectableAccessModes,
  supportsAccess,
  agentSchema,
  modelCatalogSchema,
  useWorkspace,
  type AgentDiscovery,
  type TaskHarness,
  type Agent,
} from '@dovo/studio-core'
import { ChoicePicker } from './choice-picker'
import { FormField } from './components/form-field'
import { Input } from './components/ui/input'
import { Textarea } from './components/ui/textarea'
import { ModelSettings } from './model-settings'
export function HarnessFields({
  value,
  onChange,
  lockedProvider,
  lockedInstallationId,
  agents = [],
  selectedAgentId,
  onSelectAgent,
  claudeAutoLimit,
}: {
  value: TaskHarness
  agents?: readonly Agent[]
  selectedAgentId?: string
  onSelectAgent?: (id: string) => void
  lockedProvider?: TaskHarness['provider']
  lockedInstallationId?: string
  onChange: (value: TaskHarness) => void
  claudeAutoLimit?: ClaudeAutoRestriction
}) {
  const uiText = useInterfaceText()

  const { request, connected, snapshot } = useWorkspace()
  const installations = snapshot?.acpInstallations ?? []
  const autoLimit = value.provider === 'claude' ? claudeAutoLimit : undefined
  const load = useCallback(
    (input: AgentDiscovery) => request('/api/agents/models', input, modelCatalogSchema),
    [request],
  )
  return (
    <div className="grid gap-3">
      <FormField label={uiText('Harness')}>
        <ChoicePicker
          aria-label={uiText('Harness')}
          value={
            selectedAgentId
              ? `agent:${selectedAgentId}`
              : value.provider === 'acp' && value.acpInstallationId
                ? acpHarnessChoiceId(value.acpInstallationId)
                : value.provider
          }
          onValueChange={(provider) => {
            if (provider.startsWith('agent:') && onSelectAgent) {
              onSelectAgent(provider.slice(6))
              return
            }
            const installation = installations.find(
              (item) => acpHarnessChoiceId(item.id) === provider,
            )
            if (installation) {
              if (
                (!lockedProvider || lockedProvider === 'acp') &&
                (lockedInstallationId === undefined || lockedInstallationId === installation.id)
              )
                onChange({
                  ...acpInstallationHarness(installation, value.permission),
                  ...changeHarnessProvider(value, 'acp'),
                  acpInstallationId: installation.id,
                  model: '',
                  reasoning: '',
                  acpMode: undefined,
                  acpConfig: undefined,
                })
              return
            }
            const next = decode(providerSchema, provider)
            if (
              (!lockedProvider || next === lockedProvider) &&
              (next !== 'acp' || lockedInstallationId === undefined || lockedInstallationId === '')
            )
              onChange(changeHarnessProvider(value, next))
          }}
        >
          {providerSchema.literals
            .filter(
              (provider) =>
                (!lockedProvider || provider === lockedProvider || provider === value.provider) &&
                (provider !== 'acp' ||
                  lockedInstallationId === undefined ||
                  lockedInstallationId === ''),
            )
            .map((provider) => (
              <option
                key={provider}
                value={provider}
                disabled={!!lockedProvider && provider !== lockedProvider}
              >
                {provider === 'acp' && isAntigravityHarness(value) && !value.acpInstallationId
                  ? 'Antigravity'
                  : providers[provider].short}
              </option>
            ))}
          {installations
            .filter(
              (installation) =>
                (!lockedProvider || lockedProvider === 'acp') &&
                (lockedInstallationId === undefined || lockedInstallationId === installation.id),
            )
            .map((installation) => (
              <option key={installation.id} value={acpHarnessChoiceId(installation.id)}>
                {acpInstallationLabel(installation)}
              </option>
            ))}
          {onSelectAgent &&
            agents.map((agent) => (
              <option key={agent.id} value={`agent:${agent.id}`}>
                {agent.name}
              </option>
            ))}
        </ChoicePicker>
      </FormField>
      {lockedProvider && (
        <p className="text-xs text-muted-foreground">
          The provider is fixed to{' '}
          {lockedProvider === value.provider
            ? harnessDisplayName(value, installations)
            : providers[lockedProvider].short}{' '}
          after the first message. Models and settings can still change.
        </p>
      )}
      <ModelSettings
        preferences={snapshot?.defaults?.modelPreferences}
        agent={{
          ...value,
          id: 'task-harness',
          name: harnessDisplayName(value, installations),
        }}
        connected={connected}
        loadModels={load}
        onChange={(next) =>
          onChange({
            ...value,
            model: next.model,
            reasoning: next.reasoning,
            serviceTier: next.serviceTier,
            cyberAccessProgram: next.cyberAccessProgram,
            ...(next.provider === 'acp'
              ? {
                  acpInstallationId: next.acpInstallationId,
                  acpMode: next.acpMode,
                  acpConfig: next.acpConfig,
                }
              : {}),
          })
        }
      />
      <FormField label={uiText('Access mode')}>
        <ChoicePicker
          aria-label={uiText('Harness access')}
          value={permissionPolicyLabel(value) === 'Custom' ? 'custom' : value.permission}
          onValueChange={(permission) =>
            onChange(
              selectPermissionPreset(value, decode(agentSchema.fields.permission, permission)),
            )
          }
        >
          {permissionPolicyLabel(value) === 'Custom' && (
            <option value="custom" disabled>
              {uiText('Custom')}
            </option>
          )}
          {selectableAccessModes(value.permission, value.provider, value.acpInstallationId).map(
            (mode) => (
              <option
                key={mode.id}
                value={mode.id}
                disabled={
                  !supportsAccess(value.provider, mode.id) || (mode.id === 'auto' && !!autoLimit)
                }
              >
                {mode.name}
              </option>
            ),
          )}
        </ChoicePicker>
      </FormField>
      <p className="text-xs text-muted-foreground">
        {autoLimit
          ? claudeAutoRestrictionText[autoLimit]
          : selectableAccessModes(value.permission, value.provider, value.acpInstallationId).find(
              (mode) => mode.id === value.permission,
            )?.description}
      </p>
      <PermissionPolicyFields
        value={value}
        supported={snapshot?.permissionPolicySupported === true}
        disabled={!connected}
        onChange={(policy) => onChange({ ...value, ...policy })}
      />
      <Disclosure title="Connection and instructions">
        <div className="mt-3 grid gap-3">
          {value.provider !== 'cursor' &&
            (value.provider !== 'acp' || !value.acpInstallationId) && (
              <FormField
                label={value.provider === 'opencode' ? uiText('Server URL') : uiText('Executable')}
              >
                <Input
                  aria-label="Harness endpoint"
                  value={value.endpoint}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      endpoint: e.target.value,
                    })
                  }
                  placeholder={
                    value.provider === 'opencode' ? 'http://127.0.0.1:4096' : 'Use runtime default'
                  }
                />
              </FormField>
            )}
          {(['hermes', 'vibe', 'copilot', 'grok', 'muse'].includes(value.provider) ||
            (value.provider === 'acp' && !value.acpInstallationId)) && (
            <FormField label={uiText('Arguments (one per line)')}>
              <Textarea
                aria-label="Harness arguments"
                value={(value.args ?? []).join('\n')}
                onChange={(e) =>
                  onChange({
                    ...value,
                    args: e.target.value.split('\n').filter(Boolean),
                  })
                }
              />
            </FormField>
          )}
          <FormField label="Thread instructions">
            <Textarea
              aria-label={uiText('Harness instructions')}
              value={value.instructions}
              onChange={(e) =>
                onChange({
                  ...value,
                  instructions: e.target.value,
                })
              }
              placeholder="Optional instructions for this thread"
            />
          </FormField>
        </div>
      </Disclosure>
    </div>
  )
}
