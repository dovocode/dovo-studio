import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Sheet } from '../ui/layout/sheet'
import { Choice } from '../ui/controls/choice'
import {
  MAX_TERMINAL_PANES,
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
import { triggerSelectionHaptic } from '../ui/haptics'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { mobileTerminalFontSize } from './terminal-theme'
import {
  MOBILE_TERMINAL_MAX_FONT_SIZE,
  MOBILE_TERMINAL_MIN_FONT_SIZE,
  parseTerminalGroups,
  serializeTerminalGroups,
  stepMobileTerminalFontSize,
  terminalGroupsStorageKey,
} from './terminal-group-storage'
import { mobileTerminalStatus, useTerminalClock } from './terminal-liveliness'
import { TerminalProgress, TerminalTabs } from './terminal-tabs'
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
  liveliness: runtime.snapshot?.terminalLivelinessSupported === true,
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
  const { uiTextSize, terminalFontSize, terminalCustomFontSize } = useMobilePreferences()
  const effectiveFontSize = mobileTerminalFontSize({
    uiTextSize,
    terminalCustomFontSize,
    terminalFontSize,
  })

  const {
      allTerminals,
      terminalTurnsSupported,
      liveliness,
      terminalExportBufferSupported,
      terminalExportRangeSupported,
      repositories,
      computerName,
      connected,
      callEffect,
      connection,
    } = useSelectedRuntime(runtimeProvider, selectMobileTerminalPane),
    { busy, error, act } = useAction()
  const [more, setMore] = useApplicationState(false)
  const [searchOpen, setSearchOpen] = useApplicationState(false)
  const [searchQuery, setSearchQuery] = useApplicationState('')
  const searchRevision = useRef(0)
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
  const [savedGroups, setSavedGroupsState] = useApplicationState<TerminalGroup[]>([])
  const groupsStorageKey = terminalGroupsStorageKey(connection?.runtimeId, task.id)
  const groupsDirty = useRef(false)
  const setGroups = (next: TerminalGroup[]) => {
    groupsDirty.current = true
    setSavedGroupsState(next)
    void AsyncStorage.setItem(groupsStorageKey, serializeTerminalGroups(next)).catch(() => {})
  }
  useEffect(() => {
    let cancelled = false
    groupsDirty.current = false
    void AsyncStorage.getItem(groupsStorageKey)
      .then((raw) => {
        if (cancelled || groupsDirty.current) return
        setSavedGroupsState(parseTerminalGroups(raw))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [groupsStorageKey])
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
    setMore(false)
    searchRevision.current++
    setSearchMatches([])
    setSearchMatchesOpen(false)
  }, [scope, visible, active?.id])
  useEffect(() => {
    if (!exportNote) return
    const timeout = setTimeout(() => setExportNote(''), 3500)
    return () => clearTimeout(timeout)
  }, [exportNote])
  const view = terminalViewChange(active, terminalTurnsSupported)
  const renameTarget = terminals.find((terminal) => terminal.id === renaming)
  const groups = terminalGroups(
    savedGroups,
    terminals.map((terminal) => terminal.id),
  )
  const group = groups.find((group) => group.sessions.includes(active?.id ?? ''))
  const byId = new Map(terminals.map((terminal) => [terminal.id, terminal]))
  const ordered = groups.flatMap((tab) => tab.sessions.map((id) => byId.get(id)!))
  const now = useTerminalClock(ordered, visible && connected && liveliness)
  const tabs = ordered.map((terminal) => ({
    terminal,
    status: mobileTerminalStatus(terminal, terminals, connected, liveliness, now),
  }))
  const status = tabs.find((tab) => tab.terminal === active)?.status
  const askClose = (ids: string[]) => {
    if (!connected || !visible || busy || pendingClose.current) return
    setMore(false)
    const target: CloseTarget = {
      ids: [...ids],
      labels: ids.map((id) => byId.get(id)?.title ?? id),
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
  const openShell = (split?: TerminalGroup['layout'], overrideCheckoutId?: string) => {
    if (pendingClose.current) return
    setMore(false)
    act(() =>
      mobileWorkflow(function* () {
        const terminal = yield* callEffect(
          '/api/terminals',
          { taskId: task.id, checkoutId: (overrideCheckoutId ?? checkoutId) || undefined },
          responses.terminal,
        )
        if (split && active) setGroups(splitTerminal(groups, active.id, terminal.id, split))
        onSelect(terminal.id)
      }),
    )
  }
  const restartActiveShell = () => {
    if (!active || pendingClose.current) return
    setMore(false)
    const targetCheckout = active.checkoutId || checkoutId || undefined
    act(() =>
      mobileWorkflow(function* () {
        const terminal = yield* callEffect(
          '/api/terminals',
          { taskId: task.id, checkoutId: targetCheckout },
          responses.terminal,
        )
        if (group && group.sessions.length > 1) {
          setGroups(
            groups.map((item) =>
              item === group
                ? {
                    ...item,
                    sessions: item.sessions.map((id) => (id === active.id ? terminal.id : id)),
                  }
                : item,
            ),
          )
        }
        onSelect(terminal.id)
      }),
    )
  }
  const adjustTerminalFontSize = (delta: -1 | 1) => {
    const nextSize = stepMobileTerminalFontSize(effectiveFontSize, delta)
    triggerSelectionHaptic()
    updateMobilePreferences({ terminalCustomFontSize: true, terminalFontSize: nextSize })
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
  const copyBuffer = () => {
    if (!active) return
    setMore(false)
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
  const search = () => {
    if (!active || busy || !connected || !searchQuery.trim()) return
    const revision = ++searchRevision.current
    act(() =>
      mobileWorkflow(function* () {
        const result = yield* callEffect(
          '/api/terminals/search',
          { terminalId: active.id, query: searchQuery.trim() },
          terminalSearchResponseSchema,
        )
        if (revision !== searchRevision.current || selectedTerminal.current !== active.id) return
        setSearchMatches(result.matches)
        setSearchMatchIndex(0)
      }),
    )
  }
  const splitDisabled =
    !connected || busy || !shellReady || (group?.sessions.length ?? 0) >= MAX_TERMINAL_PANES
  const toggleSearch = () => {
    setMore(false)
    setSearchOpen((value) => !value)
    setSearchMatchesOpen(false)
  }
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
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 48,
          backgroundColor: colors.background,
        }}
      >
        <TerminalTabs tabs={tabs} selected={active?.id} visible={visible} onSelect={onSelect} />
        <IconButton
          icon="add"
          label={uiText('New terminal')}
          disabled={!connected || busy || !shellReady}
          onPress={() => openShell()}
        />
        <IconButton
          icon="more"
          label={uiText('More')}
          selected={more}
          disabled={!active && !task.linkedCheckouts?.length}
          onPress={() => setMore((value) => !value)}
        />
      </View>
      {status && <TerminalProgress status={status} visible={visible} />}
      <View
        style={{
          display: more ? 'flex' : 'none',
          maxHeight: '45%',
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderColor: colors.border,
        }}
        accessibilityElementsHidden={!more}
        importantForAccessibility={more ? 'auto' : 'no-hide-descendants'}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 6, gap: 4 }}
        >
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

          {active && group && (
            <>
              <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                {[
                  computerName,
                  active.checkoutBranch ??
                    (active.checkoutId
                      ? task.linkedCheckouts?.find((link) => link.id === active.checkoutId)?.branch
                      : task.checkoutBranch),
                  status?.label,
                  status?.cwd,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  columnGap: 20,
                  alignItems: 'center',
                }}
              >
                <Action
                  compact
                  secondary
                  label={uiText('Split left/right')}
                  disabled={splitDisabled}
                  onPress={() => openShell('columns')}
                />
                <Action
                  compact
                  secondary
                  label={uiText('Split top/bottom')}
                  disabled={splitDisabled}
                  onPress={() => openShell('rows')}
                />
                <Action
                  compact
                  secondary
                  label={searchOpen ? uiText('Hide') : uiText('Search')}
                  disabled={!searchOpen && (!connected || busy)}
                  onPress={toggleSearch}
                />
                {terminalExportBufferSupported && (
                  <Action
                    compact
                    secondary
                    label={uiText('Copy')}
                    disabled={!connected || busy}
                    onPress={copyBuffer}
                  />
                )}
                {active.exited ? (
                  <Action
                    compact
                    secondary
                    label={uiText('Restart shell')}
                    disabled={!connected || busy || !shellReady}
                    onPress={restartActiveShell}
                  />
                ) : (
                  <Action
                    compact
                    secondary
                    label={uiText('Reconnect terminal')}
                    disabled={!connected}
                    onPress={() => {
                      setMore(false)
                      setReconnectTokens((tokens) => ({
                        ...tokens,
                        [active.id]: (tokens[active.id] ?? 0) + 1,
                      }))
                    }}
                  />
                )}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[styles.muted, { fontSize: 12 }]}>
                    {uiText('Font {value0}px', { value0: effectiveFontSize })}
                  </Text>
                  <Action
                    compact
                    secondary
                    label="A-"
                    disabled={effectiveFontSize <= MOBILE_TERMINAL_MIN_FONT_SIZE}
                    onPress={() => adjustTerminalFontSize(-1)}
                  />
                  <Action
                    compact
                    secondary
                    label="A+"
                    disabled={effectiveFontSize >= MOBILE_TERMINAL_MAX_FONT_SIZE}
                    onPress={() => adjustTerminalFontSize(1)}
                  />
                  {terminalCustomFontSize && (
                    <Action
                      compact
                      secondary
                      label={uiText('Reset')}
                      onPress={() => {
                        triggerSelectionHaptic()
                        updateMobilePreferences({ terminalCustomFontSize: false })
                      }}
                    />
                  )}
                </View>
                {view && (
                  <Action
                    compact
                    secondary
                    label={view.seen ? uiText('Mark read') : uiText('Mark unread')}
                    disabled={!connected || busy}
                    onPress={() => {
                      setMore(false)
                      act(() =>
                        callEffect(
                          '/api/terminals/update',
                          { id: active.id, view },
                          responses.terminal,
                        ),
                      )
                    }}
                  />
                )}
                {group.sessions.length === 1 && (
                  <Action
                    compact
                    secondary
                    label={uiText('Rename {value0}', { value0: active.title })}
                    disabled={!connected || busy}
                    onPress={() => {
                      setMore(false)
                      setRenaming(active.id)
                    }}
                  />
                )}
                <Action
                  compact
                  secondary
                  destructive
                  label={uiText('Close terminal tab {value0}', {
                    value0: groups.indexOf(group) + 1,
                  })}
                  disabled={!connected || busy}
                  onPress={() => askClose(group.sessions)}
                />
              </View>
              {group.sessions.length > 1 &&
                ordered
                  .filter((t) => group.sessions.includes(t.id))
                  .map((terminal) => (
                    <View key={terminal.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <Text numberOfLines={1} style={{ flex: 1 }}>
                        {terminal.title}
                      </Text>
                      <IconButton
                        icon="edit"
                        label={uiText('Rename {value0} pane', { value0: terminal.title })}
                        disabled={!connected || busy}
                        onPress={() => {
                          setMore(false)
                          setRenaming(terminal.id)
                        }}
                      />
                      <IconButton
                        icon="close"
                        label={uiText('Close {value0}', { value0: terminal.title })}
                        disabled={!connected || busy}
                        onPress={() => askClose([terminal.id])}
                      />
                    </View>
                  ))}
            </>
          )}
        </ScrollView>
      </View>
      <View style={{ paddingHorizontal: 8 }}>
        {active && searchOpen && (
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <SearchField
                  label={uiText('Search')}
                  value={searchQuery}
                  placeholder={uiText('Search')}
                  autoFocus
                  onSubmitEditing={search}
                  onChangeText={(value) => {
                    searchRevision.current++
                    setSearchQuery(value)
                    setSearchMatches([])
                  }}
                />
              </View>
              <IconButton
                icon="search"
                label={uiText('Search')}
                disabled={!connected || busy || !searchQuery.trim()}
                onPress={search}
              />
              <IconButton icon="close" label={uiText('Hide')} onPress={toggleSearch} />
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
        {active?.exited && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingVertical: 6,
            }}
          >
            <Text style={[styles.muted, { flex: 1, fontSize: 12 }]}>
              {uiText('Shell process exited.')}
            </Text>
            <Action
              compact
              label={uiText('Restart shell')}
              disabled={!connected || busy || !shellReady}
              onPress={restartActiveShell}
            />
          </View>
        )}
      </View>
      {active ? (
        <View
          style={{ flex: 1, minHeight: 0, flexDirection: layout === 'columns' ? 'row' : 'column' }}
        >
          {ordered
            .filter((terminal) => group?.sessions.includes(terminal.id))
            .map((terminal) => (
              <View
                key={terminal.id}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  borderWidth: (group?.sessions.length ?? 0) > 1 ? 1 : 0,
                  borderColor: terminal.id === active.id ? colors.accent : colors.border,
                }}
              >
                <TerminalSession
                  key={`${scope}:${terminal.id}`}
                  id={terminal.id}
                  readOnly={!!terminal.exited}
                  exited={terminal.exited}
                  reconnectToken={reconnectTokens[terminal.id]}
                  visible={visible}
                  covered={
                    more || searchMatchesOpen || !!renameTarget || !!closing || !!pendingCopyExport
                  }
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
