import { useConversationHistory } from './use-conversation-history'
import { ChatImageEditProvider } from '../../composer/chat-image-edit'
import { useApplicationState } from '../../../runtime/state/application-state'
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useCallback,
  type ReactNode,
} from 'react'
import { RegistryContext, useAtomValue } from '@effect/atom-react'
import { Atom } from 'effect/reactivity'
import { applicationState } from '@dovo/client-runtime'
import { AssistantRuntimeProvider } from '@assistant-ui/react-native'
import { useExternalStoreRuntime } from '@assistant-ui/core/react'
import {
  startingConversationMessage,
  pipelineCards,
  createConversationTimeline,
  conversationPresentation,
  type PendingMessage,
  type Task,
  type MessageSource,
} from '@dovo/protocol'
import { useConversationActions } from './use-actions'
import { useToolActivity } from './use-tool-activity'
import { createConversationMessages, convertConversationMessage } from './messages'
import { useKeepScreenOn } from '../../detail/keep-screen-on'
import { useMobilePreferences } from '../../../runtime/preferences/app-preferences'
import { AppState, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import { useRef } from 'react'
import { createTaskToolEvents, type taskToolEvents, type ToolEvents } from './tool-events'
import { ConversationVisibilityContext } from '../../../ui/content/conversation-visibility'
import { LinkOriginProvider } from '../../../ui/content/link-origin'
import { useRuntimeSelector, type useRuntime } from '../../../runtime/connection/provider'

const selectActiveRuntimeId = (runtime: ReturnType<typeof useRuntime>) => runtime.activeId
type Conversation = {
  visible: boolean
  recentReady: boolean
  onRecentLayout: () => void
  history: ReturnType<typeof useConversationHistory<Task>>
  task: Task
  presentation: ReturnType<typeof conversationPresentation>
  childResultIds: ReadonlySet<string>
  cards: ReturnType<typeof pipelineCards>
  messageSources: ReadonlyMap<string, MessageSource>
  actions: ReturnType<typeof useConversationActions>
  send: (
    mode?: 'queue' | 'steer' | 'stage' | 'direct',
    startInBackground?: Parameters<ReturnType<typeof useConversationActions>['submit']>[2],
  ) => void
  stop: () => void
  followLatest: () => void
  openCheckpoint: (turnId: string, path?: string, checkoutId?: string) => void
  openTerminal: (terminalId: string) => void
  announcementSteps: ReturnType<typeof taskToolEvents>
  legacyEvents: ToolEvents
  activityError: string
  collapsedTurns: Record<string, boolean>
  toggleTurn: (turnId: string, nextCollapsed?: boolean) => void
  setScrollFrozen?: (frozen: boolean) => void
  followRequest: number
}
const Context = createContext<ReturnType<typeof applicationState<Conversation>>['atom'] | null>(
  null,
)
const noPendingMessages: readonly PendingMessage[] = []
const PendingContext = createContext(noPendingMessages)
type ConversationControls = Pick<Conversation, 'actions' | 'send' | 'stop' | 'followLatest'>
const ControlsContext = createContext<ConversationControls | null>(null)
const wholeConversation = (value: Conversation) => value
export function useConversationSelector<A>(
  selector: (value: Conversation) => A,
  equals?: (previous: A, next: A) => boolean,
) {
  const atom = useContext(Context)
  if (!atom) throw new Error('Task conversation provider is missing')
  const selected = useMemo(
    () => (equals ? Atom.withEquality(Atom.map(atom, selector), equals) : null),
    [atom, selector, equals],
  )
  return selected ? useAtomValue(selected) : useAtomValue(atom, selector)
}
/** Read the latest conversation snapshot inside event handlers without subscribing to streaming ticks. */
export function useConversationRef(): { readonly current: Conversation } {
  const atom = useContext(Context)
  const registry = useContext(RegistryContext)
  if (!atom) throw new Error('Task conversation provider is missing')
  return useMemo(
    () => ({
      get current() {
        return registry.get(atom)
      },
    }),
    [atom, registry],
  )
}
/** Read the current draft only when the user chooses a template. */
export function useAppendConversationTemplate() {
  const atom = useContext(Context)
  const registry = useContext(RegistryContext)
  if (!atom) throw new Error('Task conversation provider is missing')
  return useCallback(
    (prompt: string) => {
      const { draft } = registry.get(atom).actions
      draft.update([draft.text.trimEnd(), prompt].filter(Boolean).join('\n\n'))
    },
    [atom, registry],
  )
}
export function useConversationTurn(assistantId: string) {
  return useConversationSelector(
    useCallback((value: Conversation) => value.presentation.get(assistantId)?.turn, [assistantId]),
  )
}
export function useConversationPresentation(messageId: string) {
  return useConversationSelector(
    useCallback((value: Conversation) => value.presentation.get(messageId), [messageId]),
  )
}
export function useTaskConversation() {
  return useConversationSelector(wholeConversation)
}
/**
 * Composer controls from the provider's current render. `actions` is rebuilt with the live task
 * on every provider render, so consumers still render once per provider render; no selector
 * keeps it stable without stale closures. Context reaches the composer in the same render pass,
 * while the atom publishes after commit and would render it a second time, first with the new
 * task and the previous actions.
 */
export function useConversationControls(): ConversationControls {
  const controls = useContext(ControlsContext)
  if (!controls) throw new Error('Task conversation provider is missing')
  return controls
}
export function usePendingConversationMessage(messageId: string) {
  return useContext(PendingContext).find((pending) => pending.message.id === messageId) ?? null
}
export function ConversationProvider({
  task: liveTask,
  temporary = false,
  historyLoaded = true,
  visible,
  openCheckpoint,
  openTerminal,
  children,
}: {
  task: Task
  temporary?: boolean
  /** False while `task` still waits for its messages and turns. */
  historyLoaded?: boolean
  visible: boolean
  openCheckpoint: (turnId: string, path?: string, checkoutId?: string) => void
  openTerminal: (terminalId: string) => void
  children: ReactNode
}) {
  const [recentReady, setRecentReady] = useState(false)
  const onRecentLayout = useCallback(() => setRecentReady(true), [])
  const history = useConversationHistory(liveTask, visible && recentReady, historyLoaded)
  const task = history.task
  const projectTimeline = useMemo(createConversationTimeline, [task.id])
  const timeline = projectTimeline(task)
  const previousChildResultIds = useRef<ReadonlySet<string>>(new Set())
  const childResultIds = useMemo(() => {
    const next = new Set(
      task.messages.filter((message) => message.subagentResultId).map((message) => message.id),
    )
    const prev = previousChildResultIds.current
    if (prev.size === next.size) {
      let same = true
      for (const id of next) {
        if (!prev.has(id)) {
          same = false
          break
        }
      }
      if (same) return prev
    }
    previousChildResultIds.current = next
    return next
  }, [task.messages])
  const previousMessageSources = useRef<ReadonlyMap<string, MessageSource>>(new Map())
  const cards = useMemo(() => pipelineCards(task.messages), [task.messages])
  const messageSources = useMemo(() => {
    const next = new Map(
      task.messages.flatMap((message) =>
        message.source ? [[message.id, message.source] as const] : [],
      ),
    )
    const prev = previousMessageSources.current
    if (prev.size === next.size) {
      let same = true
      for (const [id, source] of next) {
        if (prev.get(id) !== source) {
          same = false
          break
        }
      }
      if (same) return prev
    }
    previousMessageSources.current = next
    return next
  }, [task.messages])
  const retainPresentation = useMemo(() => {
    let previous: ReturnType<typeof conversationPresentation> = new Map()
    return (next: ReturnType<typeof conversationPresentation>) => {
      for (const [id, item] of next) {
        const old = previous.get(id)
        if (
          old &&
          old.groupId === item.groupId &&
          old.status === item.status &&
          old.header === item.header &&
          old.final === item.final &&
          old.footer === item.footer &&
          old.turn === item.turn &&
          old.groupTurn?.id === item.groupTurn?.id &&
          old.groupTurn?.startedAt === item.groupTurn?.startedAt &&
          old.groupTurn?.finishedAt === item.groupTurn?.finishedAt &&
          old.groupTurn?.providerRetry === item.groupTurn?.providerRetry &&
          old.groupTurn?.status === item.groupTurn?.status
        )
          next.set(id, old)
      }
      previous = next
      return next
    }
  }, [])
  const presentation = useMemo(
    () => retainPresentation(new Map(timeline.index.presentation())),
    [timeline.index, retainPresentation],
  )
  const { carMode, readRepliesAloud, speechLanguage, speechVoice, speechRate } =
    useMobilePreferences()
  const speechAvailable =
    (Platform.OS === 'ios' || Platform.OS === 'android') &&
    !!requireOptionalNativeModule('ExpoSpeech')
  const latestTurn = task.turns?.at(-1)
  const spokenTurn = useRef<string>(undefined)
  useEffect(() => {
    if (!historyLoaded) return
    spokenTurn.current ??= latestTurn?.status === 'completed' ? latestTurn.id : ''
    if (!latestTurn || latestTurn.status === 'running' || spokenTurn.current === latestTurn.id)
      return
    spokenTurn.current = latestTurn.id
    if (
      !visible ||
      !carMode ||
      !readRepliesAloud ||
      !speechAvailable ||
      latestTurn.status !== 'completed' ||
      AppState.currentState !== 'active'
    )
      return
    const reply = task.messages
      .find((message) => message.id === latestTurn.assistantId)
      ?.text.trim()
    if (!reply) return
    let active = true
    void import('expo-speech')
      .then(async (speech) => {
        if (!active) return
        await speech.stop()
        if (!active) return
        const plain = reply
          .replace(/```[\s\S]*?```/g, ' Code block. ')
          .replace(/[`*_#>]/g, '')
          .trim()
        const length = Math.max(100, Math.min(speech.maxSpeechInputLength, 2500))
        for (let at = 0; at < plain.length; at += length)
          speech.speak(plain.slice(at, at + length), {
            ...(speechLanguage ? { language: speechLanguage } : {}),
            ...(speechVoice ? { voice: speechVoice } : {}),
            rate: speechRate,
          })
      })
      .catch((error: unknown) => console.error('Could not read reply aloud', error))
    return () => {
      active = false
      void import('expo-speech').then((speech) => speech.stop())
    }
  }, [
    historyLoaded,
    latestTurn?.id,
    latestTurn?.status,
    visible,
    carMode,
    readRepliesAloud,
    speechAvailable,
    speechLanguage,
    speechVoice,
    speechRate,
  ])
  const actions = useConversationActions(task, visible && !temporary, historyLoaded)
  const [collapsedTurns, setCollapsedTurns] = useApplicationState<Record<string, boolean>>({})
  const [followRequest, setFollowRequest] = useApplicationState(0)
  const { active: dictating, stop: finishDictation } = actions.dictation
  const answeringQuestion = actions.questions?.some(
    (question) => question.taskId === task.id && question.prompt.blocking !== false,
  )
  useKeepScreenOn(task.id, {
    visible,
    connected: actions.connected,
    running: actions.effectiveRunning,
  })
  useEffect(() => {
    if ((!visible || answeringQuestion || task.archivedAt) && dictating) finishDictation()
  }, [visible, answeringQuestion, task.archivedAt, dictating, finishDictation])
  const activity = useToolActivity(
    task.id,
    visible && !temporary && historyLoaded,
    task.status === 'running',
    task.bot?.conversationArchivedAt,
  )
  const pendingMessages = useMemo(() => {
    const thread = actions.pendingMessages.filter((pending) => pending.destination === 'thread')
    return thread.length ? thread : noPendingMessages
  }, [actions.pendingMessages])
  const projectTools = useMemo(createTaskToolEvents, [task.id])
  const projectMessages = useMemo(() => createConversationMessages(projectTools), [projectTools])
  const { id, status, turns, compactions, messages: taskMessages } = task
  const announcementSteps = useMemo(
    () => projectTools({ id, status, turns }, activity.events),
    [projectTools, id, status, turns, activity.events],
  )
  const startingMessage = startingConversationMessage(task)
  const messages = useMemo(() => {
    const optimistic = startingMessage || pendingMessages.length
    return projectMessages(
      {
        id,
        status,
        turns,
        compactions,
        messages: optimistic
          ? [
              ...taskMessages,
              ...(startingMessage ? [startingMessage] : []),
              ...pendingMessages.map((pending) => pending.message),
            ]
          : taskMessages,
      },
      activity.events,
      optimistic ? undefined : timeline,
    )
  }, [
    projectMessages,
    id,
    status,
    turns,
    compactions,
    taskMessages,
    startingMessage,
    activity.events,
    pendingMessages,
    timeline,
  ])
  const legacyEvents = timeline.index.activity(announcementSteps).unassigned
  type FrozenFeed = {
    taskId: string
    messages: typeof messages
    presentation: typeof presentation
    childResultIds: typeof childResultIds
    cards: typeof cards
    messageSources: typeof messageSources
    legacyEvents: typeof legacyEvents
    activityError: string
  }
  const liveFeed: FrozenFeed = {
    taskId: task.id,
    messages,
    presentation,
    childResultIds,
    cards,
    messageSources,
    legacyEvents,
    activityError: activity.error,
  }
  const liveFeedRef = useRef(liveFeed)
  useLayoutEffect(() => {
    liveFeedRef.current = liveFeed
  })
  const [frozenFeed, setFrozenFeed] = useState<FrozenFeed | null>(null)
  const setScrollFrozen = useCallback((frozen: boolean) => {
    setFrozenFeed((previous) => {
      if (!frozen) return previous ? null : previous
      return previous ?? liveFeedRef.current
    })
  }, [])
  const activeFeed = frozenFeed && frozenFeed.taskId === task.id ? frozenFeed : liveFeed
  const runtime = useExternalStoreRuntime({
    messages: activeFeed.messages,
    convertMessage: convertConversationMessage,
    isRunning: actions.effectiveRunning,
    isDisabled: !actions.connected || !!task.archivedAt || !!task.example,
    onNew: async (message) => {
      if (!actions.canSend) return
      const text = message.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n')
      await actions.run(() =>
        actions.submit(message.runConfig?.custom?.mode === 'steer' ? 'steer' : undefined, text),
      )
    },
    onCancel: async () => {
      await actions.stop()
    },
  })
  const currentPresentation = useRef(activeFeed.presentation)
  currentPresentation.current = activeFeed.presentation
  const navigation = useRef({ openCheckpoint, openTerminal })
  navigation.current = { openCheckpoint, openTerminal }
  const showCheckpoint = useCallback(
    (turnId: string, path?: string, checkoutId?: string) =>
      navigation.current.openCheckpoint(turnId, path, checkoutId),
    [],
  )
  const showTerminal = useCallback(
    (terminalId: string) => navigation.current.openTerminal(terminalId),
    [],
  )
  const toggleTurn = useCallback(
    (turnId: string, nextCollapsed?: boolean) =>
      setCollapsedTurns((previous) => ({
        ...previous,
        [turnId]:
          nextCollapsed !== undefined
            ? nextCollapsed
            : !(
                previous[turnId] ??
                [...currentPresentation.current.values()].find((item) => item.groupId === turnId)
                  ?.groupTurn?.status === 'completed'
              ),
      })),
    [setCollapsedTurns],
  )
  const value: Conversation = {
    task,
    presentation: activeFeed.presentation,
    childResultIds: activeFeed.childResultIds,
    cards: activeFeed.cards,
    messageSources: activeFeed.messageSources,
    history,
    visible,
    recentReady,
    onRecentLayout,
    actions,
    openCheckpoint: showCheckpoint,
    openTerminal: showTerminal,
    announcementSteps,
    legacyEvents: activeFeed.legacyEvents,
    activityError: activeFeed.activityError,
    collapsedTurns,
    toggleTurn,
    setScrollFrozen,
    followRequest,
    send: (mode, startInBackground) => {
      if (actions.canSend) {
        // Only a local Send/Queue/Steer asks to leave a manually scrolled position.
        // Remote messages and queued turns arriving later must not move the reader.
        setFollowRequest((revision) => revision + 1)
        void actions.run(() => actions.submit(mode, undefined, startInBackground))
      }
    },
    stop: () => runtime.thread.cancelRun(),
    followLatest: () => setFollowRequest((revision) => revision + 1),
  }
  const [{ atom }] = useState(() => applicationState(value))
  const registry = useContext(RegistryContext)
  // Publish after commit; selector subscriptions leave unrelated message cells untouched.
  useLayoutEffect(() => {
    registry.set(atom, value)
  })
  const activeRuntimeId = useRuntimeSelector(selectActiveRuntimeId)
  const linkOrigin = useMemo(
    () => ({
      runtimeId: activeRuntimeId ?? undefined,
      repositoryId: task.repositoryId,
      taskId: task.id,
    }),
    [activeRuntimeId, task.repositoryId, task.id],
  )
  return (
    <LinkOriginProvider origin={linkOrigin}>
      <Context.Provider value={atom}>
        <PendingContext.Provider value={pendingMessages}>
          <AssistantRuntimeProvider runtime={runtime}>
            <ChatImageEditProvider
              key={task.id}
              upload={actions.attachmentPicker.upload}
              busy={actions.attaching}
              onBusy={actions.setAttaching}
              disabled={
                !actions.connected ||
                !!task.archivedAt ||
                !!task.example ||
                actions.busy ||
                (!!actions.editing && !actions.fullTurnSettingsSupported)
              }
            >
              <ControlsContext.Provider value={value}>
                <ConversationVisibilityContext.Provider value={visible}>
                  {children}
                </ConversationVisibilityContext.Provider>
              </ControlsContext.Provider>
            </ChatImageEditProvider>
          </AssistantRuntimeProvider>
        </PendingContext.Provider>
      </Context.Provider>
    </LinkOriginProvider>
  )
}
