import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  collectGlobalShortcutBindings,
  conflictsForGlobalShortcut,
  detectGlobalShortcutConflicts,
  randomUUID,
  type DesktopPaletteSettings,
  type PaletteState,
} from '@dovo/protocol'
import { useAppPreferences, useStudioHost, type StudioViewProps } from '@dovo/studio-core'
import { Badge, Button, Input, Kbd, Textarea } from '@dovo/studio-ui'
import { AlertTriangle, Plus, Search, Trash2, X } from 'lucide-react'
import { Segmented, SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'
import { SettingsSelect } from './settings-select'
import { GlobalHotkeyInput, formatGlobalShortcut } from './hotkey-input'

type LauncherTab = 'overview' | 'clipboard' | 'commands' | 'apps' | 'intelligence'
type PaletteCommand = DesktopPaletteSettings['commands'][number]

const TABS: readonly { id: LauncherTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'clipboard', label: 'Clipboard' },
  { id: 'commands', label: 'Commands & Snippets' },
  { id: 'apps', label: 'Apps' },
  { id: 'intelligence', label: 'Intelligence' },
]

const FIELD_TO_TAB: Readonly<Record<string, LauncherTab>> = {
  'Command palette': 'overview',
  'Clipboard history': 'overview',
  'Quick AI': 'overview',
  'Quick AI with selection': 'overview',
  'System-wide dictation': 'overview',
  'Paste dictated text automatically into the active app': 'overview',
  'Remember copied text': 'clipboard',
  'Skip likely tokens, keys and passwords in new copies': 'clipboard',
  'Share only selected copies': 'clipboard',
  'Keep for': 'clipboard',
  'Skip copies from these apps': 'clipboard',
  'Links, prompts, AI commands and snippets': 'commands',
  'Send search text immediately with Tab': 'intelligence',
  'Suggest threads, terminals and automations that need attention': 'intelligence',
  'Learn my frequent commands on this desktop': 'intelligence',
  'Use context from the previous window': 'intelligence',
}

function initialTabFor(entityId?: string): LauncherTab {
  if (!entityId) return 'overview'
  if (entityId.startsWith('tab:')) {
    const candidate = entityId.slice(4) as LauncherTab
    if (TABS.some((tab) => tab.id === candidate)) return candidate
  }
  if (entityId.startsWith('setting:')) {
    const label = entityId.slice(8)
    if (label in FIELD_TO_TAB) return FIELD_TO_TAB[label]!
  }
  return 'overview'
}

const STARTER_QUICKLINKS = [
  ['gh', 'GitHub Search', 'https://github.com/search?q={query}'],
  ['npm', 'npm Package', 'https://www.npmjs.com/search?q={query}'],
  ['mdn', 'MDN Docs', 'https://developer.mozilla.org/en-US/search?q={query}'],
  ['g', 'Google', 'https://www.google.com/search?q={query}'],
  ['so', 'Stack Overflow', 'https://stackoverflow.com/search?q={query}'],
] as const

