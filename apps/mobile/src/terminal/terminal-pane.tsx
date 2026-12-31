import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Sheet } from '../ui/layout/sheet'
import { Choice } from '../ui/controls/choice'
import {
  mutableArray,
  mutableStruct,
  runtimeComputerName,
  terminalGroups,
  terminalBufferExportSchema,
  terminalViewChange,
  splitTerminal,
  type TerminalGroup,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { copyText } from '../ui/content/clipboard'
import { SearchField } from '../ui/controls/field'
import { mobileWorkflow, nativeEffect } from '../runtime/state/native-effect'
import { useApplicationState } from '../runtime/state/application-state'
import { useEffect, useRef } from 'react'
import { View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { Text } from '../ui/content/text'
import { canChangeTaskCheckout, responses, type Task } from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Action } from '../ui/controls/action'
import { IconButton } from '../ui/controls/icon-button'
import { useTheme } from '../ui/theme'
import { useAction } from '../ui/controls/use-action'
import { TerminalSession } from './terminal-session'
import { TerminalRename } from './terminal-rename'
import { terminalCopyPreview, type TerminalCopyScopeAssessment } from './terminal-copy-guard'
const terminalSearchResponseSchema = mutableStruct({
  matches: mutableArray(
    mutableStruct({
      line: Schema.Number,
      preview: Schema.String,
    }),
  ),
})
const terminalExportResponseSchema = mutableStruct({ export: terminalBufferExportSchema })

const selectMobileTerminalPane = (runtime: Runtime) => ({
  allTerminals: runtime.snapshot?.terminals,
  terminalTurnsSupported: runtime.snapshot?.terminalTurnsSupported,
  terminalExportBufferSupported: runtime.snapshot?.terminalExportBufferSupported === true,
  terminalExportRangeSupported: runtime.snapshot?.terminalExportRangeSupported === true,
  repositories: runtime.snapshot?.workspace?.repositories,
  computerName: runtimeComputerName({ profile: runtime.profile, snapshot: runtime.snapshot }),
  connected: runtime.connected,
  callEffect: runtime.callEffect,
  connection: runtime.connection,
})

export function TerminalPane({
  task,
  selected,
  onSelect,
  visible,
}: {
  task: Task
  selected: string
  onSelect: (id: string) => void
  visible: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const {
      allTerminals,
      terminalTurnsSupported,
      terminalExportBufferSupported,
      terminalExportRangeSupported,
      repositories,
      computerName,
      connected,
      callEffect,
      connection,
    } = useSelectedRuntime(runtimeProvider, selectMobileTerminalPane),
    { busy, error, act } = useAction()
  const [searchOpen, setSearchOpen] = useApplicationState(false)
  const [searchQuery, setSearchQuery] = useApplicationState('')
  const [searchMatches, setSearchMatches] = useApplicationState<
    Array<{ line: number; preview: string }>
  >([])
  const [searchMatchIndex, setSearchMatchIndex] = useApplicationState(0)
  const [searchMatchesOpen, setSearchMatchesOpen] = useApplicationState(false)
  const safeSearchMatchIndex = searchMatches.length
    ? Math.min(searchMatchIndex, searchMatches.length - 1)
    : 0
  const activeSearchHit = searchMatches[safeSearchMatchIndex]
  const [exportNote, setExportNote] = useApplicationState('')
  const [pendingCopyExport, setPendingCopyExport] = useApplicationState<{
    terminalId: string
    text: string
    assessment: TerminalCopyScopeAssessment
    fullLogText: string | null
    showFull: boolean
  } | null>(null)
  const [savedGroups, setGroups] = useApplicationState<TerminalGroup[]>([])
  const scope = JSON.stringify([
    connection?.runtimeId,
    connection?.address,
    connection?.token,
    task.id,
  ])
  const owner = useRef({ scope, callEffect, generation: 0 })
  if (owner.current.scope !== scope || owner.current.callEffect !== callEffect)
    owner.current = { scope, callEffect, generation: owner.current.generation + 1 }
  useEffect(
    () => () => {
      owner.current.generation++
    },
    [scope, callEffect],
  )
  type CloseTarget = {
    ids: string[]
    labels: string[]
    generation: number
    callEffect: typeof callEffect
    next?: string
  }
  const pendingClose = useRef<CloseTarget | null>(null)
  const [closing, setClosing] = useApplicationState<CloseTarget | null>(null)
  const cancelClose = () => {
    pendingClose.current = null
    setClosing(null)
  }
  useEffect(() => {
    cancelClose()
  }, [scope, callEffect, visible, connected])
  const [reconnectTokens, setReconnectTokens] = useApplicationState<Record<string, number>>({})
  const [checkoutId, setCheckoutId] = useApplicationState('')
  const [renaming, setRenaming] = useApplicationState('')
  useEffect(() => {
    setRenaming('')
  }, [scope, visible, connected])
  const autoTried = useRef(false)
  useEffect(() => {
    autoTried.current = false
  }, [scope])
  const terminals = allTerminals?.filter((t) => t.taskId === task.id) ?? [],
    active =
      terminals.find((t) => t.id === selected) ??
      terminals.find((terminal) =>
        savedGroups
          .find((group) => group.sessions.includes(selected))
          ?.sessions.includes(terminal.id),
      ) ??
      terminals[0]
  const selectedTerminal = useRef<string | undefined>(active?.id)
  selectedTerminal.current = visible ? active?.id : undefined
  useEffect(() => {
    setPendingCopyExport(null)
    setExportNote('')
  }, [scope, visible, active?.id])
  const view = terminalViewChange(active, terminalTurnsSupported)
  const renameTarget = terminals.find((terminal) => terminal.id === renaming)
  const groups = terminalGroups(
    savedGroups,
    terminals.map((terminal) => terminal.id),
  )
  const group = groups.find((group) => group.sessions.includes(active?.id ?? ''))
  const askClose = (ids: string[]) => {
    if (!connected || !visible || busy || pendingClose.current) return
    const target: CloseTarget = {
      ids: [...ids],
      labels: ids.map((id) => terminals.find((terminal) => terminal.id === id)?.title ?? id),
      generation: owner.current.generation,
      callEffect,
      next: ids.includes(active?.id ?? '')
        ? (group?.sessions.find((id) => !ids.includes(id)) ??
          groups.flatMap((item) => item.sessions).find((id) => !ids.includes(id)))
        : active?.id,
    }
    pendingClose.current = target
    setClosing(target)
  }
  const confirmClose = () => {
    const target = pendingClose.current
    cancelClose()
    if (!target || target.generation !== owner.current.generation || !visible || !connected) return
    act(() =>
      mobileWorkflow(function* () {
        for (const id of target.ids) {
          if (target.generation !== owner.current.generation) return
          yield* target.callEffect('/api/terminals/close', { id }, responses.ok)
        }
        if (target.next && target.generation === owner.current.generation) onSelect(target.next)
      }),
    )
  }
  const layout = group?.layout ?? 'columns'
  const shellReady =
    !task.example &&
    (task.execution !== 'worktree' || !!task.existingWorktreePath || !canChangeTaskCheckout(task))
  const openShell = (split?: TerminalGroup['layout']) => {
    if (pendingClose.current) return
    act(() =>
      mobileWorkflow(function* () {
        const terminal = yield* callEffect(
          '/api/terminals',
          { taskId: task.id, checkoutId: checkoutId || undefined },
          responses.terminal,
        )
        if (split && active) setGroups(splitTerminal(groups, active.id, terminal.id, split))
        onSelect(terminal.id)
      }),
    )
  }
  useEffect(() => {
    if (autoTried.current || !connected || !shellReady || !!selected) return
    autoTried.current = true
    act(() =>
      mobileWorkflow(function* () {
        const terminal = yield* callEffect(
          '/api/terminals/ensure',
          { taskId: task.id },
          responses.terminal,
        )
        onSelect(terminal.id)
      }),
    )
  }, [connected, shellReady, task.id, terminals, selected])
  return (
    <View style={styles.screen}>
      {renameTarget && visible && connected && (
        <TerminalRename session={renameTarget} onClose={() => setRenaming('')} />
      )}
      {closing && closing.generation === owner.current.generation && visible && connected && (
        <Sheet
          title={
            closing.ids.length === 1
              ? uiText('Close terminal?')
              : uiText('Close {value0} terminal panes?', { value0: closing.ids.length })
          }
          presentation="dialog"
          onClose={cancelClose}
        >
          <Text>
            <InterfaceText values={{ value0: closing.labels.join(', ') }}>
              {
                'This terminates the shell and any running processes in {value0} and clears their terminal history. Hide the terminal instead to keep them running.'
              }
            </InterfaceText>
          </Text>
          <Action secondary label={uiText('Cancel')} onPress={cancelClose} />
          <Action label={uiText('Close terminal')} onPress={confirmClose} />
        </Sheet>
      )}
      {!!task.linkedCheckouts?.length && (
        <Choice
          label={uiText('New terminal checkout')}
          value={checkoutId}
          items={[
            { id: '', name: uiText('Primary checkout') },
            ...task.linkedCheckouts.map((link) => ({
              id: link.id,
              name: `${repositories?.find((repo) => repo.id === link.repositoryId)?.name ?? link.repositoryId} · ${link.branch ?? link.execution}`,
            })),
          ]}
          onChange={setCheckoutId}
        />
      )}
      <View
        style={[
          styles.content,
          {
            paddingVertical: 6,
            gap: 6,
          },
        ]}
      >
        <View style={styles.row}>
          <Action
            label={uiText('New terminal')}
            disabled={!connected || busy || !shellReady}
            onPress={() => openShell()}
          />
          {active && view && (
            <Action
              secondary
              label={view.seen ? uiText('Mark read') : uiText('Mark unread')}
              disabled={!connected || busy}
              onPress={() =>
                act(() =>
                  callEffect('/api/terminals/update', { id: active.id, view }, responses.terminal),
                )
              }
            />
          )}
          {active && !active.exited && (
            <Action
              secondary
              label={uiText('Reconnect terminal')}
              disabled={!connected}
              onPress={() =>
                setReconnectTokens((tokens) => ({
                  ...tokens,
                  [active.id]: (tokens[active.id] ?? 0) + 1,
                }))
              }
            />
          )}
        </View>
        {!!terminals.length && (
          <ScrollView
            horizontal
            style={{ flexGrow: 0 }}
            persistentScrollbar={false}
            contentContainerStyle={{ alignItems: 'center', gap: 4 }}
          >
            {groups.map((tab, index) => {
              const terminal = terminals.find((terminal) => terminal.id === tab.sessions[0])!
              return (
                <View key={tab.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Action
                    secondary
                    label={
                      tab.sessions.length > 1
                        ? uiText('{value0} · {value1} panes', {
                            value0: terminal.title,
                            value1: tab.sessions.length,
                          })
                        : `${terminal.title}${terminal.exited ? uiText(' · exited') : ''}`
                    }
                    onPress={() => onSelect(terminal.id)}
                  />
                  <IconButton
                    icon="edit"
                    label={uiText('Rename {value0}', { value0: terminal.title })}
                    disabled={!connected || busy}
                    onPress={() => setRenaming(terminal.id)}
                  />
                  <IconButton
                    icon="close"
                    label={uiText('Close terminal tab {value0}', { value0: index + 1 })}
                    disabled={!connected || busy}
                    onPress={() => askClose(tab.sessions)}
                  />
                </View>
              )
            })}
          </ScrollView>
        )}
        {active && (
          <View style={styles.row}>
            <Action
              secondary
              label={uiText('Split left/right')}
              disabled={!connected || busy || !shellReady}
              onPress={() => openShell('columns')}
            />
            <Action
              secondary
              label={uiText('Split top/bottom')}
              disabled={!connected || busy || !shellReady}
              onPress={() => openShell('rows')}
            />
            <Action
              secondary
              label={searchOpen ? uiText('Hide') : uiText('Search')}
              disabled={!connected || busy}
              onPress={() => setSearchOpen((open) => !open)}
            />
            {terminalExportBufferSupported && (
              <Action
                secondary
                label={uiText('Copy')}
                disabled={!connected || busy}
                onPress={() =>
                  act(() =>
                    mobileWorkflow(function* () {
                      setExportNote('')
                      const generation = owner.current.generation
                      const result = yield* callEffect(
                        '/api/terminals/export-buffer',
                        {
                          terminalId: active.id,
                          ...(!terminalExportRangeSupported && { maxLines: 2000 }),
                        },
                        terminalExportResponseSchema,
                      )
                      if (
                        generation !== owner.current.generation ||
                        result.export.terminalId !== active.id ||
                        selectedTerminal.current !== active.id
                      )
                        return
                      const { assessment, partialText, fullLogText } = terminalCopyPreview(
                        result.export,
                        terminalExportRangeSupported,
                      )
                      if (assessment.requiresAdvanceWarning) {
                        setPendingCopyExport({
                          terminalId: active.id,
                          text: partialText,
                          assessment,
                          fullLogText,
                          showFull: false,
                        })
                        return
                      }
                      yield* nativeEffect(() => copyText(result.export.text))
                      setExportNote(
                        uiText('{value0} lines copied ({value1})', {
                          value0: result.export.lines,
                          value1: assessment.rangeLabel,
                        }),
                      )
                    }),
                  )
                }
              />
            )}
          </View>
        )}
        {active && searchOpen && (
          <View style={{ gap: 6 }}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <SearchField
                  label={uiText('Search')}
                  value={searchQuery}
                  placeholder={uiText('Search')}
                  onChangeText={setSearchQuery}
                />
              </View>
              <Action
                secondary
                label={uiText('Search')}
                disabled={!connected || busy || !searchQuery.trim()}
                onPress={() =>
                  act(() =>
                    mobileWorkflow(function* () {
                      const result = yield* callEffect(
                        '/api/terminals/search',
                        { terminalId: active.id, query: searchQuery.trim() },
                        terminalSearchResponseSchema,
                      )
                      setSearchMatches(result.matches)
                      setSearchMatchIndex(0)
                    }),
                  )
                }
              />
            </View>
            {activeSearchHit && (
              <View style={{ gap: 6 }}>
                <View style={[styles.row, { justifyContent: 'space-between' }]}>
                  <Text numberOfLines={1} style={[styles.muted, { flex: 1, fontSize: 12 }]}>
                    {`${safeSearchMatchIndex + 1}/${searchMatches.length} · L${activeSearchHit.line}: ${activeSearchHit.preview}`}
                  </Text>
                  {searchMatches.length > 1 && (
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <Action
                        compact
                        secondary
                        label={uiText('Prev')}
                        onPress={() =>
                          setSearchMatchIndex(
                            (safeSearchMatchIndex - 1 + searchMatches.length) %
                              searchMatches.length,
                          )
                        }
                      />
                      <Action
                        compact
                        secondary
                        label={uiText('Next')}
                        onPress={() =>
                          setSearchMatchIndex((safeSearchMatchIndex + 1) % searchMatches.length)
                        }
                      />
                      <Action
                        compact
                        secondary
                        label={`${uiText('All')} (${searchMatches.length})`}
                        onPress={() => setSearchMatchesOpen(true)}
                      />
                    </View>
                  )}
                </View>
                {searchMatchesOpen && (
                  <Sheet
                    size="half"
                    title={`${uiText('Search results')} (${searchMatches.length})`}
                    onClose={() => setSearchMatchesOpen(false)}
                  >
                    <View style={{ gap: 6 }}>
                      {searchMatches.slice(0, 100).map((hit, idx) => (
                        <Text
                          key={`${hit.line}-${idx}`}
                          selectable
                          style={[styles.muted, { fontSize: 12 }]}
                        >
                          {`L${hit.line}: ${hit.preview}`}
                        </Text>
                      ))}
                    </View>
                  </Sheet>
                )}
              </View>
            )}
          </View>
        )}
        {!!exportNote && <Text style={styles.muted}>{exportNote}</Text>}
        {!!error && <Text style={styles.error}>{error}</Text>}
      </View>
      {active ? (
        <View
          style={{ flex: 1, minHeight: 0, flexDirection: layout === 'columns' ? 'row' : 'column' }}
        >
          {terminals
            .filter((terminal) => group?.sessions.includes(terminal.id))
            .map((terminal) => (
              <View
                key={terminal.id}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  borderWidth: (group?.sessions.length ?? 0) > 1 ? 1 : 0,
                  borderColor: colors.border,
                }}
              >
                {group && group.sessions.length > 1 && (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingLeft: 8,
                    }}
                  >
                    <Text numberOfLines={1} style={[styles.muted, { flex: 1, fontSize: 12 }]}>
                      {terminal.title}
                    </Text>
                    <IconButton
                      icon="edit"
                      label={uiText('Rename {value0} pane', { value0: terminal.title })}
                      disabled={!connected || busy}
                      onPress={() => setRenaming(terminal.id)}
                    />
                    <IconButton
                      icon="close"
                      label={uiText('Close {value0}', { value0: terminal.title })}
                      disabled={!connected || busy}
                      onPress={() => askClose([terminal.id])}
                    />
                  </View>
                )}
                <Text
                  style={[styles.muted, { paddingHorizontal: 8, paddingVertical: 4, fontSize: 12 }]}
                >
                  {[
                    computerName,
                    terminal.checkoutBranch ??
                      (terminal.checkoutId
                        ? task.linkedCheckouts?.find((link) => link.id === terminal.checkoutId)
                            ?.branch
                        : task.checkoutBranch),
                    terminal.exited
                      ? terminal.exitCode == null
                        ? uiText('Process exited')
                        : uiText('Process exited ({value0})', { value0: terminal.exitCode })
                      : !connected
                        ? uiText('Computer offline · Input unavailable')
                        : undefined,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <TerminalSession
                  key={`${scope}:${terminal.id}`}
                  id={terminal.id}
                  readOnly={!!terminal.exited}
                  reconnectToken={reconnectTokens[terminal.id]}
                  visible={visible}
                  covered={!!renameTarget || !!closing || !!pendingCopyExport}
                />
              </View>
            ))}
        </View>
      ) : (
        <Text style={[styles.muted, styles.content]}>
          {shellReady
            ? uiText('No terminal open. Tap New terminal to open a shell in this checkout.')
            : uiText('Send the first message to create this worktree before opening a shell.')}
        </Text>
      )}
      {pendingCopyExport && (
        <Sheet
          title={uiText('Partial terminal log')}
          onClose={() => setPendingCopyExport(null)}
          footer={
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {pendingCopyExport.fullLogText !== null && !pendingCopyExport.showFull && (
                <Action
                  secondary
                  label={uiText('Open full saved log')}
                  onPress={() =>
                    setPendingCopyExport((current) => current && { ...current, showFull: true })
                  }
                />
              )}
              {pendingCopyExport.showFull && pendingCopyExport.fullLogText !== null && (
                <Action
                  label={uiText('Copy full log')}
                  onPress={() => {
                    const text = pendingCopyExport.fullLogText
                    if (!text) return
                    void copyText(text).then(() => {
                      setExportNote(uiText('Full terminal log copied'))
                      setPendingCopyExport(null)
                    })
                  }}
                />
              )}
              <Action
                secondary={pendingCopyExport.showFull}
                label={uiText('Copy retained range')}
                onPress={() => {
                  const current = pendingCopyExport
                  void copyText(current.text).then(() => {
                    setExportNote(
                      uiText('{value0} copied', { value0: current.assessment.rangeLabel }),
                    )
                    setPendingCopyExport(null)
                  })
                }}
              />
              <Action
                secondary
                label={uiText('Cancel')}
                onPress={() => setPendingCopyExport(null)}
              />
            </View>
          }
        >
          <View style={{ gap: 12 }}>
            <Text style={styles.text}>{pendingCopyExport.assessment.rangeLabel}</Text>
            {pendingCopyExport.assessment.warning && (
              <Text accessibilityRole="alert" style={styles.muted}>
                {pendingCopyExport.assessment.warning}
              </Text>
            )}
            {pendingCopyExport.showFull && pendingCopyExport.fullLogText !== null && (
              <View
                style={{
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 8,
                  padding: 8,
                }}
              >
                <Text selectable style={{ fontSize: 12 }}>
                  {pendingCopyExport.fullLogText}
                </Text>
              </View>
            )}
          </View>
        </Sheet>
      )}
    </View>
  )
}
