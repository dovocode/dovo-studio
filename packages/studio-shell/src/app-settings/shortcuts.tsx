import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useState } from 'react'
import {
  collectGlobalShortcutBindings,
  conflictsForGlobalShortcut,
  detectGlobalShortcutConflicts,
  taskLauncherShortcuts,
  type DesktopPaletteSettings,
  type PaletteState,
} from '@dovo/protocol'
import {
  applicationShortcuts,
  applicationShortcutLabel,
  captureApplicationShortcut,
  shortcutConflict,
  updateAppPreferences,
  useAppPreferences,
  useStudioHost,
  type ApplicationShortcut,
} from '@dovo/studio-core'
import { Button, Input } from '@dovo/studio-ui'
import { AlertTriangle, Search } from 'lucide-react'
import { SettingRow, SettingsGroup, SettingsPage } from './layout'
import { SettingsSelect } from './settings-select'
import { GlobalHotkeyInput, formatGlobalShortcut } from './hotkey-input'

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = mac ? '⌘' : 'Ctrl'
type ShortcutFilter = 'all' | 'system' | 'app' | 'custom'

function Keys({ keys }: { keys: string }) {
  return (
    <span className="flex flex-wrap justify-end gap-1">
      <span className="sr-only">{keys.replaceAll('+', ' plus ')}</span>
      {keys.split('+').map((key) => (
        <kbd
          aria-hidden="true"
          key={key}
          className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs"
        >
          {key}
        </kbd>
      ))}
    </span>
  )
}

