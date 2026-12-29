import { mutableArray, mutableStruct, responses } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Schema } from 'effect'
import { useCallback, useEffect, useState } from 'react'
import { Alert, View } from 'react-native'
import { SettingsAction as Action } from '../../screens/settings-controls'
import { SettingsGroup, SettingsNote, settingsInset } from '../../screens/settings-group'
import { useSettingsTheme } from '../../screens/settings-theme'
import { Text } from '../../ui/content/text'
import { useForegroundInterval } from '../state/app-active'
import { pairingTimeLeft, sortClients } from './connected-clients-state'
import { useRuntime } from './provider'

const linksSchema = mutableStruct({
  links: mutableArray(
    mutableStruct({
      id: Schema.String,
      taskId: Schema.String,
      expiresAt: Schema.String,
      title: Schema.String,
    }),
  ),
})
type SharedLink = (typeof linksSchema.Type)['links'][number]
const revokeSchema = mutableStruct({ ok: Schema.Boolean, revoked: Schema.Boolean })
type PairCode = typeof responses.pairCode.Type

/** Who can reach this computer: paired devices, pairing codes and shared thread links. */
export function ConnectedClients() {
  const { snapshot, profile } = useRuntime()
  if (!profile || !snapshot) return null
  return (
    <>
      <PairedDevices />
      {snapshot.sharedLinksManagerSupported && <SharedLinks key={profile.id} />}
    </>
  )
}

function PairedDevices() {
  const uiText = useInterfaceText()
  const { styles } = useSettingsTheme()
  const { snapshot, profile, connected, call, refreshRuntime } = useRuntime()
  const [code, setCode] = useState<PairCode>()
  const { busy, error, run } = useRequest()
  const owner = !!snapshot?.owner
  const disabled = !connected || busy
  const change = (path: string, input: unknown) =>
    run(async () => {
      await call(path, input, responses.ok)
      if (profile) await refreshRuntime(profile)
    })
  return (
    <SettingsGroup title={uiText('Paired devices')}>
      {owner && (
        <View style={{ padding: settingsInset, gap: 8 }}>
          {code && <PairingCode code={code} onExpire={() => setCode(undefined)} />}
          <Action
            secondary
            label={code ? uiText('Generate new pairing code') : uiText('Generate pairing code')}
            disabled={disabled}
            onPress={() =>
              void run(async () => setCode(await call('/api/pair/code', {}, responses.pairCode)))
            }
          />
        </View>
      )}
      {owner &&
        snapshot.pendingDevices.map(({ id, name }) => (
          <View key={id} style={{ padding: settingsInset, gap: 8 }}>
            <Text style={styles.text}>
              {uiText(
                '{value0} requests full access to files, agents, and terminal commands on this computer',
                { value0: name },
              )}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Action
                label={uiText('Approve')}
                disabled={disabled}
                onPress={() => {
                  setCode(undefined)
                  void change('/api/pair/approve', { id, allow: true })
                }}
              />
              <Action
                secondary
                label={uiText('Deny')}
                disabled={disabled}
                onPress={() => void change('/api/pair/approve', { id, allow: false })}
              />
            </View>
          </View>
        ))}
      {sortClients(snapshot?.devices ?? []).map(({ id, name, createdAt, revokedAt }) => (
        <View key={id} style={{ padding: settingsInset, gap: 6 }}>
          <Text style={styles.text}>{name}</Text>
          <Text style={styles.muted}>
            {revokedAt ? uiText('Revoked') : uiText('Trusted device')} ·{' '}
            {new Date(revokedAt ?? createdAt).toLocaleDateString()}
          </Text>
          {owner && !revokedAt && (
            <Action
              destructive
              secondary
              label={uiText('Revoke access for {value0}', { value0: name })}
              disabled={disabled}
              onPress={() =>
                Alert.alert(
                  uiText('Revoke access for {value0}?', { value0: name }),
                  uiText('This device needs a new pairing code to connect again.'),
                  [
                    { text: uiText('Cancel'), style: 'cancel' },
                    {
                      text: uiText('Revoke'),
                      style: 'destructive',
                      onPress: () => void change('/api/devices/revoke', { id }),
                    },
                  ],
                )
              }
            />
          )}
        </View>
      ))}
      {!owner && (
        <SettingsNote>
          {uiText(
            'You see only this phone here. Create pairing codes and revoke other devices in Dovo on the computer itself.',
          )}
        </SettingsNote>
      )}
      {!!error && <SettingsNote alert>{error}</SettingsNote>}
    </SettingsGroup>
  )
}

