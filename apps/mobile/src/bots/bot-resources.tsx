import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { View } from 'react-native'
import {
  decode,
  botResourcesSchema,
  botResourceItems,
  mcpTestResultSchema,
  toggleBotResourceEnabled,
  type ResourceSettings,
  type BotResources as BotResourceSettings,
  type McpServer,
} from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { sameRuntimeFields, useRuntimeSelector } from '../runtime/connection/provider'
import { ResourceEditor, type ResourceSelection } from '../resources/editor'
import { CatalogPicker } from '../resources/catalog-picker'
import { McpPresetPicker } from '../resources/mcp-presets'
import { Action } from '../ui/controls/action'
import { triggerNotificationHaptic, triggerSelectionHaptic } from '../ui/haptics'
import { Text } from '../ui/content/text'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { useAction } from '../ui/controls/use-action'

type Editing =
  | { kind: 'mcp'; value?: Extract<ResourceSelection, { kind: 'mcp' }>['value'] }
  | { kind: 'skill'; value?: Extract<ResourceSelection, { kind: 'skill' }>['value'] }

/** The owner supplies revision-aware storage. ResourceEditor owns credentials and validation. */
export function BotResources({
  value,
  children,
  disabled,
  dirty = false,
  inherited = { mcpServers: [], skills: [] },
  save,
  onCommit,
  onClose,
  kind,
}: {
  children?: ReactNode
  kind?: 'mcp' | 'skill'
  value: BotResourceSettings
  inherited?: ResourceSettings
  disabled: boolean
  dirty?: boolean
  save: (update: (current: BotResourceSettings) => BotResourceSettings) => Promise<void>
  onCommit?: () => Promise<void>
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const { connected, callEffect } = useRuntimeSelector(
    (runtime) => ({ connected: runtime.connected, callEffect: runtime.callEffect }),
    sameRuntimeFields,
  )
  const { act, busy, error } = useAction()
  const [editing, setEditing] = useState<Editing>()
  const [catalog, setCatalog] = useState<'mcp' | 'skill'>()
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [testingName, setTestingName] = useState('')
  const [testHealth, setTestHealth] = useState<Record<string, { ok: boolean; label: string }>>({})
  const blocked = disabled || busy
  const testServer = async (server: McpServer) => {
    if (!connected || testingName) return
    setTestingName(server.name)
    try {
      const result = await runClientEffect(
        callEffect('/api/agents/mcp/test', server, mcpTestResultSchema),
      )
      const label = uiText('{value0} tools', { value0: String(result.tools.length) })
      setTestHealth((current) => ({ ...current, [server.name]: { ok: true, label } }))
      triggerNotificationHaptic('success')
    } catch (cause) {
      setTestHealth((current) => ({
        ...current,
        [server.name]: {
          ok: false,
          label: cause instanceof Error ? cause.message : String(cause),
        },
      }))
      triggerNotificationHaptic('error')
    } finally {
      setTestingName('')
    }
  }
  const update = (change: (current: BotResourceSettings) => BotResourceSettings) => {
    if (disabled) return Promise.reject(new Error('Reconnect the owning computer before saving.'))
    return save((current) => decode(botResourcesSchema, change(current)))
  }
  return (
    <Sheet
      title={
        kind === 'mcp'
          ? uiText('MCP servers')
          : kind === 'skill'
            ? uiText('Skills')
            : uiText('MCP servers and skills')
      }
      busy={busy}
      footer={
        dirty && onCommit ? (
          <Action
            label={uiText('Save Bot')}
            disabled={blocked}
            onPress={() => act(() => onCommit())}
          />
        ) : undefined
      }
      onClose={onClose}
    >
      <Text style={styles.muted}>
        <InterfaceText>
          {
            'These resources apply to this Bot. Changes take effect on its next turn. Saved credential values stay hidden.'
          }
        </InterfaceText>
      </Text>
      <Text style={styles.muted}>
        <InterfaceText>
          {
            'These controls manage Dovo resources. A harness can also load its native or global tools and skills. Full-access agents can read host files.'
          }
        </InterfaceText>
      </Text>
      {children}
      {disabled && (
        <Text accessibilityRole="alert" style={styles.muted}>
          <InterfaceText>{'Reconnect the owning computer to edit these resources.'}</InterfaceText>
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Text style={styles.muted}>
        <InterfaceText>
          {
            'Edits stay in the Bot draft. Select Save Bot to apply them. Shared definitions stay unchanged.'
          }
        </InterfaceText>
      </Text>
      {botResourceItems(inherited, { resources: value })
        .filter((item) => !kind || item.kind === kind)
        .map((item) => (
          <View key={`${item.kind}:${item.name}`} style={[styles.card, { gap: 8 }]}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>
                {item.name} · {item.kind === 'mcp' ? uiText('MCP server') : uiText('Skill')}
              </Text>
              <View
                style={{
                  borderRadius: 999,
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  backgroundColor: colors.selection,
                }}
              >
                <Text style={[styles.muted, { fontSize: 11 }]}>
                  {item.source === 'inherited'
                    ? uiText('Inherited')
                    : item.source === 'replaces-inherited'
                      ? uiText('Bot override')
                      : uiText('This Bot')}
                </Text>
              </View>
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: item.enabled ? colors.success : colors.muted,
                }}
              >
                {item.enabled ? uiText('Enabled') : uiText('Disabled')}
              </Text>
            </View>
            {item.source === 'inherited' && (
              <View style={styles.row}>
                <Action
                  label={uiText('{value0} inherited {value1} {value2}', {
                    value0: item.disabledForBot ? 'Restore' : item.enabled ? 'Disable' : 'Enable',
                    value1: item.kind,
                    value2: item.name,
                  })}
                  disabled={blocked}
                  secondary
                  onPress={() => {
                    triggerSelectionHaptic()
                    act(() =>
                      update((current) =>
                        toggleBotResourceEnabled(
                          inherited,
                          current,
                          item.kind,
                          item.name,
                          !item.enabled,
                        ),
                      ),
                    )
                  }}
                />
                <Action
                  label={uiText('{value0} inherited {value1} {value2}', {
                    value0: 'Override',
                    value1: item.kind,
                    value2: item.name,
                  })}
                  disabled={blocked}
                  secondary
                  onPress={() => {
                    if (item.kind === 'mcp') {
                      const source = inherited.mcpServers.find((entry) => entry.name === item.name)
                      if (source) setEditing({ kind: 'mcp', value: { ...source } })
                    } else {
                      const source = inherited.skills.find((entry) => entry.name === item.name)
                      if (source) setEditing({ kind: 'skill', value: { ...source } })
                    }
                  }}
                />
              </View>
            )}
          </View>
        ))}
      {kind !== 'skill' && (
        <>
          <Text style={styles.title}>{uiText('MCP servers')}</Text>
          <Action
            label={uiText('MCP presets')}
            secondary
            disabled={blocked}
            onPress={() => setPresetsOpen(true)}
          />
          <Action
            label={uiText('Browse MCP Registry')}
            secondary
            disabled={blocked}
            onPress={() => setCatalog('mcp')}
          />
          <Action
            label={uiText('Add MCP server')}
            disabled={blocked}
            onPress={() => setEditing({ kind: 'mcp' })}
          />
          {!value.mcpServers.length && (
            <Text style={styles.muted}>
              <InterfaceText>{'No MCP servers.'}</InterfaceText>
            </Text>
          )}
          {value.mcpServers.map((server) => {
            const health = testHealth[server.name]
            return (
              <View key={server.name} style={[styles.card, { gap: 8 }]}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>{server.name}</Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '600',
                      color: server.enabled ? colors.success : colors.muted,
                    }}
                  >
                    {server.enabled ? uiText('Enabled') : uiText('Disabled')}
                  </Text>
                </View>
                {health && (
                  <Text
                    style={{
                      fontSize: 12,
                      color: health.ok ? colors.success : colors.error,
                    }}
                  >
                    {health.ok ? uiText('Healthy') : uiText('Error')}: {health.label}
                  </Text>
                )}
                <View style={styles.row}>
                  <Action
                    label={
                      testingName === server.name
                        ? uiText('Testing…')
                        : uiText('Test MCP {value0}', { value0: server.name })
                    }
                    secondary
                    disabled={blocked || !connected || Boolean(testingName)}
                    onPress={() => void testServer(server)}
                  />
                  <Action
                    label={uiText('Edit MCP {value0}', { value0: server.name })}
                    secondary
                    disabled={blocked}
                    onPress={() => setEditing({ kind: 'mcp', value: server })}
                  />
                  <Action
                    label={uiText('{value0} MCP {value1}', {
                      value0: server.enabled ? 'Disable' : 'Enable',
                      value1: server.name,
                    })}
                    secondary
                    disabled={blocked}
                    onPress={() => {
                      triggerSelectionHaptic()
                      act(() =>
                        update((current) => ({
                          ...current,
                          mcpServers: current.mcpServers.map((item) =>
                            item.name === server.name
                              ? { ...item, enabled: !server.enabled }
                              : item,
                          ),
                        })),
                      )
                    }}
                  />
                  <Action
                    destructive={!inherited.mcpServers.some((item) => item.name === server.name)}
                    label={
                      inherited.mcpServers.some((item) => item.name === server.name)
                        ? uiText('Reset MCP {value0} to inherited', { value0: server.name })
                        : uiText('Remove MCP {value0}', { value0: server.name })
                    }
                    secondary
                    disabled={blocked}
                    onPress={() =>
                      act(() =>
                        update((current) => ({
                          ...current,
                          mcpServers: current.mcpServers.filter(
                            (item) => item.name !== server.name,
                          ),
                        })),
                      )
                    }
                  />
                </View>
              </View>
            )
          })}
        </>
      )}
      {kind !== 'mcp' && (
        <>
          <Text style={styles.title}>{uiText('Skills')}</Text>
          <Action
            label={uiText('Browse skills.sh')}
            secondary
            disabled={blocked}
            onPress={() => setCatalog('skill')}
          />
          <Action
            label={uiText('Add skill')}
            disabled={blocked}
            onPress={() => setEditing({ kind: 'skill' })}
          />
          {!value.skills.length && (
            <Text style={styles.muted}>
              <InterfaceText>{'No skills.'}</InterfaceText>
            </Text>
          )}
          {value.skills.map((skill) => (
            <View key={skill.name} style={[styles.card, { gap: 8 }]}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <Text style={[styles.text, { fontWeight: '600', flex: 1 }]}>{skill.name}</Text>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: skill.enabled ? colors.success : colors.muted,
                  }}
                >
                  {skill.enabled ? uiText('Enabled') : uiText('Disabled')}
                </Text>
              </View>
              <Text style={styles.muted}>{skill.description}</Text>
              <View style={styles.row}>
                <Action
                  label={uiText('Edit skill {value0}', { value0: skill.name })}
                  secondary
                  disabled={blocked}
                  onPress={() => setEditing({ kind: 'skill', value: skill })}
                />
                <Action
                  label={uiText('{value0} skill {value1}', {
                    value0: skill.enabled ? 'Disable' : 'Enable',
                    value1: skill.name,
                  })}
                  secondary
                  disabled={blocked}
                  onPress={() => {
                    triggerSelectionHaptic()
                    act(() =>
                      update((current) => ({
                        ...current,
                        skills: current.skills.map((item) =>
                          item.name === skill.name ? { ...item, enabled: !skill.enabled } : item,
                        ),
                      })),
                    )
                  }}
                />
                <Action
                  destructive={!inherited.skills.some((item) => item.name === skill.name)}
                  label={
                    inherited.skills.some((item) => item.name === skill.name)
                      ? uiText('Reset skill {value0} to inherited', { value0: skill.name })
                      : uiText('Remove skill {value0}', { value0: skill.name })
                  }
                  secondary
                  disabled={blocked}
                  onPress={() =>
                    act(() =>
                      update((current) => ({
                        ...current,
                        skills: current.skills.filter((item) => item.name !== skill.name),
                      })),
                    )
                  }
                />
              </View>
            </View>
          ))}
        </>
      )}
      {presetsOpen && (
        <McpPresetPicker
          scope="This Bot only"
          existingNames={value.mcpServers.map((item) => item.name)}
          onClose={() => setPresetsOpen(false)}
          onSelect={(entry) => {
            setPresetsOpen(false)
            setEditing(entry)
          }}
        />
      )}
      {catalog && (
        <CatalogPicker
          kind={catalog}
          scope="This Bot only"
          onClose={() => setCatalog(undefined)}
          onSelect={(entry) => {
            setCatalog(undefined)
            setEditing(entry)
          }}
          onSkills={async (skills) => {
            await update((current) => {
              const duplicate = skills.find((skill) =>
                current.skills.some((item) => item.name === skill.name),
              )
              if (duplicate)
                throw Error(
                  `A skill named ${duplicate.name} already exists for this Bot. Edit or remove it before importing.`,
                )
              return { ...current, skills: [...current.skills, ...skills] }
            })
            setCatalog(undefined)
          }}
        />
      )}
      {editing && (
        <ResourceEditor
          key={`${editing.kind}:${editing.value?.name ?? 'new'}`}
          editing={editing}
          scope="This Bot only"
          onClose={() => setEditing(undefined)}
          onSave={async (result) => {
            await update((current) =>
              result.kind === 'mcp'
                ? {
                    ...current,
                    mcpServers: [
                      ...current.mcpServers.filter((item) => item.name !== editing.value?.name),
                      result.value,
                    ],
                  }
                : {
                    ...current,
                    skills: [
                      ...current.skills.filter((item) => item.name !== editing.value?.name),
                      result.value,
                    ],
                  },
            )
            setEditing(undefined)
          }}
        />
      )}
    </Sheet>
  )
}
