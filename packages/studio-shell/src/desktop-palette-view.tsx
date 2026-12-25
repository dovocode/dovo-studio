import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { LauncherDictation } from './launcher-dictation'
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
import { LiveDictationWaveform } from '@dovo/studio-ui/dictation-waveform'
import { type LauncherEntry, type LauncherWindowAction } from '@dovo/protocol'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useAppPreferences } from '@dovo/studio-core'
import {
  dictationSession,
  insertDictation,
  recordDictation,
} from '@dovo/studio-core/dictation-session'
import {
  classifyClip,
  clipSummaryTitle,
  clipTimeGroup,
  extractCssColor,
  formatRelativeTime,
  generateLauncherValue,
} from './launcher-clipboard-helpers'
import {
  CLIPBOARD_HISTORY_FILTERS,
  ClipboardBatchBar,
  ClipboardFilterBar,
  ClipboardHistoryRow,
  ClipboardInspectorPane,
  ClipboardSyncPanel,
  ClipboardSyncToggle,
  type ClipboardHistoryFilter,
  type ClipboardRowMeta,
} from './launcher-clipboard-history'
import { LauncherActionPanel, type LauncherActionItem } from './launcher-action-panel'
import {
  LauncherThreadOptionsBar,
  buildThreadInlineOptions,
  threadEntryContext,
} from './launcher-thread-options'
import {
  LAUNCHER_FOOTER_BAR,
  LAUNCHER_HEADER_BAR,
  LAUNCHER_IDLE_ROW,
  LAUNCHER_MODULE_CARD,
  LAUNCHER_SELECTED_ROW,
  LauncherThreadMeta,
  LauncherThreadStatus,
  THREAD_TONE_STYLES,
  inferEntryTone,
  threadStatusIcon,
} from './launcher-thread-style'
import { LauncherDevTools, type DevToolMode } from './launcher-devtools'
import { LauncherEmoji } from './launcher-emoji'
import { appendToFloatingNote, LauncherNotes } from './launcher-notes'
import { activeTimerRemaining, formatCountdown, LauncherTimer } from './launcher-timer'
import { LauncherWorldClock } from './launcher-world-clock'
import { QuickAi } from './quick-ai'
import type { AiChat, AiSeed } from './quick-ai-session'
import { compareLauncherRows, rankLauncherRow, type LauncherMatchResult } from './launcher-ranker'
import { Badge, Button, Input, ChoicePicker, Checkbox, Kbd } from '@dovo/studio-ui'
import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  Bot,
  Calculator,
  Code2,
  Copy,
  Eye,
  FileDiff,
  FolderGit2,
  FolderSearch,
  GitPullRequest,
  Globe,
  Image,
  LayoutPanelLeft,
  Link2,
  Mic,
  Monitor,
  PanelRight,
  Plus,
  Smile,
  Sparkles,
  Square,
  Pin,
  PinOff,
  ClipboardList,
  ClipboardCopy,
  ExternalLink,
  LayoutGrid,
  MessageSquarePlus,
  Search,
  Settings2,
  StickyNote,
  Tag,
  Terminal,
  Timer,
  Trash2,
  Volume1,
  Volume2,
  VolumeX,
  Wand2,
  Workflow,
  X,
} from 'lucide-react'
import {
  desktopDictationBridge,
  parseLauncherQuery,
  popLauncherFrame,
  pushLauncherFrame,
  randomUUID,
  removeLauncherQueryChip,
  resolveFrozenActionTarget,
  resolveLauncherEscape,
  resolveStableSelection,
  quickAiCommands as aiCommands,
  type DesktopPaletteSettings,
  type LauncherNavFrame,
  type PaletteState,
  type PaletteRequest,
  type PaletteTarget,
  type RuntimeRegistry,
  type TaskLauncherBridge,
} from '@dovo/protocol'

const mac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
const display = (key: string) =>
  key
    .replace('CommandOrControl', mac ? '⌘' : 'Ctrl')
    .replace('Control', mac ? '⌃' : 'Ctrl')
    .replace('Alt', mac ? '⌥' : 'Alt')
