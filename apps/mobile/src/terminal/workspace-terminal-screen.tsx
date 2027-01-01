import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { Alert, View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { router } from 'expo-router'
import {
  responses,
  runtimeComputerName,
  runtimeReachability,
  STUDIO_TERMINAL_SCOPE,
  terminalFamilyLinks,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { RuntimeScope } from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { useNavigation } from '../shell/navigation'
import { ScreenHeader } from '../ui/layout/screen-header'
import { Sheet } from '../ui/layout/sheet'
import { Action } from '../ui/controls/action'
import { EmptyState } from '../ui/content/empty-state'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { ResourceActions, useTerminalActions } from '../workspace/resource-actions'
import { workspaceItems, terminalHref } from '../workspace/workspace-items'
import { TerminalSession } from './terminal-session'
import { mobileTerminalStatus, terminalSubtitle, useTerminalClock } from './terminal-liveliness'
import { TerminalRename } from './terminal-rename'
import { userErrorMessage } from '../runtime/diagnostics/error-message'

export function WorkspaceTerminalScreen({
  runtimeId,
  terminalId,
}: {
  runtimeId: string
  terminalId: string
}) {
  const uiText = useInterfaceText()

  const { ready, owner, readRuntime, refreshRuntime } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      ready: runtime.ready,
      owner: runtime.overviews.find((entry) => entry.profile.id === runtimeId),
      readRuntime: runtime.readRuntime,
      refreshRuntime: runtime.refreshRuntime,
    }),
    (a, b) =>
      a.ready === b.ready &&
      a.readRuntime === b.readRuntime &&
      a.refreshRuntime === b.refreshRuntime &&
      a.owner?.profile === b.owner?.profile &&
      a.owner?.connected === b.owner?.connected &&
      a.owner?.error === b.owner?.error &&
      a.owner?.unauthorized === b.owner?.unauthorized &&
      a.owner?.snapshot?.runtimeId === b.owner?.snapshot?.runtimeId &&
      a.owner?.snapshot?.terminals === b.owner?.snapshot?.terminals &&
      a.owner?.snapshot?.workspace.repositories === b.owner?.snapshot?.workspace.repositories &&
      a.owner?.snapshot?.terminalLivelinessSupported ===
        b.owner?.snapshot?.terminalLivelinessSupported &&
      a.owner?.snapshot?.terminalTurnsSupported === b.owner?.snapshot?.terminalTurnsSupported,
  )
  const { focused } = useNavigation()
  const { colors, styles } = useTheme()
  const loading =
    !ready ||
    (!!owner &&
      (runtimeReachability(owner) === 'connecting' || (owner.connected && !owner.snapshot)))
  const terminal = owner?.snapshot?.terminals.find(
    (entry) => entry.id === terminalId && entry.taskId === STUDIO_TERMINAL_SCOPE,
  )
  const actions = useTerminalActions(runtimeId, terminal)
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  useEffect(() => {
    setRenaming(false)
  }, [
    runtimeId,
    terminalId,
    focused,
    owner?.profile.connection.address,
    owner?.profile.connection.token,
  ])
  const [reconnectToken, setReconnectToken] = useState(0)
  const [closing, setClosing] = useState(false)
  const [childDetailsOpen, setChildDetailsOpen] = useState(false)
  const liveliness = owner?.snapshot?.terminalLivelinessSupported === true
  const now = useTerminalClock(
    terminal ? [terminal] : [],
    focused && !!owner?.connected && liveliness,
  )
  const status =
    terminal &&
    mobileTerminalStatus(
      terminal,
      owner?.snapshot?.terminals ?? [],
      !!owner?.connected,
      liveliness,
      now,
    )
  const subtitle =
    owner &&
    (terminal && status
      ? terminalSubtitle(terminal, status, runtimeComputerName(owner))
      : runtimeComputerName(owner))
  const family = terminal
    ? terminalFamilyLinks(terminal, owner?.snapshot?.terminals ?? [], !!owner?.connected)
    : []
  const item = workspaceItems(owner ? [owner] : [], [], Date.now()).find(
    (entry) => entry.kind === 'terminal' && entry.terminal.id === terminalId,
  )
  const back = () => (router.canGoBack() ? router.back() : router.replace('/terminal'))
  const close = () =>
    Alert.alert(
      uiText('Close terminal?'),
      uiText(
        'This ends its running processes and removes its saved session. Settle it to keep it for later.',
      ),
      [
        { text: uiText('Cancel'), style: 'cancel' },
        {
          text: uiText('Close terminal'),
          style: 'destructive',
          onPress: () => {
            if (!owner?.connected || closing) return
            setClosing(true)
            void readRuntime(
              owner.profile,
              '/api/terminals/close',
              { id: terminalId },
              responses.ok,
            )
              .then(() => {
                back()
                return refreshRuntime(owner.profile)
              })
              .catch((cause: unknown) =>
                Alert.alert(uiText('Could not close terminal'), userErrorMessage(cause, uiText)),
              )
              .finally(() => setClosing(false))
          },
        },
      ],
    )
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={terminal?.title ?? uiText('Terminal')}
        subtitle={
          owner ? subtitle : ready ? uiText('Unpaired computer') : uiText('Loading computer…')
        }
        titleMenu={!!terminal}
        titleMenuLabel={uiText('Terminal actions')}
        titleMenuContext={subtitle}
        onBack={back}
        buttons={
          terminal
            ? [
                {
                  label: uiText('Terminal actions'),
                  icon: 'filters',
                  overflow: true,
                  onPress: () => setMenu(true),
                },
                {
                  label: uiText('Rename'),
                  icon: 'edit',
                  overflow: true,
                  disabled: actions.disabled,
                  onPress: () => {
                    setRenaming(true)
                  },
                },
                {
                  label: uiText('Automatic title'),
                  icon: 'magic',
                  overflow: true,
                  disabled: actions.disabled || !terminal.customTitle,
                  onPress: () => void actions.update({ title: null }),
                },
                ...(terminal.parentTerminalId && owner?.snapshot?.terminalChildrenSupported
                  ? [
                      {
                        label: uiText('Detach from parent'),
                        icon: 'terminal' as const,
                        overflow: true,
                        disabled: actions.disabled,
                        onPress: () => void actions.update({ parentTerminalId: null }),
                      },
                    ]
                  : []),
                {
                  label: uiText('Reconnect terminal'),
                  icon: 'refresh',
                  overflow: true,
                  disabled: !owner?.connected || !!terminal.exited,
                  onPress: () => setReconnectToken((value) => value + 1),
                },
                {
                  label: uiText('New terminal'),
                  icon: 'add',
                  overflow: !terminal.exited,
                  onPress: () => router.push('/terminal/new'),
                },
                {
                  label: uiText('Close terminal'),
                  icon: 'close',
                  overflow: true,
                  destructive: true,
                  disabled: actions.disabled || closing,
                  onPress: close,
                },
              ]
            : []
        }
      />
      {!!family.length && (
        <ScrollView
          horizontal
          style={{ flexGrow: 0 }}
          contentContainerStyle={{
            flexDirection: 'row',
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 6,
          }}
        >
          {family.map((link) => (
            <Action
              compact
              secondary
              key={link.id}
              label={link.label}
              onPress={() => router.push(terminalHref(runtimeId, link.id))}
            />
          ))}
        </ScrollView>
      )}
      {status?.childDetails && status.childDetails.length > 0 && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 4,
          }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            {status.childDetails.slice(0, 2).map((line) => (
              <Text key={line} numberOfLines={1} style={{ color: colors.warning, fontSize: 12 }}>
                {line}
              </Text>
            ))}
          </View>
          {status.childDetails.length > 2 && (
            <Action
              compact
              secondary
              label={`+${status.childDetails.length - 2}`}
              onPress={() => setChildDetailsOpen(true)}
            />
          )}
        </View>
      )}
      {childDetailsOpen && status?.childDetails && (
        <Sheet
          size="half"
          title={uiText('Active processes')}
          onClose={() => setChildDetailsOpen(false)}
        >
          <View style={{ gap: 6 }}>
            {status.childDetails.map((line) => (
              <Text key={line} selectable style={{ color: colors.warning, fontSize: 13 }}>
                {line}
              </Text>
            ))}
          </View>
        </Sheet>
      )}
      {!terminal ? (
        <EmptyState
          icon="terminal"
          title={loading ? uiText('Loading terminal…') : uiText('Terminal unavailable')}
          description={
            loading
              ? uiText('Waiting for this computer’s terminal sessions.')
              : !owner
                ? uiText('This computer is no longer paired.')
                : owner.unauthorized
                  ? uiText('This computer rejected its saved pairing. Pair it again in Computers.')
                  : !owner.connected
                    ? uiText('Reconnect to this computer to resume its terminals.')
                    : uiText('This standalone terminal may have been closed.')
          }
          action={<Action secondary label={uiText('Back to workspace')} onPress={back} />}
        />
      ) : (
        <>
          {(terminal.dormant && !terminal.exited) ||
          terminal.settledAt ||
          (terminal.snoozedUntil && Date.parse(terminal.snoozedUntil) > Date.now()) ? (
            <EmptyState
              icon="terminal"
              title={terminal.dormant ? uiText('Session sleeping') : uiText('Session put aside')}
              description={
                terminal.dormant
                  ? uiText('Restore to resume this session on its computer.')
                  : uiText('Active commands keep running. Restore to reconnect.')
              }
              action={
                <Action
                  label={uiText('Restore terminal')}
                  disabled={actions.disabled}
                  onPress={() => void actions.update({ settled: false, snoozedUntil: null })}
                />
              }
            />
          ) : (
            <RuntimeScope
              key={JSON.stringify([
                runtimeId,
                terminalId,
                owner?.profile.connection.address,
                owner?.profile.connection.token,
                owner?.profile.connection.runtimeId,
              ])}
              runtimeId={runtimeId}
            >
              <RetainedTerminalSession
                id={terminalId}
                focused={focused}
                covered={menu || renaming}
                readOnly={!!terminal.exited}
                reconnectToken={reconnectToken}
              />
            </RuntimeScope>
          )}
        </>
      )}
      {menu && item && <ResourceActions item={item} onClose={() => setMenu(false)} />}
      {renaming && terminal && owner && focused && (
        <TerminalRename session={terminal} owner={owner} onClose={() => setRenaming(false)} />
      )}
    </View>
  )
}

