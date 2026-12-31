import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { mobileWorkflow } from '../../runtime/state/native-effect'
import { useApplicationState } from '../../runtime/state/application-state'
import { useEffect } from 'react'
import { Alert, View } from 'react-native'
import { deviceDeepLink, previewResultSchema, previewUrl, type PreviewDevice } from '@dovo/protocol'
import { useRuntime } from '../../runtime/connection/provider'
import { Sheet } from '../../ui/layout/sheet'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { useAction } from '../../ui/controls/use-action'
import { deviceHostMessage } from '../../screens/device-host-form'

type Section = 'apps' | 'controls' | 'logs'

export function PhysicalControls({
  taskId,
  device,
  onClose,
}: {
  taskId: string
  device: PreviewDevice
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { styles, colors, typography } = useTheme()
  const { profile, profiles, snapshot, connected, callEffect } = useRuntime()
  const { act, busy, error } = useAction()
  const controlsV2 = snapshot?.deviceHubControlsV2Supported === true

  const [section, setSection] = useApplicationState<Section>('apps')
  const [apps, setApps] = useApplicationState<Array<{ name: string; bundleId: string }>>([])
  const [selected, setSelected] = useApplicationState('')
  const [url, setUrl] = useApplicationState('')
  const [clipboardText, setClipboardText] = useApplicationState('')
  const [latitude, setLatitude] = useApplicationState('37.7749')
  const [longitude, setLongitude] = useApplicationState('-122.4194')
  const [readinessState, setReadinessState] = useApplicationState(device.readinessState ?? '')
  const [logFilter, setLogFilter] = useApplicationState('')
  const [logLevel, setLogLevel] = useApplicationState<'debug' | 'info' | 'warn' | 'error'>('info')
  const [logs, setLogs] = useApplicationState<string[]>([])
  const [logNotice, setLogNotice] = useApplicationState('')
  const [message, setMessage] = useApplicationState('')
  const [retry, setRetry] = useApplicationState(0)

  const disabled = busy || !connected
  const isPhysicalIos = device.kind === 'physical' && device.platform === 'ios'
  const isIosSimulator = device.kind !== 'physical' && device.platform === 'ios'
  const isAndroid = device.platform === 'android'
  const supportsOrientation = isAndroid || isPhysicalIos
  const supportsClipboardAndStatusBar = isAndroid || isIosSimulator
  const supportsLocation = device.kind !== 'physical'

  useEffect(() => {
    let live = true
    if (!connected) return
    act(() =>
      mobileWorkflow(function* () {
        const result = yield* callEffect(
          '/api/previews/action',
          {
            taskId,
            id: device.id,
            hostId: device.hostId,
            action: 'apps',
          },
          previewResultSchema,
        )
        if (live) {
          setApps(result.apps ?? [])
          setSelected(result.apps?.[0]?.bundleId ?? '')
        }
      }),
    )
    return () => {
      live = false
    }
  }, [device.id, taskId, connected, retry])

  const loadLogs = () => {
    if (!connected || !controlsV2) return
    act(() =>
      mobileWorkflow(function* () {
        const result = yield* callEffect(
          '/api/previews/action',
          {
            taskId,
            id: device.id,
            hostId: device.hostId,
            action: 'logs',
            level: logLevel,
            lines: 150,
            ...(logFilter.trim() ? { filter: logFilter.trim() } : {}),
          },
          previewResultSchema,
        )
        setLogs(result.logs ?? [])
        setLogNotice(result.message ?? '')
      }),
    )
  }

  useEffect(() => {
    if (section === 'logs' && connected && controlsV2) loadLogs()
  }, [section, logLevel, connected, controlsV2])

  const command = (action: string, extra: Record<string, unknown> = {}, success?: string) =>
    act(() =>
      mobileWorkflow(function* () {
        setMessage('')
        const result = yield* callEffect(
          '/api/previews/action',
          {
            taskId,
            id: device.id,
            hostId: device.hostId,
            action,
            ...extra,
          },
          previewResultSchema,
        )
        if (result.readiness) setReadinessState(result.readiness.state)
        if (result.clipboard !== undefined) setClipboardText(result.clipboard)
        setMessage(result.message ?? success ?? 'Applied on ' + device.name)
      }),
    )

  return (
    <Sheet
      title={uiText('Device controls · {value0}', { value0: device.hostName ?? 'Local runtime' })}
      busy={busy}
      onClose={onClose}
    >
      <View style={{ padding: 16, gap: 14 }}>
        <Text style={styles.muted}>
          {device.name}
          {device.osVersion ? ` · ${device.osVersion}` : ''}
          {device.batteryLevel !== undefined ? ` · ${device.batteryLevel}%` : ''}
        </Text>
        {!connected && (
          <Text style={styles.muted}>
            <InterfaceText>
              {'The current runtime is offline. Reconnect to control this device.'}
            </InterfaceText>
          </Text>
        )}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['apps', 'controls', 'logs'] as const).map((item) => (
            <Action
              key={item}
              secondary={section !== item}
              label={
                item === 'apps'
                  ? uiText('Apps')
                  : item === 'controls'
                    ? uiText('Controls')
                    : uiText('Logs')
              }
              onPress={() => setSection(item)}
            />
          ))}
        </View>

        {section === 'apps' && (
          <View style={{ gap: 12 }}>
            <Choice
              label={uiText('Installed app')}
              value={selected}
              items={apps.map((app) => ({ id: app.bundleId, name: app.name }))}
              onChange={setSelected}
              disabled={disabled}
            />
            <Action
              secondary
              label={uiText('Refresh installed apps')}
              disabled={disabled}
              onPress={() => setRetry((value) => value + 1)}
            />
            {!apps.length && !busy && (
              <Text style={styles.muted}>
                <InterfaceText>{'No installed apps found.'}</InterfaceText>
              </Text>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Action
                label={uiText('Launch')}
                disabled={disabled || !selected}
                onPress={() => command('launch', { bundleId: selected })}
              />
              <Action
                label={uiText('Relaunch')}
                secondary
                disabled={disabled || !selected}
                onPress={() => command('relaunch', { bundleId: selected })}
              />
              <Action
                label={uiText('Stop')}
                secondary
                disabled={disabled || !selected}
                onPress={() => command('stop', { bundleId: selected }, 'App stopped')}
              />
              <Action
                label={uiText('Uninstall')}
                secondary
                destructive
                disabled={disabled || !selected}
                onPress={() =>
                  Alert.alert(
                    uiText('Uninstall app?'),
                    uiText('Removes {value0} from {value1}.', {
                      value0: selected,
                      value1: device.name,
                    }),
                    [
                      { text: uiText('Cancel'), style: 'cancel' },
                      {
                        text: uiText('Uninstall'),
                        style: 'destructive',
                        onPress: () => {
                          command('uninstall', { bundleId: selected }, 'App uninstalled')
                          setRetry((value) => value + 1)
                        },
                      },
                    ],
                  )
                }
              />
            </View>
            <Field
              label={uiText('Open URL or deep link')}
              value={url}
              onChangeText={setUrl}
              editable={!disabled}
              placeholder={uiText('https://… or myapp://path')}
              autoCapitalize="none"
              keyboardType="url"
            />
            <Action
              label={uiText('Open URL / Deep link')}
              secondary
              disabled={disabled || !url.trim()}
              onPress={() => {
                const trimmed = url.trim()
                if (/^https?:\/\//i.test(trimmed) || !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
                  command('open', {
                    url: previewUrl(
                      trimmed,
                      device.hostId ? undefined : profile?.connection.address,
                    ),
                  })
                } else {
                  command('deep-link', {
                    url: deviceDeepLink(trimmed),
                    ...(isPhysicalIos && selected ? { bundleId: selected } : {}),
                  })
                }
              }}
            />
          </View>
        )}

        {section === 'controls' && (
          <View style={{ gap: 12 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text style={styles.muted}>
                {uiText('Readiness')}: {(readinessState || 'unknown').replace(/_/g, ' ')}
              </Text>
              <Action
                secondary
                label={uiText('Check readiness')}
                disabled={disabled}
                onPress={() => command('readiness', {}, 'Readiness checked')}
              />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Action
                label={uiText('Light')}
                secondary
                disabled={disabled}
                onPress={() => command('light')}
              />
              <Action
                label={uiText('Dark')}
                secondary
                disabled={disabled}
                onPress={() => command('dark')}
              />
              {supportsOrientation && (
                <>
                  <Action
                    label={uiText('Portrait')}
                    secondary
                    disabled={disabled}
                    onPress={() => command('portrait')}
                  />
                  <Action
                    label={uiText('Landscape')}
                    secondary
                    disabled={disabled}
                    onPress={() => command('landscape')}
                  />
                </>
              )}
              {controlsV2 && isAndroid && (
                <>
                  <Action
                    label={uiText('Home')}
                    secondary
                    disabled={disabled}
                    onPress={() => command('home')}
                  />
                  <Action
                    label={uiText('Back')}
                    secondary
                    disabled={disabled}
                    onPress={() => command('back')}
                  />
                  <Action
                    label={uiText('Wake')}
                    secondary
                    disabled={disabled}
                    onPress={() => command('wake')}
                  />
                </>
              )}
              {controlsV2 && (isAndroid || isIosSimulator) && (
                <Action
                  label={uiText('Shake / Dev menu')}
                  secondary
                  disabled={disabled}
                  onPress={() => command('shake', {}, 'Triggered dev menu / shake')}
                />
              )}
              {controlsV2 && supportsClipboardAndStatusBar && (
                <>
                  <Action
                    label={uiText('Clean status bar')}
                    secondary
                    disabled={disabled}
                    onPress={() =>
                      command('status_bar', { clean: true }, 'Applied clean status bar')
                    }
                  />
                  <Action
                    label={uiText('Reset status bar')}
                    secondary
                    disabled={disabled}
                    onPress={() => command('status_bar', { clean: false }, 'Restored status bar')}
                  />
                </>
              )}
            </View>
            {controlsV2 && supportsClipboardAndStatusBar && (
              <View style={{ gap: 8 }}>
                <Field
                  label={uiText('Device clipboard')}
                  value={clipboardText}
                  onChangeText={setClipboardText}
                  editable={!disabled}
                  placeholder={uiText('Text to push to or read from device')}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Action
                    secondary
                    label={uiText('Push to device')}
                    disabled={disabled || !clipboardText}
                    onPress={() =>
                      command('clipboard_set', { text: clipboardText }, 'Copied to device')
                    }
                  />
                  <Action
                    secondary
                    label={uiText('Read from device')}
                    disabled={disabled}
                    onPress={() => command('clipboard_get', {}, 'Read device clipboard')}
                  />
                </View>
              </View>
            )}
            {controlsV2 && supportsLocation && (
              <View style={{ gap: 8 }}>
                <Field
                  label={uiText('Latitude')}
                  value={latitude}
                  onChangeText={setLatitude}
                  editable={!disabled}
                  keyboardType="numbers-and-punctuation"
                />
                <Field
                  label={uiText('Longitude')}
                  value={longitude}
                  onChangeText={setLongitude}
                  editable={!disabled}
                  keyboardType="numbers-and-punctuation"
                />
                <Action
                  secondary
                  label={uiText('Set GPS location')}
                  disabled={
                    disabled ||
                    !Number.isFinite(Number(latitude)) ||
                    !Number.isFinite(Number(longitude))
                  }
                  onPress={() =>
                    command(
                      'location_set',
                      { latitude: Number(latitude), longitude: Number(longitude) },
                      'Location updated',
                    )
                  }
                />
              </View>
            )}
            {controlsV2 && isIosSimulator && (
              <Action
                secondary
                destructive
                label={uiText('Erase simulator')}
                disabled={disabled}
                onPress={() =>
                  Alert.alert(
                    uiText('Erase simulator?'),
                    uiText('Shuts down this simulator and erases all installed apps and data.'),
                    [
                      { text: uiText('Cancel'), style: 'cancel' },
                      {
                        text: uiText('Erase'),
                        style: 'destructive',
                        onPress: () => command('erase'),
                      },
                    ],
                  )
                }
              />
            )}
          </View>
        )}

        {section === 'logs' && (
          <View style={{ gap: 10 }}>
            {!controlsV2 ? (
              <Text style={styles.muted}>
                <InterfaceText>
                  {'Update the Dovo runtime on this computer to inspect live device logs.'}
                </InterfaceText>
              </Text>
            ) : (
              <>
                <Field
                  label={uiText('Filter logs')}
                  value={logFilter}
                  onChangeText={setLogFilter}
                  editable={!disabled}
                  autoCapitalize="none"
                  placeholder={uiText('Substring filter')}
                />
                <Choice
                  label={uiText('Minimum level')}
                  value={logLevel}
                  disabled={disabled}
                  items={[
                    { id: 'debug', name: 'Debug' },
                    { id: 'info', name: 'Info' },
                    { id: 'warn', name: 'Warn' },
                    { id: 'error', name: 'Error' },
                  ]}
                  onChange={(value) => setLogLevel(value as 'debug' | 'info' | 'warn' | 'error')}
                />
                <Action
                  secondary
                  label={uiText('Refresh logs')}
                  disabled={disabled}
                  onPress={loadLogs}
                />
                {!!logNotice && <Text style={styles.muted}>{logNotice}</Text>}
                <View
                  style={{
                    borderRadius: 12,
                    padding: 10,
                    backgroundColor: colors.surface,
                  }}
                >
                  <Text
                    selectable
                    style={{
                      fontFamily: typography?.monospaceFontFamily,
                      fontSize: 12,
                      color: colors.text,
                    }}
                  >
                    {logs.length ? logs.join('\n') : uiText('No matching log lines yet.')}
                  </Text>
                </View>
              </>
            )}
          </View>
        )}

        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {deviceHostMessage(error, profiles)}
          </Text>
        )}
        {!!message && <Text style={styles.muted}>{message}</Text>}
      </View>
    </Sheet>
  )
}
