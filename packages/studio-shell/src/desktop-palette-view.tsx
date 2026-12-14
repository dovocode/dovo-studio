import { LauncherWorkflow } from './launcher-workflow'
import type { AiWorkflow } from '@dovo/protocol'
import { LauncherLayouts } from './launcher-layouts'
import { LauncherLibrary } from './launcher-library'
import { LauncherProject } from './launcher-project'
import { LauncherRelated } from './launcher-related'
import { LauncherComparison } from './launcher-comparison'
import { currencyInput } from './launcher-intelligence'
import type { LauncherContext, LauncherRate } from '@dovo/protocol'
import { LauncherTemplate } from './launcher-template'
import { launcherVariables } from '@dovo/protocol'
import { LauncherAgent } from './launcher-agent'
import { launcherUtilities } from './launcher-utilities'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { type LauncherEntry, type LauncherWindowAction } from '@dovo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { QuickAi } from './quick-ai'
import type { AiChat, AiSeed } from './quick-ai-session'
import { Button, Input, ChoicePicker, Checkbox } from '@dovo/studio-ui'
import {
  ArrowLeft,
  Sparkles,
  Pin,
  PinOff,
  ClipboardList,
  ClipboardCopy,
  ExternalLink,
  LayoutGrid,
  MessageSquarePlus,
  Search,
  Settings2,
  X,
} from 'lucide-react'
import {
  randomUUID,
  quickAiCommands as aiCommands,
  type DesktopPaletteSettings,
  type PaletteState,
  type PaletteRequest,
  type PaletteTarget,
  type RuntimeRegistry,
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
  registry,
  initial,
  save,
}: {
  registry: RuntimeRegistry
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
        {(['shortcut', 'historyShortcut', 'aiShortcut', 'selectionShortcut'] as const).map(
          (field, index) => {
            const label = [
              'Command palette',
              'Clipboard history',
              'Quick AI',
              'Quick AI with selection',
            ][index]!
            return (
              <label key={field} className="flex items-center justify-between">
                {label}
                <Hotkey
                  label={label}
                  value={settings[field] ?? ''}
                  change={(value) => update({ [field]: value })}
                />
              </label>
            )
          },
        )}
        <label className="flex items-center gap-2">
          <Checkbox
            checked={settings.aiTab ?? false}
            onCheckedChange={(v) => update({ aiTab: v === true })}
          />
          Send search text immediately with Tab
        </label>
        <p className="text-xs text-muted-foreground">
          By default Tab opens Quick AI for review. Enable this to send to the active computer’s
          first available model.
        </p>
        <label className="flex items-center gap-2">
          <Checkbox
            checked={settings.suggestions !== false}
            onCheckedChange={(v) => update({ suggestions: v === true })}
          />
          Suggest threads, terminals and automations that need attention
        </label>
        <label className="flex items-center gap-2">
          <Checkbox
            checked={settings.learn === true}
            onCheckedChange={(v) => update({ learn: v === true })}
          />
          Learn my frequent commands on this desktop
        </label>
        <p className="text-xs text-muted-foreground">
          Uses the last 128 choices for up to 30 days. Turn off and save to forget them.
        </p>
        <label className="flex items-center gap-2">
          <Checkbox
            checked={settings.appContext === true}
            onCheckedChange={(v) => update({ appContext: v === true })}
          />
          Use context from the previous window
        </label>
        <p className="text-xs text-muted-foreground">
          Read the app and available title, file or URL when the launcher opens. Review before
          sharing. With learning on, the app helps rank commands.
        </p>
        {!!settings.dismissed?.length && (
          <Button variant="outline" size="sm" onClick={() => update({ dismissed: [] })}>
            Restore dismissed suggestions
          </Button>
        )}
        <label className="flex items-center gap-2">
          <Checkbox
            checked={settings.skipSensitive !== false}
            onCheckedChange={(v) => update({ skipSensitive: v === true })}
          />
          Skip likely tokens, keys and passwords in new copies
        </label>
        <hr />
        <h3 className="font-medium">Links, prompts, AI commands and snippets</h3>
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
                update({
                  commands: settings.commands.filter((c) => c.id !== item.id),
                  pinned: settings.pinned?.filter((id) => id !== item.id),
                })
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
              placeholder={
                editor.kind === 'link'
                  ? 'https://…'
                  : editor.kind === 'ai'
                    ? 'Instructions for Quick AI'
                    : editor.kind === 'snippet'
                      ? 'Text to copy'
                      : 'Prompt to review before sending'
              }
              value={editor.value}
              onChange={(e) => setEditor({ ...editor, value: e.target.value })}
            />
            {editor.kind === 'link' && (
              <p className="text-xs text-muted-foreground">
                To ask for a search term, use a link like https://example.com/search?q={'{query}'}
              </p>
            )}
            {editor.kind !== 'link' && (
              <p className="text-xs text-muted-foreground">
                Use placeholders like{' '}
                {
                  '{input}, {app}, {title}, {selection}, {clipboard}, {project}, {file}, {branch}, {url}, {thread}, {screenshot}'
                }
                . Fill them in and review before use.
              </p>
            )}
            {editor.kind === 'ai' && (
              <LauncherWorkflow
                key={editor.id}
                registry={registry}
                value={editor.workflow ?? {}}
                change={(workflow) => setEditor({ ...editor, workflow })}
              />
            )}
            {editor.kind === 'snippet' && (
              <p className="text-xs text-muted-foreground">
                Copies this text when you run the command. Keep secrets out of snippets.
              </p>
            )}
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
          <div className="flex flex-wrap gap-2">
            {(['link', 'prompt', 'ai', 'snippet'] as const).map((kind) => (
              <Button
                variant="outline"
                key={kind}
                onClick={() =>
                  setEditor({ kind, name: '', value: '', shortcut: '', id: randomUUID() })
                }
              >
                Add {kind === 'ai' ? 'AI command' : kind}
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
        <label className="flex items-center gap-2">
          <Checkbox
            checked={settings.selectiveSync === true}
            onCheckedChange={(v) => update({ selectiveSync: v === true })}
          />
          Share only selected copies
        </label>
        <p className="text-xs text-muted-foreground">
          Keep new copies local until you select them in Clipboard history. Previously shared copies
          and pending transfers stay shared.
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
  kind: 'AI' | 'Snippet' | 'App' | 'Prompt' | 'Link' | 'Clipboard' | 'Settings' | 'History'
  key?: string
  entry?: LauncherEntry
  select: () => void
}
export function paletteRank(
  row: Pick<Row, 'title' | 'detail' | 'kind'>,
  query: string,
  fuzzy: boolean,
) {
  if (!query) return 0
  const name = row.title.toLowerCase()
  if (name === query) return 0
  if (name.startsWith(query)) return 1
  if (name.includes(query)) return 2
  if (fuzzy && query.length >= 2) {
    let matched = 0
    for (const c of name) if (c === query[matched] && ++matched === query.length) return 3
  }
  if ((row.detail + ' ' + row.kind).toLowerCase().includes(query)) return 4
  return undefined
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
        {state.syncId
          ? 'Manage encrypted sync'
          : state.settings.selectiveSync
            ? 'Share selected copies across computers'
            : 'Share new copies across computers'}
      </summary>
      <p className="my-2 text-muted-foreground">
        Use the same paired runtime and separate passphrase on each desktop.{' '}
        {state.settings.selectiveSync
          ? 'Select local copies to share them.'
          : 'New copies sync automatically.'}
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
  initialWorkflow,
  initialQuestion,
  initialLink,
  initialTemplate,
  selection,
  registry,
  recent,
  remember,
  clear,
  prompt,
}: {
  bridge: TaskLauncherBridge
  target: PaletteTarget
  initialWorkflow?: AiWorkflow
  initialQuestion: string
  initialLink?: string
  initialTemplate?: string
  selection?: boolean
  registry: RuntimeRegistry
  recent: AiChat[]
  remember: (chat: AiChat) => void
  clear: () => void
  prompt: (value: string, runtimeId?: string, delegate?: boolean) => void
}) {
  const [page, show] = useState<
    | PaletteTarget
    | 'apps'
    | 'actions'
    | 'agents'
    | 'messages'
    | 'related'
    | 'compare'
    | 'project'
    | 'files'
    | 'clips'
    | 'layouts'
  >(target)
  const [context, setContext] = useState<LauncherContext>()
  const [objective, setObjective] = useState('')
  const [quote, setQuote] = useState<{ pair: string; value: LauncherRate }>()
  const [converting, convert] = useState(false)
  const [actionText, setActionText] = useState('')
  const origin = useRef<'search' | 'history' | 'actions' | 'agents'>('search')
  const [seed, setSeed] = useState<AiSeed>({
    question: initialQuestion,
    selection,
    workflow: initialWorkflow,
  })
  function openAi(question = '', context?: string, submit = false, workflow?: AiWorkflow) {
    origin.current = page === 'actions' || page === 'history' ? page : 'search'
    setSeed({ question, context, submit, workflow })
    show('ai')
  }
  const [templateId, configure] = useState(initialTemplate)
  const [linkId, chooseLink] = useState(initialLink)
  const [argument, setArgument] = useState('')
  const [query, search] = useState('')
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [studioRows, publish] = useState<LauncherEntry[]>([])
  const [agent, inspect] = useState<LauncherEntry>()
  const [saveCopy, setSaveCopy] = useState('')
  const [shareReview, setShareReview] = useState('')
  const [copies, combine] = useState<string[]>([])
  const utilities = useMemo(
    () =>
      page === 'actions' || page === 'search'
        ? launcherUtilities(page === 'actions' ? actionText : query)
        : [],
    [query, page, actionText],
  )
  const [selectedId, select] = useState<string>()
  const [state, set] = useState<PaletteState>()
  const [error, fail] = useState('')
  const [clearing, confirm] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  function navigate(next: typeof page) {
    show(next)
    search('')
    select(undefined)
    fail('')
    confirm(false)
  }
  const [fromHistory, setFromHistory] = useState(false)
  function actions(text = query) {
    setFromHistory(page === 'history')
    setActionText(text)
    navigate('actions')
  }
  function returnToSearch() {
    if (page === 'messages') {
      show('search')
      select(undefined)
      return
    }
    navigate(page === 'actions' && fromHistory ? 'history' : 'search')
    if (page === 'actions' && !fromHistory) {
      search(actionText)
      setActionText('')
    }
    input.current?.focus()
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
    if (page === 'related' || page === 'compare') return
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
    if (!state?.settings.appContext || !bridge.studio) {
      setContext(undefined)
      return
    }
    let live = true
    void bridge.studio
      .context()
      .then(async (value) => {
        if (!live || !value) return
        setContext(value)
        if (state.settings.learn) {
          const { predictions } = await bridge.palette({ action: 'read' })
          if (live) set((current) => (current ? { ...current, predictions } : current))
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [state?.settings.appContext, state?.settings.learn, bridge])
  useEffect(() => {
    if (!linkId && !agent && !templateId) input.current?.focus()
  }, [page, linkId, agent, templateId])
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, query, page, studioRows])
  useEffect(() => {
    if (!bridge.studio || agent || page === 'related') return
    const key = randomUUID()
    const mode = page === 'agents' || page === 'search' || page === 'messages' ? page : 'hide'
    publish([])
    setLoadingMessages(mode === 'messages')
    const stop = bridge.studio.onEntries((result) => {
      if (result.key === key) {
        publish(result.entries)
        setLoadingMessages(false)
      }
    })
    void bridge.studio
      .browse({ mode, key, text: mode === 'hide' ? '' : query.slice(0, 512) })
      .catch((e) => {
        fail(String(e))
        setLoadingMessages(false)
      })
    return stop
  }, [bridge, page, query, agent])
  if (page === 'layouts' && bridge.studio)
    return <LauncherLayouts studio={bridge.studio} back={() => navigate('search')} />
  if ((page === 'files' || page === 'clips') && bridge.studio)
    return (
      <LauncherLibrary
        mode={page}
        studio={bridge.studio}
        back={() => navigate('search')}
        ask={(context) => openAi('', context)}
      />
    )
  if (page === 'project')
    return (
      <LauncherProject
        initial={objective}
        registry={registry}
        bridge={bridge}
        back={() => show('search')}
        ask={(seed) => {
          setSeed(seed)
          origin.current = 'search'
          show('ai')
        }}
      />
    )
  if (page === 'related')
    return (
      <LauncherRelated
        initial={objective}
        registry={registry}
        bridge={bridge}
        back={() => show('search')}
      />
    )
  if (page === 'compare')
    return (
      <LauncherComparison
        initial={objective}
        registry={registry}
        bridge={bridge}
        back={() => show(objective ? 'actions' : 'search')}
      />
    )
  const agentProfile = registry.profiles.find((p) => p.id === agent?.runtimeId)
  if (agent && agentProfile)
    return (
      <LauncherAgent
        entry={agent}
        profile={agentProfile}
        bridge={bridge}
        back={() => inspect(undefined)}
        ask={(context) => {
          inspect(undefined)
          origin.current = page === 'agents' ? 'agents' : 'search'
          setSeed({
            runtimeId: agentProfile.id,
            context,
            question: 'What should I check next based on this thread summary?',
          })
          show('ai')
        }}
        delegate={(text) => prompt(text, agentProfile.id, true)}
      />
    )
  if (page === 'ai')
    return (
      <QuickAi
        bridge={bridge}
        registry={registry}
        seed={seed}
        appContext={context}
        recent={recent}
        remember={remember}
        clear={clear}
        back={() => show(origin.current)}
        prompt={prompt}
      />
    )
  const q = query.toLowerCase().trim()
  const rows: Row[] = []
  const settings = state?.settings
  const template = settings?.commands.find((c) => c.id === templateId)
  if (template)
    return (
      <LauncherTemplate
        bridge={bridge}
        command={template}
        context={context}
        source={page === 'actions' ? actionText : ''}
        cancel={() => configure(undefined)}
        submit={(value) => {
          configure(undefined)
          if (template.kind === 'snippet')
            void copyTextToClipboard(value)
              .then(() => bridge.dismiss())
              .catch((e) => fail(String(e)))
          else if (template.kind === 'prompt') prompt(value)
          else openAi(value, undefined, false, template.workflow)
        }}
      />
    )
  const link = settings?.commands.find((c) => c.id === linkId && c.kind === 'link')
  if (linkId && link) {
    const cancel = () => {
      chooseLink(undefined)
      setArgument('')
      fail('')
    }
    return (
      <form
        className="space-y-4 p-5"
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancel()
        }}
        onSubmit={(event) => {
          event.preventDefault()
          if (argument.trim()) void request({ action: 'search', id: linkId, query: argument })
        }}
      >
        <header className="flex items-center gap-2">
          <Button type="button" aria-label="Back" variant="ghost" onClick={cancel}>
            <ArrowLeft size={16} />
          </Button>
          <h2 className="font-medium">{link.name}</h2>
        </header>
        <Input
          autoFocus
          aria-label="Search term"
          placeholder="Search term…"
          maxLength={1000}
          value={argument}
          onChange={(event) => setArgument(event.target.value)}
        />
        <p className="break-all text-xs text-muted-foreground">{link.value}</p>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={!argument.trim()}>
          <ExternalLink size={14} />
          Open link
        </Button>
      </form>
    )
  }
  if (state && settings) {
    if (page === 'search' || page === 'agents' || page === 'messages') {
      if (page === 'search' && bridge.studio) {
        rows.push(
          {
            id: 'agents',
            title: 'Agent center',
            detail: 'Review running agents, queues and requests across computers',
            kind: 'Prompt',
            select: () => navigate('agents'),
          },
          {
            id: 'layouts',
            title: 'Thread layouts',
            detail: 'Save or restore a workspace of thread windows',
            kind: 'Settings',
            select: () => show('layouts'),
          },
          {
            id: 'project',
            title: 'Project evidence',
            detail:
              'Search local code, Bot items and activity · Daily briefing · Review impact and team',
            kind: 'Prompt',
            select: () => {
              setObjective('')
              show('project')
            },
          },
          {
            id: 'related',
            title: 'Find related work',
            detail: 'Search linked issues, pull requests and pipelines by meaning',
            kind: 'AI',
            select: () => {
              setObjective('')
              show('related')
            },
          },
          {
            id: 'compare',
            title: 'Compare two agents',
            detail: 'Try two implementations in separate worktrees and preview their apps',
            kind: 'Prompt',
            select: () => {
              setObjective('')
              show('compare')
            },
          },
          {
            id: 'selection',
            title: 'Quick AI with selection',
            detail: 'Review selected text from the previous window',
            kind: 'AI',
            key: settings.selectionShortcut,
            select: () => {
              setSeed({ question: '', selection: true })
              origin.current = 'search'
              show('ai')
            },
          },
        )
      }
      if (page === 'search' && q) {
        for (const item of state.history
          .filter((c) => c.text.toLowerCase().includes(q))
          .slice(0, 5)) {
          rows.push({
            id: 'clip:' + item.id,
            kind: 'Clipboard',
            title: item.text,
            detail: 'Clipboard · ' + item.source,
            select: () => void request({ action: 'copy', id: item.id }),
          })
        }
      }
      for (const entry of studioRows) {
        const suggestion = page === 'search' && !q
        if (
          suggestion &&
          (settings.suggestions === false ||
            !entry.reason ||
            settings.dismissed?.includes(entry.id))
        )
          continue
        rows.push({
          id: 'workspace:' + entry.id,
          title: entry.title,
          detail: entry.detail,
          kind: 'Prompt',
          key: entry.category,
          entry,
          select: () => {
            if (entry.taskId && (page === 'agents' || suggestion)) inspect(entry)
            else void bridge.studio?.run(entry.id).catch((e) => fail(String(e)))
          },
        })
      }
    }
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
          id: 'ai',
          title: 'Quick AI',
          detail: 'Ask a question, transform text or reopen recent chats',
          kind: 'AI',
          key: settings.aiShortcut,
          select: () => openAi(),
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
    }
    if (page === 'search' || page === 'actions') {
      const source = page === 'actions' ? actionText : ''
      if (source && bridge.studio)
        rows.push({
          id: 'compare',
          title: 'Compare two agents',
          detail: 'Review this objective and choose a Git project',
          kind: 'Prompt',
          select: () => {
            setObjective(source)
            show('compare')
          },
        })
      for (const c of settings.commands) {
        const searchLink = c.kind === 'link' && c.value.includes('{query}')
        if (
          source &&
          c.kind !== 'ai' &&
          c.kind !== 'prompt' &&
          !(c.kind === 'snippet' && launcherVariables(c.value).includes('input')) &&
          !(searchLink && source.length <= 1000)
        )
          continue
        rows.push({
          id: c.id,
          title: c.name,
          detail: c.kind === 'snippet' ? 'Copy snippet' : c.value,
          kind:
            c.kind === 'ai'
              ? 'AI'
              : c.kind === 'prompt'
                ? 'Prompt'
                : c.kind === 'snippet'
                  ? 'Snippet'
                  : 'Link',
          key: source ? undefined : c.shortcut,
          select: () => {
            if (c.kind !== 'link' && launcherVariables(c.value).length) return configure(c.id)
            if (c.kind === 'ai') return openAi(c.value, source || undefined, false, c.workflow)
            if (c.kind === 'prompt') return prompt([c.value, source].filter(Boolean).join('\n\n'))
            if (searchLink) {
              setArgument(source)
              chooseLink(c.id)
              return
            }
            void request({ action: 'run', id: c.id })
          },
        })
      }
      for (const [name, instruction] of aiCommands)
        rows.push({
          id: 'ai:' + name,
          title: name,
          detail: source ? instruction : 'Quick AI · Attach or paste text',
          kind: 'AI',
          select: () => openAi(instruction, source || undefined),
        })
    }
    if (page === 'search') {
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
  if (page === 'search' && bridge.studio) {
    const studio = bridge.studio
    rows.push(
      {
        id: 'files',
        title: 'Find files on this desktop',
        detail: 'Preview, reveal or open local files',
        kind: 'App',
        select: () => navigate('files'),
      },
      {
        id: 'clips',
        title: 'Saved clips',
        detail: 'Images, OCR and text files on this desktop',
        kind: 'History',
        select: () => navigate('clips'),
      },
    )
    for (const [action, title] of [
      ['volume-up', 'Volume up'],
      ['volume-down', 'Volume down'],
      ['mute', 'Mute or unmute audio'],
      ['display-settings', 'Open display settings'],
    ] as const)
      rows.push({
        id: 'system:' + action,
        title,
        detail: 'This desktop',
        kind: 'App',
        select: () =>
          void studio
            .system(action)
            .then(() => bridge.dismiss())
            .catch((e) => fail(String(e))),
      })
    const windows: Record<LauncherWindowAction, string> = {
      left: 'Snap window left',
      right: 'Snap window right',
      maximize: 'Maximize window',
      restore: 'Restore window layout',
      'next-display': 'Move window to next display',
    }
    for (const action of Object.keys(windows) as LauncherWindowAction[])
      rows.push({
        id: 'window:' + action,
        title: windows[action],
        kind: 'App',
        detail: 'Previous window',
        select: () => void bridge.studio?.window(action).catch((e) => fail(String(e))),
      })
  }
  const suggestions = page === 'search' && !q && settings?.learn ? (state?.predictions ?? []) : []
  const score = (id: string) => suggestions.findIndex((item) => item.id === id)
  const priority = (id: string) => (score(id) < 0 ? 0 : 3 - score(id))
  function activate(row: Row) {
    if (
      page === 'search' &&
      settings?.learn &&
      !row.entry &&
      row.kind !== 'Clipboard' &&
      !row.id.startsWith('utility:') &&
      row.id !== 'currency'
    )
      void bridge.palette({ action: 'choose', id: row.id }).catch(() => {})
    row.select()
  }
  const pins = settings?.pinned ?? []
  const matches = rows.flatMap((row) => {
    const rank =
      paletteRank(row, q, page === 'search' || page === 'actions') ?? (row.entry ? 4 : undefined)
    return rank === undefined ? [] : [{ ...row, rank }]
  })
  if (page === 'search' || page === 'actions')
    matches.sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(pins.includes(b.id)) - Number(pins.includes(a.id)) ||
        priority(b.id) - priority(a.id),
    )
  if (page === 'search' && q && bridge.studio && query.length <= 512)
    matches.push({
      id: 'messages',
      title: 'Search message history',
      detail: 'Send this search to connected computers',
      kind: 'Prompt',
      rank: 4,
      select: () => {
        select(undefined)
        show('messages')
      },
    })
  if (
    page === 'search' &&
    q &&
    bridge.studio &&
    query.length <= 512 &&
    !matches.some((row) => row.id === 'related')
  )
    matches.push({
      id: 'related',
      title: 'Find related work',
      detail: 'Review linked work before searching with AI',
      kind: 'AI',
      rank: 4,
      select: () => {
        setObjective(query)
        show('related')
      },
    })
  if (page === 'search' && q) {
    matches.push({
      id: 'ask',
      title: 'Ask Quick AI',
      detail: query,
      kind: 'AI',
      rank: 4,
      key: 'Tab',
      select: () => openAi(query),
    })
    matches.push({
      rank: 4,
      id: 'custom',
      title: 'Start a thread with this text',
      detail: query,
      kind: 'Prompt',
      select: () => prompt(query),
    })
  }
  for (const item of utilities.slice(0, 24).reverse()) {
    const common = /^(text|case|slug|word|stats|string):/.test(item.id)
    if (page === 'search' && common) continue
    if (page === 'actions' && q && !item.title.toLowerCase().includes(q)) continue
    const copy = () =>
      void copyTextToClipboard(item.value)
        .then(() => bridge.dismiss())
        .catch((e) => fail(String(e)))
    const row: Row & { rank: number } = {
      rank: 0,
      id: 'utility:' + item.id,
      title: item.value,
      detail: item.title + ' · Copy result',
      kind: 'Snippet',
      select: copy,
    }
    if (page === 'actions' || !common) matches.unshift(row)
  }
  const currency = page === 'search' && bridge.studio ? currencyInput(query) : undefined
  if (currency && bridge.studio) {
    const studio = bridge.studio
    const { amount, from, to } = currency
    const pair = from + to
    const rate = quote?.pair === pair ? quote.value : undefined
    const formatted = rate
      ? new Intl.NumberFormat(undefined, {
          style: 'currency',
          currency: to,
          currencyDisplay: 'code',
          maximumFractionDigits: 6,
        }).format(amount * rate.rate)
      : ''
    matches.unshift({
      id: 'currency',
      rank: 0,
      kind: 'Snippet',
      title: rate
        ? formatted
        : converting
          ? 'Fetching rate…'
          : 'Convert ' + amount + ' ' + from + ' to ' + to,
      detail: rate
        ? (rate.stale ? 'Offline cache · ' : '') +
          rate.source +
          ' · ' +
          rate.date +
          ' · Copy result'
        : 'Get ECB rate from Frankfurter · sends currency codes only',
      select: () => {
        if (rate) {
          void copyTextToClipboard(formatted)
            .then(() => bridge.dismiss())
            .catch((e) => fail(String(e)))
          return
        }
        if (converting) return
        convert(true)
        fail('')
        void studio
          .currency(from, to)
          .then((value) => setQuote({ pair, value }))
          .catch((e) => fail(String(e)))
          .finally(() => convert(false))
      },
    })
  }
  const session = state?.syncSession
  const canShare =
    session &&
    copies.length > 0 &&
    copies.every((id) => state.history.some((c) => c.id === id && !c.shared))
  const shareKey = JSON.stringify([session, copies])
  const active = selectedId === undefined ? 0 : matches.findIndex((row) => row.id === selectedId)
  const icons = {
    AI: Sparkles,
    Snippet: ClipboardCopy,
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
          if (page !== 'search') returnToSearch()
          else void bridge.dismiss()
        }
      }}
    >
      <header className="input-preview-drag flex items-center gap-2 border-b px-4 py-3">
        {page !== 'search' && (
          <Button aria-label="Back" variant="ghost" onClick={returnToSearch}>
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
              aria-label={page === 'actions' ? 'Filter actions' : 'Search palette'}
              className="flex-1 border-none bg-transparent shadow-none focus-visible:ring-0"
              placeholder={
                page === 'agents'
                  ? 'Search agents and threads…'
                  : page === 'actions'
                    ? 'Find an action…'
                    : page === 'history'
                      ? 'Search copied text…'
                      : page === 'apps'
                        ? 'Manage applications…'
                        : 'Search apps and commands, or ask Quick AI…'
              }
              readOnly={page === 'messages'}
              value={query}
              onChange={(e) => {
                publish([])
                search(e.target.value)
                select(undefined)
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (page === 'search' && q && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  if (e.shiftKey) prompt(query, undefined, true)
                  else actions()
                  return
                }
                if (!matches.length) return
                if (
                  page === 'search' &&
                  q &&
                  (e.ctrlKey || e.metaKey) &&
                  e.key.toLowerCase() === 'k'
                ) {
                  e.preventDefault()
                  actions()
                  return
                }
                if (
                  page === 'search' &&
                  q &&
                  e.key === 'Tab' &&
                  !e.shiftKey &&
                  !e.ctrlKey &&
                  !e.altKey &&
                  !e.metaKey
                ) {
                  e.preventDefault()
                  openAi(query, undefined, settings?.aiTab)
                }
                if (page === 'history' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  const chosen = matches[active]
                  if (chosen) openAi('', chosen.title)
                  return
                }
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  select(
                    matches[
                      (active + matches.length + (e.key === 'ArrowDown' ? 1 : -1)) % matches.length
                    ]?.id,
                  )
                }
                if (e.key === 'Enter' && page !== 'apps') {
                  e.preventDefault()
                  const chosen = matches[active]
                  if (chosen) activate(chosen)
                }
              }}
            />
          </>
        )}
        {page !== 'settings' && page !== 'actions' && (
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
      {page === 'history' && clearing && (
        <p className="px-5 py-2 text-sm">
          This also removes local images and text files in Saved clips.
        </p>
      )}
      {page === 'actions' && (
        <p className="truncate border-b px-5 py-3 text-xs text-muted-foreground">
          Use this text · {actionText}
        </p>
      )}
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
      {page === 'history' && !!copies.length && (
        <div className="flex gap-2 p-2">
          <Button
            onClick={() =>
              actions(
                copies
                  .flatMap(
                    (id) => state?.history.filter((c) => c.id === id).map((c) => c.text) ?? [],
                  )
                  .join('\n'),
              )
            }
          >
            Transform {copies.length} copies
          </Button>
          {session && canShare && (
            <Button
              variant="outline"
              onClick={() => {
                if (shareReview !== shareKey) return setShareReview(shareKey)
                setShareReview('')
                void request({ action: 'share', session, ids: copies }, () => combine([]))
              }}
            >
              {shareReview === shareKey ? 'Confirm encrypted share' : 'Share selected'}
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={() => {
              combine([])
              setShareReview('')
            }}
          >
            Clear selection
          </Button>
        </div>
      )}
      {page === 'history' && state && (
        <Sync state={state} submit={(action) => void request(action)} />
      )}
      {page === 'settings' && settings ? (
        <Settings
          registry={registry}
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
                {!state || loadingMessages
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
                    'group flex items-center gap-2 rounded-lg px-2 ' +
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
                        onClick={() => activate(row)}
                        onFocus={() => select(row.id)}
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
                            {suggestions.find((s) => s.id === row.id)?.reason ?? row.detail}
                          </span>
                        </span>
                        <kbd className="text-xs text-muted-foreground">
                          {row.key ? display(row.key) : row.kind}
                        </kbd>
                      </button>
                      {page === 'history' && settings && row.title.length <= 4000 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label="Save as snippet"
                          onClick={() => {
                            if (saveCopy !== row.id) {
                              setSaveCopy(row.id)
                              return
                            }
                            setSaveCopy('')
                            save({
                              commands: [
                                ...settings.commands,
                                {
                                  kind: 'snippet',
                                  name: 'Saved copy ' + new Date().toLocaleString(),
                                  id: randomUUID(),
                                  shortcut: '',
                                  value: row.title,
                                },
                              ],
                            })
                          }}
                        >
                          {saveCopy === row.id ? 'Keep as snippet' : <Pin size={14} />}
                        </Button>
                      )}
                      {page === 'history' && (
                        <Checkbox
                          aria-label="Select copy"
                          checked={copies.includes(row.id)}
                          onCheckedChange={(v) => {
                            setShareReview('')
                            combine((current) =>
                              v ? [...current, row.id] : current.filter((id) => id !== row.id),
                            )
                          }}
                        />
                      )}
                      {page === 'search' && !q && row.entry?.reason && (
                        <Button
                          aria-label={'Dismiss ' + row.title}
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            save({
                              dismissed: [row.entry!.id, ...(settings?.dismissed ?? [])].slice(
                                0,
                                100,
                              ),
                            })
                          }
                        >
                          <X size={14} />
                        </Button>
                      )}
                      {page === 'search' &&
                        !row.entry &&
                        row.kind !== 'Clipboard' &&
                        !row.id.startsWith('utility:') &&
                        settings &&
                        row.id !== 'currency' &&
                        row.id !== 'custom' &&
                        row.id !== 'ask' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className={
                              pins.includes(row.id)
                                ? 'text-primary'
                                : 'text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                            }
                            aria-label={(pins.includes(row.id) ? 'Unpin ' : 'Pin ') + row.title}
                            onClick={() => {
                              save({
                                pinned: pins.includes(row.id)
                                  ? pins.filter((id) => id !== row.id)
                                  : [row.id, ...pins],
                              })
                              select(undefined)
                              input.current?.focus()
                            }}
                          >
                            {pins.includes(row.id) ? <PinOff size={14} /> : <Pin size={14} />}
                          </Button>
                        )}
                      {page === 'history' && (
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label="Ask about this copy"
                          onClick={() => openAi('', row.title)}
                        >
                          <Sparkles size={14} />
                          Ask
                        </Button>
                      )}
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
                  {page === 'search' && q ? (
                    <span>{mac ? '⌘⇧' : 'Ctrl+Shift+'}↵ Delegate</span>
                  ) : (
                    <span>↑ ↓ Select</span>
                  )}
                  <span>↵ {page === 'history' ? 'Copy' : 'Open'}</span>
                  {page === 'search' && (
                    <span className="max-w-48 truncate">
                      Tab{' '}
                      {settings?.aiTab && registry.profiles.length > 0
                        ? 'Send to ' +
                          (
                            registry.profiles.find((p) => p.id === registry.activeId) ??
                            registry.profiles[0]
                          )?.name
                        : 'Quick AI'}
                    </span>
                  )}
                  {page === 'history' && <span>{mac ? '⌘' : 'Ctrl+'}↵ Ask</span>}
                  {page === 'search' && q ? (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label="Text actions"
                      onClick={() => actions()}
                    >
                      {mac ? '⌘' : 'Ctrl+'}K Actions
                    </Button>
                  ) : (
                    <span>esc {page === 'search' ? 'Close' : 'Back'}</span>
                  )}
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