export default function LauncherSettings({ entityId, navigationKey }: StudioViewProps) {
  const uiText = useInterfaceText()

  const { taskLauncher, navigate } = useStudioHost()
  const { taskLauncherShortcut } = useAppPreferences()
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
  const paletteApi = taskLauncher?.paletteSettings ?? taskLauncher?.palette
  const [tab, setTab] = useState<LauncherTab>(() => initialTabFor(entityId))
  const [state, setState] = useState<PaletteState | null>(null)
  const [loading, setLoading] = useState(Boolean(paletteApi))
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [excludedDraft, setExcludedDraft] = useState('')
  const [commandFilter, setCommandFilter] = useState<'all' | PaletteCommand['kind']>('all')
  const [commandQuery, setCommandQuery] = useState('')
  const [appQuery, setAppQuery] = useState('')
  const [showAllApps, setShowAllApps] = useState(false)
  const [editor, setEditor] = useState<PaletteCommand | null>(null)

  useEffect(() => {
    setTab(initialTabFor(entityId))
  }, [entityId, navigationKey])

  const load = useCallback(async () => {
    if (!paletteApi) return
    setLoading(true)
    setError('')
    try {
      const next = await paletteApi({ action: 'read' })
      setState(next)
      setExcludedDraft(next.settings.excluded.join(', '))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [paletteApi])

  useEffect(() => {
    void load()
  }, [load])

  const commit = useCallback(
    async (patch: Partial<DesktopPaletteSettings>, message = 'Saved on this computer.') => {
      if (!paletteApi || !state) return
      const nextSettings: DesktopPaletteSettings = { ...state.settings, ...patch }
      setSaving(true)
      setError('')
      setNotice('')
      try {
        const updated = await paletteApi({
          action: 'save',
          settings: nextSettings,
        })
        setState(updated)
        setExcludedDraft(updated.settings.excluded.join(', '))
        setNotice(message)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setSaving(false)
      }
    },
    [paletteApi, state],
  )

  const filteredCommands = useMemo(() => {
    if (!state) return []
    const needle = commandQuery.trim().toLowerCase()
    return state.settings.commands.filter((item) => {
      if (commandFilter !== 'all' && item.kind !== commandFilter) return false
      if (!needle) return true
      return `${item.name} ${item.alias ?? ''} ${item.value}`.toLowerCase().includes(needle)
    })
  }, [state, commandFilter, commandQuery])

  const filteredApps = useMemo(() => {
    if (!state) return []
    const needle = appQuery.trim().toLowerCase()
    return state.apps.filter((app) => {
      if (!needle) return true
      return `${app.name} ${(app.aliases ?? []).join(' ')}`.toLowerCase().includes(needle)
    })
  }, [state, appQuery])

  if (!paletteApi) {
    return (
      <SettingsPage
        local
        title={uiText('Launcher')}
        description="System-wide command palette, clipboard history, custom snippets, and quicklinks are available in the Dovo Studio desktop app."
      >
        <SettingsGroup title={uiText('Desktop only')}>
          <p className="px-4 py-3 text-xs text-muted-foreground">
            Open Dovo Studio on macOS, Windows, or Linux to configure global shortcuts, clipboard
            history, snippets, and app shortcuts.
          </p>
        </SettingsGroup>
      </SettingsPage>
    )
  }

  const settings = state?.settings
  const globalConflicts = useMemo(
    () =>
      detectGlobalShortcutConflicts(
        collectGlobalShortcutBindings({
          taskLauncherShortcut,
          paletteSettings: settings,
          apps: state?.apps,
        }),
        mac,
      ),
    [taskLauncherShortcut, settings, state?.apps, mac],
  )
  const excludedDirty =
    settings !== undefined && excludedDraft.trim() !== settings.excluded.join(', ').trim()

  return (
    <SettingsPage
      local
      title={uiText('Launcher')}
      description="System command palette, clipboard history, custom commands, apps, and ranking on this computer."
    >
      <div
        role="tablist"
        aria-label={uiText('Launcher')}
        className="flex flex-wrap items-center gap-1 border-b border-border-hairline pb-2"
      >
        {TABS.map((entry) => {
          const active = tab === entry.id
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              data-active={active || undefined}
              aria-selected={active}
              onClick={() => setTab(entry.id)}
              className="studio-pane-tab inline-flex h-7.5 items-center px-2.5 text-xs text-muted-foreground transition-colors data-[active]:text-foreground"
            >
              {entry.label}
              {entry.id === 'commands' && settings ? ` (${settings.commands.length})` : ''}
            </button>
          )
        })}
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      )}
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
              {conflict.bindings.map((entry) => entry.label).join(' and ')}.
            </p>
          ))}
        </div>
      )}

      {loading && !settings ? (
        <p className="text-xs text-muted-foreground">Loading launcher settings…</p>
      ) : (
        settings && (
          <>
            {tab === 'overview' && (
              <>
                <SettingsGroup
                  title={uiText('Global shortcuts')}
                  description="Press a function key, or Command/Ctrl/Alt with a letter, number, or Space. Backspace clears a shortcut."
                >
                  {(
                    [
                      ['shortcut', 'Command palette'],
                      ['historyShortcut', 'Clipboard history'],
                      ['aiShortcut', 'Quick AI'],
                      ['selectionShortcut', 'Quick AI with selection'],
                      ['dictationShortcut', 'System-wide dictation'],
                    ] as const
                  ).map(([field, label]) => {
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
                          value={settings[field] ?? ''}
                          disabled={saving}
                          onChange={(value) => void commit({ [field]: value })}
                        />
                      </SettingRow>
                    )
                  })}
                  <SettingRow
                    label={uiText('All keyboard shortcuts')}
                    description="Manage system-wide hotkeys, in-app shortcuts, custom commands, and app shortcuts together."
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate({ viewId: 'shortcuts' })}
                    >
                      Manage all shortcuts
                    </Button>
                  </SettingRow>
                </SettingsGroup>

                <SettingsGroup title={uiText('System-wide dictation')}>
                  <SettingRow
                    label={uiText('Paste dictated text automatically into the active app')}
                    description="Press your system-wide dictation shortcut from any app to speak, and press it again (or Enter) to paste at the cursor."
                  >
                    <Toggle
                      label={uiText('Paste dictated text automatically into the active app')}
                      checked={settings.dictationAutoPaste !== false}
                      disabled={saving}
                      onChange={(dictationAutoPaste) => void commit({ dictationAutoPaste })}
                    />
                  </SettingRow>
                  <SettingRow
                    label={uiText('Speech model & default device')}
                    description="Configure your default dictation device, SOTA speech model, and recognition language."
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate({ viewId: 'speech-settings' })}
                    >
                      Open Speech & dictation
                    </Button>
                  </SettingRow>
                </SettingsGroup>

                {state.status && (
                  <SettingsGroup title={uiText('Storage & privacy')}>
                    <p className="px-4 py-3 text-xs text-muted-foreground">{state.status}</p>
                  </SettingsGroup>
                )}
              </>
            )}

            {tab === 'clipboard' && (
              <SettingsGroup
                title={uiText('Clipboard history & privacy')}
                description="All clipboard capture, retention, sensitive-copy filtering, and exclusions on this computer."
              >
                <SettingRow
                  label={uiText('Remember copied text')}
                  description="Up to 100 items per history, 8,000 characters each. Unknown apps are skipped when exclusions are set."
                >
                  <Toggle
                    label={uiText('Remember copied text')}
                    checked={settings.capture}
                    disabled={saving}
                    onChange={(capture) => void commit({ capture })}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Skip likely tokens, keys and passwords in new copies')}
                  description="Avoid storing strings that look like API keys, secrets, or credentials."
                >
                  <Toggle
                    label={uiText('Skip likely tokens, keys and passwords in new copies')}
                    checked={settings.skipSensitive !== false}
                    disabled={saving}
                    onChange={(skipSensitive) => void commit({ skipSensitive })}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Share only selected copies')}
                  description="Keep new copies local until you explicitly share them from Clipboard history."
                >
                  <Toggle
                    label={uiText('Share only selected copies')}
                    checked={settings.selectiveSync === true}
                    disabled={saving}
                    onChange={(selectiveSync) => void commit({ selectiveSync })}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Keep for')}
                  description="Automatically expire older clipboard items."
                >
                  <SettingsSelect
                    label={uiText('Keep for')}
                    value={String(settings.days)}
                    disabled={saving}
                    options={[
                      ['1', '24 hours'],
                      ['7', '7 days'],
                      ['30', '30 days'],
                    ]}
                    onChange={(value) =>
                      void commit({ days: value === '1' ? 1 : value === '7' ? 7 : 30 })
                    }
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Skip copies from these apps')}
                  description="Comma-separated app or process names (e.g. 1Password, Bitwarden)."
                >
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Input
                      aria-label={uiText('Skip copies from these apps')}
                      className="h-8 w-56 text-xs"
                      value={excludedDraft}
                      onChange={(event) => setExcludedDraft(event.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving || !excludedDirty}
                      onClick={() =>
                        void commit({
                          excluded: excludedDraft
                            .split(',')
                            .map((entry) => entry.trim())
                            .filter(Boolean),
                        })
                      }
                    >
                      {uiText('Save')}
                    </Button>
                  </div>
                </SettingRow>
                {state.canClear && (
                  <SettingRow
                    label={uiText('Clear clipboard history')}
                    description="Remove all saved clipboard entries on this computer."
                  >
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving}
                      onClick={async () => {
                        setSaving(true)
                        setError('')
                        try {
                          const updated = await paletteApi({ action: 'clear' })
                          setState(updated)
                          setNotice('Clipboard history cleared.')
                        } catch (cause) {
                          setError(cause instanceof Error ? cause.message : String(cause))
                        } finally {
                          setSaving(false)
                        }
                      }}
                    >
                      {uiText('Clear history')}
                    </Button>
                  </SettingRow>
                )}
              </SettingsGroup>
            )}

            {tab === 'commands' && (
              <SettingsGroup
                title={uiText('Links, prompts, AI commands and snippets')}
                description="Reusable commands accessible from the system command palette via search, alias, or global shortcut."
              >
                <div className="space-y-2.5 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-48 flex-1">
                      <Search
                        size={13}
                        aria-hidden="true"
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                      />
                      <Input
                        aria-label="Filter commands"
                        placeholder="Filter commands…"
                        className="h-8 pl-8 text-xs"
                        value={commandQuery}
                        onChange={(event) => setCommandQuery(event.target.value)}
                      />
                    </div>
                    <Segmented
                      label="Command type"
                      value={commandFilter}
                      options={[
                        ['all', uiText('All')],
                        ['snippet', 'Snippets'],
                        ['link', 'Quicklinks'],
                        ['prompt', 'Prompts'],
                        ['ai', 'AI'],
                      ]}
                      onChange={setCommandFilter}
                    />
                  </div>
                  {!editor && (
                    <div className="flex flex-wrap gap-1.5">
                      {(['link', 'prompt', 'ai', 'snippet'] as const).map((kind) => (
                        <Button
                          key={kind}
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              kind,
                              name: '',
                              value: '',
                              shortcut: '',
                              id: randomUUID(),
                            })
                          }
                        >
                          <Plus size={12} /> Add {kind === 'ai' ? 'AI command' : kind}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>

                {editor && (
                  <div className="space-y-2.5 bg-surface-l3/50 px-4 py-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">
                        {settings.commands.some((c) => c.id === editor.id)
                          ? `Edit ${editor.kind}`
                          : `New ${editor.kind === 'ai' ? 'AI command' : editor.kind}`}
                      </span>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Cancel editing command"
                        onClick={() => setEditor(null)}
                      >
                        <X size={14} />
                      </Button>
                    </div>
                    <Input
                      aria-label="Command name"
                      placeholder={uiText('Name')}
                      value={editor.name}
                      onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                    />
                    <Textarea
                      aria-label="Command value"
                      rows={3}
                      className="text-xs"
                      placeholder={
                        editor.kind === 'link'
                          ? 'https://example.com/search?q={query}'
                          : editor.kind === 'ai'
                            ? 'Instructions for Quick AI'
                            : editor.kind === 'snippet'
                              ? 'Text to copy'
                              : 'Prompt to review before sending'
                      }
                      value={editor.value}
                      onChange={(event) => setEditor({ ...editor, value: event.target.value })}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        aria-label="Command alias"
                        className="h-8 w-32 font-mono text-xs"
                        maxLength={32}
                        placeholder="Alias (e.g. gh)"
                        value={editor.alias ?? ''}
                        onChange={(event) => setEditor({ ...editor, alias: event.target.value })}
                      />
                      <GlobalHotkeyInput
                        label="Command shortcut"
                        value={editor.shortcut}
                        onChange={(shortcut) => setEditor({ ...editor, shortcut })}
                      />
                      <div className="ml-auto flex items-center gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setEditor(null)}>
                          {uiText('Cancel')}
                        </Button>
                        <Button
                          size="sm"
                          disabled={saving || !editor.name.trim() || !editor.value.trim()}
                          onClick={() => {
                            const cleanAlias = editor.alias?.trim()
                            const nextItem: PaletteCommand = cleanAlias
                              ? { ...editor, alias: cleanAlias }
                              : { ...editor, alias: undefined }
                            void commit({
                              commands: [
                                ...settings.commands.filter((c) => c.id !== editor.id),
                                nextItem,
                              ],
                            }).then(() => setEditor(null))
                          }}
                        >
                          Save command
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {filteredCommands.length === 0 ? (
                  <p className="px-4 py-3 text-xs text-muted-foreground">
                    No matching commands yet.
                  </p>
                ) : (
                  <div className="divide-y divide-border-hairline">
                    {filteredCommands.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-2 px-4 py-2 text-xs hover:bg-control-hover/60"
                      >
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left hover:underline"
                          onClick={() => setEditor(item)}
                        >
                          <span className="font-medium">{item.name}</span>
                          <span className="ml-2 text-muted-foreground">({item.kind})</span>
                        </button>
                        {item.alias && (
                          <Badge variant="secondary" className="font-mono text-micro">
                            {item.alias}
                          </Badge>
                        )}
                        {item.shortcut && <Kbd>{formatGlobalShortcut(item.shortcut)}</Kbd>}
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Remove ${item.name}`}
                          disabled={saving}
                          onClick={() =>
                            void commit({
                              commands: settings.commands.filter((c) => c.id !== item.id),
                              pinned: settings.pinned?.filter((id) => id !== item.id),
                            })
                          }
                        >
                          <Trash2 size={13} />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5">
                  <span className="text-micro text-muted-foreground">Starter quicklinks:</span>
                  {STARTER_QUICKLINKS.filter(
                    ([alias]) =>
                      !settings.commands.some((c) => c.alias?.trim().toLowerCase() === alias),
                  ).map(([alias, name, value]) => (
                    <Button
                      key={alias}
                      size="sm"
                      variant="ghost"
                      className="h-6 gap-1 border border-border-hairline px-2 text-micro"
                      disabled={saving}
                      onClick={() =>
                        void commit({
                          commands: [
                            ...settings.commands,
                            { id: randomUUID(), kind: 'link', name, value, shortcut: '', alias },
                          ],
                        })
                      }
                    >
                      <Plus size={11} />
                      <span className="font-mono">{alias}</span> {name}
                    </Button>
                  ))}
                </div>
              </SettingsGroup>
            )}

            {tab === 'apps' && (
              <SettingsGroup
                title={uiText('Applications')}
                description="Hide apps from launcher search or bind a global shortcut to open or focus an app."
              >
                <div className="px-4 py-3">
                  <div className="relative">
                    <Search
                      size={13}
                      aria-hidden="true"
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      aria-label="Filter applications"
                      placeholder="Filter applications…"
                      className="h-8 pl-8 text-xs"
                      value={appQuery}
                      onChange={(event) => setAppQuery(event.target.value)}
                    />
                  </div>
                </div>
                {filteredApps.length === 0 ? (
                  <p className="px-4 py-3 text-xs text-muted-foreground">No applications found.</p>
                ) : (
                  <>
                    <div className="divide-y divide-border-hairline">
                      {filteredApps
                        .slice(0, appQuery.trim() || showAllApps ? 120 : 20)
                        .map((app) => {
                          const hidden = settings.hidden.includes(app.id)
                          const binding =
                            settings.appKeys.find((entry) => entry.id === app.id)?.shortcut ?? ''
                          return (
                            <div key={app.id} className="flex items-center gap-2 px-4 py-2 text-xs">
                              <span
                                className={`min-w-0 flex-1 truncate ${hidden ? 'text-muted-foreground line-through' : ''}`}
                              >
                                {app.name}
                              </span>
                              <GlobalHotkeyInput
                                label={`Shortcut for ${app.name}`}
                                value={binding}
                                disabled={saving}
                                onChange={(shortcut) =>
                                  void commit({
                                    appKeys: [
                                      ...settings.appKeys.filter((entry) => entry.id !== app.id),
                                      ...(shortcut ? [{ id: app.id, shortcut }] : []),
                                    ],
                                  })
                                }
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={saving}
                                onClick={() =>
                                  void commit({
                                    hidden: hidden
                                      ? settings.hidden.filter((id) => id !== app.id)
                                      : [...settings.hidden, app.id],
                                  })
                                }
                              >
                                {hidden ? uiText('Show') : uiText('Hide')}
                              </Button>
                            </div>
                          )
                        })}
                    </div>
                    {!appQuery.trim() && filteredApps.length > 20 && (
                      <div className="border-t border-border-hairline px-4 py-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => setShowAllApps((value) => !value)}
                        >
                          {showAllApps
                            ? uiText('Show fewer')
                            : uiText('Show all ({value0})', {
                                value0: Math.min(filteredApps.length, 120),
                              })}
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </SettingsGroup>
            )}

            {tab === 'intelligence' && (
              <SettingsGroup
                title={uiText('Ranking & suggestions')}
                description="Control Quick AI Tab behavior, proactive suggestions, local command learning, and window context."
              >
                <SettingRow
                  label={uiText('Send search text immediately with Tab')}
                  description="By default Tab opens Quick AI for review. Enable this to send to the active computer’s first available model."
                >
                  <Toggle
                    label={uiText('Send search text immediately with Tab')}
                    checked={settings.aiTab ?? false}
                    disabled={saving}
                    onChange={(aiTab) => void commit({ aiTab })}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Suggest threads, terminals and automations that need attention')}
                  description="Surface items waiting on your input at the top of the launcher."
                >
                  <Toggle
                    label={uiText('Suggest threads, terminals and automations that need attention')}
                    checked={settings.suggestions !== false}
                    disabled={saving}
                    onChange={(suggestions) => void commit({ suggestions })}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Learn my frequent commands on this desktop')}
                  description="Uses the last 128 choices for up to 30 days. Turning off forgets previous usage."
                >
                  <Toggle
                    label={uiText('Learn my frequent commands on this desktop')}
                    checked={settings.learn === true}
                    disabled={saving}
                    onChange={(learn) => void commit({ learn })}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Use context from the previous window')}
                  description="Read the app and available title, file, or URL when the launcher opens. Review before sharing."
                >
                  <Toggle
                    label={uiText('Use context from the previous window')}
                    checked={settings.appContext === true}
                    disabled={saving}
                    onChange={(appContext) => void commit({ appContext })}
                  />
                </SettingRow>
                {!!settings.dismissed?.length && (
                  <SettingRow
                    label={uiText('Dismissed suggestions')}
                    description={`${settings.dismissed.length} suggestion(s) currently hidden.`}
                  >
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saving}
                      onClick={() =>
                        void commit({ dismissed: [] }, 'Dismissed suggestions restored.')
                      }
                    >
                      Restore dismissed suggestions
                    </Button>
                  </SettingRow>
                )}
              </SettingsGroup>
            )}
          </>
        )
      )}
    </SettingsPage>
  )
}