type Command = DesktopPaletteSettings['commands'][number]
function LauncherAppIcon({
  src,
  className,
  fallback,
}: {
  src?: string
  className: string
  fallback: ReactNode
}) {
  const [failedSrc, setFailedSrc] = useState<string | undefined>()
  if (!src || failedSrc === src) return <>{fallback}</>
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      className={className}
      aria-hidden="true"
      onError={() => setFailedSrc(src)}
    />
  )
}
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
      data-hotkey-input="true"
      className="w-44 text-center text-xs"
      readOnly
      placeholder="Press shortcut"
      value={display(value)}
      onKeyDown={(e) => {
        if (e.key === 'Tab' || e.key === 'Escape') return
        e.preventDefault()
        if (e.key === 'Backspace' || e.key === 'Delete') return change('')
        const key = e.code.replace(/^(Key|Digit)/, '')
        const isFunctionKey = /^F([1-9]|1\d|2[0-4])$/.test(key)
        if (
          (!isFunctionKey && !(e.ctrlKey || e.metaKey || e.altKey)) ||
          (!isFunctionKey && !/^([A-Z0-9]|Space)$/.test(key))
        )
          return
        change(
          [
            mac
              ? e.metaKey
                ? 'CommandOrControl'
                : ''
              : e.metaKey || e.ctrlKey
                ? 'CommandOrControl'
                : '',
            mac && e.ctrlKey ? 'Control' : '',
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
  const uiText = useInterfaceText()

  const [settings, set] = useState(initial)
  const [excluded, setExcluded] = useState(initial.excluded.join(', '))
  const [editor, setEditor] = useState<Command>()
  const update = (patch: Partial<DesktopPaletteSettings>) => set({ ...settings, ...patch })
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-4 overflow-auto bg-surface-l0/35 px-4 py-4 text-xs">
        <div className={`space-y-3 p-3.5 ${LAUNCHER_MODULE_CARD}`}>
          <div>
            <h3 className="text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
              {uiText('Global shortcuts')}
            </h3>
            <p className="mt-1 text-xs text-ink-tertiary">
              Press a function key, or {mac ? '⌘, ⌃ or ⌥' : 'Ctrl or Alt'} with a letter, number,
              Space or function key. Backspace clears a shortcut.
            </p>
          </div>
          {(
            [
              'shortcut',
              'historyShortcut',
              'aiShortcut',
              'selectionShortcut',
              'dictationShortcut',
            ] as const
          ).map((field, index) => {
            const label = [
              'Command palette',
              'Clipboard history',
              'Quick AI',
              'Quick AI with selection',
              'System-wide dictation',
            ][index]!
            return (
              <label
                key={field}
                className="flex items-center justify-between gap-3 text-xs text-ink-primary"
              >
                {label}
                <Hotkey
                  label={label}
                  value={settings[field] ?? ''}
                  change={(value) => update({ [field]: value })}
                />
              </label>
            )
          })}
          <label className="flex items-center gap-2 pt-1 text-ink-primary">
            <Checkbox
              checked={settings.dictationAutoPaste !== false}
              onCheckedChange={(v) => update({ dictationAutoPaste: v === true })}
            />
            {uiText('Paste dictated text automatically into the active app')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Press your system-wide dictation shortcut from any app to start speaking, and press it
            again (or Enter) to paste at the cursor. Turn off to review or run AI cleanup first.
          </p>
        </div>
        <div className={`space-y-2.5 p-3.5 ${LAUNCHER_MODULE_CARD}`}>
          <h3 className="text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
            {uiText('Ranking & suggestions')}
          </h3>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.aiTab ?? false}
              onCheckedChange={(v) => update({ aiTab: v === true })}
            />
            {uiText('Send search text immediately with Tab')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            By default Tab opens Quick AI for review. Enable this to send to the active computer’s
            first available model.
          </p>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.suggestions !== false}
              onCheckedChange={(v) => update({ suggestions: v === true })}
            />
            {uiText('Suggest threads, terminals and automations that need attention')}
          </label>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.learn === true}
              onCheckedChange={(v) => update({ learn: v === true })}
            />
            {uiText('Learn my frequent commands on this desktop')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Uses the last 128 choices for up to 30 days. Turn off and save to forget them.
          </p>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.appContext === true}
              onCheckedChange={(v) => update({ appContext: v === true })}
            />
            {uiText('Use context from the previous window')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Read the app and available title, file or URL when the launcher opens. Review before
            sharing. With learning on, the app helps rank commands.
          </p>
          {!!settings.dismissed?.length && (
            <Button variant="outline" size="sm" onClick={() => update({ dismissed: [] })}>
              Restore dismissed suggestions
            </Button>
          )}
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.skipSensitive !== false}
              onCheckedChange={(v) => update({ skipSensitive: v === true })}
            />
            {uiText('Skip likely tokens, keys and passwords in new copies')}
          </label>
        </div>
        <div className={`space-y-2.5 p-3.5 ${LAUNCHER_MODULE_CARD}`}>
          <h3 className="text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
            {uiText('Links, prompts, AI commands and snippets')}
          </h3>
          {settings.commands.map((item) => (
            <div key={item.id} className="flex items-center gap-2">
              <Button
                className="min-w-0 flex-1 justify-start truncate"
                variant="ghost"
                size="sm"
                onClick={() => setEditor(item)}
              >
                {item.name}
              </Button>
              {item.alias && (
                <Badge variant="secondary" className="shrink-0 px-1.5 py-0 font-mono text-micro">
                  {item.alias}
                </Badge>
              )}
              {item.shortcut && <Kbd className="shrink-0">{display(item.shortcut)}</Kbd>}
              <Button
                size="icon-sm"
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
            <div className="space-y-2 rounded-[var(--radius-inner)] border border-border-default bg-surface-l1 p-3">
              <Input
                aria-label="Command name"
                placeholder={uiText('Name')}
                value={editor.name}
                onChange={(e) => setEditor({ ...editor, name: e.target.value })}
              />
              <textarea
                className="w-full rounded-[var(--radius-inner)] border border-border-default bg-surface-l0 p-2 text-xs text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-focus focus-visible:outline-none"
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
                <p className="text-xs text-ink-tertiary">
                  To ask for a search term, use a link like https://example.com/search?q=
                  {'{query}'}
                </p>
              )}
              {editor.kind !== 'link' && (
                <p className="text-xs text-ink-tertiary">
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
                <p className="text-xs text-ink-tertiary">
                  Copies this text when you run the command. Keep secrets out of snippets.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Command alias"
                  className="w-28 font-mono text-xs"
                  maxLength={32}
                  placeholder="Alias (e.g. gh)"
                  value={editor.alias ?? ''}
                  onChange={(e) => setEditor({ ...editor, alias: e.target.value })}
                />
                <Hotkey
                  label="Command shortcut"
                  value={editor.shortcut}
                  change={(shortcut) => setEditor({ ...editor, shortcut })}
                />
                <Button size="sm" variant="ghost" onClick={() => setEditor(undefined)}>
                  {uiText('Cancel')}
                </Button>
                <Button
                  size="sm"
                  disabled={!editor.name.trim() || !editor.value.trim()}
                  onClick={() => {
                    const cleanAlias = editor.alias?.trim()
                    const nextItem = cleanAlias
                      ? { ...editor, alias: cleanAlias }
                      : { ...editor, alias: undefined }
                    update({
                      commands: [...settings.commands.filter((c) => c.id !== editor.id), nextItem],
                    })
                    setEditor(undefined)
                  }}
                >
                  {uiText('Done')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {(['link', 'prompt', 'ai', 'snippet'] as const).map((kind) => (
                  <Button
                    size="sm"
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
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-micro text-ink-tertiary">Starter quicklinks:</span>
                {(
                  [
                    ['gh', 'GitHub Search', 'https://github.com/search?q={query}'],
                    ['npm', 'npm Package', 'https://www.npmjs.com/search?q={query}'],
                    ['mdn', 'MDN Docs', 'https://developer.mozilla.org/en-US/search?q={query}'],
                    ['g', 'Google', 'https://www.google.com/search?q={query}'],
                    ['so', 'Stack Overflow', 'https://stackoverflow.com/search?q={query}'],
                  ] as const
                )
                  .filter(
                    ([alias]) =>
                      !settings.commands.some((c) => c.alias?.trim().toLowerCase() === alias),
                  )
                  .map(([alias, name, value]) => (
                    <Button
                      key={alias}
                      size="sm"
                      variant="ghost"
                      className="h-6 gap-1 border border-border-hairline px-2 text-micro"
                      onClick={() =>
                        update({
                          commands: [
                            ...settings.commands,
                            { id: randomUUID(), kind: 'link', name, value, shortcut: '', alias },
                          ],
                        })
                      }
                    >
                      <Plus size={11} />
                      <span className="font-mono text-ink-accent">{alias}</span> {name}
                    </Button>
                  ))}
              </div>
            </div>
          )}
        </div>
        <div className={`space-y-2.5 p-3.5 ${LAUNCHER_MODULE_CARD}`}>
          <h3 className="text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
            {uiText('Clipboard history')}
          </h3>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.capture}
              onCheckedChange={(v) => update({ capture: v === true })}
            />
            {uiText('Remember copied text')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Up to 100 items per history, 8,000 characters each. Text may include secrets. Unknown
            apps are skipped when exclusions are set.
          </p>
          <label className="flex items-center gap-2 text-ink-primary">
            <Checkbox
              checked={settings.selectiveSync === true}
              onCheckedChange={(v) => update({ selectiveSync: v === true })}
            />
            {uiText('Share only selected copies')}
          </label>
          <p className="pl-6 text-xs text-ink-tertiary">
            Keep new copies local until you select them in Clipboard history. Previously shared
            copies and pending transfers stay shared.
          </p>
          <label className="flex items-center justify-between gap-3 text-ink-primary">
            {uiText('Keep for')}
            <ChoicePicker
              aria-label={uiText('Keep for')}
              value={String(settings.days)}
              onValueChange={(v) => update({ days: v === '1' ? 1 : v === '7' ? 7 : 30 })}
            >
              <option value="1">24 hours</option>
              <option value="7">{uiText('7 days')}</option>
              <option value="30">{uiText('30 days')}</option>
            </ChoicePicker>
          </label>
          <label className="block space-y-1.5 text-ink-primary">
            {uiText('Skip copies from these apps')}
            <Input
              aria-label="Clipboard exclusions"
              value={excluded}
              onChange={(e) => setExcluded(e.target.value)}
            />
          </label>
          <p className="text-xs text-ink-tertiary">
            Separate app names or process names with commas. On Mac and X11, matching uses the
            foreground app when a copy is detected. Some Wayland sessions cannot identify it.
          </p>
        </div>
      </div>
      <div className="flex justify-end border-t border-border-hairline bg-surface-l1/90 px-4 py-2.5">
        <Button
          size="sm"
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
  alias?: string
  aliases?: string[]
  icon?: string
  preview?: string
  primaryLabel?: string
  clipMeta?: ClipboardRowMeta
  entry?: LauncherEntry
  select: () => void
}

const PINNED_CLIPS_KEY = 'dovo:launcher:pinned-clips'

function loadPinnedClips(): string[] {
  try {
    const raw = localStorage.getItem(PINNED_CLIPS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

const SEARCH_SCOPES = [
  'All',
  'Apps',
  'Threads',
  'Commands',
  'AI',
  'Snippets',
  'Links',
  'Windows',
] as const
type SearchScope = (typeof SEARCH_SCOPES)[number]
function paletteOptionId(id: string) {
  return `desktop-palette-option-${encodeURIComponent(id)}`
}

function HighlightedText({ text, ranges }: { text: string; ranges: readonly [number, number][] }) {
  if (!ranges.length) return <>{text}</>
  const parts: ReactNode[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    if (start > cursor) parts.push(<span key={`t-${cursor}`}>{text.slice(cursor, start)}</span>)
    parts.push(
      <mark key={`m-${start}`} className="bg-transparent font-semibold text-ink-accent">
        {text.slice(start, end)}
      </mark>,
    )
    cursor = end
  }
  if (cursor < text.length) parts.push(<span key={`t-${cursor}`}>{text.slice(cursor)}</span>)
  return <>{parts}</>
}

export function paletteRank(
  row: Pick<Row, 'title' | 'detail' | 'kind'>,
  query: string,
  fuzzy: boolean,
) {
  const result = rankLauncherRow({ id: '', ...row }, query, { fuzzy })
  return result ? -result.score : undefined
}
export function DesktopPaletteView({
  isActive = true,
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
  isActive?: boolean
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
  const uiText = useInterfaceText()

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
    | 'snippets'
    | 'notes'
    | 'emoji'
    | 'devtools'
    | 'timer'
    | 'world-clock'
  >(target)
  const [devToolMode, setDevToolMode] = useState<DevToolMode>('jwt')
  const [diffSeed, setDiffSeed] = useState<{ left: string; right: string }>()
  const [showDetails, setShowDetails] = useState(false)
  const [aliasEditor, setAliasEditor] = useState<{ id: string; title: string; value: string }>()
  const [editingClip, setEditingClip] = useState<{ id: string; text: string }>()
  const [newSnippet, setNewSnippet] = useState<{ name: string; alias: string; value: string }>()
  const [timerMs, setTimerMs] = useState<number | undefined>(() => activeTimerRemaining())
  useEffect(() => {
    const tick = () => setTimerMs(activeTimerRemaining())
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [page])
  const [scope, setScope] = useState<SearchScope>('All')
  const [historyFilter, setHistoryFilter] = useState<ClipboardHistoryFilter>('All')
  const [pinnedClips, setPinnedClips] = useState<string[]>(loadPinnedClips)
  const [prettyJson, setPrettyJson] = useState(true)
  const [frozenActionTarget, setFrozenActionTarget] = useState<{
    id: string
    title: string
  } | null>(null)
  const [navStack, setNavStack] = useState<LauncherNavFrame[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const [syncOpen, setSyncOpen] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const togglePinClip = (id: string) => {
    setPinnedClips((current) => {
      const next = current.includes(id)
        ? current.filter((x) => x !== id)
        : [id, ...current].slice(0, 50)
      try {
        localStorage.setItem(PINNED_CLIPS_KEY, JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }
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
  const [savedSnippetId, setSavedSnippetId] = useState('')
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
  const selected = useRef<HTMLDivElement>(null)
  const lastPointer = useRef({ x: -1, y: -1 })
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearHoverTimer = useCallback(() => {
    if (hoverTimer.current) {
      clearTimeout(hoverTimer.current)
      hoverTimer.current = null
    }
  }, [])
  useEffect(() => clearHoverTimer, [clearHoverTimer])
  const [studioRefreshTick, setStudioRefreshTick] = useState(0)
  const studioBrowseScope = useRef('')
  const pending = useRef(false)
  const appPrefs = useAppPreferences()
  const speechBridge = useMemo(
    () => desktopDictationBridge(appPrefs.dictationProvider, appPrefs.dictationModelId),
    [appPrefs.dictationProvider, appPrefs.dictationModelId],
  )
  const dictationState = useSyncExternalStore(
    dictationSession.subscribe,
    dictationSession.read,
    dictationSession.read,
  )
  const searchDictationScope = 'launcher-search'
  const searchDictationOwn = dictationState?.scope === searchDictationScope
  const searchDictationRecording = searchDictationOwn && dictationState?.phase === 'recording'
  const searchDictationBusy =
    searchDictationOwn &&
    !!dictationState &&
    (dictationState.phase === 'starting' ||
      dictationState.phase === 'recording' ||
      dictationState.phase === 'transcribing')
  const queryRef = useRef(query)
  queryRef.current = query
  const toggleSearchDictation = useCallback(() => {
    if (!speechBridge) {
      navigate('dictation')
      return
    }
    const activeSession = dictationSession.read()
    if (activeSession?.scope === searchDictationScope && activeSession.phase === 'recording') {
      void dictationSession.finish()
      return
    }
    if (activeSession?.scope === searchDictationScope && activeSession.phase === 'error') {
      dictationSession.clear()
    } else if (activeSession) {
      return
    }
    void dictationSession.start({
      scope: searchDictationScope,
      taskId: searchDictationScope,
      transient: true,
      title: 'Launcher search',
      bridge: speechBridge,
      language: appPrefs.dictationLanguage,
      capture: recordDictation,
      accept(text) {
        const current = queryRef.current
        const next = current.trim()
          ? insertDictation(current, text, current.length, current.length)
          : text.trim()
        publish([])
        search(next)
        select(undefined)
        setTimeout(() => input.current?.focus(), 0)
        return true
      },
    })
  }, [speechBridge, appPrefs.dictationLanguage])
  useEffect(() => {
    if (page !== 'search' && page !== 'actions') {
      if (dictationSession.read()?.scope === searchDictationScope) void dictationSession.cancel()
    }
  }, [page])
  useEffect(
    () => () => {
      if (dictationSession.read()?.scope === searchDictationScope) void dictationSession.cancel()
    },
    [],
  )
  useEffect(() => {
    if (!bridge.studio?.onDictationToggle) return
    return bridge.studio.onDictationToggle(() => {
      if (
        page === 'settings' &&
        document.activeElement?.getAttribute('data-hotkey-input') === 'true'
      )
        return
      if (page === 'dictation' || page === 'ai') return
      if (!agent && !templateId && !linkId && (page === 'search' || page === 'actions')) {
        toggleSearchDictation()
        return
      }
      inspect(undefined)
      configure(undefined)
      chooseLink(undefined)
      navigate('dictation')
    })
  }, [bridge.studio, page, agent, templateId, linkId, toggleSearchDictation])
  function navigate(next: typeof page, options?: { replace?: boolean; initialQuery?: string }) {
    if (!options?.replace && next !== page) {
      setNavStack((current) =>
        pushLauncherFrame(current, {
          page,
          query,
          scope,
          selectedId,
          scrollTop: listRef.current?.scrollTop ?? 0,
          historyFilter,
        }),
      )
    }
    show(next)
    search(options?.initialQuery ?? '')
    select(undefined)
    fail('')
    confirm(false)
    setFrozenActionTarget(null)
    setSyncOpen(false)
    setSelectMode(false)
    combine([])
    setShareReview('')
    setEditingClip(undefined)
    setSavedSnippetId('')
  }
  const [fromHistory, setFromHistory] = useState(false)
  function actions(text = query) {
    setFromHistory(page === 'history')
    setActionText(text)
    navigate('actions')
  }
  function returnToSearch() {
    const popped = popLauncherFrame(navStack)
    if (popped.frame) {
      const frame = popped.frame
      setNavStack(popped.rest)
      show(frame.page as typeof page)
      search(frame.query)
      setScope(frame.scope as SearchScope)
      select(frame.selectedId)
      setHistoryFilter(frame.historyFilter as ClipboardHistoryFilter)
      fail('')
      confirm(false)
      setFrozenActionTarget(null)
      setSyncOpen(false)
      setSelectMode(false)
      combine([])
      setShareReview('')
      setEditingClip(undefined)
      setSavedSnippetId('')
      if (page === 'actions' && !fromHistory) setActionText('')
      requestAnimationFrame(() => {
        if (listRef.current) listRef.current.scrollTop = frame.scrollTop
        input.current?.focus()
      })
      return
    }
    if (page === 'messages') {
      show('search')
      select(undefined)
      return
    }
    navigate(page === 'actions' && fromHistory ? 'history' : 'search', { replace: true })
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
      const next = await bridge.palette(action)
      set(next)
      if (action.action === 'paste' && next.pasteResult?.status === 'copied-only') {
        fail(
          next.pasteResult.reason === 'target-verification-failed'
            ? 'Copied to clipboard — the original window could not be verified, so automatic paste was skipped.'
            : 'Copied to clipboard — automatic paste is unavailable for this window.',
        )
      } else {
        fail('')
      }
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
    if (isActive && !linkId && !agent && !templateId) input.current?.focus()
  }, [isActive, page, linkId, agent, templateId])
  useEffect(() => {
    if (!isActive || page === 'dictation') return
    const needsSplit =
      page === 'history' ||
      page === 'snippets' ||
      page === 'ai' ||
      page === 'files' ||
      page === 'clips' ||
      page === 'compare' ||
      page === 'project' ||
      page === 'related' ||
      page === 'devtools' ||
      Boolean(agent) ||
      (page === 'search' && showDetails)
    const keepOnBlur =
      page === 'ai' ||
      page === 'notes' ||
      page === 'devtools' ||
      page === 'timer' ||
      page === 'world-clock' ||
      page === 'settings' ||
      page === 'compare' ||
      page === 'project' ||
      page === 'related' ||
      Boolean(agent) ||
      Boolean(editingClip) ||
      Boolean(newSnippet) ||
      Boolean(aliasEditor) ||
      searchDictationBusy
    void bridge.studio?.setWindowPreset?.(needsSplit ? 'split' : 'search').catch(() => {})
    void bridge.studio?.setBlurPolicy?.(keepOnBlur ? 'keep' : 'dismiss').catch(() => {})
  }, [
    isActive,
    bridge.studio,
    page,
    showDetails,
    agent,
    editingClip,
    newSnippet,
    aliasEditor,
    searchDictationBusy,
  ])
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, query, page, studioRows])
  useEffect(() => {
    if (!bridge.studio || agent || page === 'related') return
    const key = randomUUID()
    const mode = page === 'agents' || page === 'search' || page === 'messages' ? page : 'hide'
    const scopeKey = JSON.stringify([mode, query])
    if (studioBrowseScope.current !== scopeKey) {
      studioBrowseScope.current = scopeKey
      publish([])
      setLoadingMessages(mode === 'messages')
    }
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
  }, [bridge, page, query, agent, studioRefreshTick])
  const classifiedClips = useMemo(
    () =>
      (state?.history ?? []).map((item) => ({
        item,
        analysis: classifyClip(item.text),
      })),
    [state?.history],
  )
  const historyCounts = useMemo(() => {
    const counts: Record<ClipboardHistoryFilter, number> = {
      All: classifiedClips.length,
      Pinned: 0,
      Links: 0,
      Code: 0,
      Colors: 0,
      Shared: 0,
    }
    for (const { item, analysis } of classifiedClips) {
      if (pinnedClips.includes(item.id)) counts.Pinned++
      if (item.shared) counts.Shared++
      if (analysis.kind === 'url') counts.Links++
      if (analysis.kind === 'code' || analysis.kind === 'json') counts.Code++
      if (analysis.kind === 'color') counts.Colors++
    }
    return counts
  }, [classifiedClips, pinnedClips])
  if (page === 'emoji')
    return <LauncherEmoji back={() => navigate('search')} dismiss={() => void bridge.dismiss()} />
  if (page === 'devtools')
    return (
      <LauncherDevTools
        initialMode={devToolMode}
        initialDiff={diffSeed}
        back={() => {
          setDiffSeed(undefined)
          navigate('search')
        }}
        dismiss={() => void bridge.dismiss()}
      />
    )
  if (page === 'timer') return <LauncherTimer back={() => navigate('search')} />
  if (page === 'world-clock')
    return (
      <LauncherWorldClock back={() => navigate('search')} dismiss={() => void bridge.dismiss()} />
    )
  if (page === 'notes')
    return (
      <LauncherNotes
        back={() => navigate('search')}
        ask={(context) => openAi('', context)}
        prompt={(text) => prompt(text)}
      />
    )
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
  if (page === 'dictation')
    return (
      <LauncherDictation
        bridge={bridge}
        registry={registry}
        appContext={context}
        hotkeyShortcut={
          state?.settings.dictationShortcut ? display(state.settings.dictationShortcut) : undefined
        }
        autoPaste={state?.settings.dictationAutoPaste !== false}
        onAutoPasteChange={(next) => {
          if (state?.settings)
            void request({
              action: 'save',
              settings: { ...state.settings, dictationAutoPaste: next },
            })
        }}
        openedDirectly={target === 'dictation'}
        back={() => navigate('search')}
        onAskAi={(text) => openAi(text)}
        onStartThread={(text) => prompt(text)}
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
  const parsedQuery = useMemo(
    () =>
      page === 'search' ? parseLauncherQuery(query) : { raw: query, text: query.trim(), chips: [] },
    [page, query],
  )
  const q = (page === 'search' ? parsedQuery.text : query).toLowerCase().trim()
  const hasQueryOrChips = Boolean(q || parsedQuery.chips.length > 0)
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
        className="flex h-full flex-col"
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancel()
        }}
        onSubmit={(event) => {
          event.preventDefault()
          if (argument.trim()) void request({ action: 'search', id: linkId, query: argument })
        }}
      >
        <header className={LAUNCHER_HEADER_BAR}>
          <Button
            type="button"
            size="icon-sm"
            aria-label={uiText('Back')}
            variant="ghost"
            onClick={cancel}
          >
            <ArrowLeft size={15} />
          </Button>
          <h2 className="truncate text-xs font-semibold tracking-tight text-ink-primary">
            {link.name}
          </h2>
        </header>
        <div className="flex-1 space-y-3 bg-surface-l0/35 p-4">
          <Input
            autoFocus
            aria-label="Search term"
            placeholder="Search term…"
            maxLength={1000}
            value={argument}
            onChange={(event) => setArgument(event.target.value)}
          />
          <p className="break-all font-mono text-xs text-ink-secondary">{link.value}</p>
          {error && (
            <p role="alert" className="text-xs text-status-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="sm" disabled={!argument.trim()}>
            <ExternalLink size={14} />
            {uiText('Open link')}
          </Button>
        </div>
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
            select: () => void request({ action: 'paste', id: item.id }),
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
            void bridge.studio?.run(entry.id).catch((e) => fail(String(e)))
          },
        })
      }
    }
    if (page === 'history') {
      const now = Date.now()
      const ordered = [...classifiedClips].sort(
        (a, b) => Number(pinnedClips.includes(b.item.id)) - Number(pinnedClips.includes(a.item.id)),
      )
      for (const { item, analysis } of ordered) {
        if (historyFilter === 'Pinned' && !pinnedClips.includes(item.id)) continue
        if (historyFilter === 'Links' && analysis.kind !== 'url') continue
        if (historyFilter === 'Code' && analysis.kind !== 'code' && analysis.kind !== 'json')
          continue
        if (historyFilter === 'Colors' && analysis.kind !== 'color') continue
        if (historyFilter === 'Shared' && !item.shared) continue
        rows.push({
          id: item.id,
          title: clipSummaryTitle(item.text),
          detail: [
            item.source || (item.shared ? 'Shared' : 'Local'),
            formatRelativeTime(item.created, now),
          ]
            .filter(Boolean)
            .join(' · '),
          kind: 'Clipboard',
          preview: item.text,
          clipMeta: {
            source: item.source || 'Unknown app',
            created: item.created,
            shared: item.shared,
            analysis,
          },
          select: () => void request({ action: 'paste', id: item.id }),
        })
      }
    } else if (page === 'snippets') {
      for (const c of settings.commands) {
        if (c.kind !== 'snippet') continue
        rows.push({
          id: c.id,
          title: c.name,
          detail: c.value,
          kind: 'Snippet',
          key: c.shortcut,
          alias: c.alias,
          preview: c.value,
          primaryLabel: 'Copy Snippet',
          select: () => {
            if (launcherVariables(c.value).length) return configure(c.id)
            void copyTextToClipboard(c.value)
              .then(() => bridge.dismiss())
              .catch((e) => fail(String(e)))
          },
        })
      }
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
          id: 'dictation',
          title: 'Dictate',
          detail: 'Speak to paste into any app or dictate inside the launcher',
          kind: 'AI',
          key: settings.dictationShortcut,
          aliases: [
            'Voice Dictation',
            'Speech to Text',
            'Microphone',
            'Speak',
            'Transcribe',
            'Dicteren',
          ],
          select: () => navigate('dictation'),
        },
        {
          id: 'history',
          title: 'Clipboard history',
          detail: settings.capture ? 'Search copied text' : 'Capture off · Manage sync',
          kind: 'History',
          key: settings.historyShortcut,
          select: () => navigate('history'),
        },
        {
          id: 'snippets',
          title: 'Search Snippets',
          detail: 'Browse, preview and copy reusable text snippets',
          kind: 'Snippet',
          select: () => navigate('snippets'),
        },
        {
          id: 'notes',
          title: 'Floating Notes',
          detail: 'Quick auto-saved scratchpad for thoughts and drafts',
          kind: 'Prompt',
          select: () => navigate('notes'),
        },
        {
          id: 'emoji',
          title: 'Emoji & Symbols',
          detail: 'Search emoji, arrows, math and keyboard symbols',
          kind: 'Snippet',
          select: () => navigate('emoji'),
        },
        {
          id: 'gen:uuid',
          title: 'Generate UUID',
          detail: 'Create and copy a random v4 UUID',
          kind: 'Snippet',
          primaryLabel: 'Generate & Copy',
          select: () =>
            void copyTextToClipboard(generateLauncherValue('uuid'))
              .then(() => bridge.dismiss())
              .catch((e) => fail(String(e))),
        },
        {
          id: 'gen:password',
          title: 'Generate Secure Password',
          detail: 'Create and copy a 24-character random password',
          kind: 'Snippet',
          primaryLabel: 'Generate & Copy',
          select: () =>
            void copyTextToClipboard(generateLauncherValue('password'))
              .then(() => bridge.dismiss())
              .catch((e) => fail(String(e))),
        },
        {
          id: 'gen:timestamp',
          title: 'Copy Current Timestamp (ISO)',
          detail: 'Copy the current UTC ISO-8601 timestamp',
          kind: 'Snippet',
          primaryLabel: 'Copy Timestamp',
          select: () =>
            void copyTextToClipboard(generateLauncherValue('timestamp'))
              .then(() => bridge.dismiss())
              .catch((e) => fail(String(e))),
        },
        {
          id: 'dev:jwt',
          title: 'JWT Decoder',
          detail: 'Decode JWT header, payload and expiry locally offline',
          kind: 'Settings',
          primaryLabel: 'Open Decoder',
          select: () => {
            setDevToolMode('jwt')
            navigate('devtools')
          },
        },
        {
          id: 'dev:regex',
          title: 'Regex Tester',
          detail: 'Test regular expressions, flags and extract matches live',
          kind: 'Settings',
          primaryLabel: 'Open Tester',
          select: () => {
            setDevToolMode('regex')
            navigate('devtools')
          },
        },
        {
          id: 'dev:color',
          title: 'Color Studio',
          detail: 'Pick colors, convert HEX/RGB/HSL/OKLCH and check WCAG contrast',
          kind: 'Settings',
          primaryLabel: 'Open Color Studio',
          select: () => {
            setDevToolMode('color')
            navigate('devtools')
          },
        },
        {
          id: 'dev:diff',
          title: 'Text Diff',
          detail: 'Compare two blocks of text line by line offline',
          kind: 'Settings',
          primaryLabel: 'Open Diff',
          select: () => {
            setDiffSeed(undefined)
            setDevToolMode('diff')
            navigate('devtools')
          },
        },
        {
          id: 'dev:cron',
          title: 'Cron Inspector',
          detail: 'Preview the next 5 scheduled runs for any 5-field cron expression',
          kind: 'Settings',
          primaryLabel: 'Open Cron',
          select: () => {
            setDevToolMode('cron')
            navigate('devtools')
          },
        },
        {
          id: 'dev:codec',
          title: 'Base64 & URL Codec',
          detail: 'Encode and decode Base64 and URL strings live',
          kind: 'Settings',
          primaryLabel: 'Open Codec',
          select: () => {
            setDevToolMode('codec')
            navigate('devtools')
          },
        },
        {
          id: 'world-clock',
          title: 'World Clock & Timezones',
          detail: 'Live team timezones with meeting time slider',
          kind: 'Settings',
          primaryLabel: 'Open World Clock',
          select: () => navigate('world-clock'),
        },
        {
          id: 'timer',
          title: 'Focus Timer',
          detail:
            timerMs && timerMs > 0
              ? `Running · ${formatCountdown(timerMs)} remaining`
              : 'Pomodoro and countdown timer that runs in the background',
          kind: 'Settings',
          primaryLabel: 'Open Timer',
          select: () => navigate('timer'),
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
          alias: c.alias,
          preview: c.value,
          primaryLabel:
            c.kind === 'snippet'
              ? 'Copy Snippet'
              : c.kind === 'link'
                ? 'Open Link'
                : c.kind === 'ai'
                  ? 'Run AI Command'
                  : 'Use Prompt',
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
    if (page === 'search' || page === 'apps') {
      const hiddenSet = new Set(settings.hidden)
      const appKeyMap = new Map(settings.appKeys.map((k) => [k.id, k.shortcut]))
      for (const app of state.apps) {
        if (page === 'search' && hiddenSet.has(app.id)) continue
        const rawBundle = app.id.toLowerCase().endsWith('.app')
          ? app.id.split(/[/\\]/).pop()?.slice(0, -4)
          : undefined
        const detail =
          rawBundle && rawBundle.toLowerCase() !== app.name.toLowerCase()
            ? `Application · ${rawBundle}`
            : 'Application'
        rows.push({
          id: app.id,
          title: app.name,
          detail,
          kind: 'App',
          aliases: app.aliases,
          icon: app.icon,
          key: appKeyMap.get(app.id),
          select: () => void request({ action: 'run', id: app.id }),
        })
      }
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
  const learned = settings?.learn ? (state?.predictions ?? []) : []
  const predictionMap = new Map(learned.map((item) => [item.id, item]))
  const suggestions = page === 'search' && !q ? learned.slice(0, 3) : []
  function activate(row: Row) {
    clearHoverTimer()
    if (
      page === 'search' &&
      settings?.learn &&
      !row.entry &&
      row.kind !== 'Clipboard' &&
      !row.id.startsWith('utility:') &&
      row.id !== 'currency'
    )
      void bridge
        .palette({ action: 'choose', id: row.id, ...(q ? { query: q.slice(0, 64) } : {}) })
        .catch(() => {})
    row.select()
  }
  const pins = settings?.pinned ?? []
  const pinSet = new Set(pins)
  type MatchedRow = Row & {
    score: number
    titleHighlights: LauncherMatchResult['titleHighlights']
    pinned: boolean
    priority: number
    learnedScore: number
  }
  const idleUtilityIds = new Set([
    'snippets',
    'notes',
    'emoji',
    'gen:uuid',
    'gen:password',
    'gen:timestamp',
    'dev:jwt',
    'dev:regex',
    'dev:color',
    'dev:diff',
    'dev:cron',
    'dev:codec',
    'world-clock',
    'timer',
  ])
  const matchesScope = (row: Row): boolean => {
    if (page !== 'search') return true
    if (parsedQuery.mode === 'thread' && row.entry?.category !== 'Thread' && row.id !== 'agents')
      return false
    if (parsedQuery.mode === 'commands' && row.kind === 'App' && !row.id.startsWith('system:'))
      return false
    if (parsedQuery.mode === 'clip' && row.kind !== 'Clipboard' && row.id !== 'history')
      return false
    if (
      parsedQuery.computer &&
      !(row.entry?.computerName ?? '').toLowerCase().includes(parsedQuery.computer)
    )
      return false
    if (parsedQuery.status === 'needs-me' && row.entry?.tone !== 'attention') return false
    if (parsedQuery.status === 'failed' && row.entry?.tone !== 'danger') return false
    if (parsedQuery.status === 'running' && row.entry?.tone !== 'active') return false
    if (parsedQuery.prNumber !== undefined) {
      const prNeedle = `#${parsedQuery.prNumber}`
      const inRow =
        row.title.includes(prNeedle) ||
        row.detail.includes(prNeedle) ||
        (row.entry?.reason ?? '').includes(prNeedle)
      if (!inRow) return false
    }
    if (!hasQueryOrChips && scope === 'All' && idleUtilityIds.has(row.id) && !pinSet.has(row.id))
      return false
    if (scope === 'All') return true
    if (scope === 'Apps')
      return (
        row.kind === 'App' &&
        !row.id.startsWith('system:') &&
        !row.id.startsWith('window:') &&
        row.id !== 'files'
      )
    if (scope === 'Threads') return row.entry?.category === 'Thread' || row.id === 'agents'
    if (scope === 'AI') return row.kind === 'AI'
    if (scope === 'Snippets') return row.kind === 'Snippet' || row.id === 'snippets'
    if (scope === 'Links') return row.kind === 'Link'
    if (scope === 'Windows') return row.id.startsWith('window:') || row.id === 'layouts'
    return row.kind !== 'App' || row.id.startsWith('system:') || row.id === 'files'
  }
  const aliasMap = new Map(settings?.aliases?.map((entry) => [entry.id, entry.alias]) ?? [])
  const matches: MatchedRow[] = rows.flatMap((row) => {
    if (!matchesScope(row)) return []
    const pinned = pinSet.has(row.id)
    const prediction = predictionMap.get(row.id)
    const learnedScore = prediction?.score ?? 0
    const learnedQueryScore = q ? prediction?.queries?.[q] : undefined
    const priority = row.entry?.priority ?? 0
    const alias = row.alias ?? aliasMap.get(row.id)
    const result = rankLauncherRow(
      {
        id: row.id,
        title: row.title,
        detail: row.detail,
        kind: row.kind,
        category: row.entry?.category,
        searchText: page === 'history' || row.kind === 'Clipboard' ? row.preview : undefined,
        alias,
        aliases: row.aliases,
        priority,
        isEntry: !!row.entry,
        pinned,
        learnedScore,
        learnedQueryScore,
      },
      q,
      { fuzzy: page === 'search' || page === 'actions' || page === 'snippets' },
    )
    return result
      ? [
          {
            ...row,
            alias,
            score: result.score,
            titleHighlights: result.titleHighlights,
            pinned,
            priority,
            learnedScore,
          },
        ]
      : []
  })
  if (page === 'search' || page === 'actions' || page === 'snippets')
    matches.sort(compareLauncherRows)
  const fallbackRow = (row: Row): MatchedRow => ({
    ...row,
    score: 0,
    titleHighlights: [],
    pinned: false,
    priority: 0,
    learnedScore: 0,
  })
  // Inline Quicklink alias trigger: e.g. "gh react hooks" directly runs a {query} quicklink with alias "gh"
  if (page === 'search' && q && settings) {
    const space = query.trim().indexOf(' ')
    if (space > 0) {
      const trigger = query.trim().slice(0, space).toLowerCase()
      const term = query
        .trim()
        .slice(space + 1)
        .trim()
      if (term && term.length <= 1000) {
        const quicklink = settings.commands.find(
          (c) =>
            c.kind === 'link' &&
            c.value.includes('{query}') &&
            c.alias?.trim().toLowerCase() === trigger,
        )
        if (quicklink) {
          matches.unshift({
            ...fallbackRow({
              id: 'quicklink:' + quicklink.id,
              title: `Search ${quicklink.name} for "${term}"`,
              detail: quicklink.value.replace('{query}', encodeURIComponent(term)),
              kind: 'Link',
              alias: quicklink.alias,
              primaryLabel: 'Open Link',
              select: () => void request({ action: 'search', id: quicklink.id, query: term }),
            }),
            score: 1200,
          })
        }
      }
    }
  }
  if (page === 'search' && parsedQuery.mode === 'file' && bridge.studio) {
    matches.unshift({
      ...fallbackRow({
        id: 'mode:files',
        title: parsedQuery.text
          ? `Search local files for "${parsedQuery.text}"`
          : 'Search local files',
        detail: 'Explicit local desktop file search (not remote runtimes)',
        kind: 'App',
        primaryLabel: 'Search Files',
        select: () => navigate('files'),
      }),
      score: 1300,
    })
  }
  if (page === 'search' && parsedQuery.mode === 'clip') {
    matches.unshift({
      ...fallbackRow({
        id: 'mode:clip',
        title: parsedQuery.text
          ? `Search clipboard history for "${parsedQuery.text}"`
          : 'Open Clipboard history',
        detail: 'Full-text search across copied items',
        kind: 'History',
        primaryLabel: 'Open Clipboard',
        select: () => navigate('history', { initialQuery: parsedQuery.text }),
      }),
      score: 1300,
    })
  }
  if (
    page === 'search' &&
    q &&
    bridge.studio &&
    query.length <= 512 &&
    (scope === 'All' || scope === 'Threads') &&
    !parsedQuery.mode
  )
    matches.push(
      fallbackRow({
        id: 'messages',
        title: 'Search message history',
        detail: 'Send this search to connected computers',
        kind: 'Prompt',
        select: () => {
          select(undefined)
          show('messages')
        },
      }),
    )
  if (
    page === 'search' &&
    q &&
    bridge.studio &&
    query.length <= 512 &&
    (scope === 'All' || scope === 'AI') &&
    !parsedQuery.mode &&
    !matches.some((row) => row.id === 'related')
  )
    matches.push(
      fallbackRow({
        id: 'related',
        title: 'Find related work',
        detail: 'Review linked work before searching with AI',
        kind: 'AI',
        select: () => {
          setObjective(query)
          show('related')
        },
      }),
    )
  if (page === 'search' && q && !parsedQuery.mode) {
    if (scope === 'All' || scope === 'AI') {
      matches.push(
        fallbackRow({
          id: 'ask',
          title: 'Ask Quick AI',
          detail: query,
          kind: 'AI',
          key: 'Tab',
          select: () => openAi(query),
        }),
      )
    }
    if (scope === 'All' || scope === 'Threads') {
      matches.push(
        fallbackRow({
          id: 'custom',
          title: 'Start a thread with this text',
          detail: query,
          kind: 'Prompt',
          select: () => prompt(query),
        }),
      )
    }
  }
  const allowUtilities =
    page === 'actions' ||
    (page === 'search' &&
      (scope === 'All' || scope === 'Snippets') &&
      parsedQuery.chips.length === 0)
  if (allowUtilities) {
    for (const item of utilities.slice(0, 24).reverse()) {
      const common = /^(text|case|slug|word|stats|string):/.test(item.id)
      if (page === 'search' && common) continue
      if (page === 'actions' && q && !item.title.toLowerCase().includes(q)) continue
      const copy = () =>
        void copyTextToClipboard(item.value)
          .then(() => bridge.dismiss())
          .catch((e) => fail(String(e)))
      const row: MatchedRow = {
        ...fallbackRow({
          id: 'utility:' + item.id,
          title: item.value,
          detail: item.title + ' · Copy result',
          kind: 'Snippet',
          select: copy,
        }),
        score: 1000,
      }
      if (page === 'actions' || !common) matches.unshift(row)
    }
  }
  const currency =
    page === 'search' &&
    bridge.studio &&
    (scope === 'All' || scope === 'Snippets') &&
    parsedQuery.chips.length === 0
      ? currencyInput(query)
      : undefined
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
      ...fallbackRow({
        id: 'currency',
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
      }),
      score: 1001,
    })
  }
  const session = state?.syncSession
  const canShare =
    session &&
    copies.length > 0 &&
    copies.every((id) => state.history.some((c) => c.id === id && !c.shared))
  const shareKey = JSON.stringify([session, copies])
  const stableSelection = resolveStableSelection(selectedId, matches)
  const active = Math.max(0, stableSelection.index)
  const activeRow = stableSelection.index >= 0 ? matches[stableSelection.index] : undefined
  const activeRowProfile = activeRow?.entry?.runtimeId
    ? registry.profiles.find((p) => p.id === activeRow.entry?.runtimeId)
    : undefined
  const activeHasInlineOptions =
    buildThreadInlineOptions(activeRow?.entry, {
      hasProfile: Boolean(activeRowProfile),
      canPopOut: Boolean(bridge.studio?.thread),
    }).length > 0
  const heroRow =
    page === 'search' &&
    q &&
    matches[0] &&
    (matches[0].id.startsWith('utility:') || matches[0].id === 'currency')
      ? matches[0]
      : undefined
  const heroColor = heroRow ? (extractCssColor(heroRow.title) ?? extractCssColor(query)) : undefined
  const splitPreview =
    page === 'history' || page === 'snippets' || (page === 'search' && showDetails)
  const buildRowActions = (row: MatchedRow | undefined): LauncherActionItem[] => {
    if (!row) return []
    const saveSettings = (patch: Partial<DesktopPaletteSettings>) => {
      if (settings) void request({ action: 'save', settings: { ...settings, ...patch } })
    }
    const isClipboardRow = page === 'history' || row.kind === 'Clipboard'
    const items: LauncherActionItem[] = [
      {
        id: 'primary',
        label:
          row.primaryLabel ??
          (isClipboardRow
            ? 'Paste to Active App'
            : row.id.startsWith('utility:')
              ? 'Copy Result'
              : row.kind === 'App'
                ? 'Open Application'
                : 'Open'),
        section: 'primary',
        shortcut: '↵',
        icon: <ArrowRight size={13} />,
        run: () => activate(row),
      },
    ]
    if (isClipboardRow) {
      items.push({
        id: 'copy-clip',
        label: 'Copy to Clipboard',
        section: 'clipboard',
        shortcut: mac ? '⌥↵' : 'Alt+↵',
        icon: <Copy size={13} />,
        run: () =>
          void request({
            action: 'copy',
            id: row.id.startsWith('clip:') ? row.id.slice(5) : row.id,
          }),
      })
    } else {
      items.push({
        id: 'copy-title',
        label: row.preview ? 'Copy Full Content' : 'Copy Title',
        section: 'clipboard',
        shortcut: mac ? '⌘⇧C' : 'Ctrl+Shift+C',
        icon: <Copy size={13} />,
        run: () =>
          void copyTextToClipboard(row.preview ?? row.title)
            .then(() => bridge.dismiss())
            .catch((e) => fail(String(e))),
      })
    }
    if (row.entry?.category === 'Thread' && row.entry.taskId) {
      const entry = row.entry
      const profile = registry.profiles.find((p) => p.id === entry.runtimeId)
      if (profile) {
        items.push({
          id: 'inspect-thread',
          label: 'Inspect Thread Overview',
          section: 'primary',
          icon: <Eye size={13} />,
          run: () => inspect(entry),
        })
      }
      if (entry.runtimeId && bridge.studio?.thread) {
        items.push({
          id: 'pop-out-thread',
          label: 'Pop Out Thread Window',
          section: 'view',
          icon: <ExternalLink size={13} />,
          run: () =>
            void bridge.studio
              ?.thread({ runtimeId: entry.runtimeId!, taskId: entry.taskId!, title: entry.title })
              .then(() => bridge.dismiss())
              .catch((e) => fail(String(e))),
        })
      }
    }
    if (page === 'history' || row.preview || q) {
      items.push({
        id: 'ask-ai',
        label: 'Ask Quick AI',
        section: 'ai',
        shortcut: mac ? '⌘↵' : 'Ctrl+↵',
        icon: <Sparkles size={13} />,
        run: () => openAi(page === 'search' && q ? query : '', row.preview ?? row.title),
      })
    }
    if (page === 'search' && q) {
      items.push({
        id: 'text-transforms',
        label: 'Text Transforms & Actions',
        section: 'ai',
        icon: <Wand2 size={13} />,
        run: () => actions(),
      })
    }
    const canPin =
      page === 'search' &&
      !row.entry &&
      row.kind !== 'Clipboard' &&
      !row.id.startsWith('utility:') &&
      !row.id.startsWith('quicklink:') &&
      settings &&
      row.id !== 'currency' &&
      row.id !== 'custom' &&
      row.id !== 'ask'
    if (canPin) {
      const pinned = pins.includes(row.id)
      items.push({
        id: 'pin',
        label: pinned ? 'Unpin Item' : 'Pin to Top',
        section: 'organize',
        shortcut: mac ? '⌘⇧P' : 'Ctrl+Shift+P',
        icon: pinned ? <PinOff size={13} /> : <Pin size={13} />,
        run: () => {
          saveSettings({
            pinned: pinned ? pins.filter((id) => id !== row.id) : [row.id, ...pins],
          })
          select(undefined)
          input.current?.focus()
        },
      })
    }
    if (row.entry?.category === 'Thread' && row.entry.taskId) {
      const entry = row.entry
      const profile = registry.profiles.find((p) => p.id === entry.runtimeId)
      if (profile) {
        items.push({
          id: 'inspect-thread',
          label: 'Inspect Thread Overview',
          section: 'primary',
          icon: <Eye size={13} />,
          run: () => inspect(entry),
        })
      }
      if (entry.runtimeId && bridge.studio?.thread) {
        items.push({
          id: 'pop-out-thread',
          label: 'Pop Out Thread Window',
          section: 'view',
          icon: <ExternalLink size={13} />,
          run: () =>
            void bridge.studio
              ?.thread({ runtimeId: entry.runtimeId!, taskId: entry.taskId!, title: entry.title })
              .then(() => bridge.dismiss())
              .catch((e) => fail(String(e))),
        })
      }
    }
    if (page === 'history' || row.preview || q) {
      items.push({
        id: 'start-thread',
        label: 'Start Thread with This',
        section: 'ai',
        icon: <MessageSquarePlus size={13} />,
        run: () => prompt(row.preview ?? (page === 'search' && q ? query : row.title)),
      })
    }
    if (page === 'history') {
      const clipPinned = pinnedClips.includes(row.id)
      items.push({
        id: 'pin-clip',
        label: clipPinned ? 'Unpin Copy' : 'Pin Copy',
        section: 'organize',
        shortcut: mac ? '⌘⇧P' : 'Ctrl+Shift+P',
        icon: clipPinned ? <PinOff size={13} /> : <Pin size={13} />,
        run: () => togglePinClip(row.id),
      })
      items.push({
        id: 'transform-clip',
        label: 'Transform Copy…',
        section: 'ai',
        icon: <Wand2 size={13} />,
        run: () => actions(row.preview ?? row.title),
      })
    }
    const rawClipText = row.preview ?? row.title
    if (page === 'history' && settings && rawClipText.length <= 4000) {
      items.push({
        id: 'save-snippet',
        label: 'Save as Snippet',
        section: 'organize',
        icon: <StickyNote size={13} />,
        run: () =>
          saveSettings({
            commands: [
              ...settings.commands,
              {
                kind: 'snippet',
                name: 'Saved copy ' + new Date().toLocaleString(),
                id: randomUUID(),
                shortcut: '',
                value: rawClipText,
              },
            ],
          }),
      })
      items.push({
        id: 'forget-copy',
        label: 'Delete from History',
        section: 'danger',
        destructive: true,
        icon: <Trash2 size={13} />,
        run: () => void request({ action: 'forget', id: row.id }),
      })
    }
    if (page === 'search' && !q && row.entry?.reason) {
      items.push({
        id: 'dismiss-suggestion',
        label: 'Dismiss Suggestion',
        section: 'danger',
        icon: <X size={13} />,
        run: () =>
          saveSettings({
            dismissed: [row.entry!.id, ...(settings?.dismissed ?? [])].slice(0, 100),
          }),
      })
    }
    if (
      page === 'search' &&
      settings &&
      !row.entry &&
      row.kind !== 'Clipboard' &&
      !row.id.startsWith('utility:') &&
      !row.id.startsWith('quicklink:') &&
      row.id !== 'currency' &&
      row.id !== 'custom' &&
      row.id !== 'ask'
    ) {
      items.push({
        id: 'set-alias',
        label: row.alias ? `Edit Alias (${row.alias})` : 'Set Quick Alias…',
        section: 'organize',
        icon: <Tag size={13} />,
        run: () => setAliasEditor({ id: row.id, title: row.title, value: row.alias ?? '' }),
      })
    }
    if (page === 'search') {
      items.push({
        id: 'toggle-details',
        label: showDetails ? 'Hide Detail Inspector' : 'Show Detail Inspector',
        section: 'view',
        shortcut: mac ? '⌘I' : 'Ctrl+I',
        icon: <PanelRight size={13} />,
        run: () => setShowDetails((v) => !v),
      })
    }
    items.push({
      id: 'open-settings',
      label: 'Configure Launcher Settings',
      section: 'settings',
      icon: <Settings2 size={13} />,
      run: () => {
        if (bridge.studio?.openSettings) {
          const entityId =
            page === 'history'
              ? 'tab:clipboard'
              : page === 'snippets'
                ? 'tab:commands'
                : page === 'apps'
                  ? 'tab:apps'
                  : undefined
          void bridge.studio.openSettings({ viewId: 'launcher-settings', entityId })
          return
        }
        navigate('settings')
      },
    })
    return items
  }
  const frozenActionResolution = frozenActionTarget
    ? resolveFrozenActionTarget(frozenActionTarget.id, matches)
    : null
  const rowActions = buildRowActions(
    frozenActionResolution?.status === 'resolved' ? frozenActionResolution.item : activeRow,
  )
  const pageLabels: Partial<Record<typeof page, string>> = {
    agents: 'Agents',
    actions: 'Actions',
    history: 'Clipboard',
    snippets: 'Snippets',
    messages: 'Messages',
    apps: 'Apps',
  }
  const sectionFor = (row: MatchedRow): string | undefined => {
    if (page === 'history' && !q && row.clipMeta) {
      const group = clipTimeGroup(row.clipMeta.created, pinnedClips.includes(row.id))
      if (historyFilter === 'Pinned' && group === 'Pinned') return undefined
      return group
    }
    if (page === 'agents' && !q && row.entry) {
      const tone = inferEntryTone(row.entry)
      if (tone === 'attention') return 'Needs input'
      if (tone === 'danger') return 'Failed'
      if (tone === 'active') return 'Working'
      if (tone === 'success') return 'Ready'
      return 'Other threads'
    }
    if (page !== 'search' || q) return undefined
    if (row.pinned) return 'Pinned'
    if (row.entry?.reason) return 'Needs attention'
    if (suggestions.some((s) => s.id === row.id)) return 'Suggested'
    if (
      row.kind === 'App' &&
      !row.id.startsWith('system:') &&
      !row.id.startsWith('window:') &&
      row.id !== 'files'
    )
      return 'Applications'
    return 'Commands'
  }
  const sectionDotClass = (section: string) => {
    if (section === 'Needs attention' || section === 'Needs input') return 'bg-status-warning'
    if (section === 'Failed') return 'bg-status-danger'
    if (section === 'Working' || section === 'Pinned' || section === 'Suggested')
      return 'bg-ink-accent'
    if (section === 'Ready') return 'bg-status-success'
    return 'bg-ink-tertiary'
  }
  const icons = {
    AI: Sparkles,
    Snippet: ClipboardCopy,
    App: AppWindow,
    Prompt: MessageSquarePlus,
    Settings: Settings2,
    Clipboard: ClipboardList,
    History: ClipboardList,
    Link: ExternalLink,
  }
  const iconSpecForRow = (row: Row) => {
    if (row.entry) {
      const tone = inferEntryTone(row.entry)
      const toneText = THREAD_TONE_STYLES[tone].statusText
      if (row.entry.category === 'Thread')
        return { Icon: threadStatusIcon(row.entry.status ?? row.entry.reason), tint: toneText }
      if (row.entry.category === 'Automation') return { Icon: Workflow, tint: toneText }
      if (row.entry.category === 'Terminal') return { Icon: Terminal, tint: toneText }
      if (row.entry.category === 'Project' || row.entry.category === 'Project link')
        return { Icon: FolderGit2, tint: 'text-ink-accent' }
      if (row.entry.category === 'Pull request')
        return { Icon: GitPullRequest, tint: 'text-ink-accent' }
      if (row.entry.category === 'Changed file')
        return { Icon: FileDiff, tint: 'text-ink-secondary' }
      if (row.entry.category === 'Computer') return { Icon: Monitor, tint: 'text-ink-accent' }
      if (
        row.entry.category === 'Browser tab' ||
        row.entry.category === 'Bookmark' ||
        row.entry.category === 'History'
      )
        return { Icon: Globe, tint: 'text-status-info' }
      return { Icon: MessageSquarePlus, tint: toneText }
    }
    if (row.id === 'dictation') return { Icon: Mic, tint: 'text-status-danger' }
    if (row.id === 'agents') return { Icon: Bot, tint: 'text-ink-accent' }
    if (row.id === 'emoji') return { Icon: Smile, tint: 'text-status-warning' }
    if (row.id === 'notes') return { Icon: StickyNote, tint: 'text-status-warning' }
    if (row.id === 'devtools' || row.id.startsWith('dev:') || row.id.startsWith('devtool:'))
      return { Icon: Code2, tint: 'text-status-info' }
    if (row.id === 'timer') return { Icon: Timer, tint: 'text-status-warning' }
    if (row.id === 'world-clock') return { Icon: Globe, tint: 'text-status-info' }
    if (row.id === 'files') return { Icon: FolderSearch, tint: 'text-ink-accent' }
    if (row.id === 'clips') return { Icon: Image, tint: 'text-ink-accent' }
    if (row.id === 'layouts') return { Icon: LayoutPanelLeft, tint: 'text-ink-secondary' }
    if (row.id === 'snippets') return { Icon: ClipboardCopy, tint: 'text-status-success' }
    if (row.id === 'history') return { Icon: ClipboardList, tint: 'text-status-info' }
    if (row.id === 'links') return { Icon: Link2, tint: 'text-status-info' }
    if (row.id === 'apps') return { Icon: LayoutGrid, tint: 'text-ink-accent' }
    if (row.id === 'system:volume-up') return { Icon: Volume2, tint: 'text-status-success' }
    if (row.id === 'system:volume-down') return { Icon: Volume1, tint: 'text-status-success' }
    if (row.id === 'system:mute') return { Icon: VolumeX, tint: 'text-status-warning' }
    if (row.id === 'system:display-settings') return { Icon: Monitor, tint: 'text-status-info' }
    if (row.id.startsWith('window:')) return { Icon: AppWindow, tint: 'text-ink-secondary' }
    if (
      row.id.startsWith('calc:') ||
      row.id.startsWith('util:') ||
      row.id.startsWith('utility:') ||
      row.id.startsWith('gen:')
    )
      return { Icon: Calculator, tint: 'text-status-success' }
    if (row.kind === 'AI') return { Icon: Sparkles, tint: 'text-ink-accent' }
    if (row.kind === 'Prompt') return { Icon: MessageSquarePlus, tint: 'text-ink-accent' }
    if (row.kind === 'Link') return { Icon: ExternalLink, tint: 'text-status-info' }
    if (row.kind === 'Snippet') return { Icon: ClipboardCopy, tint: 'text-status-success' }
    if (row.kind === 'Clipboard') return { Icon: ClipboardList, tint: 'text-status-info' }
    if (row.kind === 'Settings') return { Icon: Settings2, tint: 'text-ink-secondary' }
    return { Icon: icons[row.kind], tint: '' }
  }
  return (
    <div
      className="flex h-full flex-col"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          const action = resolveLauncherEscape({
            actionPanelOpen: Boolean(frozenActionTarget),
            dictationActive:
              searchDictationBusy || (searchDictationOwn && dictationState?.phase === 'error'),
            inlineOverlayOpen: Boolean(
              aliasEditor ||
              (page === 'snippets' && newSnippet) ||
              (page === 'history' &&
                (editingClip || clearing || syncOpen || selectMode || copies.length > 0)),
            ),
            stackDepth: navStack.length,
            atRootSearch: page === 'search',
          })
          if (action === 'close-action-panel') {
            setFrozenActionTarget(null)
            input.current?.focus()
            return
          }
          if (action === 'cancel-dictation') {
            void dictationSession.cancel()
            input.current?.focus()
            return
          }
          if (action === 'close-inline-overlay') {
            if (aliasEditor) setAliasEditor(undefined)
            else if (page === 'snippets' && newSnippet) setNewSnippet(undefined)
            else if (editingClip) setEditingClip(undefined)
            else if (clearing) confirm(false)
            else if (syncOpen) setSyncOpen(false)
            else {
              setSelectMode(false)
              combine([])
              setShareReview('')
            }
            input.current?.focus()
            return
          }
          if (action === 'pop-frame' || action === 'return-root') {
            returnToSearch()
            return
          }
          void bridge.dismiss()
        }
      }}
    >
      <header className={LAUNCHER_HEADER_BAR}>
        {page !== 'search' && (
          <Button
            size="icon-sm"
            aria-label={uiText('Back')}
            variant="ghost"
            onClick={returnToSearch}
          >
            <ArrowLeft size={15} />
          </Button>
        )}
        {page === 'settings' ? (
          <h2 className="flex-1 text-xs font-semibold tracking-tight text-ink-primary">
            Palette settings
          </h2>
        ) : (
          <>
            <Search size={15} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
            {pageLabels[page] && (
              <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-micro">
                {pageLabels[page]}
              </Badge>
            )}
            <Input
              ref={input}
              role="combobox"
              aria-expanded={true}
              aria-controls="desktop-palette-options"
              aria-activedescendant={activeRow ? paletteOptionId(activeRow.id) : undefined}
              aria-label={page === 'actions' ? 'Filter actions' : 'Search palette'}
              className="h-8 flex-1 border-none bg-transparent px-0 text-sm text-ink-primary placeholder:text-ink-tertiary shadow-none focus-visible:outline-none focus-visible:ring-0"
              placeholder={
                page === 'agents'
                  ? 'Search agents and threads…'
                  : page === 'actions'
                    ? 'Find an action…'
                    : page === 'history'
                      ? 'Search copied text…'
                      : page === 'apps'
                        ? 'Manage applications…'
                        : 'Search apps, threads and commands, or ask Quick AI…'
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
                if (
                  (page === 'search' || page === 'actions') &&
                  (e.ctrlKey || e.metaKey) &&
                  e.shiftKey &&
                  !e.altKey &&
                  e.key.toLowerCase() === 'm' &&
                  speechBridge
                ) {
                  e.preventDefault()
                  toggleSearchDictation()
                  return
                }
                if (
                  searchDictationRecording &&
                  e.key === 'Enter' &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.altKey &&
                  !e.shiftKey
                ) {
                  e.preventDefault()
                  void dictationSession.finish()
                  return
                }
                if (page === 'search' && q && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  if (e.shiftKey) prompt(query, undefined, true)
                  else actions()
                  return
                }
                if (
                  (page === 'search' || page === 'history') &&
                  (e.ctrlKey || e.metaKey) &&
                  !e.shiftKey &&
                  e.key.toLowerCase() === 'p'
                ) {
                  e.preventDefault()
                  if (page === 'history') {
                    const nextIdx =
                      (CLIPBOARD_HISTORY_FILTERS.indexOf(historyFilter) + 1) %
                      CLIPBOARD_HISTORY_FILTERS.length
                    setHistoryFilter(CLIPBOARD_HISTORY_FILTERS[nextIdx]!)
                  } else {
                    const nextIdx = (SEARCH_SCOPES.indexOf(scope) + 1) % SEARCH_SCOPES.length
                    setScope(SEARCH_SCOPES[nextIdx]!)
                  }
                  select(undefined)
                  return
                }
                if (!matches.length) return
                if (
                  (e.ctrlKey || e.metaKey) &&
                  !e.shiftKey &&
                  !e.altKey &&
                  /^[1-9]$/.test(e.key) &&
                  page !== 'apps'
                ) {
                  const idx = Number(e.key) - 1
                  const targetRow = matches[idx]
                  if (targetRow) {
                    e.preventDefault()
                    activate(targetRow)
                    return
                  }
                }
                if (
                  page === 'search' &&
                  (e.ctrlKey || e.metaKey) &&
                  !e.shiftKey &&
                  e.key.toLowerCase() === 'i'
                ) {
                  e.preventDefault()
                  setShowDetails((v) => !v)
                  return
                }
                if (
                  (e.ctrlKey || e.metaKey) &&
                  !e.shiftKey &&
                  e.key.toLowerCase() === 'k' &&
                  page !== 'apps'
                ) {
                  e.preventDefault()
                  if (frozenActionTarget) setFrozenActionTarget(null)
                  else if (activeRow)
                    setFrozenActionTarget({ id: activeRow.id, title: activeRow.title })
                  return
                }
                if (
                  (e.ctrlKey || e.metaKey) &&
                  e.shiftKey &&
                  e.key.toLowerCase() === 'c' &&
                  activeRow
                ) {
                  e.preventDefault()
                  void copyTextToClipboard(activeRow.preview ?? activeRow.title)
                    .then(() => bridge.dismiss())
                    .catch((err) => fail(String(err)))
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
                  if (chosen) openAi('', chosen.preview ?? chosen.title)
                  return
                }
                if (
                  e.key === 'Enter' &&
                  e.altKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.shiftKey &&
                  page !== 'apps'
                ) {
                  const chosen = matches[active]
                  if (chosen && (page === 'history' || chosen.kind === 'Clipboard')) {
                    e.preventDefault()
                    void request({
                      action: 'copy',
                      id: chosen.id.startsWith('clip:') ? chosen.id.slice(5) : chosen.id,
                    })
                    return
                  }
                }
                if (
                  e.key === 'ArrowDown' ||
                  e.key === 'ArrowUp' ||
                  e.key === 'Home' ||
                  e.key === 'End'
                ) {
                  e.preventDefault()
                  clearHoverTimer()
                  const next =
                    e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? matches.length - 1
                        : (active + matches.length + (e.key === 'ArrowDown' ? 1 : -1)) %
                          matches.length
                  select(matches[next]?.id)
                }
                if (e.key === 'Enter' && page !== 'apps') {
                  e.preventDefault()
                  const chosen = matches[active]
                  if (chosen) activate(chosen)
                }
              }}
            />
            {page === 'search' && timerMs !== undefined && timerMs > 0 && (
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-default bg-surface-l3 px-2 py-0.5 font-mono text-micro font-medium text-ink-accent transition-colors hover:bg-control-hover"
                onClick={() => navigate('timer')}
              >
                <Timer size={11} />
                {formatCountdown(timerMs)}
              </button>
            )}
            {page === 'history' && state && (
              <ClipboardSyncToggle
                active={Boolean(state.syncId)}
                open={syncOpen}
                onToggle={() => setSyncOpen((v) => !v)}
              />
            )}
            {page === 'snippets' && settings && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 shrink-0 gap-1 px-2 text-micro"
                onClick={() => setNewSnippet({ name: '', alias: '', value: '' })}
              >
                <Plus size={12} /> New
              </Button>
            )}
            {(page === 'search' || page === 'actions') && speechBridge && (
              <Button
                size="icon-sm"
                variant="ghost"
                className={
                  searchDictationRecording
                    ? 'shrink-0 border border-status-danger-border bg-status-danger-soft text-status-danger hover:bg-status-danger-soft'
                    : 'shrink-0 text-ink-tertiary hover:text-ink-primary'
                }
                aria-label={searchDictationRecording ? 'Stop dictating' : 'Dictate into launcher'}
                title={
                  searchDictationRecording
                    ? 'Stop dictating (↵)'
                    : `Dictate into launcher (${mac ? '⌘⇧M' : 'Ctrl+Shift+M'})`
                }
                disabled={
                  !!dictationState && !searchDictationRecording && dictationState.phase !== 'error'
                }
                onClick={toggleSearchDictation}
              >
                {searchDictationRecording ? (
                  <Square size={13} className="animate-pulse" />
                ) : (
                  <Mic size={14} />
                )}
              </Button>
            )}
            {page === 'search' && q && (
              <span
                aria-label={`${matches.length} results`}
                className="shrink-0 px-1 font-mono text-micro tabular-nums text-ink-tertiary"
              >
                {matches.length}
              </span>
            )}
            {page === 'search' && (
              <div className="shrink-0">
                <ChoicePicker
                  aria-label="Filter category"
                  className="h-7 gap-1 px-2 text-xs"
                  value={scope}
                  onValueChange={(next) => {
                    setScope(next as SearchScope)
                    select(undefined)
                  }}
                >
                  {SEARCH_SCOPES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </ChoicePicker>
              </div>
            )}
          </>
        )}
        {page !== 'settings' && page !== 'actions' && (
          <Button
            size="icon-sm"
            aria-label="Palette settings"
            variant="ghost"
            onClick={() => {
              if (bridge.studio?.openSettings) {
                const entityId =
                  page === 'history'
                    ? 'tab:clipboard'
                    : page === 'snippets'
                      ? 'tab:commands'
                      : page === 'apps'
                        ? 'tab:apps'
                        : undefined
                void bridge.studio.openSettings({ viewId: 'launcher-settings', entityId })
                return
              }
              navigate('settings')
            }}
          >
            <Settings2 size={15} />
          </Button>
        )}
        <Button
          size="icon-sm"
          aria-label="Close palette"
          variant="ghost"
          onClick={() => void bridge.dismiss()}
        >
          <X size={15} />
        </Button>
      </header>
      {searchDictationOwn && (searchDictationBusy || dictationState?.phase === 'error') && (
        <div
          role={dictationState?.phase === 'error' ? 'alert' : 'status'}
          className="flex items-center justify-between gap-2 border-b border-status-danger-border/60 bg-status-danger-soft px-3.5 py-1.5 text-xs"
        >
          {dictationState?.phase === 'error' ? (
            <>
              <span className="min-w-0 flex-1 truncate text-destructive">
                {dictationState.error}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-micro"
                  onClick={() => {
                    dictationSession.clear()
                    navigate('dictation')
                  }}
                >
                  Set up dictation
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-micro"
                  onClick={() => dictationSession.clear()}
                >
                  {uiText('Dismiss')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <span className="flex min-w-0 flex-1 items-center gap-2.5 text-ink-primary">
                <LiveDictationWaveform
                  active={searchDictationRecording}
                  size="sm"
                  className="shrink-0"
                />
                <span className="truncate">
                  {dictationState?.preview ||
                    (dictationState?.phase === 'transcribing'
                      ? uiText('Transcribing…')
                      : 'Listening… speak to fill launcher input')}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 text-micro text-ink-tertiary">
                <span>
                  {uiText('Done')} <Kbd>↵</Kbd>
                </span>
                <span>
                  {uiText('Cancel')} <Kbd>Esc</Kbd>
                </span>
              </span>
            </>
          )}
        </div>
      )}
      {page === 'history' && clearing && (
        <p className="border-b border-border-hairline bg-surface-l2/40 px-4 py-2 text-xs text-ink-secondary">
          This also removes local images and text files in Saved clips.
        </p>
      )}
      {page === 'actions' && (
        <p className="truncate border-b border-border-hairline bg-surface-l1/60 px-4 py-2 text-xs text-ink-secondary">
          Use this text · {actionText}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="border-b border-border-hairline px-4 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      {state?.status && (
        <p
          role="status"
          className="border-b border-border-hairline px-4 py-2 text-xs text-ink-tertiary"
        >
          {state.status}
        </p>
      )}
      {aliasEditor && settings && (
        <form
          className="flex items-center gap-2 border-b border-border-hairline bg-surface-l2/70 px-3.5 py-2 text-xs"
          onSubmit={(e) => {
            e.preventDefault()
            const clean = aliasEditor.value.trim().toLowerCase()
            const isCustom = settings.commands.some((c) => c.id === aliasEditor.id)
            const nextSettings: DesktopPaletteSettings = isCustom
              ? {
                  ...settings,
                  commands: settings.commands.map((c) =>
                    c.id === aliasEditor.id ? { ...c, alias: clean || undefined } : c,
                  ),
                }
              : {
                  ...settings,
                  aliases: [
                    ...(settings.aliases ?? []).filter((a) => a.id !== aliasEditor.id),
                    ...(clean ? [{ id: aliasEditor.id, alias: clean }] : []),
                  ],
                }
            void request({ action: 'save', settings: nextSettings }, () => {
              setAliasEditor(undefined)
              input.current?.focus()
            })
          }}
        >
          <Tag size={13} className="shrink-0 text-ink-accent" />
          <span className="truncate text-ink-secondary">
            Alias for <strong className="text-ink-primary">{aliasEditor.title}</strong>
          </span>
          <Input
            autoFocus
            aria-label="Quick alias"
            maxLength={32}
            placeholder="e.g. ch, gh, ai"
            className="h-7 w-28 font-mono text-xs"
            value={aliasEditor.value}
            onChange={(e) => setAliasEditor({ ...aliasEditor, value: e.target.value })}
          />
          <Button size="sm" type="submit" className="h-7 px-2.5 text-xs">
            {uiText('Save')}
          </Button>
          <Button
            size="sm"
            type="button"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => {
              setAliasEditor(undefined)
              input.current?.focus()
            }}
          >
            {uiText('Cancel')}
          </Button>
        </form>
      )}
      {page === 'snippets' && newSnippet && settings && (
        <form
          className="space-y-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-3 text-xs"
          onSubmit={(e) => {
            e.preventDefault()
            if (!newSnippet.name.trim() || !newSnippet.value.trim()) return
            const cleanAlias = newSnippet.alias.trim()
            void request(
              {
                action: 'save',
                settings: {
                  ...settings,
                  commands: [
                    ...settings.commands,
                    {
                      id: randomUUID(),
                      kind: 'snippet',
                      name: newSnippet.name.trim(),
                      value: newSnippet.value,
                      shortcut: '',
                      ...(cleanAlias ? { alias: cleanAlias } : {}),
                    },
                  ],
                },
              },
              () => setNewSnippet(undefined),
            )
          }}
        >
          <div className="flex items-center gap-2">
            <Input
              autoFocus
              aria-label="Snippet name"
              placeholder="Snippet name"
              className="h-7 flex-1 text-xs"
              value={newSnippet.name}
              onChange={(e) => setNewSnippet({ ...newSnippet, name: e.target.value })}
            />
            <Input
              aria-label="Snippet alias"
              placeholder="Alias"
              maxLength={32}
              className="h-7 w-24 font-mono text-xs"
              value={newSnippet.alias}
              onChange={(e) => setNewSnippet({ ...newSnippet, alias: e.target.value })}
            />
          </div>
          <textarea
            aria-label="Snippet content"
            placeholder="Snippet text (supports {clipboard}, {input}, {app}…)"
            className="h-16 w-full resize-none rounded-[var(--radius-inner)] border border-border-default bg-surface-l1 p-2 font-mono text-xs text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-focus focus-visible:outline-none"
            value={newSnippet.value}
            onChange={(e) => setNewSnippet({ ...newSnippet, value: e.target.value })}
          />
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              type="button"
              variant="ghost"
              className="h-7 px-2.5 text-xs"
              onClick={() => setNewSnippet(undefined)}
            >
              {uiText('Cancel')}
            </Button>
            <Button
              size="sm"
              type="submit"
              className="h-7 px-2.5 text-xs"
              disabled={!newSnippet.name.trim() || !newSnippet.value.trim()}
            >
              Save Snippet
            </Button>
          </div>
        </form>
      )}
      {page === 'history' && state && (
        <ClipboardFilterBar
          filter={historyFilter}
          counts={historyCounts}
          selectMode={selectMode}
          selectedCount={copies.length}
          onFilterChange={(item) => {
            setHistoryFilter(item)
            select(undefined)
          }}
          onToggleSelectMode={() => {
            setSelectMode((activeMode) => {
              if (activeMode) {
                combine([])
                setShareReview('')
              }
              return !activeMode
            })
          }}
        />
      )}
      {page === 'history' && state && syncOpen && (
        <ClipboardSyncPanel
          state={state}
          submit={(action) => void request(action)}
          onClose={() => setSyncOpen(false)}
        />
      )}
      {page === 'history' && state && (selectMode || copies.length > 0) && (
        <ClipboardBatchBar
          selectedCount={copies.length}
          canShare={Boolean(session && canShare)}
          confirmingShare={shareReview === shareKey}
          onCopyCombined={() => {
            const joined = copies
              .flatMap((id) => state.history.filter((c) => c.id === id).map((c) => c.text))
              .join('\n')
            void copyTextToClipboard(joined)
              .then(() => {
                combine([])
                setSelectMode(false)
                return bridge.dismiss()
              })
              .catch((e) => fail(String(e)))
          }}
          onDiffTwo={() => {
            const pair = copies.flatMap((id) =>
              state.history.filter((c) => c.id === id).map((c) => c.text),
            )
            if (pair.length === 2) {
              setDiffSeed({ left: pair[0]!, right: pair[1]! })
              setDevToolMode('diff')
              combine([])
              setSelectMode(false)
              show('devtools')
            }
          }}
          onSendToNotes={() => {
            const bullets = copies
              .flatMap((id) => state.history.filter((c) => c.id === id).map((c) => `- ${c.text}`))
              .join('\n')
            appendToFloatingNote(bullets)
            combine([])
            setSelectMode(false)
            navigate('notes')
          }}
          onTransform={() =>
            actions(
              copies
                .flatMap((id) => state.history.filter((c) => c.id === id).map((c) => c.text))
                .join('\n'),
            )
          }
          onShare={() => {
            if (!session) return
            if (shareReview !== shareKey) return setShareReview(shareKey)
            setShareReview('')
            void request({ action: 'share', session, ids: copies }, () => {
              combine([])
              setSelectMode(false)
            })
          }}
          onClear={() => {
            combine([])
            setShareReview('')
            setSelectMode(false)
          }}
        />
      )}
      {page === 'search' && parsedQuery.chips.length > 0 && (
        <div
          aria-label="Active search filters"
          className="flex flex-wrap items-center gap-1.5 border-b border-border-hairline bg-surface-l1/70 px-3.5 py-1.5"
        >
          {parsedQuery.chips.map((chip) => {
            const label =
              chip.kind === 'computer'
                ? `Computer: ${chip.value}`
                : chip.kind === 'pr'
                  ? `PR #${chip.number}`
                  : chip.kind === 'status'
                    ? chip.value === 'needs-me'
                      ? 'Needs input'
                      : chip.value === 'failed'
                        ? 'Failed'
                        : 'Running'
                    : chip.value === 'file'
                      ? 'Local files'
                      : chip.value === 'clip'
                        ? 'Clipboard'
                        : chip.value === 'thread'
                          ? 'Threads'
                          : 'Commands'
            return (
              <button
                key={`${chip.kind}:${chip.raw}`}
                type="button"
                aria-label={`Remove filter ${label}`}
                className="inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-ink-accent/30 bg-surface-selection px-2 py-0.5 text-micro font-medium text-ink-primary transition-colors hover:border-ink-accent"
                onClick={() => {
                  search(removeLauncherQueryChip(query, chip.raw))
                  select(undefined)
                  input.current?.focus()
                }}
              >
                <span>{label}</span>
                <X size={10} aria-hidden="true" />
              </button>
            )
          })}
        </div>
      )}
      {page === 'search' && !hasQueryOrChips && (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-border-hairline bg-surface-l1/60 px-3 py-1.5">
          {(
            [
              ['Start Thread', () => prompt('')],
              ['Quick AI', () => openAi()],
              ['Dictate', () => navigate('dictation')],
              ['Clipboard', () => navigate('history')],
              ...(bridge.studio ? ([['Files', () => navigate('files')]] as const) : []),
            ] as const
          ).map(([label, go]) => (
            <button
              key={label}
              type="button"
              className="shrink-0 rounded-[var(--radius-pill)] border border-border-hairline bg-[var(--surface-module-effective)] px-2.5 py-1 text-micro font-medium text-ink-secondary transition-colors duration-[var(--motion-instant)] hover:border-border-default hover:bg-control-hover hover:text-ink-primary"
              onClick={go}
            >
              {label}
            </button>
          ))}
        </div>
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
          {heroRow && (
            <div
              className={
                'mx-2.5 mt-2 overflow-hidden transition-colors ' +
                LAUNCHER_MODULE_CARD +
                ' ' +
                (active === 0 ? 'border-ink-accent/40 bg-surface-selection' : '')
              }
            >
              <button
                type="button"
                onClick={() => activate(heroRow)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-control-hover/40"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-micro font-medium text-ink-tertiary">
                    {heroRow.detail.replace(/ · Copy result$/, '')}
                  </p>
                  <p className="truncate font-mono text-xs text-ink-secondary">{query.trim()}</p>
                </div>
                <ArrowRight size={15} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
                <div className="flex min-w-0 items-center gap-2.5 text-right">
                  {heroColor && (
                    <span
                      className="size-7 shrink-0 rounded-[var(--radius-inner)] border border-border-default shadow-sm"
                      style={{ backgroundColor: heroColor }}
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-lg font-semibold tabular-nums tracking-tight text-ink-primary">
                      {heroRow.title}
                    </p>
                    <p className="text-micro text-ink-tertiary">Press ↵ to copy</p>
                  </div>
                </div>
              </button>
              {matches.slice(1, 4).some((item) => item.id.startsWith('utility:')) && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-border-hairline/70 bg-surface-l1/40 px-3 py-1.5">
                  {matches
                    .slice(1, 4)
                    .filter((item) => item.id.startsWith('utility:'))
                    .map((alt) => (
                      <button
                        key={alt.id}
                        type="button"
                        className="inline-flex max-w-full items-center gap-1.5 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/80 px-2 py-0.5 text-micro text-ink-secondary transition-colors hover:border-border-default hover:text-ink-primary"
                        onClick={() => activate(alt)}
                      >
                        <span className="truncate font-mono font-medium text-ink-primary">
                          {alt.title}
                        </span>
                        <span className="shrink-0 text-micro text-ink-tertiary">
                          {alt.detail.replace(/ · Copy result$/, '')}
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
          <div className="flex min-h-0 flex-1">
            <div
              ref={listRef}
              id="desktop-palette-options"
              role="listbox"
              aria-label="Launcher results"
              className={
                'min-h-0 space-y-0.5 overflow-y-auto overscroll-contain p-2 ' +
                (splitPreview
                  ? page === 'history'
                    ? 'w-[45%] border-r border-border-hairline'
                    : 'w-[46%] border-r border-border-hairline'
                  : 'flex-1')
              }
            >
              {!matches.length && (
                <p className="p-8 text-center text-xs text-ink-tertiary">
                  {!state || loadingMessages
                    ? uiText('Loading…')
                    : page === 'history' && !settings?.capture
                      ? 'Clipboard history is off. Enable it in Palette settings.'
                      : uiText('No matching items')}
                </p>
              )}
              {matches.map((row, i) => {
                if (heroRow && i === 0) return null
                const { Icon, tint } = iconSpecForRow(row)
                const hidden = settings?.hidden.includes(row.id)
                const save = (patch: Partial<DesktopPaletteSettings>) => {
                  if (settings)
                    void request({ action: 'save', settings: { ...settings, ...patch } })
                }
                const section = sectionFor(row)
                const prevSection = i > 0 ? sectionFor(matches[i - 1]!) : undefined
                const showSection = section && section !== prevSection
                const isSelected = i === active
                const suggestionReason = suggestions.find((s) => s.id === row.id)?.reason
                const entryTone = row.entry ? inferEntryTone(row.entry) : undefined
                const entryToneStyle = entryTone ? THREAD_TONE_STYLES[entryTone] : undefined
                const isThreadRow = row.entry?.category === 'Thread'
                const entryProfile = row.entry?.runtimeId
                  ? registry.profiles.find((p) => p.id === row.entry?.runtimeId)
                  : undefined
                const inlineOptions = isSelected
                  ? buildThreadInlineOptions(row.entry, {
                      hasProfile: Boolean(entryProfile),
                      canPopOut: Boolean(bridge.studio?.thread),
                    })
                  : []
                const hasInlineOptions = inlineOptions.length > 0
                const needsInputRail =
                  isThreadRow && entryTone === 'attention' && !isSelected
                    ? ' before:pointer-events-none before:absolute before:left-[2px] before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-[var(--radius-pill)] before:bg-status-warning'
                    : ''
                const hoverSelect = (e: React.MouseEvent) => {
                  if (lastPointer.current.x === e.clientX && lastPointer.current.y === e.clientY)
                    return
                  lastPointer.current = { x: e.clientX, y: e.clientY }
                  if (selectedId === row.id || i === active) {
                    clearHoverTimer()
                    return
                  }
                  clearHoverTimer()
                  if (i > active && activeHasInlineOptions) {
                    hoverTimer.current = setTimeout(() => {
                      hoverTimer.current = null
                      select(row.id)
                    }, 120)
                  } else {
                    select(row.id)
                  }
                }
                return (
                  <div key={row.id} onMouseLeave={clearHoverTimer}>
                    {showSection &&
                      (page === 'history' ? (
                        <div
                          className={
                            'flex items-center gap-1.5 px-2 pb-1 text-micro font-semibold uppercase tracking-[0.06em] text-ink-tertiary ' +
                            (i > 0 ? 'mt-2.5 pt-1' : 'pt-0.5')
                          }
                        >
                          <span>{section}</span>
                        </div>
                      ) : (
                        <div
                          className={
                            'flex items-center gap-1.5 px-2.5 pb-1 text-micro font-medium text-ink-secondary ' +
                            (i > 0 ? 'mt-2 border-t border-border-hairline pt-2' : 'pt-1')
                          }
                        >
                          <span
                            className={`size-1.5 shrink-0 rounded-[var(--radius-pill)] ${sectionDotClass(section)}`}
                            aria-hidden="true"
                          />
                          <span>{section}</span>
                        </div>
                      ))}
                    <div
                      ref={isSelected ? selected : null}
                      id={paletteOptionId(row.id)}
                      role="option"
                      aria-selected={isSelected}
                      className={
                        hasInlineOptions
                          ? 'group flex flex-col rounded-[var(--radius-control)] border border-transparent bg-surface-selection text-ink-primary transition-colors duration-[var(--motion-instant)]'
                          : 'group flex items-center gap-1.5 rounded-[var(--radius-control)] border transition-colors duration-[var(--motion-instant)] ' +
                            (page === 'history' ? 'px-2 ' : 'px-2.5 ') +
                            (isSelected ? LAUNCHER_SELECTED_ROW : LAUNCHER_IDLE_ROW) +
                            needsInputRail
                      }
                    >
                      {page === 'history' && row.clipMeta ? (
                        <ClipboardHistoryRow
                          titleNode={
                            <HighlightedText text={row.title} ranges={row.titleHighlights} />
                          }
                          detail={row.detail}
                          meta={row.clipMeta}
                          pinned={pinnedClips.includes(row.id)}
                          selected={isSelected}
                          selectMode={selectMode}
                          checked={copies.includes(row.id)}
                          buttonRef={null}
                          onSelect={() => {
                            if (selectedId !== row.id) {
                              select(row.id)
                              setSavedSnippetId('')
                            }
                          }}
                          onActivate={() => activate(row)}
                          onToggleCheck={(checked) => {
                            setShareReview('')
                            combine((current) =>
                              checked
                                ? current.includes(row.id)
                                  ? current
                                  : [...current, row.id]
                                : current.filter((id) => id !== row.id),
                            )
                          }}
                        />
                      ) : page === 'apps' && settings ? (
                        <>
                          <LauncherAppIcon
                            src={row.icon}
                            className="size-6 shrink-0 object-contain"
                            fallback={
                              <Icon
                                size={15}
                                className="shrink-0 text-ink-secondary"
                                aria-hidden="true"
                              />
                            }
                          />
                          <span className="flex-1 truncate py-2.5 text-control font-medium text-ink-primary">
                            {row.title}
                          </span>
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
                            size="sm"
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
                            {hidden ? uiText('Show') : uiText('Hide')}
                          </Button>
                        </>
                      ) : (
                        <>
                          <div
                            className={
                              hasInlineOptions
                                ? 'relative flex w-full items-center gap-1.5 px-2.5 before:pointer-events-none before:absolute before:left-[2px] before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-[var(--radius-pill)] before:bg-ink-accent'
                                : 'flex w-full items-center gap-1.5'
                            }
                          >
                            <button
                              type="button"
                              className="flex min-w-0 flex-1 items-center gap-2.5 py-2 text-left outline-none"
                              onMouseMove={hoverSelect}
                              onClick={() => activate(row)}
                              onFocus={(e) => {
                                if (e.currentTarget.matches(':focus-visible')) select(row.id)
                              }}
                            >
                              <LauncherAppIcon
                                src={row.icon}
                                className="size-7 shrink-0 object-contain"
                                fallback={
                                  <span
                                    className={
                                      'flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-control)] border ' +
                                      (entryToneStyle && entryTone !== 'neutral'
                                        ? isSelected
                                          ? entryToneStyle.iconBoxSelected
                                          : entryToneStyle.iconBox
                                        : isSelected
                                          ? 'border-border-default bg-surface-l3 text-ink-primary'
                                          : row.kind === 'AI'
                                            ? 'border-ink-accent/25 bg-surface-selection/60 text-ink-accent'
                                            : 'border-border-hairline bg-surface-l2/80 text-ink-secondary')
                                    }
                                  >
                                    {row.clipMeta?.analysis.color ? (
                                      <span
                                        className="size-4 rounded-[3px] border border-border-default"
                                        style={{ backgroundColor: row.clipMeta.analysis.color }}
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Icon
                                        size={14}
                                        className={
                                          entryToneStyle && entryTone !== 'neutral'
                                            ? entryTone === 'active'
                                              ? 'motion-safe:animate-spin [animation-duration:4s]'
                                              : undefined
                                            : tint || undefined
                                        }
                                        aria-hidden="true"
                                      />
                                    )}
                                  </span>
                                }
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-control font-medium leading-[18px] tracking-[-0.01em] text-ink-primary">
                                  <HighlightedText text={row.title} ranges={row.titleHighlights} />
                                </span>
                                {isThreadRow && row.entry ? (
                                  <LauncherThreadMeta
                                    entry={row.entry}
                                    fallback={suggestionReason ?? row.detail}
                                  />
                                ) : (
                                  <span className="block truncate text-micro leading-[15px] text-ink-secondary">
                                    {suggestionReason ?? row.detail}
                                  </span>
                                )}
                              </span>
                            </button>
                            <div
                              className="flex shrink-0 items-center gap-1.5"
                              onMouseMove={hoverSelect}
                            >
                              <span
                                className="flex shrink-0 cursor-pointer items-center gap-1.5 py-2"
                                onClick={() => activate(row)}
                              >
                                {page === 'search' && q && i < 9 && (
                                  <Kbd className="hidden shrink-0 opacity-60 sm:inline-flex">
                                    {mac ? `⌘${i + 1}` : `^${i + 1}`}
                                  </Kbd>
                                )}
                                {row.alias && (
                                  <Badge
                                    variant="secondary"
                                    className="shrink-0 px-1.5 py-0 font-mono text-micro"
                                  >
                                    {row.alias}
                                  </Badge>
                                )}
                                {isThreadRow && row.entry ? (
                                  <LauncherThreadStatus entry={row.entry} />
                                ) : (
                                  <>
                                    {row.entry?.reason && (
                                      <Badge
                                        variant={entryToneStyle?.badgeVariant ?? 'secondary'}
                                        className="shrink-0 px-1.5 py-0 text-micro"
                                      >
                                        {row.entry.reason}
                                      </Badge>
                                    )}
                                    {row.entry ? (
                                      <span
                                        data-launcher-kind=""
                                        className="shrink-0 text-micro font-normal text-ink-tertiary"
                                      >
                                        {row.entry.category}
                                      </span>
                                    ) : row.key ? (
                                      <Kbd className="shrink-0">{display(row.key)}</Kbd>
                                    ) : (
                                      <span
                                        data-launcher-kind=""
                                        className="shrink-0 text-micro font-normal text-ink-tertiary"
                                      >
                                        {row.kind}
                                      </span>
                                    )}
                                  </>
                                )}
                              </span>
                              {page === 'search' && !q && row.entry?.reason && (
                                <Button
                                  aria-label={'Dismiss ' + row.title}
                                  variant="ghost"
                                  size="icon-sm"
                                  className="size-6 text-ink-tertiary hover:text-ink-primary"
                                  onClick={() =>
                                    save({
                                      dismissed: [
                                        row.entry!.id,
                                        ...(settings?.dismissed ?? []),
                                      ].slice(0, 100),
                                    })
                                  }
                                >
                                  <X size={13} />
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
                                    size="icon-sm"
                                    variant="ghost"
                                    className={
                                      'size-6 ' +
                                      (pins.includes(row.id)
                                        ? 'text-ink-accent'
                                        : 'text-ink-tertiary opacity-0 group-hover:opacity-100 focus-visible:opacity-100')
                                    }
                                    aria-label={
                                      (pins.includes(row.id) ? 'Unpin ' : 'Pin ') + row.title
                                    }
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
                                    {pins.includes(row.id) ? (
                                      <PinOff size={12.5} />
                                    ) : (
                                      <Pin size={12.5} />
                                    )}
                                  </Button>
                                )}
                            </div>
                          </div>
                          {hasInlineOptions && row.entry && (
                            <LauncherThreadOptionsBar
                              entry={row.entry}
                              options={inlineOptions}
                              profile={entryProfile}
                              bridge={bridge}
                              onInspect={(targetEntry) => inspect(targetEntry)}
                              onAskAi={(targetEntry, targetProfile) => {
                                origin.current = page === 'agents' ? 'agents' : 'search'
                                setSeed({
                                  runtimeId: targetProfile.id,
                                  context: threadEntryContext(targetEntry, targetProfile.name),
                                  question:
                                    'What should I check next based on this thread summary?',
                                })
                                show('ai')
                              }}
                              onDelegate={(targetEntry, targetProfile) =>
                                prompt(
                                  'Investigate this thread on ' +
                                    targetProfile.name +
                                    ': ' +
                                    targetEntry.title +
                                    ' (' +
                                    targetEntry.taskId +
                                    '). Reproduce the issue and verify a fix. Do not publish changes.',
                                  targetProfile.id,
                                  true,
                                )
                              }
                              onRefresh={() => {
                                setStudioRefreshTick((v) => v + 1)
                                input.current?.focus()
                              }}
                            />
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            {splitPreview && (
              <aside className="flex min-h-0 flex-1 flex-col bg-surface-l1/35">
                {activeRow ? (
                  page === 'history' && activeRow.clipMeta ? (
                    <ClipboardInspectorPane
                      rawText={activeRow.preview ?? activeRow.title}
                      meta={activeRow.clipMeta}
                      pinned={pinnedClips.includes(activeRow.id)}
                      prettyJson={prettyJson}
                      editingText={editingClip?.id === activeRow.id ? editingClip.text : undefined}
                      canSaveSnippet={Boolean(
                        settings && (activeRow.preview ?? activeRow.title).length <= 4000,
                      )}
                      savedSnippet={savedSnippetId === activeRow.id}
                      mac={mac}
                      onTogglePrettyJson={() => setPrettyJson((v) => !v)}
                      onCopyText={(value) =>
                        void copyTextToClipboard(value)
                          .then(() => bridge.dismiss())
                          .catch((e) => fail(String(e)))
                      }
                      onStartEdit={() =>
                        setEditingClip({
                          id: activeRow.id,
                          text: activeRow.preview ?? activeRow.title,
                        })
                      }
                      onChangeEdit={(text) => setEditingClip({ id: activeRow.id, text })}
                      onSaveEdit={() => {
                        if (!editingClip) return
                        void copyTextToClipboard(editingClip.text)
                          .then(() => {
                            setEditingClip(undefined)
                            return bridge.dismiss()
                          })
                          .catch((e) => fail(String(e)))
                      }}
                      onCancelEdit={() => setEditingClip(undefined)}
                      onAskAi={() => openAi('', activeRow.preview ?? activeRow.title)}
                      onStartThread={() => prompt(activeRow.preview ?? activeRow.title)}
                      onTransform={() => actions(activeRow.preview ?? activeRow.title)}
                      onTogglePin={() => togglePinClip(activeRow.id)}
                      onSaveSnippet={() => {
                        if (!settings) return
                        const value = activeRow.preview ?? activeRow.title
                        void request(
                          {
                            action: 'save',
                            settings: {
                              ...settings,
                              commands: [
                                ...settings.commands,
                                {
                                  kind: 'snippet',
                                  name: 'Saved copy ' + new Date().toLocaleString(),
                                  id: randomUUID(),
                                  shortcut: '',
                                  value,
                                },
                              ],
                            },
                          },
                          () => setSavedSnippetId(activeRow.id),
                        )
                      }}
                      onForget={() => void request({ action: 'forget', id: activeRow.id })}
                    />
                  ) : (
                    <>
                      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
                        <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-ink-primary">
                          {activeRow.preview ?? activeRow.title}
                        </pre>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-border-hairline bg-surface-l2/30 px-3 py-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-micro"
                          onClick={() => activate(activeRow)}
                        >
                          <Copy size={12} /> {activeRow.primaryLabel ?? uiText('Copy')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-micro"
                          onClick={() => openAi('', activeRow.preview ?? activeRow.title)}
                        >
                          <Sparkles size={12} /> Quick AI
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-micro"
                          onClick={() => prompt(activeRow.preview ?? activeRow.title)}
                        >
                          <MessageSquarePlus size={12} /> {uiText('Thread')}
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border-hairline bg-surface-l2/50 px-3.5 py-2.5 text-micro">
                        <span className="text-ink-tertiary">
                          {activeRow.entry ? activeRow.entry.category : activeRow.kind}
                        </span>
                        <span className="truncate text-right font-medium text-ink-primary">
                          {activeRow.title}
                        </span>
                        {activeRow.alias && (
                          <>
                            <span className="text-ink-tertiary">Alias</span>
                            <span className="truncate text-right font-mono font-medium text-ink-primary">
                              {activeRow.alias}
                            </span>
                          </>
                        )}
                        <span className="text-ink-tertiary">Details</span>
                        <span className="truncate text-right font-medium text-ink-primary">
                          {activeRow.detail}
                        </span>
                      </div>
                    </>
                  )
                ) : (
                  <div className="flex flex-1 items-center justify-center p-6 text-xs text-ink-tertiary">
                    Select an item to preview
                  </div>
                )}
              </aside>
            )}
          </div>
          <footer className={LAUNCHER_FOOTER_BAR}>
            <span className="flex min-w-0 items-center gap-2 truncate">
              {page === 'apps' ? (
                'Hidden apps stay available here.'
              ) : page === 'search' ? (
                <>
                  <span className="inline-flex items-center gap-1 truncate">
                    <Kbd>Tab</Kbd>
                    <span className="truncate">
                      {settings?.aiTab && registry.profiles.length > 0
                        ? 'Send to ' +
                          (
                            registry.profiles.find((p) => p.id === registry.activeId) ??
                            registry.profiles[0]
                          )?.name
                        : 'Quick AI'}
                    </span>
                  </span>
                  {scope !== 'All' && (
                    <Badge variant="secondary" className="px-1.5 py-0 text-micro">
                      {scope}
                    </Badge>
                  )}
                </>
              ) : (
                <>
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <Kbd>Esc</Kbd> {uiText('Back')}
                  </span>
                  {page === 'history' && state?.canClear && (
                    <>
                      <span className="h-3.5 w-px shrink-0 bg-border-hairline" aria-hidden="true" />
                      <button
                        type="button"
                        className={
                          'inline-flex h-5 shrink-0 items-center rounded-[var(--radius-inner)] px-1.5 text-micro font-medium transition-colors ' +
                          (clearing
                            ? 'bg-status-danger-soft text-status-danger hover:bg-status-danger-soft/80'
                            : 'text-ink-tertiary hover:bg-control-hover hover:text-ink-primary')
                        }
                        onClick={() =>
                          clearing
                            ? void request({ action: 'clear' }, () => confirm(false))
                            : confirm(true)
                        }
                      >
                        {clearing ? 'Confirm clear' : uiText('Clear history')}
                      </button>
                      {clearing && (
                        <button
                          type="button"
                          className="inline-flex h-5 shrink-0 items-center rounded-[var(--radius-inner)] px-1 text-micro text-ink-tertiary transition-colors hover:text-ink-primary"
                          onClick={() => confirm(false)}
                        >
                          {uiText('Cancel')}
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {page !== 'apps' && activeRow && (
                <>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-inner)] px-1.5 py-0.5 text-micro font-medium text-ink-primary transition-colors hover:bg-control-hover"
                    onClick={() => activate(activeRow)}
                  >
                    <span>
                      {activeRow.primaryLabel ??
                        (page === 'history' || activeRow.kind === 'Clipboard'
                          ? context?.app
                            ? `Paste into ${context.app}`
                            : 'Paste'
                          : activeRow.id.startsWith('utility:')
                            ? 'Copy Result'
                            : uiText('Open'))}
                    </span>
                    <Kbd>↵</Kbd>
                  </button>
                  {(page === 'history' || activeRow.kind === 'Clipboard') && (
                    <>
                      <span className="h-3.5 w-px bg-border-hairline" aria-hidden="true" />
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 rounded-[var(--radius-inner)] px-1.5 py-0.5 text-micro font-medium text-ink-secondary transition-colors hover:bg-control-hover hover:text-ink-primary"
                        onClick={() =>
                          void request({
                            action: 'copy',
                            id: activeRow.id.startsWith('clip:')
                              ? activeRow.id.slice(5)
                              : activeRow.id,
                          })
                        }
                      >
                        <span>{uiText('Copy')}</span>
                        <Kbd>{mac ? '⌥↵' : 'Alt+↵'}</Kbd>
                      </button>
                    </>
                  )}
                  <span className="h-3.5 w-px bg-border-hairline" aria-hidden="true" />
                  <button
                    type="button"
                    aria-label="Open actions panel"
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-inner)] px-1.5 py-0.5 text-micro font-medium text-ink-secondary transition-colors hover:bg-control-hover hover:text-ink-primary"
                    onClick={() =>
                      setFrozenActionTarget((current) =>
                        current ? null : { id: activeRow.id, title: activeRow.title },
                      )
                    }
                  >
                    <span>{uiText('Actions')}</span>
                    <Kbd>{mac ? '⌘K' : 'Ctrl+K'}</Kbd>
                  </button>
                </>
              )}
            </span>
          </footer>
          {frozenActionTarget && (
            <LauncherActionPanel
              title={
                frozenActionResolution?.status === 'resolved'
                  ? frozenActionResolution.item.title
                  : frozenActionTarget.title
              }
              actions={frozenActionResolution?.status === 'resolved' ? rowActions : []}
              unavailableMessage={
                frozenActionResolution?.status === 'unavailable'
                  ? 'This item is no longer available.'
                  : undefined
              }
              onClose={() => {
                setFrozenActionTarget(null)
                input.current?.focus()
              }}
            />
          )}
        </>
      )}
    </div>
  )
}
