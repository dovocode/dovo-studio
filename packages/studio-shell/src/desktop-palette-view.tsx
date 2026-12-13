import { useEffect, useRef, useState } from 'react'
import { Button, Input, ChoicePicker, Checkbox } from '@dovo/studio-ui'
import {
  ArrowLeft,
  ClipboardList,
  ExternalLink,
  LayoutGrid,
  MessageSquarePlus,
  Search,
  Settings2,
  X,
} from 'lucide-react'
import {
  randomUUID,
  type DesktopPaletteSettings,
  type PaletteState,
  type PaletteRequest,
  type PaletteTarget,
  type TaskLauncherBridge,
} from '@dovo/protocol'

const mac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
const display = (key: string) =>
  key.replace('CommandOrControl', mac ? '⌘' : 'Ctrl').replace('Alt', mac ? '⌥' : 'Alt')
type Command = DesktopPaletteSettings['commands'][number]
function Hotkey({
  label,
  value,
  change,
}: {
  label: string
  value: string
  change: (value: string) => void
}) {
  return (
    <Input
      aria-label={label}
      className="w-44 text-center text-xs"
      readOnly
      placeholder="Press shortcut"
      value={display(value)}
      onKeyDown={(e) => {
        if (e.key === 'Tab' || e.key === 'Escape') return
        e.preventDefault()
        if (e.key === 'Backspace' || e.key === 'Delete') return change('')
        const key = e.code.replace(/^(Key|Digit)/, '')
        if (
          !(e.ctrlKey || e.metaKey || e.altKey) ||
          !/^([A-Z0-9]|Space|F([1-9]|1\d|2[0-4]))$/.test(key)
        )
          return
        change(
          [
            e.metaKey || e.ctrlKey ? 'CommandOrControl' : '',
            e.altKey ? 'Alt' : '',
            e.shiftKey ? 'Shift' : '',
            key,
          ]
            .filter(Boolean)
            .join('+'),
        )
      }}
    />
  )
}

