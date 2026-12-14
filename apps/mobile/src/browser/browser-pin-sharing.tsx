import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { PinControls } from '@dovo/studio-core/browser-pin-sync'
import { useState } from 'react'
import { View } from 'react-native'
import { Action } from '../ui/controls/action'
import { Field } from '../ui/controls/field'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

export function BrowserPinSharing({ pins, computer }: { pins: PinControls; computer: string }) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const [expanded, setExpanded] = useState(false)
  const [pass, setPass] = useState('')
  if (!pins.visible) return null
  if (!expanded)
    return (
      <Action
        secondary
        label={pins.active ? uiText('Share pinned tabs · On') : uiText('Share pinned tabs')}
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
          {pins.canSync && (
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
