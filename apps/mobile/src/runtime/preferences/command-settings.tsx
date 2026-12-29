import * as SecureStore from 'expo-secure-store'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useSettingsDraft } from './settings-target'
import { SettingsSaveBar } from '../../screens/settings-save-bar'
import { Switch } from '../../ui/controls/switch'
import { mobileWorkflow, nativeEffect } from '../state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { useApplicationState } from '../state/application-state'
import { useEffect, useRef } from 'react'
import { Alert, Linking, View } from 'react-native'
import { Text } from '../../ui/content/text'
import {
  commandFields,
  settingsChangeCount,
  settingsChanges,
  commandSettingsResponse,
  cuaCheckResponse,
  cuaActionResponse,
  responses,
  lockedUseCanonicalPayload,
  cuaComputerUseStatusSchema,
  type LockedUseChallenge,
  cuaActions,
  cuaActionDisabled,
  cuaInstallHelp,
  type CuaAction,
  type CuaCheck,
  type CommandSettings as Settings,
} from '@dovo/protocol'
import { useRuntime } from '../connection/provider'
import { SettingsField as Field } from '../../screens/settings-controls'
import { SettingsAction as Action } from '../../screens/settings-controls'
import { LockedUseControls } from '../../tasks/list/locked-use-controls'
import { useAction } from '../../ui/controls/use-action'
import { useTheme } from '../../ui/theme'
type ComputerSwitch =
  | 'cuaEnabled'
  | 'cuaPrivateDesktop'
  | 'cuaPreventDisplaySleep'
  | 'cuaLockedUseEnabled'
