import { browserSnapshotPaste } from '../../browser/browser-snapshot-clipboard'
import { pasteAttachmentFiles } from './attachment-paste'
import { detectPastedSecrets, type PastedSecret } from './pasted-secrets'
import { PastedSecretsBar } from './pasted-secrets-bar'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useScopedError } from '@dovo/studio-core/scoped-error'
import { useNextPrompt } from '@dovo/studio-core/next-prompt'
import {
  prepareSideThread,
  finishSideThread,
  useSideThreadSource,
} from '@dovo/studio-core/side-thread-creation'
import { createPortal } from 'react-dom'
import { ThreadContextPicker } from './thread-context-picker'
import { DraftStash, stashDraftText } from './draft-stash'
import {
  CAPTAIN_MAX_RULES_CHARS,
  DOVO_THREAD_DRAG_MIME,
  canChangeTaskCheckout,
  captainResultSchema,
  composerModeToThreadAction,
  conversationPageSchema,
  decode,
  draftStashScope,
  encodeThreadActionRequest,
  formatDraggedLinkMention,
  formatDraggedThreadMention,
  isCaptain,
  resolveComposerSendRaceFallback,
  deliveryOrderLabel,
  resolveThreadComposerActions,
  threadActionToComposerMode,
  threadDragPayloadSchema,
  trimComposerMessage,
  type ThreadComposerAction,
} from '@dovo/protocol'
import { Effect } from 'effect'
import { QueueEditContext } from './queue-edit'
import { useThreadInfoContext } from '../../detail/thread-info-context'
import { useChatImageUploader } from './chat-image-edit-context'
import { createComposerDraft } from './composer-draft'
import { TurnModelControls } from './turn-model-controls'
import {
  sameTurnSettings,
  applyTurnSettings,
  queuedModelAgent,
  planModeIssue,
  type TurnSettings,
  type Attachment,
} from '@dovo/protocol'
import { ComposerDictation } from './composer-dictation'
import {
  ComposerWaitForChip,
  WaitForThreadsDialog,
  type AttachedWaitCondition,
} from '../wait-for-threads-dialog'
import { threadWaitBarrierSingleResponseSchema } from '@dovo/protocol'
import { Clock } from 'lucide-react'
import { permissionPolicyUIIssue } from '@dovo/studio-ui'
import { randomUUID, taskUndoBackupId, taskForkResultSchema, taskSchema } from '@dovo/protocol'
import {
  isAntigravityHarness,
  projectPrompts,
  taskCompactionRequest,
  taskDraftIdentity,
  draftSyncState,
  type MessageDraft,
  stoppedChildVersion,
  RuntimeRequestError,
} from '@dovo/protocol'
import {
  pendingMessageDestination,
  threadStartResultSchema,
  type PendingMessage,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { playSkinSoundLazy } from '@dovo/studio-core/skin-audio-defaults'
import {
  consumeQueuedAgentPrompt,
  useConfirmation,
  clientScopeKey,
  generatedTitleSchema,
  readAppPreferences,
  resolveTaskAgent,
  useAppPreferences,
} from '@dovo/studio-core'
import { AttachmentPicker } from './attachment-picker'
import { QueueTemplates } from './queue-templates'
import { MessageAttachments } from './message-attachments'
import { useAttachments } from './use-attachments'
import { useServerFileUploads } from './use-server-file-uploads'
import { appendHandoff } from '../../detail/side-threads'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  type ReactNode,
  type RefObject,
} from 'react'
import { Schema } from 'effect'
import { mutableStruct, replacePullReviewHandoff } from '@dovo/protocol'
import { useCommittedCallback } from '../../detail/use-committed-callback'
import { useComposerDraft } from './use-composer-draft'
import { ComposerDraftRecovery } from './composer-draft-recovery'
import { ComposerCommandDialog } from './composer-command-dialog'
import type { ComposerCommandId } from './file-mentions'
import { ComposerEditor } from './composer-editor'
import { ComposerModeToggle } from './composer-mode'
import { SavedPromptsDialog } from '../../dialogs/saved-prompts-dialog'
import {
  REVIEW_PROMPT,
  composerBotAvatarSignature,
  composerReferenceBots,
  composerReferenceStudioItems,
  composerStudioItemsSignature,
  contextMeter,
  fileSizeLabel,
  formatFileMention,
  parseBotAvatarSignature,
  parseStudioItemsSignature,
  runtimeComputerName,
  taskResources,
  resolveScopedAgents,
} from '@dovo/protocol'
import { readSharedBrowserTabs } from '../../browser/shared-browser-tabs'
import { ContextMeter } from '../thread/context-meter'
import {
  ArrowUp,
  Compass,
  LoaderCircle,
  ListPlus,
  Square,
  CornerUpRight,
  Minimize2,
  GitBranchPlus,
  ChevronDown,
  Info,
  ListChecks,
  Upload,
  X,
} from 'lucide-react'
import {
  useWorkspaceSelector,
  useStudioHost,
  updateTask,
  responses,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { selectComposerWorkspace, sameComposerWorkspace } from './composer-selection'
import {
  Button,
  Checkbox,
  IconButton,
  ComposerSurface,
  ComposerSubmit,
  DropdownMenu,
  Popover,
  Textarea,
  cn,
  type ComposerControlSlots,
} from '@dovo/studio-ui'
import { ComposerHarnessControls } from './composer-harness-controls'
import { ComposerWorkspace, type WorkspaceControls } from './composer-workspace'
import type { SelectRemoteProject } from './composer-project'
import { clearCaptainDraft, setCaptainDraft, useCaptainDraft } from '../../captains/captain-draft'
const selectComposerBotAvatarSig = (
  state: Pick<
    WorkspaceContextValue,
    'workspace' | 'snapshot' | 'connection' | 'runtimes' | 'activeRuntimeId'
  >,
) =>
  composerBotAvatarSignature(
    composerReferenceBots([
      {
        runtimeId: state.snapshot?.runtimeId ?? state.connection?.runtimeId ?? 'local',
        tasks: state.workspace.tasks,
      },
      ...(state.runtimes ?? []).flatMap((owner) =>
        owner.profile.id !== state.activeRuntimeId && owner.snapshot
          ? [
              {
                runtimeId:
                  owner.snapshot.runtimeId ??
                  owner.profile.connection.runtimeId ??
                  owner.profile.id,
                tasks: owner.snapshot.workspace.tasks,
              },
            ]
          : [],
      ),
    ]),
  )

const selectComposerStudioItemsSig = (
  state: Pick<
    WorkspaceContextValue,
    'workspace' | 'snapshot' | 'connection' | 'runtimes' | 'activeRuntimeId'
  >,
) => {
  const defaultRuntimeId = state.snapshot?.runtimeId ?? state.connection?.runtimeId ?? 'local'
  const activeOwner = (state.runtimes ?? []).find(
    (owner) => owner.profile.id === state.activeRuntimeId,
  )
  const tabs = readSharedBrowserTabs('main', { migrateLibrary: false }).state?.tabs ?? []
  return composerStudioItemsSignature(
    composerReferenceStudioItems(
      [
        {
          runtimeId: defaultRuntimeId,
          name:
            activeOwner || state.snapshot?.runtimeHost
              ? runtimeComputerName({
                  profile: activeOwner?.profile,
                  snapshot: state.snapshot ?? activeOwner?.snapshot,
                })
              : undefined,
          runtimeIcon: (state.snapshot ?? activeOwner?.snapshot)?.runtimeIcon,
          tasks: state.workspace.tasks,
        },
        ...(state.runtimes ?? []).flatMap((owner) =>
          owner.profile.id !== state.activeRuntimeId
            ? [
                {
                  runtimeId:
                    owner.snapshot?.runtimeId ??
                    owner.profile.connection.runtimeId ??
                    owner.profile.id,
                  name: runtimeComputerName(owner),
                  runtimeIcon: owner.snapshot?.runtimeIcon,
                  tasks: owner.snapshot?.workspace.tasks,
                },
              ]
            : [],
        ),
      ],
      tabs,
      defaultRuntimeId,
    ),
  )
}

// Generated context last inserted per runtime, thread and key, so a remount still replaces it.
const generatedInserts = new Map<string, string>()

const COMPOSER_FOCUS_HANDOFF_MS = 60

/**
 * Whether focus, or a menu opened from the composer, is in use. Collapsing changes wait for a
 * pressed pointer to lift, so controls above or inside the composer never move between
 * pointer-down and click.
 */
function useComposerInUse(
  root: RefObject<HTMLElement | null>,
  input: RefObject<HTMLElement | null>,
) {
  const [inUse, setInUse] = useState(false)
  const [editorFocused, setEditorFocused] = useState(false)
  // React focus events also arrive from portaled menus, which are outside the composer element.
  const focused = useRef<EventTarget | null>(null)
  const pressed = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const read = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = undefined
    const element = root.current
    if (!element || pressed.current) return
    const inside = element.contains(document.activeElement)
    const menuOpen =
      !inside &&
      (document.activeElement === focused.current ||
        !!element.querySelector('[aria-haspopup][aria-expanded="true"]'))
    setInUse(inside || menuOpen)
    if (!inside) setEditorFocused(false)
    // A menu can close without returning focus, and removal sends no blur event.
    if (menuOpen) timer.current = setTimeout(read, 4 * COMPOSER_FOCUS_HANDOFF_MS)
  }, [root])
  const settle = useCallback(() => {
    timer.current ??= setTimeout(read, COMPOSER_FOCUS_HANDOFF_MS)
  }, [read])
  useEffect(() => {
    const press = () => {
      pressed.current = true
    }
    const release = () => {
      pressed.current = false
      settle()
    }
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    // A native drag ends the pointer sequence without a pointerup.
    window.addEventListener('dragend', release, true)
    window.addEventListener('blur', release)
    return () => {
      clearTimeout(timer.current)
      timer.current = undefined
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      window.removeEventListener('dragend', release, true)
      window.removeEventListener('blur', release)
    }
  }, [settle])
  // Removing the focused control, such as Stop, also sends no blur event.
  useEffect(() => {
    if (inUse && !root.current?.contains(document.activeElement)) settle()
  })
  useLayoutEffect(() => {
    if (editorFocused && !pressed.current && !root.current?.contains(document.activeElement))
      setEditorFocused(false)
  })
  const syncEditorFocus = useCallback(() => {
    const focusedNow = document.activeElement === input.current
    setEditorFocused(focusedNow)
    if (focusedNow) read()
  }, [input, read])
  const onFocus = useCallback(
    (target: EventTarget) => {
      focused.current = target
      if (document.activeElement === input.current) setEditorFocused(true)
      read()
    },
    [input, read],
  )
  const onBlur = useCallback(
    (relatedTarget: EventTarget | null) => {
      settle()
      // Moving from the editor to a toolbar button or pressing a control above the composer
      // must not move that control between pointer-down and click by collapsing the composer.
      if (
        !pressed.current &&
        !(relatedTarget instanceof Node && root.current?.contains(relatedTarget))
      )
        setEditorFocused(false)
    },
    [root, settle],
  )
  return { inUse, editorFocused, syncEditorFocus, onFocus, onBlur }
}

