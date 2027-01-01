import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Schema } from 'effect'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { ChevronDown, Folder, Monitor, X } from 'lucide-react'
import {
  randomUUID,
  decodeResult,
  RuntimeRequestError,
  runtimeSnapshotPath,
  snapshotSchema,
  runtimeComputerName,
  terminalShellsResponseSchema,
  workspacePatchResultSchema,
  compareTaskActivity,
  isSnoozed,
  terminalParentChoices,
  browserProfilesResultSchema,
  modelCatalogSchema,
  modelDiscoveryInput,
  workspaceBrowserInput,
  workspaceModelChoices,
  harnessAvailabilitySchema,
  type WorkspaceModelChoice,
  type BrowserProfile,
  taskSchema,
  taskHarnessSchema,
  type TerminalShell,
} from '@dovo/protocol'
import {
  createTask,
  resolveTaskDefaults,
  responses,
  useAppPreferences,
  useWorkspace,
} from '@dovo/studio-core'
import {
  Button,
  ChoicePicker,
  ComposerSurface,
  ComposerSubmit,
  ComposerTextarea,
  ComposerWorkspaceBar,
  HarnessIcon,
  Popover,
  ProjectIcon,
  SegmentedControl,
} from '@dovo/studio-ui'
import { buildWorkHomeStarters } from '@dovo/studio-core/work-home'
import { StartupShelf } from '../task-creation/startup-shelf'
import { StartupHeading } from '../task-creation/startup-heading'
import {
  TerminalCheckoutControls,
  terminalCheckoutSelectionSchema,
  useTerminalCheckout,
} from '../terminal/terminal-checkout'
import { TerminalParentPicker } from '../terminal/terminal-parent-picker'
import { TerminalRecoveryControl } from '../terminal/terminal-recovery-control'
import { browserAddress, browserAddressIntent } from '../browser/shared-browser-tabs'
import type { WorkspaceTab } from './workspace-tabs'

