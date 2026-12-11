import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { View } from 'react-native'
import { useOpenAppLink } from '../ui/content/open-link'
import { CredentialEditor } from './credential-editor'
import { McpOAuthSection } from './mcp-oauth'
import { credentialFields, credentialValues } from '@dovo/protocol'
import { mobileWorkflow } from '../runtime/state/native-effect'
import { useApplicationState } from '../runtime/state/application-state'
import { decode } from '@dovo/protocol'
import { Text } from '../ui/content/text'
import {
  managedSkillSchema,
  mcpServerSchema,
  mcpTestResultSchema,
  type ManagedSkill,
  type McpServer,
} from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { SettingsSheet as Sheet } from '../screens/settings-theme'
import { SettingsAction as Action } from '../screens/settings-controls'
import { SettingsChoice as Choice } from '../screens/settings-controls'
import { SettingsField as Field } from '../screens/settings-controls'
import { useSettingsTheme as useTheme } from '../screens/settings-theme'
import { useAction } from '../ui/controls/use-action'
export type ResourceSelection =
  | {
      kind: 'mcp'
      value: McpServer
      notes?: string[]
    }
  | {
      kind: 'skill'
      value: ManagedSkill
    }
export function ResourceEditor({
  editing,
  scope,
  shared = false,
  onClose,
  onSave,
}: {
  editing:
    | {
        kind: 'mcp'
        value?: McpServer
        notes?: string[]
      }
    | {
        kind: 'skill'
        value?: ManagedSkill
      }
  scope: string
  shared?: boolean
  onClose: () => void
  onSave: (selection: ResourceSelection) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const openLink = useOpenAppLink(undefined)
  const { styles } = useTheme()

  const { connected, callEffect } = useRuntime(),
    { act, busy, error, fieldError, validationAttempt } = useAction()
  const [server, setServer] = useApplicationState<McpServer>(
    editing.kind === 'mcp' && editing.value
      ? editing.value
      : {
          name: '',
          enabled: true,
          transport: 'stdio',
          command: '',
          args: [],
          url: '',
          env: {},
          headerEnv: {},
          bearerTokenEnv: '',
        },
  )
  const [skill, setSkill] = useApplicationState<ManagedSkill>(
    editing.kind === 'skill' && editing.value
      ? shared &&
        editing.value.sourcePath &&
        !(editing.value.sourceUrl && editing.value.sourceRevision)
        ? { ...editing.value, sourcePath: undefined }
        : editing.value
      : {
          name: '',
          description: '',
          content: '',
          enabled: true,
        },
  )
  const [args, setArgs] = useApplicationState(server.args.join('\n')),
    [env, setEnv] = useApplicationState(JSON.stringify(server.env, null, 2)),
    [headers, setHeaders] = useApplicationState(JSON.stringify(server.headerEnv, null, 2)),
    [envValues, setEnvValues] = useApplicationState(
      credentialFields(shared ? {} : (server.envValues ?? {})),
    ),
    [headerValues, setHeaderValues] = useApplicationState(
      credentialFields(shared ? {} : (server.headerValues ?? {})),
    ),
    [path, setPath] = useApplicationState(''),
    [result, setResult] = useApplicationState('')
  const parseServer = () => {
    const value = decode(mcpServerSchema, {
      ...server,
      args: args.split('\n').filter(Boolean),
      env: JSON.parse(env),
      headerEnv: JSON.parse(headers),
      envValues: shared ? undefined : credentialValues(envValues),
      headerValues: shared ? undefined : credentialValues(headerValues),
    })
    if ([value.url, ...value.args].some((item) => item.includes('__CONFIGURE_')))
      throw new Error('Replace the __CONFIGURE_…__ placeholders before saving or testing.')
    return value
  }
  const value = editing.kind === 'skill' ? skill : server
  return (
    <Sheet
      title={editing.kind === 'mcp' ? uiText('MCP server') : uiText('Skill')}
      busy={busy}
      validationAttempt={validationAttempt}
      onClose={onClose}
    >
      <Text style={styles.muted}>{scope}</Text>
      {value.sourceUrl && (
        <Action
          secondary
          label={uiText('Source · {value0}', {
            value0: value.sourceRevision?.slice(0, 12) ?? 'Catalog',
          })}
          onPress={() => act(() => openLink(value.sourceUrl!))}
        />
      )}
      {editing.kind === 'mcp' ? (
        <>
          {editing.notes?.map((note, i) => (
            <Text key={i} style={styles.muted}>
              {note}
            </Text>
          ))}
          <Field
            label={uiText('Server name')}
            error={fieldError('name')}
            value={server.name}
            editable={!busy}
            onChangeText={(name) =>
              setServer({
                ...server,
                name,
              })
            }
          />
          <Choice
            label={uiText('Transport')}
            value={server.transport}
            disabled={busy}
            items={[
              {
                id: 'stdio',
                name: uiText('Local command (stdio)'),
              },
              {
                id: 'http',
                name: uiText('Streamable HTTP'),
              },
            ]}
            onChange={(transport) =>
              setServer({
                ...server,
                transport: transport === 'http' ? 'http' : 'stdio',
                ...(transport !== 'http' ? { acpTransport: undefined } : {}),
              })
            }
          />
          {server.transport === 'stdio' ? (
            <>
              <Field
                label={uiText('Executable')}
                error={fieldError('command')}
                value={server.command}
                editable={!busy}
                onChangeText={(command) =>
                  setServer({
                    ...server,
                    command,
                  })
                }
              />
              <Field
                label={uiText('Arguments (one per line)')}
                multiline
                value={args}
                editable={!busy}
                onChangeText={setArgs}
              />
              <Field
                label={uiText('Environment bindings (JSON)')}
                multiline
                value={env}
                editable={!busy}
                onChangeText={setEnv}
              />
              {shared ? (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {
                      'Shared MCP servers reference environment variables on each computer. Save literal secret values at Computer or Project on computer.'
                    }
                  </InterfaceText>
                </Text>
              ) : (
                <CredentialEditor fields={envValues} onChange={setEnvValues} disabled={busy} />
              )}
            </>
          ) : (
            <>
              <Field
                label={uiText('Server URL')}
                error={fieldError('url')}
                value={server.url}
                editable={!busy}
                onChangeText={(url) =>
                  setServer({
                    ...server,
                    url,
                  })
                }
              />
              <McpOAuthSection server={server} onChange={setServer} disabled={busy} />
              <Field
                label={uiText('Bearer token environment variable')}
                error={fieldError('bearerTokenEnv')}
                value={server.bearerTokenEnv}
                editable={!busy}
                onChangeText={(bearerTokenEnv) =>
                  setServer({
                    ...server,
                    bearerTokenEnv,
                  })
                }
              />
              <Choice
                label={uiText('MCP-over-ACP (MCP 2026-07-28 servers only)')}
                value={server.acpTransport ? 'true' : 'false'}
                disabled={busy}
                items={[
                  { id: 'false', name: uiText('Use HTTP') },
                  { id: 'true', name: uiText('Prefer when agent supports it') },
                ]}
                onChange={(value) => setServer({ ...server, acpTransport: value === 'true' })}
              />
              <Field
                label={uiText('Header bindings (JSON)')}
                multiline
                value={headers}
                editable={!busy}
                onChangeText={setHeaders}
              />
              {shared ? (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {
                      'Shared MCP servers reference environment variables on each computer. Save literal secret values at Computer or Project on computer.'
                    }
                  </InterfaceText>
                </Text>
              ) : (
                <CredentialEditor
                  fields={headerValues}
                  onChange={setHeaderValues}
                  disabled={busy}
                />
              )}
            </>
          )}
          <Text style={styles.muted}>
            <InterfaceText
              values={{
                value0: JSON.stringify({
                  API_KEY: 'MY_API_KEY',
                }),
              }}
            >
              {
                'Bindings map names to environment variable names on the runtime host, for example {value0}. Testing lists tools and any advertised MCP Events.'
              }
            </InterfaceText>
          </Text>
          <Action
            secondary
            label={uiText('Test connection')}
            disabled={busy || !connected}
            onPress={() =>
              act(() =>
                mobileWorkflow(function* () {
                  setResult('')
                  const result = yield* callEffect(
                    '/api/agents/mcp/test',
                    parseServer(),
                    mcpTestResultSchema,
                  )
                  const eventList = result.events?.map(
                    ({ name, delivery }) => `${name} (${delivery.join(', ')})`,
                  )
                  setResult(
                    `Connected to ${result.server} · ${result.tools.length} tools` +
                      (eventList
                        ? ` · MCP Events: ${eventList.join(', ') || 'none advertised'}`
                        : ''),
                  )
                }),
              )
            }
          />
        </>
      ) : (
        <>
          <Field
            label={uiText('SKILL.md path on runtime')}
            value={path}
            editable={!busy}
            onChangeText={setPath}
          />
          <Action
            secondary
            label={uiText('Import SKILL.md')}
            disabled={busy || !connected || !path.trim()}
            onPress={() =>
              act(() =>
                mobileWorkflow(function* () {
                  const imported = yield* callEffect(
                    '/api/agents/skills/import',
                    {
                      path,
                    },
                    managedSkillSchema,
                  )
                  return setSkill(shared ? { ...imported, sourcePath: undefined } : imported)
                }),
              )
            }
          />
          <Field
            label={uiText('Skill name')}
            error={fieldError('name')}
            value={skill.name}
            editable={!busy}
            onChangeText={(name) =>
              setSkill({
                ...skill,
                name,
              })
            }
          />
          <Field
            label={uiText('When to use')}
            error={fieldError('description')}
            value={skill.description}
            multiline
            editable={!busy}
            onChangeText={(description) =>
              setSkill({
                ...skill,
                description,
              })
            }
          />
          <Field
            label={uiText('Skill instructions')}
            error={fieldError('content')}
            value={skill.content}
            multiline
            editable={!busy}
            style={[
              styles.input,
              {
                minHeight: 180,
                textAlignVertical: 'top',
              },
            ]}
            onChangeText={(content) =>
              setSkill({
                ...skill,
                content,
              })
            }
          />
          {skill.sourcePath && (
            <View style={{ gap: 8 }}>
              <Text selectable style={styles.muted}>
                <InterfaceText values={{ value0: skill.sourcePath }}>
                  {'Supporting files: {value0}'}
                </InterfaceText>
              </Text>
              <Action
                secondary
                label={uiText('Use instructions only')}
                disabled={busy}
                onPress={() =>
                  setSkill({
                    ...skill,
                    sourcePath: undefined,
                    sourceUrl: undefined,
                    sourceRevision: undefined,
                    sourcePackage: undefined,
                  })
                }
              />
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'Supporting files stay on this environment. This copy will contain only the instructions.'
                  }
                </InterfaceText>
              </Text>
            </View>
          )}
        </>
      )}
      {!!result && <Text style={styles.muted}>{result}</Text>}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <Action
        wide
        label={editing.kind === 'mcp' ? uiText('Save server') : uiText('Save skill')}
        disabled={busy || !connected}
        onPress={() =>
          act(() =>
            onSave(
              editing.kind === 'mcp'
                ? {
                    kind: 'mcp',
                    value: parseServer(),
                  }
                : {
                    kind: 'skill',
                    value: decode(managedSkillSchema, skill),
                  },
            ),
          )
        }
      />
    </Sheet>
  )
}