/** Keep a loaded grid mounted during temporary outages and hidden native-stack screens. */
function RetainedTerminalSession({
  id,
  focused,
  covered,
  reconnectToken,
  readOnly,
}: {
  id: string
  covered: boolean
  focused: boolean
  reconnectToken: number
  readOnly: boolean
}) {
  const uiText = useInterfaceText()

  const connected = useSelectedRuntime(runtimeProvider, (runtime) => runtime.connected)
  const refresh = useSelectedRuntime(runtimeProvider, (runtime) => runtime.refresh)
  const [started, setStarted] = useState(false)
  useEffect(() => {
    if (connected && focused) setStarted(true)
  }, [connected, focused])
  if (!started && !(connected && focused))
    return (
      <EmptyState
        icon="device"
        title={uiText('Computer offline')}
        description={uiText('Reconnect to load this session.')}
        action={
          <Action
            secondary
            label={uiText('Reconnect')}
            onPress={() =>
              void refresh().catch((cause) =>
                Alert.alert(uiText('Computer offline'), userErrorMessage(cause, uiText)),
              )
            }
          />
        }
      />
    )
  return (
    <TerminalSession
      id={id}
      visible={focused}
      covered={covered}
      readOnly={readOnly}
      exited={readOnly}
      reconnectToken={reconnectToken}
    />
  )
}