function base64(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}
async function signingKey(id: string, enroll: boolean) {
  const storage =
    'dovo.locked.' +
    base64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id))).replace(
      /[^a-zA-Z0-9]/g,
      '',
    )
  const saved = await SecureStore.getItemAsync(storage)
  if (saved) {
    const key = JSON.parse(saved) as { publicKey: string; privateKey: string }
    return {
      publicKey: key.publicKey,
      privateKey: await crypto.subtle.importKey(
        'pkcs8',
        Uint8Array.from(atob(key.privateKey), (c) => c.charCodeAt(0)),
        'Ed25519',
        false,
        ['sign'],
      ),
    }
  }
  if (!enroll) throw new Error('Enroll this device while the Mac is unlocked.')
  const pair = (await crypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  const publicKey = base64(await crypto.subtle.exportKey('spki', pair.publicKey))
  await SecureStore.setItemAsync(
    storage,
    JSON.stringify({
      publicKey,
      privateKey: base64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)),
    }),
    { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
  )
  return { publicKey, privateKey: pair.privateKey }
}
async function signedRequest(runtimeId: string, challenge?: LockedUseChallenge) {
  if (
    challenge &&
    (challenge.runtimeId !== runtimeId || !(Date.parse(challenge.expiresAt) > Date.now()))
  )
    throw new Error('Unlock request expired or belongs to another Mac.')
  try {
    const key = await signingKey(runtimeId, !challenge)
    if (!challenge) return { algorithm: 'ed25519', publicKey: key.publicKey }
    const bytes = new TextEncoder().encode(lockedUseCanonicalPayload(challenge))
    return {
      challengeId: challenge.challengeId,
      signature: base64(await crypto.subtle.sign('Ed25519', key.privateKey, bytes)),
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Enroll')) throw error
    throw new Error(
      'Secure Ed25519 signing unavailable. Use another enrolled device or unlock locally.',
    )
  }
}
export function CommandSettings({ computerUse = false }: { computerUse?: boolean }) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const { call, read, connected, callEffect, readEffect, snapshot } = useRuntime()
  const cuaPerceptionSupported = snapshot?.cuaPerceptionSupported === true
  const { busy, error, act } = useAction()
  const [settings, setSettings] = useApplicationState<Settings | null>(null)
  const [baseline, setBaseline] = useApplicationState<Settings | null>(null)
  const [defaultShell, setDefaultShell] = useApplicationState('')
  const [loadError, setLoadError] = useApplicationState('')
  const cuaGeneration = useRef(0)
  const [cua, setCua] = useApplicationState<CuaCheck | null>(null)
  const [output, setOutput] = useApplicationState('')
  const [saved, setSaved] = useApplicationState(false)
  const [retry, setRetry] = useApplicationState(0)
  const formSettings =
    computerUse && settings && baseline
      ? { ...settings, cuaEnabled: baseline.cuaEnabled }
      : settings
  const dirty = !!baseline && settingsChangeCount(baseline, formSettings ?? {}) > 0
  const protectDraft = useRef(false)
  protectDraft.current = dirty
  useSettingsDraft(dirty, busy)
  useEffect(() => {
    const generation = ++cuaGeneration.current
    if (protectDraft.current) return
    let stopped = false
    setSaved(false)
    setSettings(null)
    setBaseline(null)
    setLoadError('')
    setCua(null)
    setOutput('')
    if (connected)
      void runClientEffect(
        readEffect('/api/commands/read', {}, commandSettingsResponse)
          .pipe(
            Effect.flatMap((result) =>
              nativeEffect(() => {
                if (!stopped) {
                  setSettings(result.settings)
                  setBaseline(result.settings)
                  setDefaultShell(result.defaultShell)
                }
              }).pipe(
                Effect.flatMap(() =>
                  computerUse
                    ? readEffect(
                        '/api/commands/cua/check',
                        { path: result.settings.cua },
                        cuaCheckResponse,
                      )
                    : Effect.succeed(null),
                ),
                Effect.flatMap((check) =>
                  nativeEffect(() => {
                    if (!stopped && generation === cuaGeneration.current) setCua(check)
                  }),
                ),
              ),
            ),
          )
          .pipe(
            Effect.catch((error) =>
              nativeEffect(() => {
                if (!stopped) setLoadError(String(error))
              }),
            ),
          ),
      )
    return () => {
      stopped = true
      cuaGeneration.current++
    }
  }, [read, connected, computerUse, retry])
  const toggleComputerUse = (value: boolean, field: ComputerSwitch) =>
    act(() =>
      mobileWorkflow(function* () {
        if (!settings || !baseline) return
        const previousBaseline = baseline
        const draftCua = settings.cua
        const generation = ++cuaGeneration.current
        setSaved(false)
        setSettings({ ...settings, [field]: value })
        const result = yield* callEffect(
          '/api/commands/save',
          {
            before: previousBaseline,
            after: { ...previousBaseline, [field]: value },
          },
          commandSettingsResponse,
        ).pipe(
          Effect.tapError(() =>
            nativeEffect(() => {
              if (generation === cuaGeneration.current) {
                setSettings({ ...previousBaseline, cua: draftCua })
              }
            }),
          ),
        )
        if (generation !== cuaGeneration.current) return
        setBaseline(result.settings)
        setSettings(
          draftCua !== previousBaseline.cua
            ? { ...result.settings, cua: draftCua }
            : result.settings,
        )
        setSaved(true)
        const refreshed = yield* readEffect(
          '/api/commands/cua/check',
          { path: result.settings.cua },
          cuaCheckResponse,
        ).pipe(Effect.catch(() => Effect.succeed(null)))
        if (refreshed && generation === cuaGeneration.current) setCua(refreshed)
      }),
    )
  const monitor = computerUse && connected && !busy && snapshot?.cuaLockAwarenessSupported && !!cua
  useEffect(() => {
    if (!monitor) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const computerUse = await runClientEffect(
          readEffect('/api/commands/cua/computer-use', {}, cuaComputerUseStatusSchema),
        )
        if (!stopped) setCua((current) => (current ? { ...current, computerUse } : current))
      } catch {
        if (!stopped) setCua((current) => (current ? { ...current, computerUse: null } : current))
      } finally {
        if (!stopped) timer = setTimeout(refresh, 5000)
      }
    }
    timer = setTimeout(refresh, 5000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [monitor, readEffect, snapshot?.runtimeId])
  const status = cua?.computerUse
  const locked = status?.lockedUse
  const signing = Boolean(
    globalThis.crypto?.subtle && typeof btoa === 'function' && typeof atob === 'function',
  )
  const switches = [
    [
      snapshot?.cuaDisplaySleepGuardSupported === true,
      'cuaPreventDisplaySleep',
      uiText('Keep display awake during computer use'),
    ],
    [
      snapshot?.cuaPrivateDesktopSupported && cua?.platform === 'linux',
      'cuaPrivateDesktop',
      uiText('Private virtual desktop (Xvfb)'),
    ],
    [
      snapshot?.cuaLockedUseSupported && cua?.platform === 'darwin',
      'cuaLockedUseEnabled',
      uiText('Locked computer access (device-signed)'),
    ],
  ] as const
  const lockedAction = (
    action: 'enroll' | 'unenroll' | 'approve' | 'deny',
    deviceId?: string,
    challenge?: LockedUseChallenge,
  ) => {
    const runtimeId = snapshot?.runtimeId
    if (!runtimeId || !settings || busy || !connected) return
    const generation = ++cuaGeneration.current
    const work = async () => {
      if (action === 'approve' && !challenge) return
      const body =
        action === 'enroll' || action === 'approve'
          ? await signedRequest(runtimeId, challenge)
          : action === 'deny'
            ? { challengeId: challenge?.challengeId }
            : { deviceId }
      if (generation !== cuaGeneration.current) return
      const path = '/api/commands/cua/locked-use/' + action
      await runClientEffect(callEffect(path, body, responses.ok))
      const computerUse = await runClientEffect(
        readEffect('/api/commands/cua/computer-use', {}, cuaComputerUseStatusSchema),
      )
      if (generation === cuaGeneration.current)
        setCua((current) => (current ? { ...current, computerUse } : current))
    }
    act(work)
  }
  const runAction = (action: CuaAction) =>
    act(() =>
      mobileWorkflow(function* () {
        if (!settings) return
        const generation = ++cuaGeneration.current
        setOutput('')
        const result = yield* callEffect(
          '/api/commands/cua/action',
          { path: settings.cua, action },
          cuaActionResponse,
        )
        if (generation === cuaGeneration.current) {
          setOutput(result.output)
          setCua(result.check)
        }
      }),
    )
  return (
    <View style={styles.card}>
      {!connected && (
        <Text accessibilityRole="alert" style={styles.muted}>
          <InterfaceText>
            {'Offline · your unsaved edits are kept here. Reconnect to save.'}
          </InterfaceText>
        </Text>
      )}
      <Text style={styles.text}>
        {computerUse ? uiText('Computer use') : uiText('CLI commands & shell')}
      </Text>
      <Text style={styles.muted}>
        {computerUse
          ? uiText(
              'Set up CuaDriver on this runtime host. CuaDriver owns OS permissions; Dovo connects agents through MCP.',
            )
          : uiText(
              'Host executable names or paths, without shell quoting. Agent overrides take precedence. New terminals use these shell settings.',
            )}
      </Text>
      {!settings && !loadError && (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          <InterfaceText
            values={{ value0: computerUse ? uiText('computer-use') : uiText('command') }}
          >
            {'Loading {value0} settings…'}
          </InterfaceText>
        </Text>
      )}
      {settings && (
        <>
          {computerUse && (
            <>
              <View style={styles.row}>
                <Text style={styles.text}>
                  <InterfaceText>{'Enable agent computer use on this computer'}</InterfaceText>
                </Text>
                <Switch
                  accessibilityLabel={uiText('Enable agent computer use on this computer')}
                  value={settings.cuaEnabled}
                  disabled={busy || !connected}
                  onValueChange={(value) => toggleComputerUse(value, 'cuaEnabled')}
                />
              </View>
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'Grants writable agents access to this computer’s desktop. Read-only agents are excluded. The user and agents share the desktop and app state.'
                  }
                </InterfaceText>
              </Text>
              {snapshot?.cuaLockAwarenessSupported && status && (
                <Text style={styles.text}>
                  <InterfaceText
                    values={{ value0: status.readiness.state, value1: status.readiness.target }}
                  >
                    {'Desktop readiness · {value0} · {value1}'}
                  </InterfaceText>
                </Text>
              )}
              {switches.map(
                ([supported, field, label]) =>
                  supported && (
                    <View key={field} style={styles.row}>
                      <Text style={styles.text}>{label}</Text>
                      <Switch
                        accessibilityLabel={label}
                        value={settings[field]}
                        disabled={busy || !connected}
                        onValueChange={(value) => toggleComputerUse(value, field)}
                      />
                    </View>
                  ),
              )}
              {snapshot?.lockedUseSelfTestSupported && (
                <View style={styles.card}>
                  <LockedUseControls request={call} disabled={!connected} />
                </View>
              )}
              {snapshot?.cuaLockedUseSupported && cua?.platform === 'darwin' && locked && (
                <View style={styles.card}>
                  <Text style={styles.text}>
                    <InterfaceText values={{ value0: locked.state }}>
                      {'Locked computer access (device-signed) · {value0}'}
                    </InterfaceText>
                  </Text>
                  <Text style={styles.text}>
                    <InterfaceText
                      values={{
                        value0: locked.pluginInstalled ? 'installed' : 'missing',
                        value1: locked.brokerRunning ? 'running' : 'stopped',
                        value2: locked.grant.state,
                      }}
                    >
                      {'Plug-in {value0} · Broker {value1} · Grant {value2}'}
                    </InterfaceText>
                  </Text>
                  {locked.error && <Text style={styles.text}>{locked.error}</Text>}
                  {!signing && (
                    <Text style={styles.text}>
                      <InterfaceText>
                        {
                          'Secure Ed25519 signing unavailable. Use an enrolled device or unlock locally.'
                        }
                      </InterfaceText>
                    </Text>
                  )}
                  <Action
                    label={uiText('Enroll this device')}
                    onPress={() => lockedAction('enroll')}
                    disabled={
                      busy ||
                      !connected ||
                      !signing ||
                      status?.readiness.state !== 'ready' ||
                      locked.grant.state !== 'none'
                    }
                  />
                  {locked.enrolledDevices.map((device) => (
                    <View key={device.deviceId}>
                      <Text style={styles.text}>
                        {device.deviceName || device.deviceId} · {device.keyFingerprint}
                      </Text>
                      <Action
                        label={uiText('Unenroll')}
                        onPress={() => lockedAction('unenroll', device.deviceId)}
                        disabled={busy || !connected}
                      />
                    </View>
                  ))}
                  {cuaActions
                    .filter(
                      (a) =>
                        a.group === 'locked-use' &&
                        (snapshot.cuaLockedUseSetupSupported ||
                          a.id === 'locked-use-revoke' ||
                          a.id === 'locked-use-status'),
                    )
                    .map((a) => (
                      <Action
                        key={a.id}
                        label={a.label}
                        onPress={() => runAction(a.id)}
                        disabled={busy || !connected || cuaActionDisabled(a.id, cua)}
                      />
                    ))}
                  {snapshot.lockedUseChallenges
                    ?.filter((c) => c.runtimeId === snapshot.runtimeId)
                    .map((c) => (
                      <View key={c.challengeId} style={styles.card}>
                        <Text style={styles.text}>
                          <InterfaceText values={{ value0: c.scope, value1: c.taskId }}>
                            {'Unlock this Mac for {value0} · Task {value1}'}
                          </InterfaceText>
                        </Text>
                        <Text style={styles.text}>
                          <InterfaceText
                            values={{
                              value0: c.purpose,
                              value1: new Date(c.expiresAt).toLocaleString(),
                            }}
                          >
                            {'{value0} · Expires {value1}'}
                          </InterfaceText>
                        </Text>
                        <Action
                          label={uiText('Approve & Sign')}
                          onPress={() => lockedAction('approve', undefined, c)}
                          disabled={
                            busy || !connected || !signing || Date.parse(c.expiresAt) <= Date.now()
                          }
                        />
                        <Action
                          label={uiText('Deny')}
                          onPress={() => lockedAction('deny', undefined, c)}
                          disabled={busy || !connected}
                        />
                      </View>
                    ))}
                </View>
              )}
              {cua?.bundled && cua.embeddedHost && (
                <View style={styles.card}>
                  <Text style={styles.muted}>
                    {`Embedded host: ${cua.embeddedHost.state}${cua.embeddedHost.pid ? ` · PID ${cua.embeddedHost.pid}` : ''}${cua.embeddedHost.permissionsSupported ? ` · macOS permissions: ${cua.embeddedHost.permissionsGranted ? 'granted' : 'required'}` : ''}`}
                  </Text>
                  {cua.embeddedHost.lastError && (
                    <Text
                      selectable
                      style={cua.embeddedHost.state === 'failed' ? styles.error : styles.muted}
                    >
                      {cua.embeddedHost.lastError}
                    </Text>
                  )}
                </View>
              )}
              {cua && !cua.bundled && (
                <View style={styles.card}>
                  <Text style={styles.text}>
                    <InterfaceText>{'1. Install on this computer'}</InterfaceText>
                  </Text>
                  <Text style={styles.muted}>{cuaInstallHelp(cua.platform).prerequisites}</Text>
                  <Text style={styles.muted}>
                    <InterfaceText>
                      {
                        'Run the official installer on the runtime host, then refresh status. It downloads and installs CuaDriver; no Cua account is required.'
                      }
                    </InterfaceText>
                  </Text>
                  <Text selectable style={styles.muted}>
                    {cuaInstallHelp(cua.platform).commands}
                  </Text>
                  {cua.platform === 'linux' && (
                    <Text style={styles.muted}>
                      <InterfaceText>
                        {
                          'Minimal Linux systems need libxi6 and at-spi2-core. GNOME needs Cua’s bundled WinRects helper; see the installation guide.'
                        }
                      </InterfaceText>
                    </Text>
                  )}
                </View>
              )}
            </>
          )}
          {commandFields
            .filter((field) => (computerUse ? field.id === 'cua' : field.id !== 'cua'))
            .map((field) => (
              <Field
                key={field.id}
                label={field.label}
                value={settings[field.id]}
                editable={!busy && connected}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={field.id === 'shell' ? defaultShell : field.placeholder}
                onChangeText={(value) => {
                  if (field.id === 'cua') {
                    cuaGeneration.current++
                    setCua(null)
                    setOutput('')
                  }
                  setSettings({
                    ...settings,
                    [field.id]: value,
                  })
                  setSaved(false)
                }}
              />
            ))}
          {!computerUse && (
            <Field
              label={uiText('Shell arguments (one per line)')}
              multiline
              editable={!busy && connected}
              value={settings.shellArgs.join('\n')}
              onChangeText={(value) => {
                setSettings({
                  ...settings,
                  shellArgs: value.split('\n'),
                })
                setSaved(false)
              }}
            />
          )}
          {!computerUse && (
            <Text style={styles.muted}>
              <InterfaceText values={{ value0: defaultShell }}>
                {'Automatic shell: {value0}. Default: -l (login shell).'}
              </InterfaceText>
            </Text>
          )}
          {computerUse && (
            <>
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'Leave Cua Driver empty to detect it on this computer’s PATH or in its standard installation folder. Changes apply to new agent turns.'
                  }
                </InterfaceText>
              </Text>
              <Action
                label={uiText('Install and set up Cua Driver')}
                disabled={busy || !connected}
                onPress={() =>
                  act(() => Linking.openURL('https://cua.ai/docs/cua-driver/quickstart'))
                }
              />
              <Action
                label={uiText('Detect / check Cua Driver')}
                disabled={busy || !connected}
                onPress={() =>
                  act(() =>
                    mobileWorkflow(function* () {
                      const generation = ++cuaGeneration.current
                      setCua(null)
                      const result = yield* readEffect(
                        '/api/commands/cua/check',
                        { path: settings.cua },
                        cuaCheckResponse,
                      )
                      if (generation === cuaGeneration.current) setCua(result)
                    }),
                  )
                }
              />
              {cua?.available &&
                (
                  [
                    'setup',
                    ...(cuaPerceptionSupported ? (['extensions'] as const) : []),
                    'skills',
                  ] as const
                ).map((group) => (
                  <View key={group} style={styles.card}>
                    <Text style={styles.text}>
                      {group === 'setup'
                        ? uiText('2. Permissions & desktop access')
                        : group === 'extensions'
                          ? uiText('Extensions · Cua Perception (optional visual grounding)')
                          : uiText('3. Agent MCP, skills & hooks')}
                    </Text>
                    <Text style={styles.muted}>
                      {group === 'setup'
                        ? uiText(
                            'Grant macOS Accessibility and Screen Recording to CuaDriver and accept its relaunch. Enabling computer use starts the local daemon automatically. Daemon controls affect active computer-use sessions.',
                          )
                        : group === 'extensions'
                          ? uiText(
                              'Opt-in local visual grounding (OmniParser + PP-OCR, ~405 MB) downloaded from official signed Cua GitHub releases and verified with Ed25519 and SHA-256. Licenses: AGPL-3.0-only (OmniParser) and Apache-2.0 (PP-OCR). Reversible at any time.',
                            )
                          : uiText(
                              'Save the computer-use switch for automatic dovo_cua MCP on new writable turns. No manual MCP registration is needed. Install the optional official skill pack; installation links detected agents on this computer.',
                            )}
                    </Text>
                    {cuaActions
                      .filter(
                        (action) =>
                          action.group === group &&
                          (action.id !== 'permissions' || cua.platform === 'darwin') &&
                          ((action.id !== 'autostart-enable' &&
                            action.id !== 'autostart-disable') ||
                            cua.platform === 'win32') &&
                          (action.id !== 'update' ||
                            (cua.updateInfo?.update_available === true && !cua.bundled)),
                      )
                      .map((action) => (
                        <Action
                          key={action.id}
                          label={action.label}
                          disabled={busy || !connected || cuaActionDisabled(action.id, cua)}
                          onPress={() => {
                            if (action.id === 'extension-install-perception') {
                              Alert.alert(
                                uiText('Install Cua Perception (~405 MB)?'),
                                uiText(
                                  'Downloads the signed official Cua Perception v0.2.1 archive from github.com/trycua/cua, verifies its Ed25519 signature and SHA-256, and installs it locally. Includes OmniParser (AGPL-3.0-only) and PP-OCR (Apache-2.0). You can remove it at any time.',
                                ),
                                [
                                  { text: uiText('Cancel'), style: 'cancel' },
                                  {
                                    text: uiText('Download and install'),
                                    onPress: () => runAction(action.id),
                                  },
                                ],
                              )
                            } else runAction(action.id)
                          }}
                        />
                      ))}
                    {group === 'skills' && cua.skills && (
                      <Text selectable style={styles.muted}>
                        {cua.skills}
                      </Text>
                    )}
                  </View>
                ))}
              {!!output && (
                <Text selectable style={styles.muted}>
                  {output}
                </Text>
              )}
              {cua && (
                <View>
                  <Text style={styles.muted}>
                    {cua.available ? uiText('Cua Driver found') : uiText('Cua Driver unavailable')}
                    {cua.version ? ` · ${cua.version}` : ''}
                    {cua.channel ? ` · ${cua.channel.selected_channel}` : ''}
                  </Text>
                  {cua.path && <Text style={styles.muted}>{cua.path}</Text>}
                  <Text style={styles.muted}>{cua.detail}</Text>
                  {cua.updateInfo?.update_available && cua.updateInfo.latest_version && (
                    <Text style={styles.text}>
                      <InterfaceText
                        values={{
                          value0: cua.updateInfo.current_version,
                          value1: cua.updateInfo.latest_version,
                        }}
                      >
                        {'Update available: {value0} → {value1}'}
                      </InterfaceText>
                    </Text>
                  )}
                  {cua.healthReport && (
                    <View>
                      <Text style={styles.text}>
                        <InterfaceText values={{ value0: cua.healthReport.overall }}>
                          {'Health report: {value0}'}
                        </InterfaceText>
                      </Text>
                      {cua.healthReport.checks.map((item) => (
                        <Text key={item.name} style={styles.muted}>
                          {`${item.status === 'pass' ? '✓' : item.status === 'fail' ? '✕' : '–'} ${item.name}: ${item.message}${item.hint && item.status === 'fail' ? ` (${item.hint})` : ''}`}
                        </Text>
                      ))}
                    </View>
                  )}
                  {cua.extensions && cua.extensions.length > 0 && (
                    <Text style={styles.muted}>
                      <InterfaceText
                        values={{
                          value0: cua.extensions
                            .map(
                              (ext) =>
                                `${ext.display_name} (${ext.installed ? (ext.active_version ?? 'installed') : 'not installed'})`,
                            )
                            .join(', '),
                        }}
                      >
                        {'Extensions: {value0}'}
                      </InterfaceText>
                    </Text>
                  )}
                  {cua.daemon && (
                    <Text style={styles.muted}>
                      <InterfaceText values={{ value0: cua.daemon }}>
                        {'Daemon: {value0}'}
                      </InterfaceText>
                    </Text>
                  )}
                  {cua.permissions && (
                    <Text style={styles.muted}>
                      <InterfaceText values={{ value0: cua.permissions }}>
                        {'Permissions: {value0}'}
                      </InterfaceText>
                    </Text>
                  )}
                  <Text style={styles.muted}>
                    {cua.platform === 'darwin'
                      ? uiText(
                          'Grant Accessibility and Screen Recording to CuaDriver on this Mac, then restart its daemon.',
                        )
                      : cua.platform === 'win32'
                        ? uiText('Run Cua Driver in an interactive Windows desktop session.')
                        : uiText(
                            'Cua Driver needs a Linux desktop session. A WSL runtime checks Linux tools, not the Windows desktop.',
                          )}
                  </Text>
                </View>
              )}
            </>
          )}
          <SettingsSaveBar
            changes={settingsChanges(baseline ?? {}, formSettings ?? {})}
            saveError={error}
            readLatestChanges={async () =>
              settingsChanges(
                baseline ?? {},
                await runClientEffect(
                  readEffect('/api/commands/read', {}, commandSettingsResponse),
                ).then((value) => value.settings),
              )
            }
            dirty={dirty}
            saving={busy}
            disabled={!connected || !baseline}
            saved={saved}
            changeCount={settingsChangeCount(baseline ?? {}, formSettings ?? {})}
            onDiscard={() => {
              setSettings(baseline)
              setSaved(false)
            }}
            onSave={() =>
              act(() =>
                mobileWorkflow(function* () {
                  const result = yield* callEffect(
                    '/api/commands/save',
                    {
                      before: baseline,
                      after: computerUse
                        ? { ...baseline, cua: settings.cua }
                        : { ...settings, shellArgs: settings.shellArgs.filter(Boolean) },
                    },
                    commandSettingsResponse,
                  )
                  setSettings(result.settings)
                  setBaseline(result.settings)
                  setSaved(true)
                  if (computerUse) {
                    const generation = ++cuaGeneration.current
                    const refreshed = yield* readEffect(
                      '/api/commands/cua/check',
                      { path: result.settings.cua },
                      cuaCheckResponse,
                    ).pipe(Effect.catch(() => Effect.succeed(null)))
                    if (refreshed && generation === cuaGeneration.current) setCua(refreshed)
                  }
                }),
              )
            }
          />
          {saved && (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {computerUse
                ? uiText('Computer-use settings saved. Applies to new turns.')
                : uiText('Command settings saved.')}
            </Text>
          )}
        </>
      )}
      {!!(error || loadError) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error || loadError}
        </Text>
      )}
      {!!(loadError || error) && (
        <Action
          wide
          secondary
          label={uiText('Retry command settings')}
          disabled={busy || !connected}
          onPress={() => {
            const reload = () => {
              setBaseline(settings)
              setRetry(retry + 1)
            }
            if (!dirty) reload()
            else
              Alert.alert(
                uiText('Discard unsaved edits?'),
                uiText('Load the latest saved settings and discard your edits?'),
                [
                  { text: uiText('Keep editing'), style: 'cancel' },
                  { text: uiText('Discard and reload'), style: 'destructive', onPress: reload },
                ],
              )
          }}
        />
      )}
    </View>
  )
}