function Settings({
  initial,
  save,
}: {
  initial: DesktopPaletteSettings
  save: (settings: DesktopPaletteSettings) => void
}) {
  const [settings, set] = useState(initial)
  const [excluded, setExcluded] = useState(initial.excluded.join(', '))
  const [editor, setEditor] = useState<Command>()
  const update = (patch: Partial<DesktopPaletteSettings>) => set({ ...settings, ...patch })
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-4 overflow-auto px-5 py-4 text-sm">
        <h3 className="font-medium">Global shortcuts</h3>
        <p className="text-xs text-muted-foreground">
          Press {mac ? '⌘' : 'Ctrl'} or Alt with a letter, number, Space or function key. Backspace
          clears a shortcut.
        </p>
        {(['shortcut', 'historyShortcut'] as const).map((field, index) => {
          const label = index ? 'Clipboard history' : 'Command palette'
          return (
            <label key={field} className="flex items-center justify-between">
              {label}
              <Hotkey
                label={label}
                value={settings[field]}
                change={(value) => update({ [field]: value })}
              />
            </label>
          )
        })}
        <hr />
        <h3 className="font-medium">Quick links and prompts</h3>
        {settings.commands.map((item) => (
          <div key={item.id} className="flex items-center gap-2">
            <Button
              className="min-w-0 flex-1 justify-start truncate"
              variant="ghost"
              onClick={() => setEditor(item)}
            >
              {item.name}
            </Button>
            <kbd>{display(item.shortcut)}</kbd>
            <Button
              variant="ghost"
              aria-label={'Remove ' + item.name}
              onClick={() =>
                update({ commands: settings.commands.filter((c) => c.id !== item.id) })
              }
            >
              <X size={14} />
            </Button>
          </div>
        ))}
        {editor ? (
          <div className="space-y-2 rounded-lg border p-3">
            <Input
              aria-label="Command name"
              placeholder="Name"
              value={editor.name}
              onChange={(e) => setEditor({ ...editor, name: e.target.value })}
            />
            <textarea
              className="w-full rounded-md border bg-background p-2"
              aria-label="Command value"
              placeholder={editor.kind === 'link' ? 'https://…' : 'Prompt to review before sending'}
              value={editor.value}
              onChange={(e) => setEditor({ ...editor, value: e.target.value })}
            />
            <div className="flex items-center gap-2">
              <Hotkey
                label="Command shortcut"
                value={editor.shortcut}
                change={(shortcut) => setEditor({ ...editor, shortcut })}
              />
              <Button variant="ghost" onClick={() => setEditor(undefined)}>
                Cancel
              </Button>
              <Button
                disabled={!editor.name.trim() || !editor.value.trim()}
                onClick={() => {
                  update({
                    commands: [...settings.commands.filter((c) => c.id !== editor.id), editor],
                  })
                  setEditor(undefined)
                }}
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            {(['link', 'prompt'] as const).map((kind) => (
              <Button
                variant="outline"
                key={kind}
                onClick={() =>
                  setEditor({ kind, name: '', value: '', shortcut: '', id: randomUUID() })
                }
              >
                Add {kind}
              </Button>
            ))}
          </div>
        )}
        <hr />
        <label className="flex items-center gap-2">
          <Checkbox
            checked={settings.capture}
            onCheckedChange={(v) => update({ capture: v === true })}
          />
          Remember copied text
        </label>
        <p className="text-xs text-muted-foreground">
          Up to 100 items per history, 8,000 characters each. Text may include secrets. Unknown apps
          are skipped when exclusions are set.
        </p>
        <label className="flex items-center justify-between">
          Keep for
          <ChoicePicker
            aria-label="Keep for"
            value={String(settings.days)}
            onValueChange={(v) => update({ days: v === '1' ? 1 : v === '7' ? 7 : 30 })}
          >
            <option value="1">24 hours</option>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
          </ChoicePicker>
        </label>
        <label className="block space-y-1">
          Skip copies from these apps
          <Input
            aria-label="Clipboard exclusions"
            value={excluded}
            onChange={(e) => setExcluded(e.target.value)}
          />
        </label>
        <p className="text-xs text-muted-foreground">
          Separate app names or process names with commas. On Mac and X11, matching uses the
          foreground app when a copy is detected. Some Wayland sessions cannot identify it.
        </p>
      </div>
      <div className="flex justify-end border-t p-3">
        <Button
          disabled={!!editor}
          onClick={() =>
            save({
              ...settings,
              excluded: excluded
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
        >
          Save settings
        </Button>
      </div>
    </div>
  )
}

type Row = {
  id: string
  title: string
  detail: string
  kind: 'App' | 'Prompt' | 'Link' | 'Clipboard' | 'Settings' | 'History'
  key?: string
  select: () => void
}
function Sync({
  state,
  submit,
}: {
  state: PaletteState
  submit: (request: PaletteRequest) => void
}) {
  const [selection, choose] = useState('')
  const machine = state.machines.find((m) => m.id === selection)?.id ?? state.machines[0]?.id ?? ''
  const [phrase, set] = useState('')
  return (
    <details className="border-b px-5 py-3 text-xs">
      <summary className="cursor-pointer font-medium">
        {state.syncId ? 'Manage encrypted sync' : 'Share new copies across computers'}
      </summary>
      <p className="my-2 text-muted-foreground">
        Use the same paired runtime and separate passphrase on each desktop. Only new copies sync.
        Check the vault IDs match. Unlock again after restarting Studio. Stopping sync drops shared
        copies and pending transfers here.
      </p>
      {state.syncId ? (
        <Button
          variant="outline"
          onClick={() => submit({ action: 'sync', machine: '', passphrase: '' })}
        >
          Stop sync
        </Button>
      ) : state.machines.length ? (
        <div className="flex gap-2">
          <ChoicePicker value={machine} aria-label="Sync computer" onValueChange={choose}>
            {state.machines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </ChoicePicker>
          <Input
            aria-label="Sync passphrase"
            type="password"
            autoComplete="new-password"
            placeholder="16+ character passphrase"
            value={phrase}
            onChange={(e) => set(e.target.value)}
          />
          <Button
            disabled={phrase.trim().length < 16}
            onClick={() => {
              submit({ action: 'sync', machine, passphrase: phrase })
              set('')
            }}
          >
            Unlock
          </Button>
        </div>
      ) : (
        <p>Connect an updated Dovo computer to enable sync.</p>
      )}
    </details>
  )
}
export function DesktopPaletteView({
  bridge,
  target,
  prompt,
}: {
  bridge: TaskLauncherBridge
  target: PaletteTarget
  prompt: (value: string) => void
}) {
  const [page, show] = useState<PaletteTarget | 'apps'>(target)
  const [query, search] = useState('')
  const [index, select] = useState(0)
  const [state, set] = useState<PaletteState>()
  const [error, fail] = useState('')
  const [clearing, confirm] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  function navigate(next: typeof page) {
    show(next)
    search('')
    select(0)
    fail('')
    confirm(false)
  }
  async function request(action: PaletteRequest, onSuccess?: () => void) {
    if (pending.current) return
    pending.current = true
    try {
      set(await bridge.palette(action))
      fail('')
      onSuccess?.()
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not update palette.')
    } finally {
      pending.current = false
    }
  }
  useEffect(() => {
    let mounted = true
    const load = () => {
      if (!pending.current && document.visibilityState === 'visible')
        void bridge.palette({ action: 'read' }).then(
          (value) => {
            if (mounted && !pending.current) set(value)
          },
          () => {
            if (mounted) fail('Could not load palette.')
          },
        )
    }
    load()
    const timer = page === 'history' ? setInterval(load, 3000) : undefined
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [bridge, page])
  useEffect(() => {
    input.current?.focus()
  }, [page])
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' })
  }, [index, query])
  const q = query.toLowerCase().trim()
  const rows: Row[] = []
  const settings = state?.settings
  if (state && settings) {
    if (page === 'history') {
      for (const item of state.history)
        rows.push({
          id: item.id,
          title: item.text,
          detail: [
            item.shared ? 'Shared' : 'Local',
            item.source,
            new Date(item.created).toLocaleString(),
          ].join(' · '),
          kind: 'Clipboard',
          select: () => void request({ action: 'copy', id: item.id }),
        })
    } else if (page === 'search') {
      rows.push(
        {
          id: 'prompt',
          title: 'Start a thread',
          detail: 'Choose a computer, project and agent',
          kind: 'Prompt',
          select: () => prompt(''),
        },
        {
          id: 'history',
          title: 'Clipboard history',
          detail: settings.capture ? 'Search copied text' : 'Capture off · Manage sync',
          kind: 'History',
          key: settings.historyShortcut,
          select: () => navigate('history'),
        },
      )
      for (const c of settings.commands)
        rows.push({
          id: c.id,
          title: c.name,
          detail: c.value,
          kind: c.kind === 'prompt' ? 'Prompt' : 'Link',
          key: c.shortcut,
          select: () =>
            c.kind === 'prompt' ? prompt(c.value) : void request({ action: 'run', id: c.id }),
        })
      rows.push(
        {
          id: 'apps',
          title: 'Manage applications',
          detail: 'Hide apps and assign shortcuts',
          kind: 'Settings',
          select: () => navigate('apps'),
        },
        {
          id: 'settings',
          title: 'Palette settings',
          detail: 'Shortcuts, quick links, prompts and clipboard',
          kind: 'Settings',
          select: () => navigate('settings'),
        },
      )
    }
    if (page === 'search' || page === 'apps')
      for (const app of state.apps) {
        if (page === 'search' && settings.hidden.includes(app.id)) continue
        rows.push({
          id: app.id,
          title: app.name,
          detail: 'Application',
          kind: 'App',
          key: settings.appKeys.find((k) => k.id === app.id)?.shortcut,
          select: () => void request({ action: 'run', id: app.id }),
        })
      }
  }
  const matches = rows.filter(
    (r) => !q || [r.title, r.detail, r.kind].join(' ').toLowerCase().includes(q),
  )
  if (page === 'search' && q) {
    const score = (r: Row) =>
      r.title.toLowerCase() === q ? 0 : r.title.toLowerCase().startsWith(q) ? 1 : 2
    matches.sort((a, b) => score(a) - score(b))
    matches.push({
      id: 'custom',
      title: 'Start a thread with this text',
      detail: query,
      kind: 'Prompt',
      select: () => prompt(query),
    })
  }
  const active = Math.min(index, matches.length - 1)
  const icons = {
    App: LayoutGrid,
    Prompt: MessageSquarePlus,
    Settings: Settings2,
    Clipboard: ClipboardList,
    History: ClipboardList,
    Link: ExternalLink,
  }
  return (
    <div
      className="flex h-full flex-col"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          if (page !== 'search') navigate('search')
          else void bridge.dismiss()
        }
      }}
    >
      <header className="input-preview-drag flex items-center gap-2 border-b px-4 py-3">
        {page !== 'search' && (
          <Button aria-label="Back" variant="ghost" onClick={() => navigate('search')}>
            <ArrowLeft size={16} />
          </Button>
        )}
        {page === 'settings' ? (
          <h2 className="flex-1 text-sm font-medium">Palette settings</h2>
        ) : (
          <>
            <Search size={18} className="text-muted-foreground" />
            <Input
              ref={input}
              aria-label="Search palette"
              className="flex-1 border-none bg-transparent shadow-none focus-visible:ring-0"
              placeholder={
                page === 'history'
                  ? 'Search copied text…'
                  : page === 'apps'
                    ? 'Manage applications…'
                    : 'Search apps, links and prompts…'
              }
              value={query}
              onChange={(e) => {
                search(e.target.value)
                select(0)
              }}
              onKeyDown={(e) => {
                if (!matches.length || e.nativeEvent.isComposing) return
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  select(
                    (active + matches.length + (e.key === 'ArrowDown' ? 1 : -1)) % matches.length,
                  )
                }
                if (e.key === 'Enter' && page !== 'apps') {
                  e.preventDefault()
                  matches[active]?.select()
                }
              }}
            />
          </>
        )}
        {page !== 'settings' && (
          <Button
            aria-label="Palette settings"
            variant="ghost"
            onClick={() => navigate('settings')}
          >
            <Settings2 size={16} />
          </Button>
        )}
        <Button aria-label="Close palette" variant="ghost" onClick={() => void bridge.dismiss()}>
          <X size={16} />
        </Button>
      </header>
      {error && (
        <p role="alert" className="px-4 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {state?.status && (
        <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
          {state.status}
        </p>
      )}
      {page === 'history' && state && (
        <Sync state={state} submit={(action) => void request(action)} />
      )}
      {page === 'settings' && settings ? (
        <Settings
          initial={settings}
          save={(next) =>
            void request({ action: 'save', settings: next }, () => navigate('search'))
          }
        />
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {!matches.length && (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {!state
                  ? 'Loading…'
                  : page === 'history' && !settings?.capture
                    ? 'Clipboard history is off. Enable it in Palette settings.'
                    : 'No matching items'}
              </p>
            )}
            {matches.map((row, i) => {
              const Icon = icons[row.kind]
              const hidden = settings?.hidden.includes(row.id)
              const save = (patch: Partial<DesktopPaletteSettings>) => {
                if (settings) void request({ action: 'save', settings: { ...settings, ...patch } })
              }
              return (
                <div
                  key={row.id}
                  className={
                    'flex items-center gap-2 rounded-lg px-2 ' +
                    (i === active ? 'bg-accent text-accent-foreground' : '')
                  }
                >
                  {page === 'apps' && settings ? (
                    <>
                      <span className="flex-1 truncate py-3 text-sm">{row.title}</span>
                      {!hidden && (
                        <Hotkey
                          label={'Shortcut for ' + row.title}
                          value={row.key || ''}
                          change={(shortcut) =>
                            save({
                              appKeys: [
                                ...settings.appKeys.filter((k) => k.id !== row.id),
                                ...(shortcut ? [{ id: row.id, shortcut }] : []),
                              ],
                            })
                          }
                        />
                      )}
                      <Button
                        variant="ghost"
                        aria-label={(hidden ? 'Show ' : 'Hide ') + row.title}
                        onClick={() =>
                          save({
                            hidden: hidden
                              ? settings.hidden.filter((id) => id !== row.id)
                              : [...settings.hidden, row.id],
                          })
                        }
                      >
                        {hidden ? 'Show' : 'Hide'}
                      </Button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        ref={i === active ? selected : null}
                        className="flex min-w-0 flex-1 items-center gap-3 p-2 text-left"
                        onClick={row.select}
                        onFocus={() => select(i)}
                      >
                        <Icon
                          className={
                            row.kind === 'App'
                              ? 'shrink-0 text-muted-foreground'
                              : 'shrink-0 text-primary'
                          }
                          size={18}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{row.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {row.detail}
                          </span>
                        </span>
                        <kbd className="text-xs text-muted-foreground">
                          {row.key ? display(row.key) : row.kind}
                        </kbd>
                      </button>
                      {page === 'history' && (
                        <Button
                          variant="ghost"
                          aria-label="Forget copy"
                          onClick={() => void request({ action: 'forget', id: row.id })}
                        >
                          <X size={14} />
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )
            })}
          </div>
          <footer className="flex items-center justify-between border-t px-4 py-3 text-xs text-muted-foreground">
            <span>
              {page === 'apps' ? (
                'Hidden apps stay available here.'
              ) : (
                <span className="flex items-center gap-3">
                  <span>↑ ↓ Select</span>
                  <span>↵ {page === 'history' ? 'Copy' : 'Open'}</span>
                  <span>esc {page === 'search' ? 'Close' : 'Back'}</span>
                </span>
              )}
            </span>
            {page === 'history' && state?.canClear && (
              <Button
                variant="outline"
                onClick={() =>
                  clearing ? void request({ action: 'clear' }, () => confirm(false)) : confirm(true)
                }
              >
                {clearing ? 'Confirm clear local and shared copies' : 'Clear history'}
              </Button>
            )}
          </footer>
        </>
      )}
    </div>
  )
}