export default function KeyboardShortcuts() {
  const uiText = useInterfaceText()

  const { sendWith, taskLauncherShortcut, shortcutOverrides } = useAppPreferences()
  const { taskLauncher, navigate } = useStudioHost()
  const [filter, setFilter] = useState<ShortcutFilter>('all')
  const [shortcutQuery, setShortcutQuery] = useState('')
  const [error, setError] = useState('')
  const [globalError, setGlobalError] = useState('')
  const [paletteState, setPaletteState] = useState<PaletteState | null>(null)
  const [savingGlobal, setSavingGlobal] = useState(false)

  useEffect(() => {
    const paletteApi = taskLauncher?.paletteSettings ?? taskLauncher?.palette
    if (!paletteApi) return
    let active = true
    void paletteApi({ action: 'read' })
      .then((next) => {
        if (active) setPaletteState(next)
      })
      .catch(() => {
        // Keep the rest of Keyboard shortcuts usable when the palette bridge is mocked or unavailable.
      })
    return () => {
      active = false
    }
  }, [taskLauncher])

  const save = (value: typeof shortcutOverrides) =>
    setError(
      updateAppPreferences({ shortcutOverrides: value })
        ? ''
        : 'Could not save shortcuts on this device. Retry in Settings.',
    )

  const savePaletteShortcut = async (
    field:
      | 'shortcut'
      | 'historyShortcut'
      | 'aiShortcut'
      | 'selectionShortcut'
      | 'dictationShortcut',
    value: string,
  ) => {
    const paletteApi = taskLauncher?.paletteSettings ?? taskLauncher?.palette
    if (!paletteApi || !paletteState) return
    setSavingGlobal(true)
    setGlobalError('')
    try {
      const next: DesktopPaletteSettings = { ...paletteState.settings, [field]: value }
      setPaletteState(await paletteApi({ action: 'save', settings: next }))
    } catch (cause) {
      setGlobalError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSavingGlobal(false)
    }
  }

  const groups: [string, [string, string][]][] = [
    [
      'Everywhere',
      [
        ...(taskLauncherShortcut
          ? ([
              [
                'Open thread launcher (desktop)',
                taskLauncherShortcut.replace('CommandOrControl', mod),
              ],
            ] as [string, string][])
          : []),
      ],
    ],
    [
      'Composer',
      [
        ['Send message', sendWith === 'enter' ? 'Enter' : `${mod}+Enter`],
        ['New line', sendWith === 'enter' ? 'Shift+Enter' : 'Enter'],
        ['Switch rich text and Markdown source', `${mod}+Shift+M`],
        ['Bold (rich text)', `${mod}+B`],
        ['Italic (rich text)', `${mod}+I`],
        ['Inline code (rich text)', `${mod}+E`],
      ],
    ],
    [
      'Threads',
      [
        ['Next thread', 'Ctrl+Tab'],
        ['Previous thread', 'Ctrl+Shift+Tab'],
        ...(mac
          ? ([
              ['Next thread', '⌘+Shift+]'],
              ['Previous thread', '⌘+Shift+['],
            ] as [string, string][])
          : []),
        ['Stop the running agent', 'Esc'],
      ],
    ],
    [
      'Folder picker',
      [
        ['Choose the selected folder', `${mod}+Enter`],
        ['Edit the folder path', `${mod}+L`],
      ],
    ],
  ]

  const globalConflicts = useMemo(
    () =>
      detectGlobalShortcutConflicts(
        collectGlobalShortcutBindings({
          taskLauncherShortcut,
          paletteSettings: paletteState?.settings,
          apps: paletteState?.apps,
        }),
        mac,
      ),
    [taskLauncherShortcut, paletteState],
  )
  const queryNeedle = shortcutQuery.trim().toLowerCase()
  const matchesQuery = (...parts: Array<string | undefined>) =>
    !queryNeedle || parts.some((part) => (part ?? '').toLowerCase().includes(queryNeedle))

  const customCommandShortcuts = (paletteState?.settings.commands ?? []).filter(
    (entry) => entry.shortcut && matchesQuery(entry.name, entry.alias, entry.shortcut),
  )
  const appShortcuts = (paletteState?.settings.appKeys ?? [])
    .filter((entry) => entry.shortcut)
    .map((entry) => ({
      ...entry,
      name: paletteState?.apps.find((app) => app.id === entry.id)?.name ?? entry.id,
    }))
    .filter((entry) => matchesQuery(entry.name, entry.shortcut))

  const paletteShortcutRows = (
    [
      ['shortcut', 'Command palette'],
      ['historyShortcut', 'Clipboard history'],
      ['aiShortcut', 'Quick AI'],
      ['selectionShortcut', 'Quick AI with selection'],
      ['dictationShortcut', 'System-wide dictation'],
    ] as const
  ).filter(([field, label]) => matchesQuery(label, paletteState?.settings[field]))

  const matchingAppShortcutIds = (
    Object.keys(applicationShortcuts) as ApplicationShortcut[]
  ).filter((id) =>
    matchesQuery(applicationShortcuts[id].label, applicationShortcutLabel(id, shortcutOverrides)),
  )

  const filteredGroups = queryNeedle
    ? groups
        .map(
          ([title, rows]) =>
            [title, rows.filter(([label, keys]) => matchesQuery(title, label, keys))] as [
              string,
              [string, string][],
            ],
        )
        .filter(([, rows]) => rows.length > 0)
    : groups

  return (
    <SettingsPage
      local
      title={uiText('Keyboard shortcuts')}
      description="All system-wide, in-app, custom command, and app shortcuts on this device."
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline pb-2">
        {taskLauncher && (
          <div
            className="flex flex-wrap items-center gap-1"
            role="tablist"
            aria-label="Shortcut scope"
          >
            {(
              [
                ['all', 'All'],
                ['system', 'System-wide'],
                ['app', 'In Dovo'],
                ['custom', 'Custom & Apps'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                data-active={filter === id || undefined}
                aria-selected={filter === id}
                onClick={() => setFilter(id)}
                className="studio-pane-tab inline-flex h-7.5 items-center px-2.5 text-xs text-muted-foreground transition-colors data-[active]:text-foreground"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search
            size={13}
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Filter shortcuts"
            placeholder="Filter shortcuts…"
            className="h-8 pl-8 text-xs"
            value={shortcutQuery}
            onChange={(event) => setShortcutQuery(event.target.value)}
          />
        </div>
      </div>

      {globalConflicts.length > 0 && (
        <div
          role="alert"
          className="space-y-1 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          <p className="flex items-center gap-1.5 font-medium">
            <AlertTriangle size={14} aria-hidden="true" />
            {globalConflicts.length === 1
              ? '1 global shortcut conflict detected'
              : `${globalConflicts.length} global shortcut conflicts detected`}
          </p>
          {globalConflicts.map((conflict) => (
            <p key={conflict.canonical} className="text-micro text-destructive/90">
              {formatGlobalShortcut(conflict.bindings[0]?.raw ?? conflict.canonical)} is assigned to{' '}
              {conflict.bindings.map((entry) => entry.label).join(' and ')}. Change or clear one so
              both work reliably.
            </p>
          ))}
        </div>
      )}

      {taskLauncher && (filter === 'all' || filter === 'system') && (
        <SettingsGroup
          title={uiText('System-wide')}
          description="Global shortcuts that work from any application on this computer."
        >
          {globalError && (
            <p role="alert" className="px-4 py-2 text-xs text-destructive">
              {globalError}
            </p>
          )}
          {matchesQuery('Global new thread shortcut', taskLauncherShortcut) && (
            <SettingRow
              label={uiText('Global new thread shortcut')}
              description={
                conflictsForGlobalShortcut('launcher:new-thread', globalConflicts).length
                  ? `Conflicts with ${conflictsForGlobalShortcut(
                      'launcher:new-thread',
                      globalConflicts,
                    )
                      .map((entry) => entry.label)
                      .join(', ')}.`
                  : 'Open the desktop thread launcher from any app.'
              }
            >
              <SettingsSelect
                label={uiText('Global new thread shortcut')}
                value={taskLauncherShortcut || 'disabled'}
                options={[
                  ['CommandOrControl+Shift+Space', `${mod} + Shift + Space`],
                  ['CommandOrControl+Alt+N', `${mod} + Alt + N`],
                  ['disabled', 'Disabled'],
                ]}
                onChange={(value) => {
                  const shortcut = taskLauncherShortcuts.find(
                    (entry) => entry === (value === 'disabled' ? '' : value),
                  )
                  if (shortcut === undefined) return
                  updateAppPreferences({ taskLauncherShortcut: shortcut })
                  void taskLauncher.configure(shortcut).then(
                    (result) => setGlobalError(result.error ?? ''),
                    (cause: unknown) => setGlobalError(String(cause)),
                  )
                }}
              />
            </SettingRow>
          )}
          {paletteState &&
            paletteShortcutRows.map(([field, label]) => {
              const peers = conflictsForGlobalShortcut(`palette:${field}`, globalConflicts)
              return (
                <SettingRow
                  key={field}
                  label={label}
                  description={
                    peers.length
                      ? `Conflicts with ${peers.map((entry) => entry.label).join(', ')}.`
                      : undefined
                  }
                >
                  <GlobalHotkeyInput
                    label={label}
                    value={paletteState.settings[field] ?? ''}
                    disabled={savingGlobal}
                    onChange={(value) => void savePaletteShortcut(field, value)}
                  />
                </SettingRow>
              )
            })}
        </SettingsGroup>
      )}

      {(filter === 'all' || filter === 'app') && (
        <>
          <SettingsGroup title={uiText('Application shortcuts')}>
            <p className="px-4 py-2 text-xs text-muted-foreground">
              Select a shortcut field and press a key with Ctrl, Command or Alt. Changes apply on
              this device. Editors, terminals and open dialogs keep their keys.
            </p>
            {error && (
              <p role="alert" className="px-4 text-xs text-destructive">
                {error}
              </p>
            )}
            <div className="divide-y divide-border-hairline">
              {matchingAppShortcutIds.map((id) => (
                <div key={id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-xs">
                  <label className="min-w-48 flex-1" htmlFor={`shortcut-${id}`}>
                    {uiText(applicationShortcuts[id].label)}
                  </label>
                  <Input
                    id={`shortcut-${id}`}
                    className="h-8 w-40"
                    readOnly
                    value={applicationShortcutLabel(id, shortcutOverrides)}
                    onKeyDown={(event) => {
                      if (event.key === 'Tab') return
                      event.preventDefault()
                      event.stopPropagation()
                      if (event.nativeEvent.isComposing || event.repeat) return
                      const binding = captureApplicationShortcut(event)
                      if (!binding) {
                        setError(
                          'Press a key with Ctrl, Command or Alt. Use Unassign to remove a shortcut.',
                        )
                        return
                      }
                      const conflict = shortcutConflict(id, binding, shortcutOverrides)
                      if (conflict) {
                        setError(conflict)
                        return
                      }
                      save({ ...shortcutOverrides, [id]: binding })
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      save({ ...shortcutOverrides, [id]: null })
                    }}
                  >
                    Unassign
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={shortcutOverrides[id] === undefined}
                    onClick={() => {
                      const conflict = shortcutConflict(
                        id,
                        applicationShortcuts[id].binding,
                        shortcutOverrides,
                      )
                      if (conflict) {
                        setError(conflict)
                        return
                      }
                      const next = { ...shortcutOverrides }
                      delete next[id]
                      save(next)
                    }}
                  >
                    {uiText('Reset')}
                  </Button>
                </div>
              ))}
            </div>
            <Button
              className="m-4"
              size="sm"
              variant="outline"
              onClick={() => {
                save({})
              }}
            >
              Reset all application shortcuts
            </Button>
          </SettingsGroup>
          {filteredGroups.map(([title, rows]) => (
            <SettingsGroup key={title} title={title}>
              <table className="w-full text-xs">
                <caption className="sr-only">{title} keyboard shortcuts</caption>
                <thead className="sr-only">
                  <tr>
                    <th scope="col">Action</th>
                    <th scope="col">Shortcut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-hairline">
                  {rows.map(([label, keys]) => (
                    <tr key={`${label}${keys}`}>
                      <th scope="row" className="px-4 py-3 text-left font-normal">
                        {label}
                      </th>
                      <td className="px-4 py-3">
                        <Keys keys={keys} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </SettingsGroup>
          ))}
        </>
      )}

      {taskLauncher && (filter === 'all' || filter === 'custom') && (
        <SettingsGroup
          title={uiText('Custom command & app shortcuts')}
          description="Shortcuts assigned to custom launcher commands and desktop apps."
        >
          {customCommandShortcuts.length === 0 && appShortcuts.length === 0 ? (
            <p className="px-4 py-3 text-xs text-muted-foreground">
              No custom command or application shortcuts assigned yet.
            </p>
          ) : (
            <div className="divide-y divide-border-hairline text-xs">
              {customCommandShortcuts.map((entry) => (
                <div key={entry.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <span>{entry.name}</span>
                  <Keys keys={formatGlobalShortcut(entry.shortcut)} />
                </div>
              ))}
              {appShortcuts.map((entry) => (
                <div key={entry.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <span>{entry.name}</span>
                  <Keys keys={formatGlobalShortcut(entry.shortcut)} />
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2 px-4 py-3">
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate({ viewId: 'launcher-settings', entityId: 'tab:commands' })}
            >
              Edit command shortcuts
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate({ viewId: 'launcher-settings', entityId: 'tab:apps' })}
            >
              Edit app shortcuts
            </Button>
          </div>
        </SettingsGroup>
      )}
    </SettingsPage>
  )
}
