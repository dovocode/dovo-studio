import { DatabaseSpace } from '../runtime/connection/database-space'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCompanionCopy } from '../shell/companion-copy'
import { openQuickOpen } from '../shell/quick-open'
import { AccountPanel } from '../runtime/connection/account-panel'
import { ServiceUrlSettings } from '../runtime/connection/service-url-settings'
import { ConnectedClients } from '../runtime/connection/connected-clients'
import { RuntimeIconSettings } from '../runtime/connection/runtime-icon-settings'
import { runtimeIconName } from '../ui/content/runtime-icon'
import {
  workspaceRecoveriesSchema,
  type WorkspaceRecovery,
  sortRuntimeProfiles,
  runtimeComputerName,
  runtimeConnectionMap,
  summarizeMissingCapabilities,
} from '@dovo/protocol'
import { DeviceHostSettings } from './device-host-settings'
import { MobileQuickUnlockSheet } from '../tasks/list/mobile-quick-unlock-sheet'
import { ComputerUpdates } from './computer-updates'
import { TaskDefaultSettings } from '../runtime/preferences/task-default-settings'
import { RuntimePreferences } from '../runtime/connection/runtime-preferences'
import { useContext, useEffect, useRef, useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { Schema } from 'effect'
import {
  pairingInvitation,
  decode,
  peerConfigSchema,
  isPeerAddress,
  type PairingInvitation,
} from '@dovo/protocol'
import { mobileWorkflow } from '../runtime/state/native-effect'
import { useApplicationState } from '../runtime/state/application-state'
import { Alert, Platform, RefreshControl, View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import {
  countOfflineComputers,
  formatLatencyMs,
  measureComputerLatency,
} from './mobile-refinements'
import type { RuntimeProfile } from '@dovo/protocol'
import { clientScopeKey } from '@dovo/client-runtime'
import { ActivityLog } from '../runtime/state/activity'
import { CommandSettings } from '../runtime/preferences/command-settings'
import { PairComputer } from '../runtime/connection/pair-computer'
import { UpgradeInternet } from '../runtime/connection/upgrade-internet'
import { ConnectSettings } from '../runtime/connection/connect-settings'
import { RelaySettings } from '../runtime/connection/relay-settings'
import { LocalNetworkSetting } from '../runtime/connection/local-network-setting'
import { PeerRelayChoice } from '../runtime/connection/peer-relay-choice'
import { ConnectionHelp } from '../runtime/connection/connection-help'
import { useConnectionTypes } from '../runtime/connection/connection-type'
import { lastCorruptRecoveryCount } from '../runtime/connection/mutation-storage'
import { ToggleRuntimePin, RuntimeScope, useRuntime } from '../runtime/connection/provider'
import { connectionStatusText } from '../runtime/connection/runtime-support'
import { Text } from '../ui/content/text'
import { SettingsSheet as Sheet } from './settings-theme'
import { SettingsAction as Action } from './settings-controls'
import { SettingsField as Field } from './settings-controls'
import { useSettingsTheme as useTheme, SettingsPage } from './settings-theme'
import { useAction } from '../ui/controls/use-action'
import { SettingsGroup, SettingsRow, settingsInset, settingsTextInset } from './settings-group'
import { ScreenHeader } from '../ui/layout/screen-header'
export default function DevicesScreen() {
  const uiText = useInterfaceText()
  const copy = useCompanionCopy()

  const { colors, styles } = useTheme()

  const runtime = useRuntime()
  const connectionType = useConnectionTypes()
  const { activeId, error: runtimeError } = runtime
  const profiles = sortRuntimeProfiles(runtime.profiles)
  const byId = new Map(runtime.overviews.map((entry) => [entry.profile.id, entry]))
  const overviews = profiles.flatMap((profile) => byId.get(profile.id) ?? [])
  const [discoveredAddress, setDiscoveredAddress] = useState<string | undefined>(undefined)
  const [adding, setAdding] = useApplicationState(false)
  // Saved before pairing completes: by then the new computer is already in the list.
  const firstPairing = useRef(false)
  const [pairingBusy, setPairingBusy] = useApplicationState(false)
  const [pairTarget, setPairTarget] = useApplicationState<string | null | undefined>(undefined)
  const [editing, setEditing] = useApplicationState<RuntimeProfile | null>(null)
  const [autoScan, setAutoScan] = useApplicationState(false)
  const params = useLocalSearchParams<{
    address?: string
    code?: string
    peer?: string
    expiresAt?: string
    pairingError?: string
    pair?: string
    scan?: string
  }>()
  const [invitation, setInvitation] = useApplicationState<PairingInvitation | undefined>(undefined)
  const [invitationError, setInvitationError] = useApplicationState('')
  useEffect(() => {
    if (adding) firstPairing.current = !profiles.length
  }, [adding])
  useEffect(() => {
    if (params.pair !== '1') return
    setAdding(true)
    if (params.scan === '1') setAutoScan(true)
    router.setParams({ pair: undefined, scan: undefined })
  }, [params.pair, params.scan])
  useEffect(() => {
    if (!params.code && !params.pairingError) return
    try {
      if (params.pairingError) throw new Error(params.pairingError)
      if (pairingBusy)
        throw new Error('Finish or cancel the current pairing before opening another code.')
      setInvitation(
        pairingInvitation({
          address: params.address ?? '',
          code: params.code ?? '',
          expiresAt: params.expiresAt ?? '',
          ...(params.peer ? { peer: decode(peerConfigSchema, JSON.parse(params.peer)) } : {}),
        }),
      )
      setInvitationError('')
      setPairTarget(profiles.length ? undefined : null)
      setEditing(null)
      setAdding(true)
    } catch (error) {
      setInvitationError(error instanceof Error ? error.message : 'Could not read pairing link.')
    }
    router.setParams({
      address: undefined,
      code: undefined,
      expiresAt: undefined,
      peer: undefined,
      pairingError: undefined,
    })
  }, [params.address, params.code, params.expiresAt, params.peer, params.pairingError])
  const [shortcuts, setShortcuts] = useApplicationState(false)
  const [showMap, setShowMap] = useApplicationState(false)
  const [refreshingDevices, setRefreshingDevices] = useState(false)
  const [latencyByProfile, setLatencyByProfile] = useState<Readonly<Record<string, number>>>({})
  const offlineCount = countOfflineComputers(overviews)
  const measureOnlineLatencies = async () => {
    if (typeof runtime.readRuntime !== 'function') return
    const onlineEntries = overviews.filter((entry) => entry.connected)
    if (!onlineEntries.length) return
    const measured = await Promise.all(
      onlineEntries.map(async (entry) => {
        const ms = await measureComputerLatency(() =>
          runtime.readRuntime(
            entry.profile,
            '/api/snapshot?scope=overview',
            undefined,
            Schema.Unknown,
            'GET',
          ),
        )
        return [entry.profile.id, ms] as const
      }),
    )
    setLatencyByProfile((previous) => {
      const next: Record<string, number> = { ...previous }
      for (const [id, ms] of measured) {
        if (ms !== null) next[id] = ms
      }
      return next
    })
  }
  const handleRefreshDevices = () => {
    if (refreshingDevices) return
    setRefreshingDevices(true)
    void Promise.resolve(runtime.refreshAll?.())
      .then(() => measureOnlineLatencies())
      .finally(() => setRefreshingDevices(false))
  }
  const onlineKey = overviews
    .filter((entry) => entry.connected)
    .map((entry) => entry.profile.id)
    .join(',')
  useEffect(() => {
    if (!onlineKey || typeof runtime.readRuntime !== 'function') return
    void measureOnlineLatencies()
  }, [onlineKey])
  const edited = overviews.find(
    (entry) =>
      entry.profile.id === editing?.id &&
      clientScopeKey(entry.profile.connection) === clientScopeKey(editing.connection),
  )
  return (
    <SettingsPage>
      <ScreenHeader
        title={uiText('Computers')}
        scrollUnder
        buttons={
          profiles.length
            ? [
                {
                  label: uiText('Add computer'),
                  icon: 'add',
                  onPress: () => {
                    setInvitation(undefined)
                    setDiscoveredAddress(undefined)
                    setPairTarget(null)
                    setAdding(true)
                  },
                },
              ]
            : []
        }
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          RefreshControl ? (
            <RefreshControl refreshing={refreshingDevices} onRefresh={handleRefreshDevices} />
          ) : undefined
        }
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: 8,
            gap: 20,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
      >
        {!!runtimeError && (
          <Text accessibilityRole="alert" style={styles.error}>
            {runtimeError}
          </Text>
        )}
        {!runtime.registryLoaded && !!runtimeError && (
          <Action
            label={uiText('Retry loading saved computers')}
            onPress={() => runtime.refreshAll()}
          />
        )}
        {!!invitationError && (
          <Text accessibilityRole="alert" style={styles.error}>
            {invitationError}
          </Text>
        )}
        {profiles.length ? (
          <SettingsGroup
            footer={uiText('Tasks, projects and tools appear together across these computers.')}
          >
            {overviews.map((entry, index) => (
              <SettingsRow
                key={entry.profile.id}
                title={runtimeComputerName(entry)}
                subtitle={
                  entry.connected
                    ? [
                        uiText('Online · {value0}', {
                          value0: [
                            entry.error && uiText('Needs attention'),
                            connectionType(entry.profile.connection, entry.connected)?.label,
                            formatLatencyMs(latencyByProfile[entry.profile.id]),
                          ]
                            .filter(Boolean)
                            .join(' · '),
                        }),
                        entry.snapshot?.desktopLockSummary?.state === 'locked'
                          ? uiText('Locked')
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : !entry.error
                      ? uiText('Connecting…')
                      : entry.lastSeen
                        ? uiText('Offline · Saved workspace available')
                        : uiText('Not connected')
                }
                icon={runtimeIconName(entry.snapshot?.runtimeIcon)}
                tint={
                  entry.connected ? (entry.error ? colors.warning : colors.accent) : colors.muted
                }
                last={index === overviews.length - 1}
                label={uiText('Manage {value0}', { value0: runtimeComputerName(entry) })}
                testID={
                  entry.connected && entry.profile.id === activeId
                    ? 'Connected computer'
                    : `Computer ${entry.profile.id}`
                }
                onPress={() => setEditing(entry.profile)}
              />
            ))}
          </SettingsGroup>
        ) : (
          <Action
            label={invitation ? uiText('Continue pairing') : uiText('Add computer')}
            onPress={() => {
              setDiscoveredAddress(undefined)
              setAdding(true)
            }}
          />
        )}
        {offlineCount > 0 && (
          <Action
            label={`${uiText('Reconnect')} (${offlineCount})`}
            secondary
            disabled={refreshingDevices}
            onPress={handleRefreshDevices}
          />
        )}
        {!!overviews.length && (
          <Action label={uiText('Connection map')} secondary onPress={() => setShowMap(true)} />
        )}
        {overviews.map((entry) => {
          if (!entry.connected) return null
          const summary = summarizeMissingCapabilities(entry.snapshot, runtimeComputerName(entry))
          if (summary.count === 0) return null
          return (
            <Text key={`cap:${entry.profile.id}`} style={styles.muted}>
              {summary.headline}
            </Text>
          )
        })}
        <ServiceUrlSettings />
        <AccountPanel
          onPair={(address) => {
            setDiscoveredAddress(address)
            setInvitation(undefined)
            setPairTarget(null)
            setAdding(true)
          }}
        />
        {!!profiles.length && <ComputerUpdates />}
        <SettingsGroup title={uiText('Tools')}>
          <SettingsRow
            title={
              Platform.OS === 'ios' ? uiText('Shortcuts & quick launch') : uiText('Quick launch')
            }
            icon="jobs"
            tint={colors.done}
            onPress={() => setShortcuts(true)}
            last
          />
        </SettingsGroup>
      </ScrollView>
      {showMap && (
        <Sheet title={uiText('Connection map')} onClose={() => setShowMap(false)}>
          <SettingsGroup title={uiText('This Studio')}>
            {runtimeConnectionMap(overviews).map((computer, index) => (
              <View key={computer.profileId}>
                <SettingsRow
                  title={computer.name}
                  subtitle={`${uiText(
                    computer.status === 'pairing expired'
                      ? 'Pairing expired'
                      : computer.status === 'online'
                        ? 'Online'
                        : computer.status === 'connecting'
                          ? 'Connecting…'
                          : 'Offline',
                  )} · ${computer.http}`}
                  icon={runtimeIconName(overviews[index]?.snapshot?.runtimeIcon)}
                  onPress={() => {
                    setShowMap(false)
                    setEditing(overviews[index]!.profile)
                  }}
                  last={index === overviews.length - 1 && !computer.links.length}
                />
                {computer.links.map((link) => (
                  <View
                    key={link.id}
                    style={{
                      paddingLeft: settingsTextInset,
                      paddingRight: settingsInset,
                      paddingVertical: 8,
                    }}
                  >
                    <Text style={styles.text}>{link.name}</Text>
                    <Text style={styles.muted}>
                      {uiText(link.count === 1 ? 'Linked thread' : '{count} linked threads', {
                        count: link.count,
                      })}
                      {' · '}
                      {uiText(link.reachable ? 'Reachable' : 'Last known link')}
                      {!link.paired && ` · ${uiText('Pair to interact')}`}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </SettingsGroup>
        </Sheet>
      )}
      {adding && (
        <Sheet
          title={uiText('Connect a computer')}
          busy={pairingBusy}
          onClose={() => setAdding(false)}
        >
          {invitation && profiles.length > 0 && pairTarget === undefined ? (
            <>
              <Text style={styles.text}>
                <InterfaceText>
                  {'Use this code to connect a new computer or update one you have already saved.'}
                </InterfaceText>
              </Text>
              <Text selectable style={styles.muted}>
                {invitation.peer
                  ? uiText('Internet pairing · end-to-end encrypted')
                  : invitation.address}
              </Text>
              {profiles.map((profile) => (
                <Action
                  key={profile.id}
                  secondary
                  label={uiText('Update {value0}', {
                    value0: runtimeComputerName({
                      profile,
                      snapshot: overviews.find((entry) => entry.profile.id === profile.id)
                        ?.snapshot,
                    }),
                  })}
                  onPress={() => setPairTarget(profile.id)}
                />
              ))}
              <Action label={uiText('Add a new computer')} onPress={() => setPairTarget(null)} />
            </>
          ) : (
            <>
              {pairTarget && (
                <Text style={styles.text}>
                  <InterfaceText
                    values={{ value0: profiles.find((profile) => profile.id === pairTarget)?.name }}
                  >
                    {'Updating {value0}. Pair only with that same computer.'}
                  </InterfaceText>
                </Text>
              )}
              {invitation && (
                <Action
                  secondary
                  label={uiText('Choose a different computer')}
                  disabled={pairingBusy}
                  onPress={() => setPairTarget(undefined)}
                />
              )}
              <PairComputer
                key={`${invitation?.code ?? discoveredAddress ?? 'manual'}:${pairTarget ?? 'new'}:${autoScan ? 'scan' : 'form'}`}
                initialAddress={discoveredAddress}
                initialScan={autoScan && !invitation}
                invitation={invitation}
                replaceId={pairTarget ?? undefined}
                onBusyChange={setPairingBusy}
                inSheet
                onPaired={() => {
                  const first = firstPairing.current
                  setAdding(false)
                  setDiscoveredAddress(undefined)
                  setInvitation(undefined)
                  setPairingBusy(false)
                  // A first computer means the user came to work; take them to their tasks.
                  if (first) router.navigate('/')
                }}
              />
            </>
          )}
        </Sheet>
      )}
      {edited && (
        <RuntimeScope key={clientScopeKey(edited.profile.connection)} runtimeId={edited.profile.id}>
          <ComputerSettings onClose={() => setEditing(null)} />
        </RuntimeScope>
      )}
      {shortcuts && (
        <Sheet
          title={
            Platform.OS === 'ios' ? uiText('Shortcuts & quick launch') : uiText('Quick launch')
          }
          onClose={() => setShortcuts(false)}
        >
          <Text style={styles.text}>
            <InterfaceText>
              {
                'Long-press Dovo’s app icon and choose Start a task to select a server, project and favorite agent.'
              }
            </InterfaceText>
          </Text>
          <Action
            label={uiText('Open task launcher')}
            onPress={() => {
              setShortcuts(false)
              router.push('/launch')
            }}
          />
          <Text style={styles.muted}>
            {Platform.OS === 'ios'
              ? uiText(
                  'In Apple Shortcuts, add an Open URLs action with the link below. You can assign it to Siri, your Home Screen or Action button.',
                )
              : uiText(
                  'Supported Android launchers also let you drag the Start a task shortcut onto your Home Screen.',
                )}
          </Text>
          <Text selectable style={styles.muted}>
            <InterfaceText>{'dovo://launch'}</InterfaceText>
          </Text>
          <Text style={styles.muted}>
            {Platform.OS === 'ios' ? copy.shortcutsQuickAiIos : copy.shortcutsQuickAiAndroid}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action
              compact
              variant="outline"
              label={copy.quickAi}
              onPress={() => {
                setShortcuts(false)
                openQuickOpen('ai')
              }}
            />
            <Action
              compact
              variant="outline"
              label={uiText('Search')}
              onPress={() => {
                setShortcuts(false)
                openQuickOpen('search')
              }}
            />
          </View>
          <Text selectable style={styles.muted}>
            {copy.shortcutsQuickAiUrl}
          </Text>
          <Text selectable style={styles.muted}>
            {copy.shortcutsSearchUrl}
          </Text>
          <Text style={styles.text}>
            <InterfaceText>
              {
                'In Shortcuts: Ask for Input → URL Encode → Text with the URL below → Open URLs. Review the draft, model and checkout before sending its first message.'
              }
            </InterfaceText>
          </Text>
          <Text selectable style={styles.muted}>
            <InterfaceText>{'dovo://task?text=URL_ENCODED_INPUT'}</InterfaceText>
          </Text>
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Optional URL fields: title, repositoryId, agentId. Requests wait on this phone while offline.'
              }
            </InterfaceText>
          </Text>
        </Sheet>
      )}
    </SettingsPage>
  )
}
function ComputerSettings({ onClose }: { onClose: () => void }) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const connectionType = useConnectionTypes()

  const {
    profile,
    snapshot,
    connected,
    recovering,
    error: connectionError,
    refresh,
    readRuntime,
    renameRuntimeEffect,
    setPeerRelayEffect,
    forgetRuntimeEffect,
  } = useRuntime()
  const { busy, error, act } = useAction()
  const togglePin = useContext(ToggleRuntimePin)
  const [name, setName] = useApplicationState(profile?.name ?? '')
  const [help, setHelp] = useApplicationState(false)
  const [showUnlock, setShowUnlock] = useState(false)
  const [changingAddress, setChangingAddress] = useApplicationState(false)
  const [pairingBusy, setPairingBusy] = useApplicationState(false)
  const [deviceHostsBusy, setDeviceHostsBusy] = useApplicationState(false)
  const [deviceHostsDirty, setDeviceHostsDirty] = useApplicationState(false)
  const leaveDeviceHosts = (leave: () => void) => {
    if (deviceHostsBusy) return
    if (!deviceHostsDirty) return leave()
    Alert.alert(
      uiText('Discard device host draft?'),
      uiText('Your unsaved host changes will be discarded.'),
      [
        { text: uiText('Keep editing'), style: 'cancel' },
        {
          text: uiText('Discard'),
          style: 'destructive',
          onPress: () => {
            setDeviceHostsDirty(false)
            leave()
          },
        },
      ],
    )
  }
  const [panel, setPanel] = useApplicationState<
    'commands' | 'computer-use' | 'activity' | 'device-hosts' | 'recovered-edits' | null
  >(null)
  if (!profile) return null
  return (
    <Sheet
      title={runtimeComputerName({ profile, snapshot })}
      busy={busy || pairingBusy || deviceHostsBusy}
      onClose={() => leaveDeviceHosts(onClose)}
    >
      {changingAddress ? (
        <>
          <Action
            secondary
            label={uiText('Back to computer')}
            disabled={pairingBusy}
            onPress={() => setChangingAddress(false)}
          />
          <PairComputer
            inSheet
            replaceId={profile.id}
            onPaired={onClose}
            onBusyChange={setPairingBusy}
          />
        </>
      ) : panel ? (
        <>
          <Action
            secondary
            label={uiText('Back to computer')}
            disabled={deviceHostsBusy}
            onPress={() => leaveDeviceHosts(() => setPanel(null))}
          />
          {panel === 'device-hosts' ? (
            <DeviceHostSettings
              key={profile.id}
              onBusyChange={setDeviceHostsBusy}
              onDirtyChange={setDeviceHostsDirty}
            />
          ) : panel === 'recovered-edits' ? (
            <RecoveredEdits />
          ) : panel === 'activity' ? (
            <ActivityLog />
          ) : (
            <CommandSettings computerUse={panel === 'computer-use'} />
          )}
        </>
      ) : (
        <>
          <Text
            style={[
              styles.text,
              {
                color: connected
                  ? connectionError
                    ? colors.warning
                    : colors.accent
                  : colors.muted,
              },
            ]}
          >
            {connected
              ? connectionError
                ? uiText('Online · {value0}', { value0: uiText('Needs attention') })
                : uiText('Online')
              : recovering
                ? uiText('Reconnecting…')
                : connectionStatusText({ connected, error: connectionError }, uiText)}
          </Text>
          {!!connectionError && (
            <>
              <Text accessibilityRole="alert" style={styles.error}>
                {connectionError}
              </Text>
              <Action
                label={uiText('Retry')}
                disabled={busy || pairingBusy}
                onPress={() => act(refresh)}
              />
            </>
          )}
          {connected && (
            <Text style={styles.muted}>{connectionType(profile.connection, connected)?.label}</Text>
          )}
          <Text selectable style={styles.muted}>
            {isPeerAddress(profile.connection.address)
              ? uiText('Internet · WebRTC · end-to-end encrypted')
              : profile.connection.address}
          </Text>
          {snapshot?.databaseSpaceRecoverySupported && (
            <DatabaseSpace key={JSON.stringify(profile.connection)} />
          )}
          <ConnectSettings key={profile.id} onBusyChange={setPairingBusy} />
          <RelaySettings key={`relay-${profile.id}`} onBusyChange={setPairingBusy} />
          {profile.connection.peer && (
            <PeerRelayChoice
              value={profile.connection.peer.relay}
              disabled={busy}
              onChange={(relay) => act(() => setPeerRelayEffect(profile.id, relay))}
            />
          )}
          <LocalNetworkSetting />
          {profile.connection.internet && (
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'LAN / VPN is preferred. Dovo Connect is available as an encrypted internet fallback.'
                }
              </InterfaceText>
            </Text>
          )}
          {!profile.connection.peer &&
            !profile.connection.internet &&
            snapshot?.peerUpgradeSupported && (
              <UpgradeInternet key={profile.id} profile={profile} onBusyChange={setPairingBusy} />
            )}
          {!profile.connection.peer && connected && snapshot && !snapshot.peerUpgradeSupported && (
            <Text style={styles.muted}>
              <InterfaceText>
                {'Update Dovo on this computer to enable internet access without re-pairing.'}
              </InterfaceText>
            </Text>
          )}
          {!connectionError && (
            <Action
              label={uiText('Reconnect')}
              disabled={busy || pairingBusy}
              onPress={() => act(refresh)}
            />
          )}
          <Action
            secondary
            label={
              profile.connection.accountSession
                ? uiText('Pair LAN / VPN')
                : profile.connection.internet
                  ? uiText('Update LAN / VPN pairing')
                  : uiText('Update connection address')
            }
            disabled={busy || pairingBusy}
            onPress={() => setChangingAddress(true)}
          />
          {!!error && error !== connectionError && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          <RuntimeIconSettings />
          <RuntimePreferences />
          <TaskDefaultSettings />
          <SettingsGroup title={uiText('On this computer')}>
            {connected &&
              (snapshot?.desktopLockSummary?.platform === 'darwin' ||
                snapshot?.cuaLockedUseSupported) &&
              (snapshot?.crossMachineUnlockSupported || snapshot?.cuaUnlockRecoverySupported) && (
                <SettingsRow
                  title={
                    snapshot?.desktopLockSummary?.state === 'locked'
                      ? uiText('Unlock this Mac')
                      : uiText('Remote unlock')
                  }
                  subtitle={
                    snapshot?.desktopLockSummary?.state === 'locked'
                      ? uiText('Locked · Device-signed or Screen Sharing unlock')
                      : uiText('Device-signed enrollment and Screen Sharing unlock')
                  }
                  icon="lock"
                  tint={
                    snapshot?.desktopLockSummary?.state === 'locked'
                      ? colors.warning
                      : colors.accent
                  }
                  onPress={() => setShowUnlock(true)}
                />
              )}
            <SettingsRow
              title={uiText('Device previews')}
              subtitle={uiText('Direct paired runtimes and remote SSH device hosts')}
              icon="device"
              onPress={() => setPanel('device-hosts')}
            />
            <SettingsRow
              title={uiText('CLI commands & shell')}
              icon="terminal"
              disabled={!connected}
              onPress={() => setPanel('commands')}
            />
            <SettingsRow
              title={uiText('Computer use')}
              icon="terminal"
              disabled={!connected}
              onPress={() => setPanel('computer-use')}
            />
            {connected && (
              <SettingsRow
                title={uiText('Recovered edits')}
                icon="tasks"
                disabled={!connected}
                onPress={() => setPanel('recovered-edits')}
              />
            )}
            <SettingsRow
              title={uiText('Activity log')}
              icon="tasks"
              disabled={!connected}
              onPress={() => setPanel('activity')}
              last
            />
          </SettingsGroup>
          {togglePin && (
            <Action
              secondary
              label={profile.pinned ? uiText('Unpin') : uiText('Pin')}
              disabled={busy}
              onPress={() => act(() => togglePin(profile.id))}
            />
          )}
          <Field
            label={uiText('Computer name')}
            value={name}
            onChangeText={setName}
            maxLength={80}
          />
          <Action
            secondary
            label={uiText('Save name')}
            disabled={busy || !name.trim() || name.trim() === profile.name}
            onPress={() =>
              act(() =>
                mobileWorkflow(function* () {
                  yield* renameRuntimeEffect(profile.id, name)
                  onClose()
                }),
              )
            }
          />
          <ConnectedClients />
          <Action
            secondary
            label={help ? uiText('Hide connection help') : uiText('Connection help')}
            onPress={() => setHelp(!help)}
          />
          {help && <ConnectionHelp />}
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Forgetting removes this connection from your phone. Work on the computer continues.'
              }
            </InterfaceText>
          </Text>
          <Action
            destructive
            secondary
            label={uiText('Forget computer')}
            disabled={busy}
            onPress={() =>
              // Undoing this needs a fresh pairing code from the computer, so confirm first.
              Alert.alert(
                uiText('Forget {value0}?', { value0: runtimeComputerName({ profile, snapshot }) }),
                uiText(
                  'Studio will also try to remove this phone’s access on the computer. Connecting again needs a new pairing code. Work on the computer continues.',
                ),
                [
                  { text: uiText('Cancel'), style: 'cancel' },
                  {
                    text: uiText('Forget'),
                    style: 'destructive',
                    onPress: () =>
                      act(() =>
                        mobileWorkflow(function* () {
                          const revoked = yield* forgetRuntimeEffect(profile.id)
                          onClose()
                          if (!revoked && !snapshot?.owner)
                            Alert.alert(
                              uiText('Computer forgotten on this phone'),
                              uiText(
                                'Remote access removal could not be confirmed. Check Trusted devices on that computer.',
                              ),
                            )
                        }),
                      ),
                  },
                ],
              )
            }
          />
        </>
      )}
      {showUnlock && (
        <MobileQuickUnlockSheet
          owner={profile}
          computerName={runtimeComputerName({ profile, snapshot })}
          snapshot={snapshot}
          readRuntime={readRuntime}
          onClose={() => setShowUnlock(false)}
        />
      )}
    </Sheet>
  )
}

function RecoveredEdits() {
  const uiText = useInterfaceText()

  const { read, profile } = useRuntime()
  const { styles } = useTheme()
  const [edits, setEdits] = useApplicationState<WorkspaceRecovery[]>([])
  const [cursor, setCursor] = useApplicationState<string | undefined>(undefined)
  const [loading, setLoading] = useApplicationState(true)
  const skipped = profile ? lastCorruptRecoveryCount(profile.connection) : 0
  const [error, setError] = useApplicationState('')
  const [warnings, setWarnings] = useApplicationState<string[]>([])
  useEffect(() => {
    let stopped = false
    setLoading(true)
    setError('')
    void read('/api/workspace/recovered-edits', undefined, workspaceRecoveriesSchema, 'GET')
      .then((value) => {
        if (!stopped) {
          setEdits(value.edits)
          setWarnings(value.warnings ?? [])
          setCursor(value.nextCursor)
        }
      })
      .catch((error) => {
        if (!stopped) setError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (!stopped) setLoading(false)
      })
    return () => {
      stopped = true
    }
  }, [read])
  return (
    <View style={{ gap: 12 }}>
      <Text style={styles.text}>
        <InterfaceText>
          {
            'Conflicting edits are saved here while the runtime value stays in use. Select and copy an edit to recover it.'
          }
        </InterfaceText>
      </Text>
      {warnings.map((warning) => (
        <Text key={warning} style={styles.text}>
          {warning}
        </Text>
      ))}
      {!!error && <Text style={styles.text}>{error}</Text>}
      {skipped > 0 && (
        <Text accessibilityRole="alert" style={styles.error}>
          {uiText('Skipped')} ({skipped}) ·{' '}
          {uiText('Saved details could not be read from this device.')}
        </Text>
      )}
      {loading && <Text style={styles.muted}>{uiText('Loading…')}</Text>}
      {edits.length === 0
        ? !loading &&
          !error &&
          !skipped &&
          !warnings.length && (
            <Text style={styles.text}>
              <InterfaceText>{'No recovered edits.'}</InterfaceText>
            </Text>
          )
        : edits.map((edit) => (
            <Text selectable key={edit.id} style={styles.text}>
              {JSON.stringify(edit, null, 2)}
            </Text>
          ))}
      {cursor && (
        <Action
          label={uiText('Load older edits')}
          disabled={loading}
          onPress={() => {
            setLoading(true)
            void read(
              '/api/workspace/recovered-edits?cursor=' + encodeURIComponent(cursor),
              undefined,
              workspaceRecoveriesSchema,
              'GET',
            )
              .then((value) => {
                setEdits((previous) => [
                  ...new Map([...previous, ...value.edits].map((edit) => [edit.id, edit])).values(),
                ])
                setCursor(value.nextCursor)
              })
              .catch((error) => setError(error instanceof Error ? error.message : String(error)))
              .finally(() => setLoading(false))
          }}
        />
      )}
    </View>
  )
}