function PairingCode({ code, onExpire }: { code: PairCode; onExpire: () => void }) {
  const uiText = useInterfaceText()
  const { styles } = useSettingsTheme()
  const [now, setNow] = useState(Date.now)
  const left = pairingTimeLeft(code.expiresAt, now)
  useForegroundInterval(() => setNow(Date.now()), 1000)
  useEffect(() => {
    if (!left) onExpire()
  }, [left, onExpire])
  if (!left) return null
  return (
    <View style={{ gap: 4 }}>
      <Text
        selectable
        style={[styles.text, { fontSize: 24, fontWeight: '600', fontVariant: ['tabular-nums'] }]}
      >
        {code.code}
      </Text>
      <Text style={[styles.muted, { fontVariant: ['tabular-nums'] }]}>
        {uiText('Expires in {value0}', { value0: left })}
      </Text>
      {code.addresses?.map(({ name, address }) => (
        <Text key={address} selectable style={styles.muted}>
          {name} · {address}
        </Text>
      ))}
    </View>
  )
}

function SharedLinks() {
  const uiText = useInterfaceText()
  const { styles } = useSettingsTheme()
  const { connected, call } = useRuntime()
  const [links, setLinks] = useState<SharedLink[]>()
  const { busy, error, run } = useRequest()
  const load = useCallback(
    () => run(async () => setLinks((await call('/api/share/links/list', {}, linksSchema)).links)),
    [call, run],
  )
  useEffect(() => {
    if (connected) void load()
  }, [connected, load])
  const revoke = ({ id }: SharedLink) =>
    run(async () => {
      await call('/api/share/links/revoke', { id }, revokeSchema)
      setLinks((await call('/api/share/links/list', {}, linksSchema)).links)
    })
  return (
    <SettingsGroup title={uiText('Shared links')}>
      {links?.map((link) => {
        const title = link.title || uiText('Deleted thread')
        return (
          <View key={link.id} style={{ padding: settingsInset, gap: 6 }}>
            <Text numberOfLines={2} style={styles.text}>
              {title}
            </Text>
            <Text style={styles.muted}>
              {uiText('Expires {value0}', { value0: new Date(link.expiresAt).toLocaleString() })}
            </Text>
            <Action
              destructive
              secondary
              label={uiText('Revoke link')}
              disabled={!connected || busy}
              onPress={() =>
                Alert.alert(
                  uiText('Revoke this link?'),
                  uiText('People with the link to “{value0}” lose access.', { value0: title }),
                  [
                    { text: uiText('Cancel'), style: 'cancel' },
                    {
                      text: uiText('Revoke'),
                      style: 'destructive',
                      onPress: () => void revoke(link),
                    },
                  ],
                )
              }
            />
          </View>
        )
      })}
      {links?.length === 0 && <SettingsNote>{uiText('No shared links.')}</SettingsNote>}
      {!links && !error && <SettingsNote>{uiText('Loading…')}</SettingsNote>}
      {!!error && <SettingsNote alert>{error}</SettingsNote>}
      {!!error && (
        <View style={{ padding: settingsInset }}>
          <Action
            secondary
            label={uiText('Retry')}
            disabled={!connected || busy}
            onPress={() => void load()}
          />
        </View>
      )}
    </SettingsGroup>
  )
}

function useRequest() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, error, run }
}
