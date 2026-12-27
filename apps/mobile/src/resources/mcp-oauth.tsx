import { useEffect, useRef, useState } from 'react'
import { Linking, View } from 'react-native'
import {
  mcpOAuthDisconnectSchema,
  mcpOAuthFlowSchema,
  mcpOAuthFlowStateSchema,
  mcpOAuthStatusListSchema,
  runtimeComputerName,
  type McpOAuthFlow,
  type McpOAuthStatus,
  type McpServer,
  type ThreadMcpOAuthWarning,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../runtime/connection/provider'
import { Text } from '../ui/content/text'
import { SettingsAction as Action } from '../screens/settings-controls'
import { SettingsChoice as Choice } from '../screens/settings-controls'
import { SettingsField as Field } from '../screens/settings-controls'
import { useSettingsTheme as useTheme } from '../screens/settings-theme'

/**
 * OAuth sign-in for one remote MCP server on the connected computer. The token stays on that
 * computer. A phone cannot open the computer's loopback page, so the person pastes its address.
 */
export function McpOAuthSection(
  props: {
    disabled: boolean
  } & (
    | { server: McpServer; onChange: (server: McpServer) => void }
    | { thread: { taskId: string; warning: ThreadMcpOAuthWarning }; onConnected: () => void }
  ),
) {
  const editor = 'server' in props ? props : undefined
  const server = editor?.server
  const thread = 'thread' in props ? props : undefined
  const { disabled } = props
  const { call, connected, snapshot, overviews, activeId } = useRuntime()
  const { styles } = useTheme()
  const uiText = useInterfaceText()
  const supported = snapshot?.mcpOAuthSupported === true
  const computer = runtimeComputerName(
    overviews.find((entry) => entry.profile.id === activeId) ?? { snapshot },
  )
  const [status, setStatus] = useState<McpOAuthStatus>()
  const [statusError, setStatusError] = useState('')
  const statusRequest = useRef(0)
  const [flow, setFlow] = useState<McpOAuthFlow>()
  const [flowStartedAt, setFlowStartedAt] = useState(0)
  const [pollStalled, setPollStalled] = useState(false)
  const [callback, setCallback] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const target = server && {
    name: server.name.trim(),
    url: server.url.trim(),
    scope: server.oauth?.scope,
  }
  const ready =
    supported && connected && (thread || (target?.name && /^https?:\/\//.test(target.url)))
  const refresh = async () => {
    const request = ++statusRequest.current
    setStatusError('')
    if (!ready || !server?.oauth || !target) return setStatus(undefined)
    try {
      const result = await call(
        '/api/agents/mcp/oauth',
        { action: 'status', servers: [target] },
        mcpOAuthStatusListSchema,
      )
      if (request === statusRequest.current) setStatus(result.statuses[0])
    } catch (cause) {
      if (request !== statusRequest.current) return
      setStatus(undefined)
      setStatusError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!ready, server?.oauth !== undefined, target?.name, target?.url])
  const checkFlowStatus = async (activeFlow: McpOAuthFlow) => {
    const state = await call(
      '/api/agents/mcp/oauth',
      { action: 'flow', flowId: activeFlow.flowId },
      mcpOAuthFlowStateSchema,
    )
    if (state.state === 'pending') {
      if (flowStartedAt > 0 && Date.now() - flowStartedAt > 60_000) {
        setPollStalled(true)
      }
      return
    }
    setFlow(undefined)
    setFlowStartedAt(0)
    setPollStalled(false)
    setCallback('')
    setMessage(
      state.state === 'connected'
        ? uiText('Signed in.')
        : (state.error ?? uiText('Sign-in {value0}.', { value0: state.state })),
    )
    if (state.state === 'connected') thread?.onConnected()
    await refresh()
  }

  useEffect(() => {
    if (!flow) return
    let failures = 0
    const timer = setInterval(() => {
      void checkFlowStatus(flow)
        .then(() => {
          failures = 0
        })
        .catch((cause: unknown) => {
          failures += 1
          if (failures >= 3) {
            setPollStalled(true)
            setMessage(cause instanceof Error ? cause.message : String(cause))
          }
        })
    }, 2000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow?.flowId, flowStartedAt])
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    try {
      await action()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const blocked = busy || disabled || !connected

  return (
    <View style={{ gap: 8 }}>
      {thread && (
        <Text style={styles.text}>
          {uiText('{server} needs MCP sign-in on {computer}.', {
            server: thread.thread.warning.name,
            computer,
          })}
        </Text>
      )}
      {editor && (
        <Choice
          label={uiText('Sign in with OAuth')}
          value={editor.server.oauth ? 'true' : 'false'}
          disabled={disabled || (!supported && !editor.server.oauth)}
          items={[
            { id: 'false', name: uiText('Off') },
            { id: 'true', name: uiText('On') },
          ]}
          onChange={(value) =>
            editor.onChange({
              ...editor.server,
              oauth: value === 'true' ? { ...(editor.server.oauth ?? {}) } : undefined,
            })
          }
        />
      )}
      {!supported && (
        <Text style={styles.muted}>
          {uiText('Update the runtime on this computer to sign in to MCP servers with OAuth.')}
        </Text>
      )}
      {(server?.oauth || thread) && (
        <>
          {editor && (
            <Field
              label={uiText('Scopes (optional)')}
              value={editor.server.oauth?.scope ?? ''}
              editable={!disabled}
              autoCapitalize="none"
              onChangeText={(scope) =>
                editor.onChange({ ...editor.server, oauth: scope.trim() ? { scope } : {} })
              }
            />
          )}
          <Text style={styles.muted}>
            {uiText('Each computer signs in separately. Tokens stay on {value0}.', {
              value0: computer,
            })}
          </Text>
          {!thread && (
            <Text accessibilityLiveRegion="polite">
              {!ready
                ? uiText('Enter a name and server URL, and connect to the computer, to sign in.')
                : statusError
                  ? statusError
                  : status?.state === 'connected'
                    ? uiText('Signed in on {value0}.', { value0: computer })
                    : status?.state === 'expired'
                      ? uiText('The sign-in on {value0} expired. Select Reconnect.', {
                          value0: computer,
                        })
                      : uiText('Not signed in on {value0}.', { value0: computer })}
            </Text>
          )}
          {flow ? (
            <>
              <Text>
                {uiText(
                  'Approve access in the browser, then copy the final address starting with {value0} and paste it here.',
                  { value0: flow.redirectUri },
                )}
              </Text>
              <Action
                secondary
                label={uiText('Open the sign-in page again')}
                onPress={() => void Linking.openURL(flow.authorizationUrl)}
              />
              <Field
                label={uiText('Browser address after sign-in')}
                value={callback}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setCallback}
              />
              <Action
                label={uiText('Finish sign-in')}
                disabled={busy || !callback.trim()}
                onPress={() =>
                  void run(async () => {
                    const state = await call(
                      '/api/agents/mcp/oauth',
                      { action: 'complete', flowId: flow.flowId, callbackUrl: callback },
                      mcpOAuthFlowStateSchema,
                    )
                    if (state.state === 'pending') return
                    setFlow(undefined)
                    setFlowStartedAt(0)
                    setPollStalled(false)
                    setCallback('')
                    setMessage(
                      state.state === 'connected'
                        ? uiText('Signed in.')
                        : (state.error ?? uiText('Sign-in {value0}.', { value0: state.state })),
                    )
                    if (state.state === 'connected') thread?.onConnected()
                    await refresh()
                  })
                }
              />
              {pollStalled && (
                <Action
                  secondary
                  label={uiText('Retry')}
                  disabled={busy}
                  onPress={() => void run(() => checkFlowStatus(flow))}
                />
              )}
              <Action
                secondary
                label={uiText('Cancel sign-in')}
                onPress={() =>
                  void run(async () => {
                    await call(
                      '/api/agents/mcp/oauth',
                      { action: 'cancel', flowId: flow.flowId },
                      mcpOAuthFlowStateSchema,
                    )
                    setFlow(undefined)
                    setFlowStartedAt(0)
                    setPollStalled(false)
                    setCallback('')
                  })
                }
              />
            </>
          ) : (
            ready && (
              <>
                {statusError ? (
                  <Action
                    secondary
                    label={uiText('Retry')}
                    disabled={blocked}
                    onPress={() => void run(refresh)}
                  />
                ) : (
                  <Action
                    secondary
                    label={
                      thread
                        ? uiText('Sign in')
                        : !status || status.state === 'disconnected'
                          ? uiText('Connect')
                          : uiText('Reconnect')
                    }
                    disabled={blocked}
                    onPress={() =>
                      void run(async () => {
                        const started = await call(
                          '/api/agents/mcp/oauth',
                          thread
                            ? { action: 'thread-connect', ...thread.thread }
                            : { action: 'connect', server: target },
                          mcpOAuthFlowSchema,
                        )
                        setFlow(started)
                        setFlowStartedAt(Date.now())
                        setPollStalled(false)
                        await Linking.openURL(started.authorizationUrl)
                      })
                    }
                  />
                )}
                {status && status.state !== 'disconnected' && (
                  <Action
                    secondary
                    label={uiText('Disconnect')}
                    disabled={blocked}
                    onPress={() =>
                      void run(async () => {
                        const result = await call(
                          '/api/agents/mcp/oauth',
                          { action: 'disconnect', server: target },
                          mcpOAuthDisconnectSchema,
                        )
                        setMessage(
                          result.revoked
                            ? uiText('Signed out. The provider revoked the token.')
                            : uiText(
                                'Signed out on this computer. The provider did not confirm revocation.',
                              ),
                        )
                        await refresh()
                      })
                    }
                  />
                )}
              </>
            )
          )}
        </>
      )}
      {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
    </View>
  )
}
