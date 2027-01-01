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
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'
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

export function buildStudioShortcutReferenceGroups({
  mod: modKey,
  mac: isMac,
  sendWith,
  taskLauncherShortcut,
}: {
  mod: string
  mac: boolean
  sendWith: 'enter' | 'mod-enter'
  taskLauncherShortcut: string
}): Array<[string, Array<[string, string]>]> {
  return [
    [
      'Everywhere',
      [
        ['Open command palette', `${modKey}+K`],
        ['Show keyboard shortcuts cheat sheet', `${modKey}+/`],
        ['Open Settings', `${modKey}+,`],
        ...(taskLauncherShortcut
          ? ([
              [
                'Open thread launcher (desktop)',
                taskLauncherShortcut.replace('CommandOrControl', modKey),
              ],
            ] as [string, string][])
          : []),
      ],
    ],
    [
      'Composer',
      [
        ['Send message', sendWith === 'enter' ? 'Enter' : `${modKey}+Enter`],
        ['New line', sendWith === 'enter' ? 'Shift+Enter' : 'Enter'],
        ['Switch rich text and Markdown source', `${modKey}+Shift+M`],
        ['Bold (rich text)', `${modKey}+B`],
        ['Italic (rich text)', `${modKey}+I`],
        ['Inline code (rich text)', `${modKey}+E`],
      ],
    ],
    [
      'Threads',
      [
        ['Next thread', 'Ctrl+Tab'],
        ['Previous thread', 'Ctrl+Shift+Tab'],
        ...(isMac
          ? ([
              ['Next thread', `${modKey}+Shift+]`],
              ['Previous thread', `${modKey}+Shift+[`],
            ] as [string, string][])
          : []),
        ['Find in thread', `${modKey}+F`],
        ['Cycle tool activity view', 'Ctrl+O'],
        ['Stop the running agent', 'Esc'],
      ],
    ],
    [
      'Unified & Activity Inbox',
      [
        ['Filter sidebar by type (All, Threads, Terminals, Browser)', '1 / 2 / 3 / 4'],
        ['Move between inbox items', 'j / k'],
        ['Open focused inbox item', 'o'],
        ['Focus inline reply or toggle read', 'r'],
        ['Toggle read / unread', 'u'],
      ],
    ],
    [
      'Browser mode',
      [
        ['Focus address bar & search bangs', `${modKey}+L`],
        ['New tab', `${modKey}+T`],
        ['Close active tab', `${modKey}+W`],
        ['Find in page', `${modKey}+F`],
        ['Next / previous page match', `${modKey}+G / ${modKey}+Shift+G`],
        ['Back / forward', `${modKey}+[ / ${modKey}+]`],
        ['Reload page', `${modKey}+R`],
        ['Zoom in / out / reset', `${modKey}+= / ${modKey}+- / ${modKey}+0`],
      ],
    ],
    [
      'Terminal mode',
      [
        ['Find in terminal buffer', `${modKey}+F`],
        ['Previous / next find query', 'ArrowUp / ArrowDown'],
        ['Zoom terminal font in / out / reset', `${modKey}+= / ${modKey}+- / ${modKey}+0`],
      ],
    ],
    [
      'Diff Review & Files',
      [
        ['Next / previous changed file', 'j / k'],
        ['Next / previous unviewed file', 'n / p'],
        ['Next / previous diff hunk', '] / ['],
        ['Toggle current file viewed', 'v'],
        ['Stage or unstage current file', 's'],
        ['Focus commit message', 'c'],
        ['Toggle review shortcuts popover', '?'],
        ['Find in file viewer', `${modKey}+F`],
        ['Go to line in file viewer', `${modKey}+G`],
      ],
    ],
    [
      'Folder picker',
      [
        ['Choose the selected folder', `${modKey}+Enter`],
        ['Edit the folder path', `${modKey}+L`],
      ],
    ],
  ]
}

export function ShortcutsCheatsheetDialog({
  open,
  onOpenChange,
  onOpenSettings,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenSettings: () => void
}) {
  const uiText = useInterfaceText()
  const { sendWith, taskLauncherShortcut } = useAppPreferences()
  const [query, setQuery] = useState('')
  const groups = useMemo(
    () =>
      buildStudioShortcutReferenceGroups({
        mod,
        mac,
        sendWith,
        taskLauncherShortcut,
      }),
    [sendWith, taskLauncherShortcut],
  )
  const needle = query.trim().toLowerCase()
  const filteredGroups = useMemo(() => {
    if (!needle) return groups
    return groups
      .map(
        ([title, rows]) =>
          [
            title,
            rows.filter(
              ([label, keys]) =>
                title.toLowerCase().includes(needle) ||
                label.toLowerCase().includes(needle) ||
                keys.toLowerCase().includes(needle),
            ),
          ] as [string, [string, string][]],
      )
      .filter(([, rows]) => rows.length > 0)
  }, [groups, needle])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[82dvh] max-w-2xl flex-col gap-3 overflow-hidden p-4">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2">
            <DialogTitle className="text-sm">{uiText('Keyboard shortcuts')}</DialogTitle>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onOpenSettings}>
              Customize in Settings
            </Button>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Quick reference across Workspace, Browser, Terminal, and Diff Review.
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search
            size={13}
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Filter shortcut cheat sheet"
            placeholder="Filter shortcuts…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-8 pl-8 text-xs"
          />
        </div>
        <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
          {filteredGroups.map(([title, rows]) => (
            <section
              key={title}
              className="space-y-1.5 rounded-lg border border-border-hairline bg-surface-l2/50 p-3"
            >
              <h3 className="text-xs font-semibold text-ink-primary">{title}</h3>
              <dl className="space-y-1.5 text-xs">
                {rows.map(([label, keys]) => (
                  <div
                    key={`${title}:${label}:${keys}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <dt className="min-w-0 text-ink-secondary">{label}</dt>
                    <dd className="shrink-0">
                      <Keys keys={keys} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          {filteredGroups.length === 0 && (
            <p className="col-span-full p-4 text-center text-xs text-muted-foreground">
              No shortcuts match &ldquo;{query}&rdquo;.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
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

  const groups = useMemo(
    () =>
      buildStudioShortcutReferenceGroups({
        mod,
        mac,
        sendWith,
        taskLauncherShortcut,
      }),
    [sendWith, taskLauncherShortcut],
  )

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
