import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import { Alert } from 'react-native'
import {
  isNestableBrowserTab,
  terminalViewChange,
  responses,
  type TerminalInfo,
  type UpdateTerminal,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { useTaskLifecycle, chooseSnoozeDuration } from '../tasks/detail/use-task-lifecycle'
import { useCopyThreadStudioId } from '../tasks/detail/copy-thread-studio-id'
import { useBrowserWorkspace } from '../browser/browser-workspace'
import {
  moveBrowserTab,
  openNestedTabInState,
  togglePinnedTab,
  ungroupBrowserTabs,
  unnestBrowserTabInState,
  visitTab,
} from '../browser/browser-state'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { useNavigation } from '../shell/navigation'
import { randomUUID } from 'expo-crypto'
import { Sheet } from '../ui/layout/sheet'
import { Action } from '../ui/controls/action'
import { Text } from '../ui/content/text'
import type { WorkspaceItem } from './workspace-items'
import { userErrorMessage } from '../runtime/diagnostics/error-message'

export function useTerminalActions(runtimeId: string, terminal: TerminalInfo | undefined) {
  const uiText = useInterfaceText()

  const { owner, readRuntime, refreshRuntime } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      owner: runtime.overviews.find((entry) => entry.profile.id === runtimeId),
      readRuntime: runtime.readRuntime,
      refreshRuntime: runtime.refreshRuntime,
    }),
    (a, b) =>
      a.readRuntime === b.readRuntime &&
      a.refreshRuntime === b.refreshRuntime &&
      a.owner?.profile === b.owner?.profile &&
      a.owner?.connected === b.owner?.connected &&
      a.owner?.snapshot?.terminalTurnsSupported === b.owner?.snapshot?.terminalTurnsSupported,
  )
  const locked = useRef(false)
  const [busy, setBusy] = useState(false)
  const update = async (changes: Omit<UpdateTerminal, 'id'>) => {
    if (!terminal || locked.current) return
    locked.current = true
    setBusy(true)
    try {
      if (!owner?.connected)
        throw new Error('Reconnect to this computer before changing the terminal.')
      await readRuntime(
        owner.profile,
        '/api/terminals/update',
        { id: terminal.id, ...changes },
        responses.terminal,
      )
      await refreshRuntime(owner.profile)
    } catch (cause: unknown) {
      Alert.alert(uiText('Could not update terminal'), userErrorMessage(cause, uiText))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const view = terminalViewChange(terminal, owner?.snapshot?.terminalTurnsSupported)
  return {
    busy,
    disabled: busy || !owner?.connected,
    update,
    toggleRead: view && (() => update({ view })),
    unread: !!view?.seen,
  }
}

export function ResourceActions({ item, onClose }: { item: WorkspaceItem; onClose: () => void }) {
  return item.kind === 'thread' ? (
    <ThreadActions item={item} onClose={onClose} />
  ) : (
    <StandaloneActions item={item} onClose={onClose} />
  )
}
function ThreadActions({
  item,
  onClose,
}: {
  item: Extract<WorkspaceItem, { kind: 'thread' }>
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const runtime = runtimeProvider.useRuntime()
  const owner = runtime.overviews.find((source) => source.profile.id === item.runtimeId)
  const task =
    owner?.snapshot?.workspace.tasks.find((task) => task.id === item.task.id) ?? item.task
  const lifecycle = useTaskLifecycle(task, item.runtimeId)
  const copyStudioId = useCopyThreadStudioId(
    task,
    owner?.snapshot?.runtimeId ?? owner?.profile.connection.runtimeId,
  )
  return (
    <Sheet size="half" title={item.title} onClose={onClose}>
      {copyStudioId && <Action secondary {...copyStudioId} />}
      <Action
        secondary
        label={task.pinned ? uiText('Unpin') : uiText('Pin')}
        disabled={!lifecycle.enabled || lifecycle.busy}
        onPress={() => {
          lifecycle.togglePinned()
        }}
      />
      {!task.bot && (
        <>
          <Action
            secondary
            label={task.archived ? uiText('Restore') : uiText('Settle')}
            disabled={!lifecycle.enabled || lifecycle.busy || task.status === 'running'}
            onPress={() => {
              lifecycle.toggleSettled()
            }}
          />
          <Action
            secondary
            label={uiText('Snooze')}
            disabled={!lifecycle.enabled || lifecycle.busy}
            onPress={() =>
              chooseSnoozeDuration('Snooze thread', (until) => {
                lifecycle.snooze(until)
              })
            }
          />
          {!!task.snoozedUntil && (
            <Action
              secondary
              label={uiText('Wake now')}
              onPress={() => {
                lifecycle.snooze(null)
              }}
            />
          )}
        </>
      )}
      {!!lifecycle.error && <Text accessibilityRole="alert">{lifecycle.error}</Text>}
    </Sheet>
  )
}
export function useStandaloneActions(item: Exclude<WorkspaceItem, { kind: 'thread' }>) {
  const uiText = useInterfaceText()

  const browser = useBrowserWorkspace()
  const terminal = useTerminalActions(
    item.kind === 'terminal' ? item.runtimeId : '',
    item.kind === 'terminal' ? item.terminal : undefined,
  )
  const disabled =
    item.kind === 'terminal' ? terminal.disabled : !browser.loaded || !browser.writable
  const change = (action: 'pin' | 'settle' | 'wake', until?: string) => {
    if (item.kind === 'terminal') {
      void terminal.update(
        action === 'pin'
          ? { pinned: !item.pinned }
          : action === 'settle'
            ? { settled: item.section !== 'settled' }
            : { snoozedUntil: until ?? null },
      )
    } else {
      try {
        browser.change((state) =>
          action === 'pin'
            ? togglePinnedTab(state, item.tab.id)
            : (action === 'wake' && !until) || (action === 'settle' && item.section === 'settled')
              ? visitTab(state, item.tab.id)
              : moveBrowserTab(
                  state,
                  item.tab.id,
                  randomUUID(),
                  until ? Date.parse(until) : undefined,
                ),
        )
      } catch (cause: unknown) {
        Alert.alert(uiText('Could not update page'), userErrorMessage(cause, uiText))
      }
    }
  }
  return { disabled, change, toggleRead: terminal.toggleRead, unread: terminal.unread }
}
function StandaloneActions({
  item,
  onClose,
}: {
  item: Exclude<WorkspaceItem, { kind: 'thread' }>
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const preferences = useMobilePreferences()
  const browser = useBrowserWorkspace()
  const { navigate } = useNavigation()

  const { disabled, change: update, toggleRead, unread } = useStandaloneActions(item)
  const change = (action: 'pin' | 'settle' | 'wake', until?: string) => {
    update(action, until)
    onClose()
  }
  const nestedTabsEnabled = preferences.browserNestedTabsEnabled !== false
  const tabGroupsEnabled = preferences.browserTabGroupsEnabled !== false
  return (
    <Sheet size="half" title={item.title} onClose={onClose}>
      <Text>
        {item.detail} · {item.status}
      </Text>
      {toggleRead && (
        <Action
          secondary
          label={unread ? uiText('Mark read') : uiText('Mark unread')}
          disabled={disabled}
          onPress={() => {
            void toggleRead()
            onClose()
          }}
        />
      )}
      <Action
        secondary
        label={item.pinned ? uiText('Unpin') : uiText('Pin')}
        disabled={disabled}
        onPress={() => change('pin')}
      />
      {item.kind === 'browser' && nestedTabsEnabled && isNestableBrowserTab(item.tab) && (
        <Action
          secondary
          label={uiText('New nested tab')}
          disabled={disabled}
          onPress={() => {
            browser.change((state) => openNestedTabInState(state, item.tab.id, randomUUID()))
            onClose()
            navigate('browser')
          }}
        />
      )}
      {item.kind === 'browser' && nestedTabsEnabled && item.tab.parentTabId && (
        <Action
          secondary
          label={uiText('Move to top level')}
          disabled={disabled}
          onPress={() => {
            browser.change((state) => unnestBrowserTabInState(state, item.tab.id))
            onClose()
          }}
        />
      )}
      {item.kind === 'browser' && tabGroupsEnabled && item.tab.groupName && (
        <Action
          secondary
          label={uiText('Remove from group')}
          disabled={disabled}
          onPress={() => {
            browser.change((state) => ungroupBrowserTabs(state, new Set([item.tab.id])).state)
            onClose()
          }}
        />
      )}
      <Action
        secondary
        label={item.section === 'settled' ? uiText('Restore') : uiText('Settle')}
        disabled={disabled}
        onPress={() => change('settle')}
      />
      <Action
        secondary
        label={uiText('Snooze')}
        disabled={disabled}
        onPress={() =>
          chooseSnoozeDuration(
            `Snooze ${item.kind === 'terminal' ? 'terminal' : 'page'}`,
            (until) => change('wake', until),
          )
        }
      />
      {item.section === 'snoozed' && (
        <Action
          secondary
          label={uiText('Wake now')}
          disabled={disabled}
          onPress={() => change('wake')}
        />
      )}
      {item.kind === 'terminal' && (
        <>
          {!!item.terminal.activity?.message && <Text>{item.terminal.activity.message}</Text>}
          {!!item.terminal.recoverySetup && <Text>{item.terminal.recoverySetup}</Text>}
          {!!item.terminal.recoveryError && (
            <Text accessibilityRole="alert">{item.terminal.recoveryError}</Text>
          )}
          <Text>
            <InterfaceText>
              {
                'Idle recoverable sessions sleep when settled. Active commands continue safely on their computer.'
              }
            </InterfaceText>
          </Text>
        </>
      )}
    </Sheet>
  )
}