export function Composer({
  task,
  collapsed = false,
  onPending,
  onAside,
  composerInsert,
  onComposerInsertApplied,
  workspaceControls,
  workspaceMoving = false,
  onWorkspaceMoving,
  onSelectRemote,
  queuedMessages,
  temporary = false,
  startup = false,
  onStartBackground,
}: {
  task: Task
  temporary?: boolean
  startup?: boolean
  onStartBackground?: (task: Task) => void
  workspaceControls?: WorkspaceControls
  workspaceMoving?: boolean
  onWorkspaceMoving?: (moving: boolean) => void
  onSelectRemote?: SelectRemoteProject
  queuedMessages?: ReactNode
  collapsed?: boolean
  onPending: (pending: PendingMessage | null) => void
  /** Opens side chats, showing a newly created draft agent side chat when provided. */
  onAside?: (childId?: string) => void
  /**
   * `once` appends an exact handoff to the saved draft unless it is already there. `replaceKey`
   * replaces the previous text inserted with that key while it is still untouched.
   */
  composerInsert?: { id: string; text: string; once?: boolean; replaceKey?: string } | null
  onComposerInsertApplied?: () => void
}) {
  const uiText = useInterfaceText()

  const {
    workspace,
    setWorkspace,
    request,
    requestEffect,
    connected,
    connection,
    flush,
    snapshot,
    activeRuntimeId,
  } = useWorkspaceSelector(selectComposerWorkspace, sameComposerWorkspace)
  const invocation = snapshot?.botInvocationResourcesSupported ? task.botMention : undefined
  const resourceBot = useWorkspaceSelector(
    (value) =>
      invocation?.sourceRuntimeId
        ? value.workspace.tasks.find((candidate) => candidate.id === invocation.botId)
        : undefined,
    Object.is,
  )
  const loadComposerHistory = useCommittedCallback((signal: AbortSignal, before?: string) => {
    if (!connected) return Promise.reject(new Error('Reconnect to recall earlier messages.'))
    return Effect.runPromise(
      requestEffect(
        '/api/tasks/composer-history',
        { id: task.id, ...(before ? { before } : {}) },
        conversationPageSchema,
      ),
      { signal },
    )
  })
  const stashRuntimeId = activeRuntimeId ?? connection?.address
  const [draftTurnSettings, setDraftTurnSettings] = useApplicationState<TurnSettings | null>(
    task.draftTurnSettings ?? null,
  )
  useEffect(() => {
    setDraftTurnSettings(task.draftTurnSettings ?? null)
  }, [task.draftTurnSettings, setDraftTurnSettings])
  const [draftPlan, setDraftPlan] = useApplicationState(task.draftPlan === true)
  useEffect(() => {
    setDraftPlan(task.draftPlan === true)
  }, [task.draftPlan, setDraftPlan])
  const captainDraft = useCaptainDraft(task.id)
  const [captainRulesOpen, setCaptainRulesOpen] = useState(false)
  const captainEnabled = !task.bot && (isCaptain(task) || captainDraft.enabled)
  const captainRulesText = isCaptain(task) ? (task.captain?.rules ?? '') : captainDraft.rules
  const captainWakeMode = isCaptain(task) ? (task.captain?.wake ?? 'manual') : captainDraft.wake
  const [editing, setEditing] = useState<{
    message: Task['messages'][number]
    controller: ReturnType<typeof createComposerDraft>
    settings: TurnSettings | null
    files: Attachment[]
    plan: boolean
  } | null>(null)
  const turnSettings = task.bot ? null : editing ? editing.settings : draftTurnSettings
  // One-message plan mode: kept with the draft until a plan send is accepted.
  const plan = !task.bot && (editing ? editing.plan : draftPlan)
  const planSupported = snapshot?.planModeSupported === true
  const changePlan = (value: boolean) => {
    if (editing) {
      setEditing({ ...editing, plan: value })
      return
    }
    setDraftPlan(value)
    setWorkspace((w) => updateTask(w, task.id, (current) => ({ ...current, draftPlan: value })))
  }
  const setTurnSettings = setDraftTurnSettings
  const changeTurnSettings = (value: TurnSettings | null) => {
    if (editing) {
      setEditing({ ...editing, settings: value })
      return
    }
    setTurnSettings(value)
    setWorkspace((w) =>
      updateTask(w, task.id, (current) => ({ ...current, draftTurnSettings: value })),
    )
  }
  const [error, setError] = useApplicationState(''),
    [submitBusy, setSending] = useApplicationState(false),
    [stopInFlight, setStopping] = useApplicationState(false)
  const [stoppedRun, setStoppedRun] = useApplicationState<string | undefined>(undefined)
  const effectiveRunning = task.status === 'running'
  const effectiveRunId = task.activeRunId
  const effectiveQueue = task.queue ?? []
  const effectiveQueuePaused = task.queuePaused === true
  const stopping = stopInFlight || (!!stoppedRun && stoppedRun === effectiveRunId)
  const [localMachineMoving, setLocalMachineMoving] = useApplicationState(false)
  const setMachineMoving = (moving: boolean) => {
    setLocalMachineMoving(moving)
    onWorkspaceMoving?.(moving)
  }
  const machineMoving = workspaceMoving || localMachineMoving
  const [asideCreating, setAsideCreating] = useState(false)
  const [asideBusy, setAsideBusy] = useState(false)
  const composerRoot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onFocusComposer = (event: Event) => {
      const targetId = event instanceof CustomEvent ? String(event.detail ?? '') : ''
      if (targetId && targetId !== task.id) return
      input.current?.focus()
    }
    const onToggleDictation = (event: Event) => {
      const targetId = event instanceof CustomEvent ? String(event.detail ?? '') : ''
      if (targetId && targetId !== task.id) return
      composerRoot.current
        ?.querySelector<HTMLButtonElement>(
          'button[aria-label*="Dictat" i], button[aria-label*="Voice" i]',
        )
        ?.click()
    }
    window.addEventListener('dovo:focus-composer', onFocusComposer)
    window.addEventListener('dovo:toggle-dictation', onToggleDictation)
    return () => {
      window.removeEventListener('dovo:focus-composer', onFocusComposer)
      window.removeEventListener('dovo:toggle-dictation', onToggleDictation)
    }
  }, [task.id])
  const asideRequest = useRef<'saving' | null>(null)
  const asideAttempt = useRef<{ text: string; childId: string } | null>(null)
  const [dictating, setDictating] = useState(false)
  const [dictationFeedback, setDictationFeedback] = useState<HTMLDivElement | null>(null)
  const sendingRequest = useRef(false)
  const [fileDrag, setFileDrag] = useState(false)
  const composerDraft = useComposerDraft(task, temporary, editing?.controller)
  useEffect(() => {
    if (temporary) {
      const queued = consumeQueuedAgentPrompt()
      if (queued) composerDraft.appendOnce(queued)
    }
    const onAppend = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string; startup?: boolean; text?: string }>)
        .detail
      if (!detail?.text) return
      if (detail.taskId === task.id || (detail.startup && temporary)) {
        composerDraft.appendOnce(detail.text)
      }
    }
    window.addEventListener('dovo:append-draft', onAppend)
    return () => window.removeEventListener('dovo:append-draft', onAppend)
  }, [task.id, temporary, composerDraft.appendOnce])
  const serverUploadInput = useRef<HTMLInputElement>(null)
  const serverUploads = useServerFileUploads(task.id, (result) => {
    const token = `${formatFileMention(result.path)} `
    if (editing) {
      composerDraft.update(appendHandoff(composerDraft.controller.text, token))
    } else {
      composerDraft.appendOnce(token)
    }
  })
  const attachments = useAttachments(
    task,
    editing && snapshot?.fullTurnSettingsSupported
      ? {
          messageId: editing.message.id,
          files: editing.files,
          uploaded: (file, replaceId) =>
            setEditing((current) =>
              current?.message.id === editing.message.id
                ? {
                    ...current,
                    files: [...current.files.filter((item) => item.id !== replaceId), file],
                  }
                : current,
            ),
          remove: (id) =>
            setEditing((current) =>
              current
                ? { ...current, files: current.files.filter((item) => item.id !== id) }
                : current,
            ),
        }
      : undefined,
    undefined,
    composerDraft.flush,
    {
      supported: snapshot?.serverFileUploadsSupported === true,
      upload: serverUploads.upload,
    },
  )
  const stagedFiles = useRef(new Map<string, 'uploading' | 'ready'>())
  useEffect(() => {
    // Staging publishes a workspace update, which rebuilds the attachment list.
    const previous = stagedFiles.current
    const current = new Map<string, 'uploading' | 'ready'>()
    stagedFiles.current = current
    if (!connected || !snapshot?.stagedAttachmentUploadsSupported) return
    for (const file of attachments.files) {
      const key = JSON.stringify([activeRuntimeId, connection?.address, task.id, file.id])
      // Opening the editor for a second file must not mark a ready file as uploading.
      const last = previous.get(key)
      const state = attachments.busy && last !== 'ready' ? 'uploading' : 'ready'
      current.set(key, state)
      if (last === state) continue
      const record = {
        clientAttachmentId: file.id,
        draftId: task.id,
        taskId: task.id,
        name: file.name,
        mimeType: file.mime ?? 'application/octet-stream',
        sizeBytes: file.size ?? 0,
        state,
      }
      void Effect.runPromise(
        requestEffect('/api/tasks/attachments/stage', record, Schema.Unknown),
      ).catch(() => {})
    }
  }, [
    connected,
    snapshot?.stagedAttachmentUploadsSupported,
    activeRuntimeId,
    connection?.address,
    attachments.files,
    attachments.busy,
    task.id,
    requestEffect,
  ])
  const [pendingSecrets, setPendingSecrets] = useState<PastedSecret[]>([])
  const [securingSecrets, setSecuringSecrets] = useState(false)
  const [secretsError, setSecretsError] = useState('')
  const prevSecretTaskId = useRef(task.id)
  if (prevSecretTaskId.current !== task.id) {
    prevSecretTaskId.current = task.id
    if (pendingSecrets.length) setPendingSecrets([])
    if (secretsError) setSecretsError('')
  }
  const secureAllPastedSecrets = async () => {
    if (
      !pendingSecrets.length ||
      securingSecrets ||
      !connected ||
      !snapshot?.pastedSecretsSupported
    )
      return
    setSecuringSecrets(true)
    setSecretsError('')
    try {
      const response = (await request(
        '/api/tasks/secure-secrets',
        {
          taskId: task.id,
          secrets: pendingSecrets.map((item) => ({
            name: item.name.trim(),
            value: item.value,
          })),
        },
        Schema.Unknown,
      )) as { files?: Array<{ name: string; path: string }> }
      const files = response.files ?? []
      if (files.length) {
        const refs = files.map((file) => `${file.name}: ${file.path}`).join('\n')
        composerDraft.appendOnce(`Secured secrets stored in private files:\n${refs}`)
      }
      setPendingSecrets([])
    } catch (cause) {
      setSecretsError(cause instanceof Error ? cause.message : 'Could not store pasted secrets.')
    } finally {
      setSecuringSecrets(false)
    }
  }
  const editingChatImage = useChatImageUploader(
    (file) => attachments.upload([file], undefined, true),
    connected &&
      !task.archivedAt &&
      !task.example &&
      !submitBusy &&
      !attachments.busy &&
      (!editing || !!snapshot?.fullTurnSettingsSupported),
  )
  const sending = submitBusy || machineMoving || asideCreating || dictating || editingChatImage
  const asideScope = JSON.stringify([activeRuntimeId, task.id])
  const asideCurrent = useSideThreadSource(asideScope)
  const askAside = useCommittedCallback(async () => {
    if (
      !onAside ||
      !!editing ||
      !connected ||
      sendingRequest.current ||
      asideRequest.current ||
      sending ||
      task.archivedAt
    )
      return
    const text = composerDraft.controller.text
    const draftRevision = composerDraft.controller.revision
    if (!text.trim()) {
      onAside()
      return
    }
    // A retry after an uncertain response must not create a second side chat.
    if (asideAttempt.current?.text !== text) asideAttempt.current = { text, childId: randomUUID() }
    asideRequest.current = 'saving'
    setAsideBusy(true)
    setAsideCreating(true)
    setError('')
    try {
      // The draft becomes a full agent side chat's draft, inheriting this thread's model and
      // permissions. It is not sent until the user reviews it there.
      const childId = prepareSideThread(asideScope, asideAttempt.current.childId, text)
      const child = await request(
        '/api/tasks/side-thread/create',
        { id: task.id, childId, objective: text },
        mutableStruct({ id: Schema.String }),
      )
      finishSideThread(asideScope, childId)
      asideAttempt.current = null
      if (!asideCurrent()) return
      composerDraft.accept(text, draftRevision)
      onAside(child.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      asideRequest.current = null
      setAsideBusy(false)
      setAsideCreating(false)
    }
  })
  useEffect(() => {
    if (!onAside) return
    const handle = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail !== task.id) return
      event.preventDefault()
      void askAside()
    }
    window.addEventListener('dovo:ask-side-question', handle)
    return () => window.removeEventListener('dovo:ask-side-question', handle)
  }, [task.id, onAside, askAside])
  const host = useStudioHost()
  const forkAttempt = useRef<{ id: string; text: string; attachmentIds: string[] } | null>(null)
  const setDraft = composerDraft.update
  const [submittedText, setSubmittedText] = useState<string | null>(null)
  const [composingDuringSend, setComposingDuringSend] = useState<{
    text: string
    revision: number
  } | null>(null)
  // A textarea in Markdown source mode, the rich editor's element otherwise.
  const input = useRef<HTMLElement>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [awaitingQueuedSubmission, setAwaitingQueuedSubmission] = useState<string | null>(null)
  const [stagingGap, setStagingGap] = useState<{
    ids: string[]
    status: Task['status']
    runId: string | undefined
  } | null>(null)
  const stageObserved =
    !!stagingGap &&
    (!!task.queuePaused ||
      [...task.messages, ...(task.queue ?? [])].some((message) =>
        stagingGap.ids.includes(message.id),
      ) ||
      (task.status === 'running' &&
        (stagingGap.status !== 'running' || task.activeRunId !== stagingGap.runId)))
  const stagingGapActive = !!stagingGap && !stageObserved
  useEffect(() => {
    if (stageObserved) setStagingGap(null)
  }, [stageObserved])
  const [failedSubmissionAttachments, setFailedSubmissionAttachments] = useState<string[]>([])
  const hasFailedSubmissionAttachments = attachments.files.some((file) =>
    failedSubmissionAttachments.includes(file.id),
  )
  const editorController = useMemo(() => {
    const controller = composerDraft.controller
    return {
      ...controller,
      get text() {
        return composingDuringSend &&
          controller.revision === composingDuringSend.revision &&
          controller.text.trim() === composingDuringSend.text
          ? ''
          : controller.text
      },
      get revision() {
        return controller.revision
      },
      update(value: string) {
        const result = controller.update(value)
        if (composingDuringSend) controller.flush()
        return result
      },
    }
  }, [composerDraft.controller, composingDuringSend])
  useLayoutEffect(() => {
    if (composingDuringSend) input.current?.focus()
  }, [composingDuringSend])
  const appliedInsert = useRef<string | null>(null)
  useEffect(() => {
    if (!composerInsert || appliedInsert.current === composerInsert.id) return
    if (composerInsert.once) {
      if (!composerDraft.appendOnce(composerInsert.text)) return
    } else if (composerInsert.replaceKey) {
      const key = JSON.stringify([activeRuntimeId, task.id, composerInsert.replaceKey])
      const previous = generatedInserts.get(key)
      setDraft((current) => replacePullReviewHandoff(current, previous, composerInsert.text))
      generatedInserts.delete(key)
      generatedInserts.set(key, composerInsert.text)
      if (generatedInserts.size > 200)
        generatedInserts.delete(generatedInserts.keys().next().value!)
    } else
      setDraft((current) => [current.trimEnd(), composerInsert.text].filter(Boolean).join('\n\n'))
    appliedInsert.current = composerInsert.id
    input.current?.focus()
    onComposerInsertApplied?.()
  }, [
    composerInsert,
    setDraft,
    composerDraft.appendOnce,
    onComposerInsertApplied,
    activeRuntimeId,
    task.id,
  ])
  const [command, setCommand] = useState<'new-session' | 'backup' | null>(null)
  const [commandBusy, setCommandBusy] = useState(false)
  const [commandError, setCommandError] = useState('')
  const commandWorking = useRef(false)
  const commandTarget = useRef<{
    taskId: string
    runtimeId: typeof activeRuntimeId
    connection: typeof connection
    turnId: string | undefined
  } | null>(null)
  const commandIsCurrent = useCommittedCallback(
    (target: NonNullable<typeof commandTarget.current>) =>
      commandTarget.current === target &&
      target.taskId === task.id &&
      target.runtimeId === activeRuntimeId &&
      target.connection === connection,
  )
  useEffect(() => {
    commandTarget.current = null
    commandWorking.current = false
    setCommand(null)
    setCommandBusy(false)
    setCommandError('')
    return () => {
      commandTarget.current = null
    }
  }, [task.id, activeRuntimeId, connection])
  const [compactBusy, setCompactBusy] = useState(false)
  const meter = contextMeter(task)
  const compactDisabled =
    !connected ||
    sending ||
    compactBusy ||
    task.status === 'running' ||
    !!task.archived ||
    !!task.archivedAt ||
    !task.sessionId ||
    !!task.queue?.length
  const compact = () => {
    if (compactBusy) return
    setCompactBusy(true)
    setError('')
    const { path, input } = taskCompactionRequest(
      task,
      randomUUID(),
      snapshot?.queuePausePreservationSupported === true,
    )
    void request(path, input, responses.ok)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setCompactBusy(false))
  }
  const backupTurnId = taskUndoBackupId(task)
  const runCommand = (id: ComposerCommandId | 'backup') => {
    if (commandWorking.current) return
    setCommandError('')
    if (id === 'review')
      void request(
        '/api/tasks/message',
        { id: task.id, messageId: randomUUID(), text: REVIEW_PROMPT, review: true },
        responses.ok,
      ).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
    else if (id === 'compact') compact()
    else if (id === 'try' || id === 'bisect') {
      window.dispatchEvent(
        new CustomEvent('dovo:open-checkout-tools', {
          detail: { taskId: task.id, tab: id === 'try' ? 'experiment' : 'bisect' },
        }),
      )
    } else {
      commandTarget.current = {
        taskId: task.id,
        runtimeId: activeRuntimeId,
        connection,
        turnId: backupTurnId,
      }
      setCommand(id)
    }
  }
  const closeCommand = () => {
    if (commandWorking.current) return
    commandTarget.current = null
    setCommand(null)
  }
  const confirmCommand = () => {
    const target = commandTarget.current
    if (
      !command ||
      !target ||
      !commandIsCurrent(target) ||
      commandWorking.current ||
      !connected ||
      task.status === 'running' ||
      (command === 'backup' &&
        (!backupTurnId || target.turnId !== backupTurnId || !snapshot?.retryUsesCurrentFiles))
    )
      return
    commandWorking.current = true
    setCommandBusy(true)
    setCommandError('')
    const work =
      command === 'new-session'
        ? request('/api/tasks/new-session', { id: target.taskId }, responses.ok)
        : target.turnId
          ? request(
              '/api/tasks/turn/review-backup',
              { id: target.taskId, turnId: target.turnId },
              responses.ok,
            )
          : Promise.reject(new Error('No saved Undo backup for this turn.'))
    void work
      .then(() => {
        if (!commandIsCurrent(target)) return
        commandTarget.current = null
        commandWorking.current = false
        setCommandBusy(false)
        setCommand(null)
      })
      .catch((cause: unknown) => {
        if (!commandIsCurrent(target)) return
        setCommandError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (!commandIsCurrent(target)) return
        commandWorking.current = false
        setCommandBusy(false)
      })
  }
  const botAvatarSig = useWorkspaceSelector(selectComposerBotAvatarSig, Object.is)
  const studioItemsSig = useWorkspaceSelector(selectComposerStudioItemsSig, Object.is)
  const resources = useMemo(
    () => ({
      ...taskResources(
        {
          ...task,
          botMention: invocation,
          ...(turnSettings?.harness && {
            agentId: '',
            agentOverrides: undefined,
            harness: turnSettings.harness,
          }),
        },
        { ...workspace, tasks: resourceBot ? [resourceBot] : [] },
        snapshot?.defaults,
      ),
      agents: resolveScopedAgents(
        snapshot?.defaults,
        task.bot
          ? undefined
          : workspace.repositories.find((repository) => repository.id === task.repositoryId),
        workspace.agents,
      ),
      bots: parseBotAvatarSignature(botAvatarSig),
      studioItems: parseStudioItemsSignature(studioItemsSig),
    }),
    [
      task.id,
      task.agentId,
      task.agentOverrides,
      task.harness,
      task.bot,
      invocation,
      resourceBot,
      turnSettings,
      task.repositoryId,
      workspace.agents,
      workspace.repositories,
      snapshot?.defaults,
      botAvatarSig,
      studioItemsSig,
    ],
  )
  const [managingPrompts, setManagingPrompts] = useState(false)
  // The memoized editor gets stable props, so streamed replies and terminal or other runtime
  // updates re-render this composer without re-rendering the editor on every token.
  const repository = workspace.repositories.find((item) => item.id === task.repositoryId)
  const prompts = useMemo(
    () => projectPrompts(repository, snapshot?.defaults),
    [repository, snapshot?.defaults],
  )
  const historyMessages = useCommittedCallback(() => task.messages)
  const runEditorCommand = useCommittedCallback(runCommand)
  const managePrompts = useCallback(() => setManagingPrompts(true), [])
  const pendingQuestion = !!snapshot?.questions.some(
    (question) => question.taskId === task.id && question.prompt.blocking !== false,
  )
  const canUploadAttachments =
    connected &&
    !sending &&
    !awaitingQueuedSubmission &&
    !task.archivedAt &&
    (!editing || snapshot?.fullTurnSettingsSupported)
  const globalPasteState = useRef({
    canUploadAttachments,
    pendingQuestion,
    upload: attachments.upload,
  })
  globalPasteState.current = {
    canUploadAttachments,
    pendingQuestion,
    upload: attachments.upload,
  }
  useEffect(() => {
    const onWindowPaste = (event: ClipboardEvent) => {
      const current = globalPasteState.current
      if (!current.canUploadAttachments || current.pendingQuestion) return
      const target = event.target
      if (
        target instanceof Element &&
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .xterm, [data-terminal], .cm-editor, .monaco-editor, [role="dialog"], [role="alertdialog"], form[data-composer-form]',
        )
      )
        return
      if (!event.clipboardData) return
      const files = Array.from(event.clipboardData.files)
      const text = event.clipboardData.getData('text/plain')
      const browserSnapshot = browserSnapshotPaste(files, text)
      if (!browserSnapshot && !pasteAttachmentFiles(event.clipboardData, files)) return
      event.preventDefault()
      void current.upload(browserSnapshot ?? files)
    }
    window.addEventListener('paste', onWindowPaste)
    return () => window.removeEventListener('paste', onWindowPaste)
  }, [])
  const hasInput = composerDraft.hasText || attachments.submissionFiles.length > 0
  const attempt = useRef<
    | (MessageDraft & {
        id: string
        text: string
        attachmentIds: string[]
        mode: 'queue' | 'steer' | 'stage' | 'direct'
        intent?: 'coordinate' | 'queue'
        turnSettings?: TurnSettings
        plan?: boolean
        title?: string
        accepted?: boolean
        draftRevision: number
        draftCheckpoint?: string | null
        runId?: string
        startupConfiguration?: Task
        preserveQueuePause?: boolean
        resumeStoppedChild?: string | null
      })
    | null
  >(null)
  const pendingSubmission = useRef<string | null>(null)
  const pendingDraftProtections = useRef(new Map<string, NonNullable<typeof attempt.current>>())
  const acceptDraft = composerDraft.accept
  useEffect(() => {
    const observedIds = new Set([
      ...task.messages.map((message) => message.id),
      ...(task.queue ?? []).map((message) => message.id),
      ...(task.consumedMessageIds ?? []),
    ])
    const activeAttempt = attempt.current
    if (activeAttempt && observedIds.has(activeAttempt.id))
      pendingDraftProtections.current.set(activeAttempt.id, activeAttempt)
    for (const [id, submitted] of pendingDraftProtections.current) {
      if (!observedIds.has(id)) continue
      pendingDraftProtections.current.delete(id)
      const unchanged = composerDraft.controller.revision === submitted.draftRevision
      if (!submitted.accepted) {
        submitted.accepted = true
        acceptDraft(
          submitted.text,
          submitted.draftRevision,
          submitted.draftIdentity,
          submitted.draftCheckpoint,
        )
        if (unchanged && submitted.draftIdentity === undefined) {
          setTurnSettings((current) =>
            sameTurnSettings(current, submitted.turnSettings) ? null : current,
          )
          if (submitted.plan) setDraftPlan(false)
        }
      }
      if (
        !unchanged &&
        submitted.draftIdentity === undefined &&
        composerDraft.controller.text.trim()
      ) {
        const preserveSettings =
          !!submitted.turnSettings && sameTurnSettings(draftTurnSettings, submitted.turnSettings)
        const preservePlan = !!submitted.plan && draftPlan
        if (preserveSettings || preservePlan) {
          if (preserveSettings) setTurnSettings(submitted.turnSettings ?? null)
          if (preservePlan) setDraftPlan(true)
          setWorkspace((workspace) =>
            updateTask(workspace, task.id, (current) => ({
              ...current,
              ...(preserveSettings ? { draftTurnSettings: submitted.turnSettings } : {}),
              ...(preservePlan ? { draftPlan: true } : {}),
            })),
          )
        }
      }
    }
    if (awaitingQueuedSubmission && observedIds.has(awaitingQueuedSubmission))
      setAwaitingQueuedSubmission(null)
    const id = pendingSubmission.current
    if (!id || !observedIds.has(id)) return
    pendingSubmission.current = null
    setAwaitingQueuedSubmission(null)
    onPending(null)
  }, [
    task.messages,
    task.queue,
    task.consumedMessageIds,
    awaitingQueuedSubmission,
    acceptDraft,
    onPending,
  ])
  const firstMessage =
    !stagingGapActive && task.messages.length === 0 && !task.queue?.length && !task.turns?.length
  const threadAgent = resolveTaskAgent(task, workspace.agents)
  const agent =
    !task.bot && threadAgent && snapshot?.persistentTurnModelsSupported
      ? queuedModelAgent(threadAgent, task.queue, editing?.message.id)
      : threadAgent
  const policyIssue = agent
    ? permissionPolicyUIIssue(
        applyTurnSettings(agent, turnSettings ?? undefined),
        snapshot?.permissionPolicySupported === true,
      )
    : undefined
  const planIssue = !plan
    ? undefined
    : !planSupported
      ? 'Update the thread computer to use plan mode.'
      : planModeIssue(agent)
  // Settings → General → Follow-ups while a task runs: what Enter does mid-turn.
  const preferences = useAppPreferences()
  const pendingStop = useRef<Promise<unknown> | null>(null)
  const retryAutomaticAddition =
    attempt.current?.preserveQueuePause === true &&
    attempt.current.text === trimComposerMessage(composerDraft.controller.text) &&
    sameTurnSettings(attempt.current.turnSettings, turnSettings) &&
    !!attempt.current.plan === plan &&
    JSON.stringify(attempt.current.attachmentIds) ===
      JSON.stringify(attachments.files.map((file) => file.id))
  const retryMode =
    attempt.current &&
    attempt.current.text === trimComposerMessage(composerDraft.controller.text) &&
    sameTurnSettings(attempt.current.turnSettings, turnSettings) &&
    !!attempt.current.plan === plan &&
    JSON.stringify(attempt.current.attachmentIds) ===
      JSON.stringify(attachments.files.map((file) => file.id))
      ? attempt.current.mode
      : undefined
  const childStop = stoppedChildVersion(task)
  const actionCapabilities = {
    directMessageSupported: snapshot?.directMessageSupported === true,
    promptQueueStagingSupported: snapshot?.promptQueueStagingSupported === true,
    queuePausePreservationSupported: snapshot?.queuePausePreservationSupported === true,
  }
  const actionPolicy = resolveThreadComposerActions({
    threadKind: task.bot ? 'bot' : 'normal',
    botPaused: task.bot?.state === 'paused',
    running: effectiveRunning,
    stopping,
    queueCount: effectiveQueue.length,
    queuePaused: effectiveQueuePaused,
    headPaused: effectiveQueue[0]?.paused === true,
    hasMessages: task.messages.length > 0,
    isDraftStatus:
      !effectiveRunning && (task.status === 'draft' || (task.status as string) === 'idle'),
    stagingGapActive,
    hasTurnSettings: Boolean(turnSettings),
    planMode: plan,
    pendingSteer: Boolean(effectiveQueue.some((item) => item.steering)),
    preferredRunningAction: preferences.followUp === 'steer' ? 'steer' : 'queue',
    retryMode,
    retryPreserveQueuePause: retryAutomaticAddition,
    stoppedChildResume: childStop !== undefined,
    capabilities: actionCapabilities,
  })
  const orderOf = (action: ThreadComposerAction) =>
    deliveryOrderLabel(action, {
      running: effectiveRunning,
      queueCount: effectiveQueue.length,
      planMode: plan,
      hasTurnSettings: Boolean(turnSettings),
    })
  const steerLabel = effectiveQueue.length ? orderOf('steer') : 'Steer agent'
  const defaultSteerFirst = !editing && actionPolicy.defaultAction === 'steer'
  const other = defaultSteerFirst ? 'queue' : 'steer'
  const hasBackgroundAction =
    !editing &&
    startup &&
    firstMessage &&
    !!onStartBackground &&
    actionPolicy.bucket === 'idle_empty'
  const [altPressed, setAltPressed] = useState(false)
  useEffect(() => {
    if (!effectiveRunning && !hasBackgroundAction) {
      setAltPressed(false)
      return
    }
    const update = (event: KeyboardEvent | PointerEvent) =>
      setAltPressed(event.altKey && !event.ctrlKey && !event.metaKey)
    const reset = () => setAltPressed(false)
    const visibility = () => {
      if (document.hidden) reset()
    }
    window.addEventListener('keydown', update, true)
    window.addEventListener('keyup', update, true)
    window.addEventListener('pointermove', update, true)
    window.addEventListener('pointerdown', update, true)
    window.addEventListener('blur', reset)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('keydown', update, true)
      window.removeEventListener('keyup', update, true)
      window.removeEventListener('pointermove', update, true)
      window.removeEventListener('pointerdown', update, true)
      window.removeEventListener('blur', reset)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [effectiveRunning, hasBackgroundAction])
  const alternative =
    !editing && altPressed && actionPolicy.bucket === 'running' && actionPolicy.canSteer
  const primaryAction: ThreadComposerAction =
    alternative && actionPolicy.alternateRunningAction
      ? actionPolicy.alternateRunningAction
      : actionPolicy.defaultAction
  const steerFirst = !editing && primaryAction === 'steer'
  const directFirst = !editing && primaryAction === 'sendNow'
  const needsOwnTurn = !editing && hasInput && effectiveRunning && (plan || Boolean(turnSettings))
  const stageFirst =
    !editing &&
    primaryAction === 'queue' &&
    (actionPolicy.bucket === 'idle_paused_queue' || actionPolicy.bucket === 'bot_paused')
  const backgroundPreview = hasBackgroundAction && altPressed
  const submitShortcut = alternative ? 'Alt+Enter' : 'Enter'
  const stopLock = useRef(false)
  const stopOperation = JSON.stringify([
    activeRuntimeId,
    clientScopeKey(connection),
    task.id,
    effectiveRunId,
  ])
  const [stopError, setStopError] = useScopedError(
    effectiveRunId || effectiveRunning ? stopOperation : undefined,
  )
  const stopScope = JSON.stringify([stopOperation, connected, effectiveRunning])
  const confirm = useConfirmation(stopScope)
  const currentStopScope = useRef(stopScope)
  currentStopScope.current = stopScope
  const stop = async () => {
    if (stopLock.current || !connected) return
    const runId = effectiveRunId
    const taskId = task.id
    const isCurrent = () => mounted.current && currentStopScope.current === stopScope
    stopLock.current = true
    try {
      if (
        readAppPreferences().confirmStop &&
        !(await confirm({
          title: `Stop “${task.title}”?`,
          description: 'Queued messages stay paused until you continue or send a follow-up.',
          confirmLabel: 'Stop thread',
          destructive: true,
        }))
      )
        return
      if (!isCurrent()) return
      setStopError('')
      setStopping(true)
      const cancellation = request('/api/tasks/cancel', { id: taskId, runId }, responses.ok)
      pendingStop.current = cancellation
      await cancellation
      if (mounted.current) setStoppedRun(runId)
    } catch (e) {
      if (mounted.current) setStopError(e instanceof Error ? e.message : String(e))
    } finally {
      stopLock.current = false
      pendingStop.current = null
      if (mounted.current) setStopping(false)
    }
  }
  const beginEdit = (message: Task['messages'][number]) => {
    if (sending || attachments.busy || editing) return
    composerDraft.flush()
    setError('')
    setEditing({
      message,
      controller: createComposerDraft(message.text, () => {}),
      settings: message.turnSettings ?? null,
      files: message.attachments ?? [],
      plan: message.plan === true,
    })
    requestAnimationFrame(() => input.current?.focus())
  }
  const saveEdit = async () => {
    if (
      !editing ||
      sendingRequest.current ||
      !connected ||
      attachments.busy ||
      task.archivedAt ||
      pendingQuestion ||
      (!editing.controller.text.trim() && !editing.files.length)
    )
      return
    if (editing.settings?.harness && !snapshot?.fullTurnSettingsSupported) {
      setError('Update the thread computer to use all settings for this turn.')
      return
    }
    if (policyIssue || planIssue) {
      setError(policyIssue || planIssue || '')
      return
    }
    sendingRequest.current = true
    setSending(true)
    setError('')
    try {
      const revision = editing.controller.revision
      await attachments.prepare(editing.files)
      if (!mounted.current || editing.controller.revision !== revision)
        throw new Error('The draft changed while preparing attachments. Review it and try again.')
      await request(
        '/api/tasks/queue',
        {
          id: task.id,
          action: 'edit',
          messageId: editing.message.id,
          text: editing.controller.text,
          expectedText: editing.message.text,
          ...(snapshot?.fullTurnSettingsSupported
            ? {
                attachmentIds: editing.files.map((file) => file.id),
                expectedAttachmentIds: editing.message.attachments?.map((file) => file.id) ?? [],
              }
            : {}),
          ...(snapshot?.queuedTurnSettingsSupported
            ? {
                turnSettings: editing.settings,
                expectedTurnSettings: editing.message.turnSettings ?? null,
              }
            : {}),
          ...(planSupported ? { plan: editing.plan, expectedPlan: !!editing.message.plan } : {}),
        },
        responses.ok,
      )
      setEditing(null)
    } catch (cause) {
      setError(String(cause))
    } finally {
      sendingRequest.current = false
      setSending(false)
    }
  }
  const send = async (
    mode: 'queue' | 'steer' | 'stage' | 'direct' = 'queue',
    background = false,
  ) => {
    if (editing) return saveEdit()
    const cancellation = pendingStop.current
    if ((cancellation || stopping || !connected) && mode === 'steer') mode = 'queue'
    const resumeStoppedChild = mode === 'queue' || mode === 'direct' ? childStop : undefined
    if (resumeStoppedChild !== undefined && snapshot?.stoppedChildResumeSupported !== true) {
      setError('Update the thread computer to resume a stopped child.')
      return
    }
    if (mode === 'stage' && (!connected || snapshot?.promptQueueStagingSupported !== true)) return
    if (mode === 'direct' && (!connected || snapshot?.directMessageSupported !== true)) return
    if (turnSettings && snapshot?.queuedTurnSettingsSupported !== true) {
      setError('Update the thread computer to choose a model for this turn.')
      return
    }
    if (turnSettings?.harness && !snapshot?.fullTurnSettingsSupported) {
      setError('Update the thread computer to use all settings for this turn.')
      return
    }
    if (turnSettings && mode === 'steer') {
      setError('Queue this message to use its model and reasoning settings.')
      return
    }
    if (plan && mode === 'steer') {
      setError('Queue this message to plan before the agent changes anything.')
      return
    }
    if (policyIssue || planIssue) {
      setError(policyIssue || planIssue || '')
      return
    }
    const text = trimComposerMessage(composerDraft.controller.text)
    const attachmentIds = attachments.submissionFiles.map((f) => f.id)
    if (
      (!text && !attachmentIds.length) ||
      sending ||
      !!awaitingQueuedSubmission ||
      hasFailedSubmissionAttachments ||
      attachments.failedUploads.length > 0 ||
      sendingRequest.current ||
      asideRequest.current === 'saving' ||
      (attachments.busy && !attachments.canSubmitWhileUploading) ||
      task.archivedAt ||
      pendingQuestion
    )
      return
    if (firstMessage && (!connected || !task.repositoryId || !agent)) return
    if (waitCondition && waitCondition.targets.length > 0 && snapshot?.threadBarriersSupported) {
      if (!connected) {
        setError('Reconnect to schedule a wait-for prompt.')
        return
      }
      if (!text) {
        setError('Write a prompt to send once the selected threads are ready.')
        return
      }
      sendingRequest.current = true
      setSending(true)
      setError('')
      try {
        await request(
          '/api/tasks/barriers/create',
          {
            mode: waitCondition.mode,
            targets: waitCondition.targets,
            action: temporary
              ? {
                  kind: 'new-thread' as const,
                  ...(task.repositoryId ? { repositoryId: task.repositoryId } : {}),
                  prompt: text,
                }
              : { kind: 'send' as const, taskId: task.id, prompt: text },
            ...(temporary ? {} : { createdByTaskId: task.id }),
          },
          threadWaitBarrierSingleResponseSchema,
        )
        composerDraft.update('')
        composerDraft.flush()
        setWaitCondition(null)
        window.dispatchEvent(new CustomEvent('dovo:barriers-changed'))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        sendingRequest.current = false
        setSending(false)
      }
      return
    }
    sendingRequest.current = true
    setError('')
    setSending(true)
    setSubmittedText(text)
    const soundPrefs = readAppPreferences()
    if (soundPrefs.skinAudio && (soundPrefs.skinAudioVolume ?? 0.5) > 0) {
      playSkinSoundLazy('send', {
        skin: soundPrefs.skin ?? 'none',
        customSkins: soundPrefs.customSkins ?? [],
        volume: soundPrefs.skinAudioVolume ?? 0.5,
      })
    }
    if (
      attempt.current?.mode !== mode ||
      attempt.current?.text !== text ||
      !sameTurnSettings(attempt.current?.turnSettings, turnSettings) ||
      !!attempt.current.plan !== plan ||
      JSON.stringify(attempt.current.attachmentIds) !== JSON.stringify(attachmentIds)
    )
      attempt.current = {
        id: randomUUID(),
        text,
        attachmentIds,
        mode,
        draftRevision: composerDraft.controller.revision,
        // Only guard text already observed in this thread. Newly typed text may
        // still be in the local draft queue when the user presses Send.
        ...(connection &&
        snapshot?.draftSyncSendSupported &&
        !temporary &&
        text &&
        task.draft === composerDraft.controller.text
          ? { draftSyncVersion: draftSyncState(task).version }
          : {}),
        ...(connection && snapshot?.messageDraftIdentitySupported
          ? { draftIdentity: taskDraftIdentity(text, attachmentIds, draftTurnSettings, draftPlan) }
          : {}),
        turnSettings: turnSettings ?? undefined,
        ...(plan ? { plan: true } : {}),
        runId: mode === 'steer' ? effectiveRunId : undefined,
        resumeStoppedChild,
        preserveQueuePause:
          !cancellation &&
          !stopping &&
          (() => {
            const requestedAction = composerModeToThreadAction(mode, actionPolicy.bucket)
            const encoded = encodeThreadActionRequest(
              requestedAction,
              actionPolicy.bucket,
              actionCapabilities,
              {
                stoppedChildResume: resumeStoppedChild !== undefined,
                explicitStage: mode === 'stage',
                retryPreserveQueuePause: retryAutomaticAddition && mode === 'queue',
              },
            )
            return encoded.endpoint === '/api/tasks/message' && encoded.preserveQueuePause === true
          })(),
        startupConfiguration:
          startup && firstMessage ? { ...task, draftTurnSettings, draftPlan } : undefined,
      }
    // Project/model selection can resolve before a failed send. A retry still starts
    // the next composer with the choices made before that resolution.
    const backgroundTask =
      background && firstMessage && onStartBackground
        ? (attempt.current.startupConfiguration ?? { ...task, draftTurnSettings, draftPlan })
        : undefined
    attempt.current.draftRevision = composerDraft.controller.revision
    const submittedRevision = attempt.current.draftRevision
    if (mode === 'stage' || (mode === 'queue' && effectiveRunning)) {
      setComposingDuringSend({ text, revision: attempt.current.draftRevision })
      setAwaitingQueuedSubmission(attempt.current.id)
      pendingDraftProtections.current.set(attempt.current.id, attempt.current)
    }
    const pending: PendingMessage = {
      taskId: task.id,
      state: 'sending',
      destination: pendingMessageDestination(task, mode),
      message: {
        id: attempt.current.id,
        role: 'user',
        text,
        createdAt: new Date().toISOString(),
        attachments: attachments.submissionFiles,
        turnSettings: attempt.current.turnSettings,
        ...(attempt.current.plan ? { plan: true } : {}),
      },
    }
    pendingSubmission.current = pending.message.id
    onPending(pending)
    try {
      await attachments.waitForUploads()
      if (!mounted.current || composerDraft.controller.revision !== submittedRevision)
        throw new Error('The draft changed while preparing attachments. Review it and try again.')
      composerDraft.flush()
      attempt.current.draftCheckpoint = composerDraft.checkpoint()
      await flush(task.id)
      if (firstMessage && mode === 'queue' && !background)
        setComposingDuringSend({ text, revision: submittedRevision })
      if (firstMessage && !task.bot && task.autoProject && !snapshot?.messageSetupSupported) {
        const selected = await request(
          '/api/tasks/projects/select',
          {
            id: task.id,
            requestId: attempt.current.id,
            text: text || 'Work with the attached files',
          },
          taskSchema,
        )
        setWorkspace((w) =>
          updateTask(w, task.id, (current) => ({
            ...current,
            ...selected,
            // Keep newer draft fields: from later typing here, or from a remounted composer
            // after the thread was left while this selection was pending.
            ...(composerDraft.controller.revision !== submittedRevision || !mounted.current
              ? {
                  draft: current.draft,
                  draftTurnSettings: current.draftTurnSettings,
                  draftPlan: current.draftPlan,
                  draftAttachments: current.draftAttachments,
                }
              : {}),
          })),
        )
      }
      if (firstMessage && !task.bot) {
        const summary =
          text ||
          `Work with the attached files: ${attachments.files.map((file) => file.name).join(', ')}`
        const title =
          attempt.current.title ?? (summary.split('\n')[0]?.trim().slice(0, 80) || 'New thread')
        attempt.current.title = title
        if (!snapshot?.messageSetupSupported) {
          setWorkspace((w) => updateTask(w, task.id, (t) => ({ ...t, title })))
          await flush()
        }
      }
      let acknowledged = false
      if (connection) {
        await cancellation?.catch(() => undefined)
        const pendingCaptainStart =
          firstMessage &&
          !task.bot &&
          !isCaptain(task) &&
          captainDraft.enabled &&
          snapshot?.captainsSupported === true
            ? {
                enabled: true as const,
                ...(captainDraft.rules.trim() ? { rules: captainDraft.rules.trim() } : {}),
                ...(captainDraft.wake !== 'manual' ? { wake: captainDraft.wake } : {}),
              }
            : undefined
        if (pendingCaptainStart && !temporary) {
          await request(
            '/api/tasks/captain',
            {
              taskId: task.id,
              enabled: true,
              ...(pendingCaptainStart.rules ? { rules: pendingCaptainStart.rules } : {}),
              ...(pendingCaptainStart.wake ? { wake: pendingCaptainStart.wake } : {}),
            },
            captainResultSchema,
          )
        }
        const requestedAction = composerModeToThreadAction(mode, actionPolicy.bucket)
        const encodedRequest = encodeThreadActionRequest(
          requestedAction,
          actionPolicy.bucket,
          actionCapabilities,
          {
            stoppedChildResume: attempt.current.resumeStoppedChild !== undefined,
            explicitStage: mode === 'stage',
            retryPreserveQueuePause: retryAutomaticAddition && mode === 'queue',
          },
        )
        const sharedPayload = {
          id: task.id,
          messageId: attempt.current.id,
          ...(snapshot?.draftSyncSendSupported && attempt.current.draftSyncVersion
            ? { draftSyncVersion: attempt.current.draftSyncVersion }
            : {}),
          ...(attempt.current.draftIdentity
            ? { draftIdentity: attempt.current.draftIdentity }
            : {}),
          ...(firstMessage && !task.bot && snapshot?.messageSetupSupported
            ? {
                initialTitle: { before: task.title, after: attempt.current.title },
                ...(task.autoProject ? { selectProject: true } : {}),
              }
            : {}),
          ...(pendingCaptainStart && temporary ? { captain: pendingCaptainStart } : {}),
          turnSettings: attempt.current.turnSettings,
          ...(attempt.current.plan ? { plan: true } : {}),
          text,
          attachmentIds,
          ...(attempt.current.resumeStoppedChild !== undefined
            ? { resumeStoppedChild: attempt.current.resumeStoppedChild }
            : {}),
        }
        const messageFlags =
          encodedRequest.endpoint === '/api/tasks/message'
            ? {
                ...(encodedRequest.queueOnly ? { queueOnly: true } : {}),
                ...(encodedRequest.sendNow ? { sendNow: true } : {}),
                ...(attempt.current.preserveQueuePause || encodedRequest.preserveQueuePause
                  ? { preserveQueuePause: true }
                  : {}),
              }
            : {}
        const result = await (
          encodedRequest.endpoint === '/api/tasks/steer'
            ? request(
                '/api/tasks/steer',
                { ...sharedPayload, runId: attempt.current.runId },
                threadStartResultSchema,
              )
            : request(
                '/api/tasks/message',
                { ...sharedPayload, ...messageFlags },
                threadStartResultSchema,
              )
        ).catch((cause: unknown) => {
          const fallback = resolveComposerSendRaceFallback(
            requestedAction,
            cause,
            actionCapabilities,
          )
          if (!fallback || fallback.endpoint !== '/api/tasks/message') throw cause
          return request(
            '/api/tasks/message',
            {
              ...sharedPayload,
              ...(fallback.queueOnly ? { queueOnly: true } : {}),
              ...(fallback.preserveQueuePause ? { preserveQueuePause: true } : {}),
            },
            threadStartResultSchema,
          )
        })
        if (result.pending) {
          onPending({ ...pending, state: 'saved' })
          setAwaitingQueuedSubmission(null)
        } else if (result.revision !== undefined && result.runtimeInstanceId) {
          onPending({
            ...pending,
            acceptedAtRevision: result.revision,
            runtimeInstanceId: result.runtimeInstanceId,
          })
        }
        acknowledged = !result.pending
        if (mode === 'stage' && !result.pending) {
          setStagingGap((current) => ({
            ids: [...(current?.ids ?? []), pending.message.id],
            status: current?.status ?? task.status,
            runId: current?.runId ?? effectiveRunId,
          }))
          if (!attachmentIds.length) setAwaitingQueuedSubmission(null)
        } else if (mode === 'queue' && !result.pending) {
          setStagingGap(null)
          if (!attachmentIds.length) setAwaitingQueuedSubmission(null)
        }
        if (firstMessage && !task.bot && !snapshot?.messageSetupSupported)
          void request(
            '/api/tasks/title',
            {
              taskId: task.id,
              expectedTitle: attempt.current.title,
              text: text || 'Work with the attached files',
            },
            generatedTitleSchema,
          ).catch(() => {
            // Optional enrichment: the accepted message keeps its provisional title on failure.
          })
      } else
        setWorkspace((w) =>
          updateTask(w, task.id, (t) => ({
            ...t,
            messages: [...t.messages, pending.message],
            ...(pending.message.plan ? { draftPlan: false } : {}),
            snoozedUntil: null,
            ...(t.archived ? { archived: false, autoSettled: undefined } : {}),
          })),
        )
      const unchanged = composerDraft.controller.revision === attempt.current.draftRevision
      if (!attempt.current.accepted) {
        composerDraft.accept(
          text,
          attempt.current.draftRevision,
          attempt.current.draftIdentity,
          acknowledged ? attempt.current.draftCheckpoint : undefined,
        )
        attempt.current.accepted = true
      }
      if (unchanged && attempt.current.draftIdentity === undefined) {
        if (attempt.current.plan) setDraftPlan(false)
        setTurnSettings(null)
      }
      if (firstMessage) clearCaptainDraft(task.id)
      attempt.current = null
      if (acknowledged && backgroundTask) onStartBackground?.(backgroundTask)
    } catch (e) {
      if (attempt.current?.accepted) {
        attempt.current = null
      } else {
        if (
          (attempt.current?.resumeStoppedChild !== undefined ||
            attempt.current?.draftSyncVersion) &&
          e instanceof RuntimeRequestError &&
          e.mutationRejected
        )
          attempt.current = null
        pendingDraftProtections.current.delete(pending.message.id)
        setAwaitingQueuedSubmission(null)
        onPending({ ...pending, state: 'failed' })
        if (composerDraft.controller.revision !== submittedRevision && attachmentIds.length) {
          setFailedSubmissionAttachments(attachmentIds)
          setError(
            `${String(e)} Remove the failed prompt's attachments before sending the new draft.`,
          )
        } else setError(String(e))
      }
    } finally {
      sendingRequest.current = false
      setSending(false)
      setComposingDuringSend(null)
    }
  }
  const sendInBackground = useCommittedCallback(() => void send('queue', true))
  const sendAlternative = useCommittedCallback(() => void send(other))
  const retryFailedPending = useCommittedCallback(() => void send(retryMode))
  useEffect(() => {
    const onRetryPending = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string; messageId?: string }>).detail
      if (detail?.taskId !== task.id) return
      retryFailedPending()
    }
    window.addEventListener('dovo:retry-pending-message', onRetryPending)
    return () => window.removeEventListener('dovo:retry-pending-message', onRetryPending)
  }, [task.id, retryFailedPending])
  const startFork = async () => {
    if (plan) {
      setError('Turn off plan mode before forking. Fork uses this thread’s configuration.')
      return
    }
    if (turnSettings) {
      setError(
        'Clear the next-message settings before forking. Fork uses this thread’s configuration.',
      )
      return
    }
    if (policyIssue) {
      setError(policyIssue)
      return
    }
    const text = trimComposerMessage(composerDraft.controller.text)
    const draftRevision = composerDraft.controller.revision
    const attachmentIds = attachments.files.map((file) => file.id)
    if (
      !connected ||
      sendingRequest.current ||
      asideRequest.current === 'saving' ||
      sending ||
      stopping ||
      attachments.busy ||
      (!text && !attachmentIds.length)
    )
      return
    const navigationCurrent = host.taskNavigationGuard?.()
    sendingRequest.current = true
    setSending(true)
    setSubmittedText(text)
    setError('')
    if (
      forkAttempt.current?.text !== text ||
      JSON.stringify(forkAttempt.current.attachmentIds) !== JSON.stringify(attachmentIds)
    )
      forkAttempt.current = { id: randomUUID(), text, attachmentIds }
    try {
      composerDraft.flush()
      await flush()
      const fork = await request(
        '/api/tasks/start-fork',
        { id: task.id, forkId: forkAttempt.current.id, text, attachmentIds },
        taskForkResultSchema,
      )
      setWorkspace((workspace) =>
        updateTask(workspace, task.id, (current) => ({
          ...current,
          draftAttachments: current.draftAttachments?.filter(
            (file) => !attachmentIds.includes(file.id),
          ),
        })),
      )
      composerDraft.accept(text, draftRevision)
      forkAttempt.current = null
      if (!navigationCurrent || navigationCurrent())
        host.navigate({ viewId: 'tasks', entityId: fork.id })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      sendingRequest.current = false
      setSending(false)
    }
  }
  const [addOpen, setAddOpen] = useState(false)
  const [waitDialogOpen, setWaitDialogOpen] = useState(false)
  const [waitCondition, setWaitCondition] = useState<AttachedWaitCondition | null>(null)
  const waitDialogTasks = useWorkspaceSelector(
    (value) => (waitDialogOpen ? value.workspace.tasks : undefined),
    Object.is,
  )
  const waitCandidates = useMemo(
    () =>
      (waitDialogTasks ?? [])
        .filter((t) => !t.archived && !t.archivedAt && !t.replica && t.id !== task.id)
        .map((t) => ({
          taskId: t.id,
          runtimeId: connection?.runtimeId,
          title: t.title || t.id,
          status: t.status,
          project: workspace.repositories.find((r) => r.id === t.repositoryId)?.name,
        })),
    [waitDialogTasks, workspace.repositories, task.id, connection?.runtimeId],
  )
  const addMenuButton = useRef<HTMLButtonElement>(null)
  const projectSettings = useThreadInfoContext()
  const [infoOpen, setInfoOpen] = useState(false)
  const [infoContainer, setInfoContainer] = useState<HTMLDivElement | null>(null)
  const [handoffNoticeContainer, setHandoffNoticeContainer] = useState<HTMLDivElement | null>(null)
  const composerInUse = useComposerInUse(composerRoot, input)
  const startingThread = task.messages.length === 0 && task.status === 'draft'
  const showAgentControls =
    startingThread ||
    composerInUse.inUse ||
    hasInput ||
    !!editing ||
    attachments.files.length > 0 ||
    attachments.uploading.length > 0 ||
    attachments.failedUploads.length > 0 ||
    serverUploads.uploads.length > 0 ||
    dictating ||
    !!policyIssue ||
    !!planIssue ||
    !!turnSettings ||
    !!task.pendingHarness
  const usesTurnSettings = !!(
    !task.bot &&
    snapshot?.queuedTurnSettingsSupported &&
    agent &&
    (!!editing || task.status === 'running' || !!task.queue?.length || !!turnSettings)
  )
  const showStartupR4 = startup && !task.bot && !pendingQuestion
  const startupTargetLocked = sending || !!task.archived || machineMoving || serverUploads.busy
  const renderControls = ({ model, access }: ComposerControlSlots) => (
    <>
      <div className="studio-composer-bar-group">{model}</div>
      {showStartupR4 && (
        <ComposerWorkspace
          task={task}
          layout="runtime"
          disabled={startupTargetLocked}
          serverUploadLocked={serverUploads.busy}
          onMachineMoving={setMachineMoving}
          onSelectRemote={onSelectRemote}
        />
      )}
      {access && (
        <div className={cn('studio-composer-bar-group', !showStartupR4 && 'ml-auto')}>{access}</div>
      )}
    </>
  )
  const accessSlot = null
  const attachmentControl = !pendingQuestion && (
    <AttachmentPicker
      prominent
      disabled={
        (!!editing && !snapshot?.fullTurnSettingsSupported) ||
        !connected ||
        sending ||
        !!awaitingQueuedSubmission ||
        !!task.archivedAt ||
        attachments.busy
      }
      upload={attachments.upload}
    />
  )
  const showCaptainStartupChip =
    !task.bot &&
    task.messages.length === 0 &&
    !task.archivedAt &&
    !task.replica &&
    snapshot?.captainsSupported === true
  const captainStartupControl = showCaptainStartupChip && (
    <div className="inline-flex items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        aria-pressed={captainEnabled}
        data-composer-captain-toggle=""
        title={
          captainEnabled
            ? uiText('Captain mode enabled: coordinates crew and watched threads')
            : uiText('Start this thread as a Captain to coordinate subagents and watched threads')
        }
        className={cn(
          'h-8 gap-1.5 rounded-full px-2.5 text-micro',
          captainEnabled && 'bg-primary/15 text-primary hover:bg-primary/20',
        )}
        disabled={sending || !!task.archivedAt}
        onClick={() => {
          if (isCaptain(task)) {
            void request(
              '/api/tasks/captain',
              {
                taskId: task.id,
                enabled: false,
                expectedRevision: task.captain?.revision,
              },
              captainResultSchema,
            )
            clearCaptainDraft(task.id)
            return
          }
          setCaptainDraft(task.id, { enabled: !captainDraft.enabled })
        }}
      >
        <Compass className="size-3.5" aria-hidden="true" />
        {uiText('Captain')}
      </Button>
      {captainEnabled && (
        <Popover.Root open={captainRulesOpen} onOpenChange={setCaptainRulesOpen}>
          <Popover.Trigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-composer-captain-rules=""
              className="h-7 rounded-full px-2 text-micro text-muted-foreground hover:text-foreground"
              disabled={sending}
            >
              {captainRulesText.trim() ? uiText('Rules set') : uiText('Crew rules')}
            </Button>
          </Popover.Trigger>
          <Popover.Content
            side="top"
            align="start"
            sideOffset={8}
            className="studio-menu-surface z-50 w-80 max-h-[min(75dvh,var(--available-height))] space-y-2.5 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">{uiText('Crew rules')}</span>
              <span className="text-micro tabular-nums text-muted-foreground">
                {captainRulesText.length}/{CAPTAIN_MAX_RULES_CHARS}
              </span>
            </div>
            <Textarea
              aria-label={uiText('Crew rules')}
              rows={3}
              maxLength={CAPTAIN_MAX_RULES_CHARS}
              placeholder={uiText(
                'Rules for this Captain and its spawned crew (for example: verify with tests, keep diffs small).',
              )}
              value={captainRulesText}
              onChange={(event) => {
                const value = event.target.value
                if (!isCaptain(task)) setCaptainDraft(task.id, { enabled: true, rules: value })
              }}
              disabled={isCaptain(task)}
              className="text-xs"
            />
            {!isCaptain(task) && (
              <label className="flex items-center justify-between gap-2 text-micro text-muted-foreground">
                <span>{uiText('Wake automatically when watched threads finish')}</span>
                <Checkbox
                  aria-label={uiText('Wake automatically when watched threads finish')}
                  checked={captainWakeMode === 'on-finish'}
                  onCheckedChange={(checked) =>
                    setCaptainDraft(task.id, {
                      enabled: true,
                      wake: checked === true ? 'on-finish' : 'manual',
                    })
                  }
                />
              </label>
            )}
          </Popover.Content>
        </Popover.Root>
      )}
    </div>
  )
  const planControl = !task.bot && planSupported && (
    <Button
      type="button"
      variant="ghost"
      aria-pressed={plan}
      title={
        !plan && planModeIssue(agent)
          ? planModeIssue(agent)
          : 'Plan the next message read-only before the agent changes anything'
      }
      className={cn(
        'composer-plan-toggle',
        preferences.showPlanButton
          ? 'h-8 gap-1.5 rounded-full px-2.5 text-micro'
          : 'h-10 w-full justify-start gap-2 rounded-md px-3 text-sm font-normal',
        plan && 'bg-primary/15 text-primary hover:bg-primary/20',
      )}
      disabled={sending || !!task.archivedAt || (!plan && !!planModeIssue(agent))}
      onClick={() => {
        changePlan(!plan)
        if (!preferences.showPlanButton) {
          setAddOpen(false)
          input.current?.focus()
        }
      }}
    >
      <ListChecks className="size-3.5" />
      Plan
    </Button>
  )
  const hasForkAction =
    !task.bot &&
    !!task.repositoryId &&
    !workspace.repositories.find((repo) => repo.id === task.repositoryId)?.kind
  const hasSecondarySendAction =
    hasBackgroundAction ||
    (actionPolicy.bucket === 'running' && !stopping) ||
    (actionPolicy.bucket === 'idle_paused_queue' && actionPolicy.allowedActions.length > 1) ||
    hasForkAction
  const showSendOptions = preferences.showSendOptions && !editing && hasSecondarySendAction
  const extraActions = !pendingQuestion && (
    <>
      {!preferences.showPlanButton && planControl}
      <ComposerModeToggle
        input={input}
        disabled={!!task.archivedAt}
        menu
        onToggle={() => {
          setAddOpen(false)
          input.current?.focus()
        }}
      />
      <DraftStash
        key={JSON.stringify(['draft-stash', stashRuntimeId, task.id])}
        scope={stashRuntimeId ? draftStashScope(stashRuntimeId, task.id) : undefined}
        getText={() => composerDraft.controller.text}
        onChange={(value) => {
          setDraft(value)
          composerDraft.flush()
        }}
        focus={() => input.current?.focus()}
        hasAttachments={!!attachments.files.length || attachments.busy}
        disabled={!!editing || sending || !!task.archivedAt || !!task.archived || !!task.example}
        showLabel
      />
      <ThreadContextPicker
        key={JSON.stringify(['thread-context', stashRuntimeId, task.id])}
        taskId={task.id}
        attachmentBusy={attachments.busy}
        disabled={!!editing || sending || !!task.archivedAt || !!task.archived || !!task.example}
        upload={attachments.uploadContext}
        showLabel
      />
    </>
  )
  const nextPrompt = useNextPrompt({
    task,
    enabled:
      connected &&
      snapshot?.promptSuggestionsEnabled === true &&
      !composerDraft.hasText &&
      !attachments.submissionFiles.length &&
      !attachments.busy &&
      !pendingQuestion &&
      !editing &&
      !sending,
    scope: JSON.stringify([activeRuntimeId, connection?.address, connection?.token]),
    request,
  })
  const submitDisabled =
    (!!editing && !task.queue?.some((message) => message.id === editing.message.id)) ||
    !!policyIssue ||
    !!planIssue ||
    (!composerDraft.hasText &&
      !(editing ? editing.files.length : attachments.submissionFiles.length)) ||
    sending ||
    !!awaitingQueuedSubmission ||
    hasFailedSubmissionAttachments ||
    attachments.failedUploads.length > 0 ||
    (attachments.busy && !attachments.canSubmitWhileUploading) ||
    serverUploads.busy ||
    !!task.archivedAt ||
    (!!connection && !connected) ||
    (firstMessage && (!connected || !task.repositoryId || !agent))
  const settingsContainer = projectSettings?.container ?? infoContainer
  const workspaceSettings = task.bot
    ? accessSlot
    : (workspaceControls?.(accessSlot) ?? (
        <ComposerWorkspace
          task={task}
          showBranch={canChangeTaskCheckout(task)}
          disabled={sending || !!task.archived || serverUploads.busy}
          serverUploadLocked={serverUploads.busy}
          onMachineMoving={setMachineMoving}
          onSelectRemote={onSelectRemote}
        >
          {accessSlot}
        </ComposerWorkspace>
      ))
  const settings = (
    <section
      aria-label="Environment and access"
      className="task-info-settings border-b border-border/60 p-4"
      inert={machineMoving || undefined}
    >
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">Environment and access</h3>
      {workspaceSettings}
    </section>
  )
  const modelAndAccessControls = pendingQuestion ? null : usesTurnSettings && agent ? (
    <TurnModelControls
      allowHandoff={!editing}
      task={task}
      agent={agent}
      value={turnSettings}
      onChange={changeTurnSettings}
      disabled={sending || !!task.archivedAt}
      directAccess
      renderControls={renderControls}
      noticeContainer={handoffNoticeContainer}
    />
  ) : (
    <ComposerHarnessControls
      task={task}
      disabled={!!editing || sending || !!task.archivedAt}
      directAccess
      renderControls={renderControls}
      noticeContainer={handoffNoticeContainer}
    />
  )
  const composerShell = (
    <div className="task-composer shrink-0">
      {meter && meter.level !== 'ok' && !pendingQuestion && (
        <div className="mx-auto mb-1 flex max-w-[var(--chat-max)] justify-end">
          <Button
            type="button"
            variant="ghost"
            className="h-7 gap-1.5 rounded-full border border-border/60 px-2.5 text-micro font-normal text-muted-foreground"
            title={meter.label}
            disabled={compactDisabled}
            onClick={compact}
          >
            {compactBusy ? (
              <LoaderCircle className="size-3 animate-spin" />
            ) : (
              <Minimize2 className="size-3" />
            )}
            {compactBusy ? 'Compacting…' : 'Compact context'}
          </Button>
        </div>
      )}
      {attachments.editor}
      <QueueEditContext.Provider
        value={useMemo(
          () => ({ editingId: editing?.message.id, begin: beginEdit }),
          [editing?.message.id, beginEdit],
        )}
      >
        {queuedMessages}
      </QueueEditContext.Provider>
      <div
        ref={composerRoot}
        onFocusCapture={(event) => composerInUse.onFocus(event.target)}
        onBlurCapture={(event) => composerInUse.onBlur(event.relatedTarget)}
      >
        {editing && (
          <div
            className="mx-auto flex w-full max-w-[var(--chat-max)] items-center gap-2 px-3 py-2 text-xs"
            aria-label="Editing queued message"
          >
            <span className="flex-1">
              {task.queue?.some((message) => message.id === editing.message.id)
                ? 'Edit queued message'
                : 'This message already started or was removed. Your edit is kept in the composer.'}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={sending || attachments.busy}
              onClick={() => {
                setEditing(null)
                setError('')
              }}
            >
              Cancel edit
            </Button>
          </div>
        )}
        <div
          ref={setHandoffNoticeContainer}
          data-composer-handoff-notice=""
          className="mx-auto mb-1.5 flex w-full max-w-[var(--chat-max)] flex-col gap-1.5 empty:hidden"
        >
          <ComposerWaitForChip
            condition={waitCondition}
            onEdit={() => setWaitDialogOpen(true)}
            onClear={() => setWaitCondition(null)}
          />
          {needsOwnTurn && (
            <p
              role="status"
              data-composer-delivery-order=""
              className="px-3 text-xs text-muted-foreground"
            >
              {orderOf(primaryAction)}
            </p>
          )}
        </div>
        {showStartupR4 && (
          <div
            data-composer-above=""
            className="studio-composer-above mx-auto w-full max-w-[var(--chat-max)]"
            inert={machineMoving || undefined}
          >
            <ComposerWorkspace
              task={task}
              layout="picker"
              disabled={startupTargetLocked}
              serverUploadLocked={serverUploads.busy}
              onMachineMoving={setMachineMoving}
              onSelectRemote={onSelectRemote}
            />
          </div>
        )}
        <ComposerSurface
          aria-busy={submitBusy}
          collapsed={collapsed}
          compact={
            preferences.minimalComposer &&
            (task.status === 'running'
              ? !preferences.showMarkdownSourceToggle
              : !composerInUse.editorFocused) &&
            !composerDraft.hasText &&
            !pendingQuestion
          }
          leadingActions={
            !pendingQuestion && (
              <>
                <div className="composer-add-actions">
                  {attachmentControl}
                  <input
                    ref={serverUploadInput}
                    type="file"
                    multiple
                    hidden
                    aria-label="Choose files to upload to server"
                    disabled={
                      !connected ||
                      sending ||
                      !!awaitingQueuedSubmission ||
                      !!task.archivedAt ||
                      !snapshot?.serverFileUploadsSupported
                    }
                    onChange={(event) => {
                      const selected = Array.from(event.target.files ?? [])
                      event.target.value = ''
                      void serverUploads.upload(selected)
                    }}
                  />
                  <QueueTemplates
                    key={`${task.repositoryId}:${task.id}`}
                    task={task}
                    finalFocus={() => addMenuButton.current}
                  >
                    {(action) =>
                      (!task.bot ||
                        action ||
                        snapshot?.threadBarriersSupported ||
                        snapshot?.serverFileUploadsSupported) && (
                        <Popover.Root open={addOpen} onOpenChange={setAddOpen}>
                          <Popover.Trigger asChild>
                            <IconButton
                              type="button"
                              ref={addMenuButton}
                              label={uiText('More composer actions')}
                              aria-pressed={!preferences.showPlanButton && plan}
                              className={cn(
                                'composer-add-menu',
                                !preferences.showPlanButton && plan && 'text-primary bg-primary/15',
                              )}
                              disabled={sending || !!task.archivedAt}
                            >
                              <ChevronDown className="size-4" />
                            </IconButton>
                          </Popover.Trigger>
                          <Popover.Content
                            keepMounted
                            side="top"
                            align="start"
                            sideOffset={12}
                            finalFocus={action?.open ? 'none' : 'trigger'}
                            className="studio-menu-surface z-50 max-h-[var(--available-height)] w-72 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2"
                          >
                            {!task.bot && extraActions}
                            {!task.archivedAt && (
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-auto min-h-10 w-full flex-col items-start justify-center gap-0.5 rounded-md px-3 py-2 text-left text-sm font-normal"
                                disabled={
                                  !connected ||
                                  sending ||
                                  !!awaitingQueuedSubmission ||
                                  !snapshot?.serverFileUploadsSupported
                                }
                                title={
                                  snapshot?.serverFileUploadsSupported
                                    ? 'Upload files to the server and insert their local @file: path'
                                    : 'Update this computer’s runtime to upload files to the server'
                                }
                                onClick={() => {
                                  setAddOpen(false)
                                  serverUploadInput.current?.click()
                                }}
                              >
                                <span className="inline-flex items-center gap-2">
                                  <Upload className="size-3.5 shrink-0" />
                                  {uiText('Upload file to server')}
                                </span>
                                <span className="pl-5 text-micro text-muted-foreground">
                                  {snapshot?.serverFileUploadsSupported
                                    ? uiText('Up to 1 GB · inserts local path')
                                    : uiText('Update this computer’s runtime to enable')}
                                </span>
                              </Button>
                            )}
                            {!task.archivedAt && (
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-auto min-h-10 w-full flex-col items-start justify-center gap-0.5 rounded-md px-3 py-2 text-left text-sm font-normal"
                                disabled={sending || !snapshot?.threadBarriersSupported}
                                title={
                                  snapshot?.threadBarriersSupported
                                    ? undefined
                                    : 'Update this computer’s runtime to wait for threads'
                                }
                                onClick={() => {
                                  setAddOpen(false)
                                  setWaitDialogOpen(true)
                                }}
                              >
                                <span className="inline-flex items-center gap-2">
                                  <Clock className="size-3.5 shrink-0" />
                                  {waitCondition ? 'Edit wait for threads…' : 'Wait for threads…'}
                                </span>
                                {!snapshot?.threadBarriersSupported && (
                                  <span className="pl-5 text-micro text-muted-foreground">
                                    Update this computer’s runtime to enable
                                  </span>
                                )}
                              </Button>
                            )}
                            {action && (
                              <Button
                                type="button"
                                variant="ghost"
                                className="h-10 w-full justify-start gap-2 rounded-md px-3 text-sm font-normal"
                                disabled={action.disabled}
                                onClick={() => {
                                  setAddOpen(false)
                                  action.show()
                                }}
                              >
                                <ListPlus className="size-3.5" />
                                {uiText('Queue templates')}
                              </Button>
                            )}
                          </Popover.Content>
                        </Popover.Root>
                      )
                    }
                  </QueueTemplates>
                </div>
                {preferences.showMarkdownSourceToggle && (
                  <ComposerModeToggle input={input} disabled={!!task.archivedAt} />
                )}
                {preferences.showPlanButton && planControl}
                {captainStartupControl}
                {!task.bot && !startup && !projectSettings && (
                  <Popover.Root open={infoOpen} onOpenChange={setInfoOpen}>
                    <Popover.Trigger asChild>
                      <IconButton label="Thread info" className="size-8" type="button">
                        <Info className="size-4" />
                      </IconButton>
                    </Popover.Trigger>
                    <Popover.Content
                      keepMounted
                      side="top"
                      align="start"
                      sideOffset={8}
                      aria-label="Thread info"
                      className="studio-menu-surface z-40 max-h-[var(--available-height)] w-72 max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)]"
                    >
                      <div ref={setInfoContainer} />
                    </Popover.Content>
                  </Popover.Root>
                )}
              </>
            )
          }
          controls={
            pendingQuestion ? (
              <span className="text-xs text-muted-foreground">
                Answer the question above to continue.
              </span>
            ) : null
          }
          actions={
            <>
              <ContextMeter task={task} />
              <ComposerDictation
                taskId={task.id}
                controller={composerDraft.controller}
                input={input}
                disabled={submitBusy || machineMoving || asideCreating || !!task.archivedAt}
                hideTrigger={!!pendingQuestion}
                onActive={setDictating}
                onAttachRawAudio={(file) => void attachments.upload([file])}
                feedbackTarget={dictationFeedback}
              />
              {!pendingQuestion &&
                (editing || task.status !== 'running' || hasInput) &&
                (() => {
                  const submitModeLabel = editing
                    ? 'Save'
                    : childStop !== undefined && snapshot?.stoppedChildResumeSupported
                      ? 'Resume'
                      : backgroundPreview
                        ? 'Background'
                        : stageFirst
                          ? 'Queue'
                          : steerFirst
                            ? effectiveQueue.length
                              ? `Steer ahead of ${effectiveQueue.length}`
                              : 'Steer'
                            : effectiveRunning
                              ? effectiveQueue.length
                                ? `Queue after ${effectiveQueue.length}`
                                : 'Queue'
                              : !connected
                                ? 'Save offline'
                                : null
                  return (
                    <div
                      className="composer-send-group flex shrink-0 items-center gap-1"
                      role="group"
                      aria-label="Send message"
                    >
                      {submitModeLabel && (
                        <span
                          data-composer-submit-mode=""
                          aria-hidden="true"
                          className="select-none rounded-full bg-control-bg/80 px-2 py-0.5 text-micro font-medium text-muted-foreground"
                        >
                          {submitModeLabel}
                        </span>
                      )}
                      <ComposerSubmit
                        busy={sending}
                        title={
                          editing
                            ? 'Save changes (Enter)'
                            : childStop !== undefined && snapshot?.stoppedChildResumeSupported
                              ? 'Resume child with message (Enter)'
                              : backgroundPreview
                                ? 'Start in background (Alt+Enter)'
                                : stageFirst
                                  ? 'Add to queue (Enter)'
                                  : steerFirst
                                    ? `${steerLabel} (${submitShortcut})`
                                    : effectiveRunning
                                      ? `Queue follow-up (${submitShortcut})${effectiveQueue.length ? `. ${orderOf('queue')}` : ''}`
                                      : directFirst
                                        ? 'Send now (Enter)'
                                        : 'Send message (Enter)'
                        }
                        aria-label={
                          editing
                            ? uiText('Save changes')
                            : childStop !== undefined && snapshot?.stoppedChildResumeSupported
                              ? 'Resume child with message'
                              : backgroundPreview
                                ? 'Start in background'
                                : stageFirst
                                  ? 'Add to queue'
                                  : steerFirst
                                    ? steerLabel
                                    : effectiveRunning
                                      ? 'Queue follow-up'
                                      : connected
                                        ? 'Send to agent'
                                        : 'Save message to thread'
                        }
                        disabled={submitDisabled}
                      >
                        {sending ? (
                          <LoaderCircle className="size-4 animate-spin" />
                        ) : steerFirst ? (
                          <CornerUpRight className="size-4" />
                        ) : effectiveRunning || stageFirst ? (
                          <ListPlus className="size-4" />
                        ) : (
                          <ArrowUp className={cn('size-4', backgroundPreview && 'rotate-45')} />
                        )}
                      </ComposerSubmit>
                      {showSendOptions && (
                        <DropdownMenu.Root>
                          <DropdownMenu.Trigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              aria-label="More message actions"
                              title="Other ways to send this message"
                              className="composer-send-options h-8 w-5 rounded-full p-0 text-muted-foreground hover:bg-accent hover:text-foreground"
                              disabled={
                                !connected ||
                                sending ||
                                !!awaitingQueuedSubmission ||
                                stopping ||
                                attachments.busy ||
                                !!task.archivedAt
                              }
                            >
                              <ChevronDown className="size-3" />
                            </Button>
                          </DropdownMenu.Trigger>
                          <DropdownMenu.Content
                            side="top"
                            align="end"
                            sideOffset={6}
                            className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
                          >
                            {hasBackgroundAction && (
                              <DropdownMenu.Item
                                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-xs outline-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                                disabled={
                                  !!policyIssue ||
                                  !!planIssue ||
                                  !hasInput ||
                                  !connected ||
                                  !task.repositoryId ||
                                  !agent ||
                                  hasFailedSubmissionAttachments
                                }
                                onSelect={() => void send('queue', true)}
                              >
                                <ArrowUp className="size-4 rotate-45" />
                                Start in background
                                <span className="ml-auto text-micro text-muted-foreground">
                                  Alt+Enter
                                </span>
                              </DropdownMenu.Item>
                            )}
                            {actionPolicy.bucket === 'running' && !stopping && (
                              <DropdownMenu.Item
                                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-xs outline-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                                disabled={
                                  !!policyIssue ||
                                  !!planIssue ||
                                  !!task.archived ||
                                  (other === 'steer' && !actionPolicy.canSteer)
                                }
                                onSelect={() => void send(other)}
                              >
                                {other === 'steer' ? (
                                  <CornerUpRight className="size-3.5" />
                                ) : (
                                  <ListPlus className="size-3.5" />
                                )}
                                {other === 'steer' ? steerLabel : 'Queue follow-up'}
                                <span className="ml-auto text-micro text-muted-foreground">
                                  Alt+Enter
                                </span>
                              </DropdownMenu.Item>
                            )}
                            {actionPolicy.bucket === 'idle_paused_queue' &&
                              actionPolicy.allowedActions.includes('sendNow') &&
                              !directFirst && (
                                <DropdownMenu.Item
                                  className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-2 text-xs outline-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                                  disabled={
                                    !!policyIssue || !!planIssue || !!task.archived || !hasInput
                                  }
                                  onSelect={() => void send('direct')}
                                >
                                  <span className="flex items-center gap-2">
                                    <ArrowUp className="size-3.5" />
                                    Send now
                                  </span>
                                  <kbd
                                    aria-hidden="true"
                                    className="rounded border border-border/60 bg-muted/40 px-1 py-0.5 font-mono text-micro text-muted-foreground"
                                  >
                                    ⌃↵
                                  </kbd>
                                </DropdownMenu.Item>
                              )}
                            {actionPolicy.bucket === 'idle_paused_queue' &&
                              actionPolicy.allowedActions.includes('queue') &&
                              !stageFirst && (
                                <DropdownMenu.Item
                                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-xs outline-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                                  disabled={
                                    !!policyIssue || !!planIssue || !!task.archived || !hasInput
                                  }
                                  onSelect={() => void send('stage')}
                                >
                                  <ListPlus className="size-3.5" />
                                  Add to queue
                                </DropdownMenu.Item>
                              )}
                            {hasForkAction && (
                              <DropdownMenu.Item
                                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-xs outline-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                                disabled={!!task.archived || !!turnSettings || plan}
                                title={
                                  turnSettings || plan
                                    ? 'Clear next-message settings to fork with this thread’s configuration'
                                    : undefined
                                }
                                onSelect={() => void startFork()}
                              >
                                <GitBranchPlus className="size-3.5" /> Fork
                              </DropdownMenu.Item>
                            )}
                          </DropdownMenu.Content>
                        </DropdownMenu.Root>
                      )}
                    </div>
                  )
                })()}
              {effectiveRunning && (
                <ComposerSubmit
                  type="button"
                  variant="outline"
                  data-composer-stop=""
                  data-labeled=""
                  className="studio-destructive-accent h-8 w-8 rounded-full border border-border bg-transparent p-0 text-xs text-foreground hover:bg-muted"
                  aria-label={uiText('Stop')}
                  aria-busy={stopping}
                  title="Stop the agent and pause queued messages"
                  disabled={!connected || stopping || task.archived}
                  onClick={() => void stop()}
                >
                  <Square className="size-3.5 fill-current text-destructive" />
                </ComposerSubmit>
              )}
            </>
          }
          error={
            stopError ||
            error ||
            policyIssue ||
            planIssue ||
            composerDraft.error ||
            attachments.error ||
            serverUploads.error
          }
          onDragOver={(event) => {
            const types = event.dataTransfer.types
            const isThreadOrUrl =
              types.includes(DOVO_THREAD_DRAG_MIME) || types.includes('text/uri-list')
            if (!types.includes('Files') && !isThreadOrUrl) return
            event.preventDefault()
            const allowed =
              connected &&
              !sending &&
              !awaitingQueuedSubmission &&
              !attachments.busy &&
              !task.archivedAt &&
              (!editing || !!snapshot?.fullTurnSettingsSupported)
            event.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
            setFileDrag(allowed)
          }}
          onDragLeave={(event) => {
            if (
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            )
              return
            setFileDrag(false)
          }}
          onDrop={(event) => {
            setFileDrag(false)
            const threadRaw = event.dataTransfer.getData(DOVO_THREAD_DRAG_MIME)
            if (threadRaw) {
              event.preventDefault()
              try {
                const payload = decode(threadDragPayloadSchema, JSON.parse(threadRaw))
                composerDraft.appendOnce(formatDraggedThreadMention(payload))
              } catch {
                // ignore malformed drag payload
              }
              return
            }
            const uriList = event.dataTransfer.getData('text/uri-list')
            if (!event.dataTransfer.files.length && uriList) {
              const firstUrl = uriList
                .split(/\r?\n/)
                .map((l) => l.trim())
                .find((l) => l && !l.startsWith('#'))
              const formatted = firstUrl ? formatDraggedLinkMention(firstUrl) : null
              if (formatted) {
                event.preventDefault()
                composerDraft.appendOnce(formatted)
                return
              }
            }
            if (!event.dataTransfer.files.length) return
            event.preventDefault()
            if (
              connected &&
              !sending &&
              !awaitingQueuedSubmission &&
              !task.archivedAt &&
              (!editing || snapshot?.fullTurnSettingsSupported)
            )
              void attachments.upload(Array.from(event.dataTransfer.files))
          }}
          data-composer-form=""
          onPasteCapture={(event) => {
            const files = Array.from(event.clipboardData.files)
            const text = event.clipboardData.getData('text/plain')
            const browserSnapshot = browserSnapshotPaste(files, text)
            if (browserSnapshot) {
              event.preventDefault()
              event.stopPropagation()
            } else if (pasteAttachmentFiles(event.clipboardData, files)) {
              if (canUploadAttachments) {
                event.preventDefault()
                void attachments.upload(files)
              }
              return
            } else {
              if (!pendingQuestion && text) {
                const detected = detectPastedSecrets(text)
                if (detected.secrets.length) {
                  event.preventDefault()
                  event.stopPropagation()
                  setSecretsError('')
                  setPendingSecrets((current) => [...current, ...detected.secrets])
                  if (detected.remainingText) composerDraft.appendOnce(detected.remainingText)
                }
              }
              return
            }
            if (canUploadAttachments) {
              event.preventDefault()
              void attachments.upload(browserSnapshot)
            }
          }}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              e.ctrlKey &&
              !e.metaKey &&
              !e.altKey &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              hasInput &&
              !policyIssue &&
              !planIssue &&
              !task.archived
            ) {
              if (actionPolicy.allowedActions.includes('sendNow')) {
                e.preventDefault()
                void send('direct', backgroundPreview)
              } else if (steerFirst) {
                e.preventDefault()
                void send('steer', backgroundPreview)
              }
            }
          }}
          onSubmit={(e) => {
            e.preventDefault()
            void send(
              threadActionToComposerMode(primaryAction, actionPolicy.bucket, {
                retryPreserveQueuePause: retryAutomaticAddition,
              }),
              backgroundPreview,
            )
          }}
        >
          {fileDrag && (
            <div
              role="status"
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-[var(--radius-card)] border border-border-focus bg-surface-l3/95 text-sm"
            >
              Drop files to attach
            </div>
          )}
          {!pendingQuestion && pendingSecrets.length > 0 && (
            <PastedSecretsBar
              secrets={pendingSecrets}
              supported={snapshot?.pastedSecretsSupported === true && connected}
              busy={securingSecrets}
              error={secretsError}
              onRename={(id, name) =>
                setPendingSecrets((current) =>
                  current.map((item) => (item.id === id ? { ...item, name } : item)),
                )
              }
              onRemove={(id) =>
                setPendingSecrets((current) => current.filter((item) => item.id !== id))
              }
              onPasteAsText={(secret) => {
                setPendingSecrets((current) => current.filter((item) => item.id !== secret.id))
                composerDraft.appendOnce(secret.sourceLine || secret.value)
              }}
              onSecureAll={() => void secureAllPastedSecrets()}
            />
          )}
          <div
            data-composer-attachments
            className={cn(
              'flex flex-wrap items-center gap-2 empty:hidden',
              pendingQuestion && 'hidden',
            )}
          >
            <MessageAttachments
              compact
              taskId={task.id}
              files={
                submitBusy
                  ? []
                  : editing && !snapshot?.fullTurnSettingsSupported
                    ? editing.files
                    : attachments.files
              }
              previews={attachments.previews}
              remove={attachments.remove}
              edit={attachments.edit}
              attachText={(text, name) =>
                attachments.upload([new File([text], name, { type: 'text/plain' })])
              }
              disabled={
                (!!editing && !snapshot?.fullTurnSettingsSupported) ||
                sending ||
                !!awaitingQueuedSubmission ||
                attachments.busy
              }
            />
            {!!attachments.uploading.length && (
              <div
                className="flex flex-wrap items-center gap-2 py-0.5"
                role="status"
                aria-label="Uploading attachments"
              >
                {attachments.uploading.map(({ attachment, url }) =>
                  url ? (
                    <div
                      key={attachment.id}
                      className="relative size-16 shrink-0 overflow-hidden rounded-[var(--radius-control)]"
                      title={`${attachment.name} · Uploading…`}
                    >
                      <img
                        src={url}
                        alt={attachment.name}
                        className="size-full object-cover opacity-55"
                      />
                      <span className="absolute inset-0 flex items-center justify-center p-1">
                        <span className="bg-background/90 px-1 py-0.5 text-micro font-medium text-foreground">
                          Uploading…
                        </span>
                      </span>
                    </div>
                  ) : (
                    <div
                      key={attachment.id}
                      className="flex h-10 max-w-52 items-center px-2"
                      title={attachment.name}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-xs font-medium text-foreground">
                          {attachment.name}
                        </span>
                        <span className="text-micro text-muted-foreground">Uploading…</span>
                      </span>
                    </div>
                  ),
                )}
              </div>
            )}
            {!!serverUploads.uploads.length && (
              <div
                className="flex flex-wrap items-center gap-2 py-0.5"
                role="status"
                aria-label="Uploading files to server"
              >
                {serverUploads.uploads.map((item) => {
                  const percent =
                    item.total > 0 ? Math.min(100, Math.round((item.loaded / item.total) * 100)) : 0
                  return (
                    <div
                      key={item.id}
                      className="flex min-h-11 w-60 max-w-full items-center gap-2 px-2"
                      title={`${item.name} · ${fileSizeLabel(item.loaded)} / ${fileSizeLabel(item.total)}`}
                    >
                      <Upload
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="truncate text-xs font-medium text-foreground">
                          {item.name}
                        </span>
                        <span className="text-micro tabular-nums text-muted-foreground">
                          {fileSizeLabel(item.loaded)} / {fileSizeLabel(item.total)} · {percent}%
                        </span>
                        <span className="h-1 w-full overflow-hidden rounded-full bg-muted">
                          <span
                            className="block h-full origin-left bg-primary transition-transform duration-150 motion-reduce:transition-none"
                            style={{ transform: `scaleX(${percent / 100})` }}
                          />
                        </span>
                      </span>
                      <IconButton
                        type="button"
                        label={uiText('Cancel upload')}
                        className="size-6 shrink-0"
                        onClick={() => serverUploads.cancel(item.id)}
                      >
                        <X className="size-3.5" />
                      </IconButton>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
          {attachments.failedUploads.map((file) => (
            <div key={file.id} role="alert" className="flex items-center gap-2 px-3 py-1 text-xs">
              <span>{file.name}: upload failed</span>
              <button
                type="button"
                disabled={sending || attachments.busy}
                onClick={() => attachments.retryUpload(file.id)}
              >
                Retry upload
              </button>
              <button
                type="button"
                disabled={sending || attachments.busy}
                onClick={() => attachments.discardFailedUpload(file.id)}
              >
                {uiText('Remove')}
              </button>
            </div>
          ))}
          {awaitingQueuedSubmission && !sending && (
            <span role="status" className="px-3 text-xs text-muted-foreground">
              Waiting for the queued prompt to appear before sending the next draft.
            </span>
          )}
          {nextPrompt.text && (
            <div
              className="flex gap-2 px-3 py-2 text-xs text-muted-foreground"
              aria-label="Suggested next prompt"
            >
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => {
                  setDraft(nextPrompt.text)
                  nextPrompt.dismiss()
                  input.current?.focus()
                }}
              >
                {nextPrompt.text} <kbd>Tab</kbd>
              </button>
              <button type="button" onClick={nextPrompt.dismiss}>
                {uiText('Dismiss')}
              </button>
            </div>
          )}
          {nextPrompt.error && (
            <p role="status" className="px-3 text-xs text-muted-foreground">
              Prompt suggestion unavailable. {nextPrompt.error}
            </p>
          )}
          {!editing && (
            <ComposerDraftRecovery
              text={composerDraft.recoveryText}
              current={composerDraft.controller}
              hasCurrentDraft={composerDraft.hasText}
              onStash={async (currentText) => {
                if (!stashRuntimeId)
                  throw new Error('Connect this thread to a computer to stash your current draft.')
                await stashDraftText(draftStashScope(stashRuntimeId, task.id), currentText)
              }}
              onRestore={(recovered) => {
                setDraft(recovered)
                composerDraft.discardRecovery()
                input.current?.focus()
              }}
              onAppend={(recovered) => {
                const currentText = composerDraft.controller.text
                const next = currentText.trim()
                  ? `${currentText.trimEnd()}\n\n${recovered}`
                  : recovered
                setDraft(next)
                composerDraft.discardRecovery()
                input.current?.focus()
              }}
              onDiscard={composerDraft.discardRecovery}
            />
          )}
          <div ref={setDictationFeedback} />
          <ComposerEditor
            onAlternativeSubmit={
              hasBackgroundAction
                ? sendInBackground
                : !editing && effectiveRunning && !turnSettings && !plan
                  ? sendAlternative
                  : undefined
            }
            controller={editorController}
            messages={historyMessages}
            historyRevision={task.historyRevision}
            historyScope={JSON.stringify([activeRuntimeId, connection?.address, connection?.token])}
            loadHistory={loadComposerHistory}
            onInputElement={composerInUse.syncEditorFocus}
            taskId={task.id}
            input={input}
            resources={resources}
            provider={agent?.provider}
            antigravity={isAntigravityHarness(agent)}
            prompts={prompts}
            onCommand={
              !editing && (task.messages.length || task.queue?.length || task.turns?.length)
                ? runEditorCommand
                : undefined
            }
            onSideChat={
              onAside &&
              !firstMessage &&
              !editing &&
              connected &&
              !sending &&
              !asideBusy &&
              !task.archived &&
              !task.archivedAt
                ? askAside
                : undefined
            }
            onManagePrompts={task.repositoryId ? managePrompts : undefined}
            autoFocus={firstMessage}
            hidden={pendingQuestion}
            disabled={machineMoving || !!task.archivedAt || pendingQuestion}
            submitBusy={submitBusy && !composingDuringSend}
            submittedText={submittedText}
            suggestion={nextPrompt.text}
            onDismissSuggestion={nextPrompt.dismiss}
            placeholder={
              editing
                ? 'Edit queued message…'
                : task.archivedAt
                  ? 'Restore this archived thread to continue'
                  : effectiveRunning
                    ? steerFirst
                      ? 'Steer the agent while it works…'
                      : 'Queue a follow-up while the agent works…'
                    : firstMessage
                      ? startup
                        ? 'Ask anything, build or fix...'
                        : 'What would you like to build or fix?'
                      : 'Ask a follow-up or describe a change…'
            }
          />
        </ComposerSurface>
        {!pendingQuestion && (
          // The controls stay mounted while hidden: they own reasoning shortcuts and open dialogs.
          <div
            data-composer-agent-controls={showAgentControls ? 'shown' : 'hidden'}
            inert={!showAgentControls}
            className={cn(
              'grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out motion-reduce:transition-none',
              showAgentControls
                ? 'grid-rows-[1fr] opacity-100'
                : 'invisible grid-rows-[0fr] opacity-0',
            )}
          >
            <div className={cn('min-h-0 min-w-0', !showAgentControls && 'overflow-hidden')}>
              <div
                data-composer-below=""
                className="studio-composer-below mx-auto w-full max-w-[var(--chat-max)]"
              >
                {modelAndAccessControls}
              </div>
            </div>
          </div>
        )}
        {managingPrompts && task.repositoryId && (
          <SavedPromptsDialog
            repositoryId={task.repositoryId}
            onClose={() => setManagingPrompts(false)}
          />
        )}
        <ComposerCommandDialog
          command={command}
          commandBusy={commandBusy}
          connected={connected}
          running={effectiveRunning}
          error={commandError}
          onClose={closeCommand}
          onConfirm={confirmCommand}
        />
        {waitDialogOpen && (
          <WaitForThreadsDialog
            open={waitDialogOpen}
            onOpenChange={setWaitDialogOpen}
            candidates={waitCandidates}
            initialTargets={waitCondition?.targets}
            initialMode={waitCondition?.mode ?? 'all'}
            showPromptInput={false}
            onConfirmCondition={(next) => setWaitCondition(next)}
          />
        )}
      </div>
      {snapshot && !snapshot.retryUsesCurrentFiles && backupTurnId && (
        <p className="text-sm text-muted-foreground">
          Update the runtime to review the saved Undo backup.
        </p>
      )}
      {snapshot?.retryUsesCurrentFiles && backupTurnId && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!connected || commandBusy}
          onClick={() => runCommand('backup')}
        >
          Review saved Undo backup
        </Button>
      )}
      {!startup && settingsContainer ? createPortal(settings, settingsContainer) : null}
    </div>
  )
  return (
    <div className={showStartupR4 ? 'startup-r4-shell' : 'contents'}>
      <div className={showStartupR4 ? 'startup-r4-main' : 'contents'}>{composerShell}</div>
    </div>
  )
}
