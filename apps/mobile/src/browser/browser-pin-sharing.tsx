import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { PinControls } from '@dovo/studio-core/browser-pin-sync'
import { useState } from 'react'
import { View } from 'react-native'
import { Action } from '../ui/controls/action'
import { Field } from '../ui/controls/field'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

export function BrowserPinSharing({
  pins,
  computer,
  supportsAuto = false,
  fetchKey,
}: {
  pins: PinControls
  computer: string
  supportsAuto?: boolean
  fetchKey?: () => Promise<string>
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const [expanded, setExpanded] = useState(false)
  const [pass, setPass] = useState('')
  const [manual, setManual] = useState(false)
  const [autoBusy, setAutoBusy] = useState(false)
  const [autoError, setAutoError] = useState('')
  if (!pins.visible) return null
  if (!expanded)
    return (
      <Action
        secondary
        label={
          pins.active || pins.autoActive
            ? uiText('Share pinned tabs · On')
            : uiText('Share pinned tabs')
        }
        onPress={() => setExpanded(true)}
      />
    )
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.muted}>
        {uiText(
          'Share full home URLs, including query strings, and unpins between selected profiles. Pages stay open and sign-ins stay separate.',
        )}
      </Text>
      {pins.autoSupported && !pins.active && (
        <View style={{ gap: 8 }}>
          <Text style={styles.text}>
            {pins.autoEnabled
              ? `${uiText('Automatic')} · ${pins.autoCount}`
              : uiText('Share pinned tabs')}
          </Text>
          <Action
            secondary={pins.autoEnabled}
            label={pins.autoEnabled ? uiText('Turn off') : uiText('Automatic')}
            onPress={() => pins.setAutoEnabled(!pins.autoEnabled)}
          />
        </View>
      )}
      {!pins.active ? (
        <>
          <Text style={styles.text}>
            {uiText('Start with {profile}. Open a tab in each other profile you want to add.', {
              profile: pins.label,
            })}
          </Text>
          <Action
            secondary
            label={uiText('Share between profiles here')}
            disabled={pins.busy}
            onPress={() => {
              setPass('')
              pins.start()
            }}
          />
          {pins.canSync && supportsAuto && fetchKey && !manual && (
            <>
              <Action
                label={autoBusy ? uiText('Connecting…') : uiText('Sync pinned tabs')}
                disabled={pins.busy || autoBusy}
                onPress={() => {
                  setAutoBusy(true)
                  setAutoError('')
                  void fetchKey()
                    .then((key) => pins.start('dovo-auto-pins:' + key))
                    .catch((error: unknown) =>
                      setAutoError(error instanceof Error ? error.message : String(error)),
                    )
                    .finally(() => setAutoBusy(false))
                }}
              />
              <Action secondary label={uiText('Manual')} onPress={() => setManual(true)} />
              {!!autoError && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {autoError}
                </Text>
              )}
            </>
          )}
          {pins.canSync && (!supportsAuto || !fetchKey || manual) && (
            <>
              <Text style={styles.muted}>
                {uiText(
                  'For encrypted sync through {computer}, enter the same separate passphrase on each device. Use at least 12 characters.',
                  { computer },
                )}
              </Text>
              <Field
                label={uiText('Pinned tabs passphrase')}
                secureTextEntry
                autoCorrect={false}
                autoComplete="off"
                maxLength={512}
                value={pass}
                onChangeText={setPass}
                editable={!pins.busy}
              />
              <Action
                label={uiText('Sync pinned tabs')}
                disabled={pins.busy || pass.trim().length < 12}
                onPress={() => {
                  pins.start(pass)
                  setPass('')
                }}
              />
              {supportsAuto && fetchKey && (
                <Action secondary label={uiText('Automatic')} onPress={() => setManual(false)} />
              )}
            </>
          )}
        </>
      ) : (
        <>
          <Text style={styles.text}>
            {pins.encrypted
              ? uiText('Encrypted sync through {computer} every 15 seconds.', { computer })
              : uiText('Sharing on this device only.')}{' '}
            {uiText('Leaving Browser or putting the app in the background stops sharing.')}
          </Text>
          {pins.profiles.map(({ id, name, joined }) => (
            <Action
              key={id}
              secondary
              label={(joined ? uiText('Leave') : uiText('Add')) + ' · ' + name}
              disabled={pins.busy}
              onPress={() => pins.toggle(id)}
            />
          ))}
          <Action
            secondary
            label={uiText('Update pins now')}
            disabled={pins.busy || (pins.encrypted && !pins.canSync)}
            onPress={pins.sync}
          />
          <Action secondary label={uiText('Stop sharing pins')} onPress={pins.stop} />
          {pins.canRemove && (
            <Action
              secondary
              destructive
              label={uiText('Remove shared pins')}
              disabled={pins.busy}
              onPress={pins.remove}
            />
          )}
        </>
      )}
      <Text style={styles.muted}>
        {pins.busy
          ? uiText('Checking pins…')
          : pins.encrypted && !pins.canSync
            ? uiText('Offline. Pins will sync when reconnected.')
            : pins.status}
      </Text>
      <Action
        secondary
        label={uiText('Hide pin settings')}
        onPress={() => {
          setExpanded(false)
          setPass('')
        }}
      />
    </View>
  )
}
