import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { createRuntimeClient, mutableArray, mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'
import { useState } from 'react'
import { Alert, View } from 'react-native'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Field } from '../ui/controls/field'
import { useTheme } from '../ui/theme'
import { addUbuntuPackages, maxUbuntuPackages, samePackages } from './ubuntu-packages'

const appsResult = mutableStruct({
  ok: Schema.Boolean,
  selectedApps: mutableArray(Schema.String),
})
/** The Bot computer builds an image with the chosen apps before it answers. */
const buildTimeoutMs = 25 * 60_000

/** Ubuntu apps chosen in the App Center of a Bot computer. Reading them starts a small
 * container, so the list loads when it is opened. */
export function BotUbuntuApps({
  botId,
  appCenter,
  disabled,
}: {
  botId: string
  /** The App Center preset is on for this Bot. */
  appCenter: boolean
  disabled: boolean
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { connected, connection } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    connected: runtime.connected,
    connection: runtime.connection,
  }))
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState<readonly string[]>()
  const [draft, setDraft] = useState<readonly string[]>()
  const [entry, setEntry] = useState('')
  const [busy, setBusy] = useState<'list' | 'save'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const selected = draft ?? saved ?? []
  const changed = !!saved && !samePackages(saved, selected)
  const blocked = disabled || !connected || !!busy

  const request = (action: 'list' | 'apply' | 'clear', packages?: readonly string[]) => {
    if (!connection) throw new Error(uiText('Reconnect to this computer first.'))
    return createRuntimeClient(connection).request(
      '/api/bots/desktop/apps',
      { botId, action, ...(packages ? { packages } : {}) },
      appsResult,
      { timeoutMs: buildTimeoutMs },
    )
  }
  const run = async (kind: 'list' | 'save', work: () => Promise<void>) => {
    setBusy(kind)
    setError('')
    setNotice('')
    try {
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      // The change can be saved even when the answer never arrives, so read it again first.
      if (kind === 'save') setSaved(undefined)
    } finally {
      setBusy(undefined)
    }
  }
  const load = () => run('list', async () => setSaved((await request('list')).selectedApps))
  const save = () =>
    run('save', async () => {
      const result = selected.length ? await request('apply', selected) : await request('clear')
      setSaved(result.selectedApps)
      setDraft(undefined)
      setNotice(uiText('Ubuntu apps saved.'))
    })
  const confirm = () =>
    Alert.alert(
      selected.length ? uiText('Apply Ubuntu app changes?') : uiText('Clear all Ubuntu apps?'),
      uiText(
        'The viewer disconnects, the desktop image builds with these apps and the Bot computer restarts. No Bot turn runs. Save open work first.',
      ),
      [
        { text: uiText('Cancel'), style: 'cancel' },
        {
          text: selected.length ? uiText('Apply and restart') : uiText('Clear and restart'),
          style: selected.length ? 'default' : 'destructive',
          onPress: () => void save(),
        },
      ],
    )
  const add = () => {
    const next = addUbuntuPackages(selected, entry)
    if (next.ok) {
      setDraft(next.packages)
      setEntry('')
      setError('')
      return
    }
    setError(
      next.reason === 'invalid'
        ? uiText('{value0} is not an Ubuntu package name.', { value0: next.name })
        : next.reason === 'full'
          ? uiText('Choose at most {value0} Ubuntu apps.', { value0: maxUbuntuPackages })
          : uiText('Enter an Ubuntu package name.'),
    )
  }
  const title = saved
    ? uiText('Selected Ubuntu apps ({value0} / {value1})', {
        value0: selected.length,
        value1: maxUbuntuPackages,
      })
    : uiText('Selected Ubuntu apps')
  return (
    <View style={{ gap: 8 }}>
      <Action
        secondary
        label={title}
        onPress={() => {
          setOpen(!open)
          if (!open && !saved && appCenter && !blocked) void load()
        }}
      />
      {open && !appCenter && (
        <Text style={styles.muted}>
          {uiText('Turn on App Center under App presets to choose Ubuntu apps.')}
        </Text>
      )}
      {open && appCenter && (
        <>
          <Text style={styles.muted}>
            {busy === 'list'
              ? uiText('Reading apps…')
              : uiText('Apps chosen here or in App Center on the Bot computer.')}
          </Text>
          {!saved && !busy && (
            <Action
              secondary
              label={uiText('Read selected apps')}
              disabled={blocked}
              onPress={() => void load()}
            />
          )}
          {!!saved && (
            <>
              {!selected.length && <Text style={styles.muted}>{uiText('No apps selected.')}</Text>}
              {selected.map((name) => (
                <View key={name} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text numberOfLines={1} style={{ flex: 1 }}>
                    {name}
                  </Text>
                  <Action
                    secondary
                    icon="close"
                    label={uiText('Remove {value0}', { value0: name })}
                    disabled={blocked}
                    onPress={() => setDraft(selected.filter((item) => item !== name))}
                  />
                </View>
              ))}
              <Field
                label={uiText('Ubuntu package name')}
                value={entry}
                onChangeText={setEntry}
                placeholder={uiText('Package name, such as gimp')}
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={add}
              />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Action
                  secondary
                  label={uiText('Add')}
                  disabled={!entry.trim() || !!busy}
                  onPress={add}
                />
                {!!selected.length && (
                  <Action
                    secondary
                    label={uiText('Remove all')}
                    disabled={blocked}
                    onPress={() => setDraft([])}
                  />
                )}
                {changed && (
                  <Action
                    secondary
                    label={uiText('Undo changes')}
                    disabled={!!busy}
                    onPress={() => setDraft(undefined)}
                  />
                )}
              </View>
              <Action
                label={busy === 'save' ? uiText('Applying…') : uiText('Apply Ubuntu app changes')}
                disabled={blocked || (!changed && !selected.length)}
                onPress={confirm}
              />
            </>
          )}
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    </View>
  )
}