export function workspaceUrlHint(text: string): { url: string; host: string } | null {
  if (!text || /[\s\\]/.test(text)) return null
  const explicit = /^https?:\/\//i.test(text)
  if (explicit) {
    const authority = text.slice(text.indexOf('//') + 2).split(/[/?#]/, 1)[0]
    if (!authority || authority.includes('@')) return null
  } else if (!/^(?:localhost|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:[/?#]|$)/i.test(text)) {
    return null
  }
  try {
    const intent = browserAddressIntent(text)
    if (intent.kind !== 'navigate') return null
    const url = new URL(intent.url)
    return { url: url.href, host: url.host }
  } catch {
    return null
  }
}

const modeSchema = Schema.Literals(['thread', 'browser', 'terminal'])
type Mode = typeof modeSchema.Type

const submissionSchema = Schema.Struct({
  text: Schema.String,
  address: Schema.String,
  repositoryId: Schema.String,
  threadId: Schema.String,
  harness: Schema.optional(taskHarnessSchema),
  messageId: Schema.String,
  task: Schema.optional(taskSchema),
  created: Schema.Boolean,
})
type Submission = typeof submissionSchema.Type

const draftKey = 'dovo.unified-workspace.home-draft.v1'
const draftSchema = Schema.Struct({
  text: Schema.String,
  runtimeId: Schema.String,
  mode: Schema.optional(modeSchema),
  repositoryId: Schema.optional(Schema.String),
  threadId: Schema.optional(Schema.String),
  harness: Schema.optional(taskHarnessSchema),
  profileId: Schema.optional(Schema.String),
  shellId: Schema.optional(Schema.String),
  parentTerminalId: Schema.optional(Schema.String),
  rememberSession: Schema.optional(Schema.Boolean),
  checkout: Schema.optional(terminalCheckoutSelectionSchema),
  submission: Schema.optional(submissionSchema),
})
type HomeDraft = typeof draftSchema.Type & { error?: string }
const emptyDraft: HomeDraft = { text: '', runtimeId: '' }
function readHomeDraft(): HomeDraft {
  try {
    const raw = sessionStorage.getItem(draftKey)
    if (!raw) return emptyDraft
    const saved = decodeResult(draftSchema, JSON.parse(raw))
    if (saved.success) {
      const draft = saved.data
      // Earlier drafts stored thread selections only in the submission receipt.
      if (!draft.mode && draft.submission) {
        const { repositoryId, threadId, harness } = draft.submission
        return { ...draft, mode: 'thread', repositoryId, threadId, harness }
      }
      return draft
    }
  } catch {
    // The page stays usable if the browser cannot read the draft.
  }
  return { ...emptyDraft, error: 'Could not restore the saved workspace draft.' }
}

let homeDraft: HomeDraft | undefined
const homeDraftListeners = new Set<() => void>()
const getHomeDraft = () => (homeDraft ??= readHomeDraft())
const subscribeHomeDraft = (listener: () => void) => {
  homeDraftListeners.add(listener)
  return () => homeDraftListeners.delete(listener)
}
function saveHomeDraft(draft: HomeDraft) {
  const next: HomeDraft = { ...draft, error: undefined }
  try {
    if (next.text) sessionStorage.setItem(draftKey, JSON.stringify(next))
    else sessionStorage.removeItem(draftKey)
  } catch {
    next.error = 'Could not save the workspace draft. Keep this view open.'
  }
  // Switching modes must not turn a retry into a second launch. The launch key
  // separately checks the computer, shell and checkout before reusing the ID.
  if (
    terminalAttempt &&
    terminalAttempt.draft === homeDraft &&
    homeDraft.text === next.text &&
    homeDraft.runtimeId === next.runtimeId
  ) {
    terminalAttempt.draft = next
  }
  homeDraft = next
  homeDraftListeners.forEach((listener) => listener())
  return next
}

function WorkspaceOptions({
  open,
  onOpenChange,
  summary,
  disabled,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  summary: string
  disabled: boolean
  children: ReactNode
}) {
  const uiText = useInterfaceText()
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto min-w-0 max-w-64 gap-1.5 text-xs"
          aria-label={uiText('Options')}
          title={summary || uiText('Options')}
          disabled={disabled}
        >
          {uiText('Options')}
          {summary && <span className="truncate">· {summary}</span>}
          <ChevronDown className={open ? 'size-3.5 rotate-180' : 'size-3.5'} />
        </Button>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={4}
        aria-label={uiText('Options')}
        className="studio-menu-surface z-[var(--z-popover)] flex max-h-[var(--available-height)] w-64 max-w-[calc(100vw-1rem)] flex-col items-start gap-1 overflow-y-auto overscroll-contain p-1.5 text-xs text-muted-foreground [&>button]:w-full [&>button]:max-w-full [&>button]:shrink-0"
      >
        {children}
      </Popover.Content>
    </Popover.Root>
  )
}

// Home unmounts on a mode switch. Keep its request and draft identity in this window.
let terminalAttempt:
  | { key: string; draft: HomeDraft; requestId: string; result?: Promise<string> }
  | undefined

export function WorkspaceInput({
  active,
  visible = true,
  onOpen,
  onBrowser,
  children,
}: {
  active?: WorkspaceTab
  visible?: boolean
  children?: ReactNode | ((state: { mode: Mode; hasText: boolean }) => ReactNode)
  onOpen: (tab: WorkspaceTab) => void
  onBrowser: (url: string, target?: { runtimeId: string; profileId: string }) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const store = useWorkspace()
  const { minimalComposer, browserProfiles, browserSearchBangs } = useAppPreferences()
  const draft = useSyncExternalStore(subscribeHomeDraft, getHomeDraft, () => emptyDraft)
  const {
    text,
    mode = 'thread',
    repositoryId = '',
    threadId = '',
    harness,
    profileId = 'default',
    shellId = 'default',
    parentTerminalId = '',
    rememberSession = true,
  } = draft
  const hasText = !!text.trim()
  const editor = useRef<HTMLTextAreaElement>(null)
  const [editorFocused, setEditorFocused] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  // Opening a resource must not retarget Home, even before the first edit.
  const [initialRuntimeId] = useState(
    active?.runtimeId || store.activeRuntimeId || store.runtimes[0]?.profile.id || '',
  )
  const runtimeId = draft.runtimeId || initialRuntimeId
  const entry = store.runtimes.find((entry) => entry.profile.id === runtimeId)
  const runtimeKey = JSON.stringify([runtimeId, entry?.profile.connection])
  const modelKey = JSON.stringify([runtimeKey, repositoryId])
  const [profiles, setProfiles] = useState<{ key: string; items: BrowserProfile[] }>({
    key: '',
    items: [],
  })
  const [models, setModels] = useState<{ key: string; items: WorkspaceModelChoice[] }>({
    key: '',
    items: [],
  })
  const [shellRetry, setShellRetry] = useState(0)
  const [catalog, setCatalog] = useState<{
    key?: string
    shells?: TerminalShell[]
    error?: string
  }>({})
  const navigation = useRef(0)
  useLayoutEffect(() => {
    navigation.current++
  }, [visible, active?.kind, active?.runtimeId, active?.id])
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const updateDraft = (changes: Partial<HomeDraft>) => {
    setError('')
    saveHomeDraft({ ...draft, runtimeId, mode, ...changes })
  }
  const changeText = (value: string) => {
    if (value !== text)
      updateDraft({ text: value, submission: value ? draft.submission : undefined })
  }
  const chooseMode = (next: Mode) => {
    if (mode === next) return
    setOptionsOpen(false)
    updateDraft({ mode: next })
  }
  const checkout = useTerminalCheckout({
    owner: entry,
    repositoryId,
    enabled: mode === 'terminal',
    draft: {
      selection: draft.checkout,
      onChange: (selection) => updateDraft({ checkout: selection }),
    },
  })
  const connected = runtimeId === store.activeRuntimeId ? store.connected : !!entry?.connected
  const snapshot = runtimeId === store.activeRuntimeId ? store.snapshot : entry?.snapshot
  const workspace =
    runtimeId === store.activeRuntimeId ? store.workspace : entry?.snapshot?.workspace
  const thread = workspace?.tasks.find((task) => task.id === threadId)
  const now = Date.now()
  const recentThreads =
    mode === 'thread' && optionsOpen
      ? (workspace?.tasks ?? [])
          .filter(
            (task) => !task.archived && !task.archivedAt && !task.bot && !isSnoozed(task, now),
          )
          .sort(compareTaskActivity)
          .slice(0, 20)
      : []
  const repository = workspace?.repositories.find((repo) =>
    repositoryId ? repo.id === repositoryId : repo.kind === 'scratch',
  )
  const computer = runtimeComputerName(entry ?? {})
  const currentRuntimeKey = useRef(runtimeKey)
  currentRuntimeKey.current = runtimeKey
  const visibleModels = models.key === modelKey ? models.items : []
  const readRuntime = store.readRuntime
  useEffect(() => {
    if (mode !== 'terminal') return
    let current = true
    setCatalog({ key: runtimeKey })
    if (!entry || !connected) return
    void readRuntime(
      entry.profile,
      '/api/terminals/shells',
      {},
      terminalShellsResponseSchema,
      'POST',
    )
      .then(({ shells }) => {
        if (!current) return
        setCatalog({ key: runtimeKey, shells })
      })
      .catch((cause: unknown) => {
        if (current)
          setCatalog({
            key: runtimeKey,
            error: cause instanceof Error ? cause.message : String(cause),
          })
      })
    return () => {
      current = false
    }
  }, [mode, runtimeKey, connected, readRuntime, shellRetry])
  const canBrowse = runtimeId === store.localRuntimeId || (!!entry && connected)
  const needsProfiles = mode === 'browser' && canBrowse && (optionsOpen || profileId !== 'default')
  useEffect(() => {
    if (!needsProfiles) return
    if (runtimeId === store.localRuntimeId && browserProfiles?.length) {
      setProfiles({ key: runtimeKey, items: browserProfiles })
      return
    }
    if (!entry) return
    let current = true
    void readRuntime(
      entry.profile,
      '/api/previews/browser/profiles/read',
      {},
      browserProfilesResultSchema,
      'POST',
    )
      .then(({ profiles }) => {
        if (current) setProfiles({ key: runtimeKey, items: profiles })
      })
      .catch((cause: unknown) => {
        if (current) setError(`Could not load browser profiles: ${String(cause)}`)
      })
    return () => {
      current = false
    }
  }, [needsProfiles, runtimeKey, readRuntime])
  const needsModels =
    mode === 'thread' &&
    optionsOpen &&
    !threadId &&
    connected &&
    snapshot?.workspaceRoutingSelectionsSupported
  useEffect(() => {
    if (!needsModels || !entry || !snapshot) return
    let current = true
    void readRuntime(
      entry.profile,
      '/api/agents/availability',
      { repositoryId: repositoryId || undefined },
      harnessAvailabilitySchema,
      'POST',
    )
      .then((availability) => {
        if (!current) return []
        return workspaceModelChoices(
          snapshot,
          repositoryId,
          (agent) =>
            readRuntime(
              entry.profile,
              '/api/agents/models/cached',
              modelDiscoveryInput(agent),
              Schema.NullOr(modelCatalogSchema),
              'POST',
            ),
          new Set(availability.filter((item) => item.available).map((item) => item.id)),
        )
      })
      .then((items) => {
        if (current) setModels({ key: modelKey, items })
      })
      .catch((cause: unknown) => {
        if (current) setError(`Could not load model choices: ${String(cause)}`)
      })
    return () => {
      current = false
    }
  }, [needsModels, modelKey, readRuntime])
  const shells = catalog.key === runtimeKey ? catalog.shells : undefined
  const shell = shells?.find((item) => item.id === shellId)
  const parent = terminalParentChoices(snapshot).find((item) => item.id === parentTerminalId)
  const visibleProfiles = profiles.key === runtimeKey ? profiles.items : []
  const profile = visibleProfiles.find((item) => item.id === profileId)
  const hint = mode === 'thread' && !threadId ? workspaceUrlHint(text) : null
  const unavailable =
    mode === 'terminal'
      ? (shells && !shell) ||
        (parentTerminalId && !parent) ||
        (!checkout.ready &&
          (checkout.options?.error || checkout.options?.worktrees || checkout.options?.branches))
      : mode === 'browser' && profiles.key === runtimeKey && profileId !== 'default' && !profile
  const targetError =
    !optionsOpen && unavailable
      ? uiText('A saved selection is unavailable. Check Options.')
      : undefined
  const disabled =
    busy ||
    (mode === 'browser'
      ? !canBrowse || !hasText || (profileId !== 'default' && !profile)
      : !entry ||
        !connected ||
        (mode === 'thread'
          ? !hasText || (!!threadId && !thread)
          : !shell || !checkout.ready || (!!parentTerminalId && !parent)))

  const submit = async (hintUrl?: string) => {
    let capturedDraft = draft
    if (pending.current || capturedDraft !== getHomeDraft()) return
    if (hintUrl ? !canBrowse || busy : disabled) return
    const original = text
    const navigationVersion = navigation.current
    const valid = () => mounted.current && currentRuntimeKey.current === runtimeKey
    pending.current = true
    setBusy(true)
    setError('')
    let submitted: Submission | undefined
    let tab: WorkspaceTab | undefined
    try {
      if (mode === 'browser' || hintUrl) {
        const url =
          hintUrl ?? browserAddress(workspaceBrowserInput(original), undefined, browserSearchBangs)
        if (!url) throw new Error('Enter a browser address.')
        await onBrowser(url, { runtimeId, profileId: hintUrl ? 'default' : profileId })
      } else {
        if (!entry) throw new Error('This computer is no longer paired.')
        if (mode === 'terminal') {
          const key = JSON.stringify([
            runtimeId,
            entry.profile.connection.address,
            entry.profile.connection.token,
            repositoryId,
            shellId,
            parentTerminalId,
            checkout.input,
            rememberSession && snapshot?.terminalRecoverySupported === true,
          ])
          if (repositoryId && !repository)
            throw new Error('This project is no longer available. Choose a project or Home folder.')
          if (terminalAttempt?.key !== key || terminalAttempt.draft !== capturedDraft)
            terminalAttempt = { key, draft: capturedDraft, requestId: randomUUID() }
          const attempt = terminalAttempt
          attempt.result ??= readRuntime(
            entry.profile,
            '/api/terminals/workspace',
            {
              repositoryId: repositoryId || undefined,
              command: original.trim() ? original : undefined,
              shellId,
              ...checkout.input,
              ...(parentTerminalId ? { parentTerminalId } : {}),
              rememberSession: rememberSession && snapshot?.terminalRecoverySupported === true,
              ...(snapshot?.workspaceTerminalRequestIdSupported === true
                ? { requestId: attempt.requestId }
                : {}),
            },
            responses.terminal,
            'POST',
          )
            .then((session) => session.id)
            .catch((cause: unknown) => {
              attempt.result = undefined
              if (
                terminalAttempt === attempt &&
                cause instanceof RuntimeRequestError &&
                cause.mutationRejected
              )
                terminalAttempt = undefined
              throw cause
            })
          const id = await attempt.result
          if (terminalAttempt === attempt) terminalAttempt = undefined
          tab = { kind: 'terminal', runtimeId, id }
        } else {
          const previous = capturedDraft.submission
          const address = entry.profile.connection.address
          let receipt: Submission =
            previous &&
            previous.address === address &&
            previous.threadId === threadId &&
            previous.repositoryId === repositoryId &&
            JSON.stringify(previous.harness) === JSON.stringify(harness)
              ? previous.text === original
                ? previous
                : { ...previous, text: original, messageId: randomUUID() }
              : {
                  text: original,
                  address,
                  threadId,
                  repositoryId,
                  harness,
                  messageId: randomUUID(),
                  created: false,
                }
          const persist = () => {
            submitted = receipt
            if (getHomeDraft() === capturedDraft)
              capturedDraft = saveHomeDraft({
                ...capturedDraft,
                runtimeId,
                mode,
                submission: receipt,
              })
          }
          if (!threadId && !receipt.task) {
            let taskRepository = repository
            let defaults = snapshot?.defaults
            if (!taskRepository) {
              const fresh = await readRuntime(
                entry.profile,
                runtimeSnapshotPath(null),
                undefined,
                snapshotSchema,
                'GET',
              )
              taskRepository = fresh.workspace.repositories.find((repo) =>
                repositoryId ? repo.id === repositoryId : repo.kind === 'scratch',
              )
              defaults = fresh.defaults
            }
            if (!taskRepository)
              throw new Error(
                repositoryId
                  ? 'This project is no longer available. Choose another project.'
                  : 'General threads are unavailable on this computer. Choose a project.',
              )
            receipt = {
              ...receipt,
              task: createTask({
                title: original.trim().slice(0, 80),
                objective: '',
                agentId: '',
                ...resolveTaskDefaults(defaults, taskRepository),
                ...(harness ? { harness, harnessCustomized: true, modelSelection: undefined } : {}),
                repositoryId: taskRepository.id,
              }),
            }
          }
          const id = threadId || receipt.task?.id
          if (!id) throw new Error('Choose a thread before sending.')
          persist()
          if (receipt.task && !receipt.created) {
            // Stable task/message IDs make retries resume the same submission.
            const result = await readRuntime(
              entry.profile,
              '/api/workspace',
              { collection: 'tasks', id, create: receipt.task, changes: {} },
              workspacePatchResultSchema,
              'PATCH',
            )
            if (result.outcome === 'rejected')
              throw new Error(result.reason ?? 'The new thread could not be saved.')
            receipt = { ...receipt, created: true }
            persist()
          }
          // Submission was explicitly authorized. Draft edits or navigation only guard
          // UI updates; they must not abandon a saved task before its first message.
          await readRuntime(
            entry.profile,
            '/api/tasks/message',
            { id, messageId: receipt.messageId, text: original, attachmentIds: [] },
            responses.ok,
            'POST',
          )
          submitted = undefined
          tab = { kind: 'thread', runtimeId, id }
        }
      }
      const latest = getHomeDraft()
      if (latest === capturedDraft) {
        saveHomeDraft({
          ...latest,
          text: '',
          runtimeId,
          mode: 'thread',
          threadId: '',
          parentTerminalId: '',
          submission: undefined,
        })
        if (valid()) {
          setOptionsOpen(false)
          if (tab && navigation.current === navigationVersion) onOpen(tab)
        }
      } else if (
        capturedDraft.submission &&
        latest.submission?.messageId === capturedDraft.submission.messageId &&
        tab?.kind === 'thread'
      ) {
        saveHomeDraft({ ...latest, submission: undefined })
      }
    } catch (cause: unknown) {
      if (valid() && getHomeDraft() === capturedDraft) {
        const message = cause instanceof Error ? cause.message : String(cause)
        setError(
          mode === 'thread' && submitted?.created
            ? `Thread saved on ${computer}, but its message could not be confirmed. Retry to use the same thread. ${message}`
            : message,
        )
      }
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const actionLabel =
    mode === 'browser'
      ? 'Open browser'
      : mode === 'terminal'
        ? hasText
          ? 'Run command'
          : 'Open terminal'
        : threadId
          ? 'Send to thread'
          : 'Start thread'
  const summary =
    mode === 'browser'
      ? profileId !== 'default' && (profile?.name ?? profileId)
      : mode === 'thread'
        ? !threadId && harness && (harness.model || harness.provider)
        : [
            shellId !== 'default' && (shell?.label ?? shellId),
            checkout.kind === 'existing' && (checkout.path || 'Existing worktree'),
            checkout.kind === 'worktree' && (checkout.branch || 'New worktree'),
            parentTerminalId && (parent?.title ?? 'Parent unavailable'),
            !rememberSession && snapshot?.terminalRecoverySupported && 'Recovery off',
          ]
            .filter(Boolean)
            .join(' · ')
  const selectedModel =
    harness && optionsOpen
      ? visibleModels.find((item) => JSON.stringify(item.harness) === JSON.stringify(harness))
      : undefined
  const idle = !!minimalComposer && !editorFocused && !hasText
  const pickerClass = 'h-7 w-auto max-w-48 border-0 bg-transparent bg-none text-xs shadow-none'
  return (
    <div
      className="startup-draft flex min-h-full w-full flex-1 shrink-0 flex-col"
      data-workspace-input
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setEditorFocused(false)
      }}
    >
      <StartupHeading />
      <div className="mb-auto w-full shrink-0 pb-8">
        <div className="task-composer min-w-0">
          <ComposerSurface
            aria-label="Workspace input"
            compact={idle}
            aria-busy={busy}
            error={error || draft.error || targetError}
            controls={
              <SegmentedControl<Mode>
                className="workspace-mode-switcher"
                label={uiText('Workspace mode')}
                size="sm"
                value={mode}
                onValueChange={chooseMode}
                options={[
                  { value: 'thread', label: uiText('Thread'), disabled: busy },
                  { value: 'browser', label: uiText('Browser'), disabled: busy },
                  { value: 'terminal', label: uiText('Terminal'), disabled: busy },
                ]}
              />
            }
            actions={
              <ComposerSubmit
                aria-label={actionLabel}
                title={actionLabel}
                busy={busy}
                disabled={disabled}
              />
            }
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <ComposerTextarea
              ref={editor}
              aria-label="Workspace request"
              aria-keyshortcuts="Meta+Enter Control+Enter"
              autoFocus={!active && visible}
              preview={mode === 'thread'}
              placeholder={
                mode === 'terminal'
                  ? 'Run a command, or open a shell…'
                  : mode === 'browser'
                    ? 'Enter a URL or web search…'
                    : threadId
                      ? 'Write a message to this thread…'
                      : uiText('Describe what you need…')
              }
              className={mode === 'terminal' ? 'font-mono' : undefined}
              spellCheck={mode === 'thread'}
              autoCapitalize={mode === 'thread' ? 'sentences' : 'off'}
              autoCorrect={mode === 'thread' ? 'on' : 'off'}
              maxLength={20000}
              value={text}
              disabled={busy}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.repeat && !event.nativeEvent.isComposing)
                  event.preventDefault()
              }}
              onFocus={() => setEditorFocused(true)}
              onChange={(event) => changeText(event.target.value)}
            />
            {hint && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mx-3 mb-1 h-7 max-w-[90%] gap-1.5 rounded-full text-xs"
                aria-label={uiText('Open in Browser')}
                disabled={busy || !canBrowse}
                onClick={() => void submit(hint.url)}
              >
                {uiText('Open in Browser')}
                <span className="truncate text-muted-foreground">{hint.host}</span>
              </Button>
            )}
          </ComposerSurface>
          <ComposerWorkspaceBar
            className="workspace-target"
            aria-label={uiText('Workspace target')}
          >
            <ChoicePicker
              aria-label="Workspace input computer"
              icons={Object.fromEntries(
                store.runtimes.map((owner) => [owner.profile.id, <Monitor className="size-3.5" />]),
              )}
              className="h-7 w-auto max-w-44 border-0 bg-transparent bg-none text-xs shadow-none"
              value={runtimeId}
              disabled={busy}
              onValueChange={(id) => {
                if (id === runtimeId) return
                setError('')
                setOptionsOpen(false)
                saveHomeDraft({ text, runtimeId: id, mode, rememberSession })
              }}
            >
              {!store.runtimes.length && <option value="">No paired computers</option>}
              {runtimeId && !entry && <option value={runtimeId}>Computer unavailable</option>}
              {store.runtimes.map((owner) => (
                <option key={owner.profile.id} value={owner.profile.id}>
                  {runtimeComputerName(owner)}
                  {(owner.profile.id === store.activeRuntimeId ? store.connected : owner.connected)
                    ? ''
                    : ' · offline'}
                </option>
              ))}
            </ChoicePicker>
            {mode === 'thread' && threadId ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-w-0 max-w-56 gap-1.5"
                aria-label={uiText('Remove thread target')}
                disabled={busy}
                onClick={() => updateDraft({ threadId: '' })}
              >
                <span className="truncate">Continue: {thread?.title ?? 'Unavailable thread'}</span>
                <X className="size-3.5" />
              </Button>
            ) : (
              mode !== 'browser' && (
                <ChoicePicker
                  aria-label="Workspace input project"
                  className={pickerClass}
                  icons={Object.fromEntries([
                    ['', <Folder className="size-3.5" />],
                    ...(workspace?.repositories ?? []).map((repo) => [
                      repo.id,
                      <ProjectIcon repository={repo} className="size-3.5" />,
                    ]),
                  ])}
                  value={repositoryId}
                  disabled={busy || !connected}
                  onValueChange={(id) => {
                    if (id !== repositoryId)
                      updateDraft({ repositoryId: id, harness: undefined, checkout: undefined })
                  }}
                >
                  <option value="">{mode === 'terminal' ? 'Home folder' : 'No Project'}</option>
                  {repositoryId && !repository && (
                    <option value={repositoryId}>Project unavailable</option>
                  )}
                  {workspace?.repositories
                    .filter(
                      (repo) =>
                        repo.kind !== 'scratch' && (!repo.archived || repo.id === repositoryId),
                    )
                    .map((repo) => (
                      <option key={repo.id} value={repo.id}>
                        {repo.name}
                      </option>
                    ))}
                </ChoicePicker>
              )
            )}
            <WorkspaceOptions
              open={optionsOpen}
              onOpenChange={setOptionsOpen}
              summary={summary || ''}
              disabled={busy}
            >
              {mode === 'thread' && (
                <>
                  {!threadId && (
                    <ChoicePicker
                      aria-label="Workspace thread model"
                      className={pickerClass}
                      icons={Object.fromEntries(
                        visibleModels.map((item) => [
                          item.id,
                          <HarnessIcon
                            provider={item.harness.provider}
                            harness={item.harness}
                            className="size-3.5"
                          />,
                        ]),
                      )}
                      disabled={busy || !connected || (!visibleModels.length && !harness)}
                      value={harness ? (selectedModel?.id ?? 'selected') : ''}
                      onValueChange={(value) =>
                        updateDraft({
                          harness: visibleModels.find((item) => item.id === value)?.harness,
                        })
                      }
                    >
                      <option value="">Current model</option>
                      {visibleModels.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                      {harness && !selectedModel && (
                        <option value="selected">{harness.model || harness.provider}</option>
                      )}
                    </ChoicePicker>
                  )}
                  <ChoicePicker
                    aria-label="Workspace thread target"
                    className={pickerClass}
                    value={threadId}
                    disabled={busy || (!recentThreads.length && !threadId)}
                    onValueChange={(id) => updateDraft({ threadId: id })}
                  >
                    <option value="">
                      {threadId ? uiText('New thread') : uiText('Continue existing thread')}
                    </option>
                    {threadId && !recentThreads.some((task) => task.id === threadId) && (
                      <option value={threadId}>{thread?.title ?? 'Unavailable thread'}</option>
                    )}
                    {recentThreads.map((task) => (
                      <option key={task.id} value={task.id}>
                        {task.title}
                      </option>
                    ))}
                  </ChoicePicker>
                </>
              )}
              {mode === 'browser' && (
                <ChoicePicker
                  aria-label="Workspace browser profile"
                  className={pickerClass}
                  value={profileId}
                  disabled={busy || !canBrowse}
                  onValueChange={(id) => updateDraft({ profileId: id })}
                >
                  {!visibleProfiles.some((item) => item.id === 'default') && (
                    <option value="default">Default</option>
                  )}
                  {profileId !== 'default' && !profile && (
                    <option value={profileId} disabled>
                      Profile unavailable
                    </option>
                  )}
                  {visibleProfiles.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </ChoicePicker>
              )}
              {mode === 'terminal' && (
                <>
                  <ChoicePicker
                    aria-label="Workspace terminal shell"
                    className={pickerClass}
                    value={shellId}
                    disabled={busy || !connected || !shells}
                    onValueChange={(id) => updateDraft({ shellId: id })}
                  >
                    {!shell && (
                      <option value={shellId} disabled>
                        {shells || catalog.error ? 'Shell unavailable' : 'Loading shells…'}
                      </option>
                    )}
                    {shells?.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </ChoicePicker>
                  <TerminalCheckoutControls checkout={checkout} disabled={busy || !connected} />
                  <TerminalParentPicker
                    snapshot={snapshot}
                    value={parentTerminalId}
                    onChange={(id) => updateDraft({ parentTerminalId: id })}
                    disabled={busy || !connected}
                  />
                  <TerminalRecoveryControl
                    enabled={rememberSession}
                    snapshot={snapshot}
                    disabled={busy}
                    onChange={(enabled) => updateDraft({ rememberSession: enabled })}
                  />
                </>
              )}
            </WorkspaceOptions>
          </ComposerWorkspaceBar>
          {mode === 'terminal' && catalog.key === runtimeKey && catalog.error && (
            <div role="alert" className="mt-1 px-1 text-xs text-destructive">
              Could not load shells: {catalog.error}{' '}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setShellRetry((value) => value + 1)}
              >
                Retry shells
              </Button>
            </div>
          )}
        </div>
        {mode === 'thread' && !threadId && (
          <StartupShelf
            hidden={hasText}
            starters={buildWorkHomeStarters({
              hasGitRepositories: !!workspace?.repositories.some(
                (repo) => !repo.kind && !repo.archived,
              ),
              selectedRepositoryKind: repository?.kind,
            })}
            onPrompt={(prompt) => {
              changeText(prompt)
              editor.current?.focus()
            }}
          />
        )}
        {typeof children === 'function' ? children({ mode, hasText }) : children}
      </div>
    </div>
  )
}
