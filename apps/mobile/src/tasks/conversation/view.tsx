import { markMobileResume } from '../../runtime/state/resume-timing'
import { TurnAnnouncer } from './components/turn-announcer'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { ThreadActionCards } from './components/thread-actions'
import { useMessageReveal, consumeMessageReveal } from './message-reveal'
import { FailedTaskRetry } from './components/failed-task-retry'
import { useForegroundInterval } from '../../runtime/state/app-active'
import { usePowerConstrained } from '../../runtime/state/power'
import { TaskEmptyState } from '../creation/task-empty-state'
import { WatchMessageCard } from './components/watch-message'
import { MessageSource } from './components/message-source'
import {
  isDirector,
  watchMessage,
  checkpointFiles,
  sharedCheckoutCheckpointNotice,
  formatTurnDuration,
  providerRetryLabel,
  providerStartupLabel,
  conversationHarnessHandoffs,
  providerDisplayName,
  resolveScopedAgents,
  taskInputVisible,
  type HarnessHandoffMarker,
  type FileKind,
} from '@dovo/protocol'
import { fileStats } from '../files/stats'
import { ChangeSummary } from '../../ui/content/change-summary'
import { CheckpointFiles } from './components/checkpoint-files'
import {
  formatTime,
  useCarMode,
  useMobilePreferences,
} from '../../runtime/preferences/app-preferences'
import { MessageActions } from './components/message-actions'
import { useApplicationState } from '../../runtime/state/application-state'
import { mutableStruct, mutableArray } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
  type ReactNode,
  type ComponentRef,
} from 'react'
import { readingPositionOffset, type ConversationReadingPosition } from '@dovo/protocol'
import {
  ActivityIndicator,
  type FlatList as RNFlatList,
  Platform,
  Pressable,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import { Text } from '../../ui/content/text'
import { Schema } from 'effect'
import { attachmentSchema, activitySchema, type TaskTurn } from '@dovo/protocol'
import {
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  unstable_useThreadMessageIds,
  type DataMessagePartProps,
  type TextMessagePartProps,
  type ToolCallMessagePartProps,
} from '@assistant-ui/react-native'
import {
  usePendingConversationMessage,
  useConversationSelector,
  useConversationPresentation,
} from './state/provider'
import { ThreadMarkdown } from './components/thread-markdown'
import { MessageAttachments } from './components/message-attachments'
import { useTheme } from '../../ui/theme'
import { AppFlatList as FlatList, AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { useChromeInsets, visibleFill } from '../../ui/layout/chrome-insets'
import { ClearScrollEdge } from '../../ui/layout/clear-scroll-edge'
import { Icon } from '../../ui/controls/icon'
import { Action } from '../../ui/controls/action'
import { useTemporaryFirstReplyStatus } from '../creation/temporary-task-runtime'
import { ToolActivityRow, ReasoningActivity } from './components/tool-activity-row'
import { TaskActivity } from './components/activity'
import { ThreadMcpSignIn } from './components/mcp-sign-in'
import { Pill } from '../../ui/controls/pill'
import { ConnectionPill } from '../../runtime/connection/connection-status'
import { sameRuntimeFields, useRuntimeSelector } from '../../runtime/connection/provider'
import {
  createConversationScroll,
  createKeptOpenTurnGroupsState,
  invertedReadingAnchorMinIndex,
  nextKeptOpenTurnGroups,
} from './state/scroll'
import { createNotificationViewport } from '../../notifications/viewport'
import { NotificationViewportContext } from '../../notifications/viewport-view'
import {
  foldedTurnPartRanges,
  toolPartArtifacts,
  toolPartHasImages,
  toolPartGroupEnd,
  turnPartBoundaries,
} from './state/turn-parts'
import { ConversationWorkGroup } from './components/work-group'
import { DirectorStatusLine } from '../directors/director-status-line'

/** Controls whether tool/reasoning noise and full watch cards render inside Director threads. */
const DirectorActivityContext = createContext<boolean>(true)
const checkpointSchema = mutableStruct({
  turnId: Schema.String,
  files: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  omitted: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  error: Schema.optional(Schema.String),
})
const selectHasThreadActions = (value: {
  task: { threadActions?: readonly { state?: string }[] }
}) => !!value.task.threadActions?.some((action) => action.state !== 'dismissed')

function ConversationThreadActionsInner({ messageId }: { messageId?: string }) {
  const task = useConversationSelector((value) => value.task)
  const openTerminal = useConversationSelector((value) => value.openTerminal)
  return <ThreadActionCards task={task} messageId={messageId} onTerminal={openTerminal} />
}

const ConversationThreadActions = memo(function ConversationThreadActions({
  messageId,
}: {
  messageId?: string
}) {
  const hasActions = useConversationSelector(selectHasThreadActions)
  if (!hasActions) return null
  return <ConversationThreadActionsInner messageId={messageId} />
})
function AttachmentPart({ data }: DataMessagePartProps<unknown>) {
  const taskId = useConversationSelector((value) => value.task.id)
  const setAttaching = useConversationSelector((value) => value.actions.setAttaching)
  const editing = useConversationSelector((value) => !!value.actions.editing)
  return (
    <MessageAttachments
      taskId={taskId}
      files={decode(mutableArray(attachmentSchema), data)}
      draftAttachmentDisabled={editing}
      onBusy={setAttaching}
    />
  )
}
function TurnSummaryPart({ data }: DataMessagePartProps<unknown>) {
  const { styles } = useTheme()

  return <Text style={[styles.muted, { fontSize: 12 }]}>{decode(Schema.String, data)}</Text>
}
function CompactionPart({ data }: DataMessagePartProps<unknown>) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const item = decode(
    mutableStruct({ at: Schema.String, trigger: Schema.Literals(['manual', 'auto']) }),
    data,
  )
  return (
    <Text accessibilityRole="text" style={[styles.muted, { fontSize: 12 }]}>
      <InterfaceText
        values={{
          value0: formatTime(new Date(item.at), { hour: '2-digit', minute: '2-digit' }),
          value1: item.trigger === 'auto' ? uiText('Automatic') : uiText('Manual'),
        }}
      >
        {'Context compacted {value0} · {value1}'}
      </InterfaceText>
    </Text>
  )
}
function CheckpointPart({ data }: DataMessagePartProps<unknown>) {
  const checkpoint = decode(checkpointSchema, data)
  const openCheckpoint = useConversationSelector((value) => value.openCheckpoint)
  const car = useCarMode()
  const turn = useConversationSelector(
    useCallback(
      (value) => value.task.turns?.find((item) => item.id === checkpoint.turnId),
      [checkpoint.turnId],
    ),
  )
  if (car) return null
  return <CheckpointRow checkpoint={checkpoint} openCheckpoint={openCheckpoint} turn={turn} />
}
function CheckpointRow({
  checkpoint,
  openCheckpoint,
  turn,
}: {
  checkpoint: Schema.Schema.Type<typeof checkpointSchema>
  openCheckpoint: (turnId: string, path?: string, checkoutId?: string) => void
  turn: TaskTurn | undefined
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()

  const { collapseChangedFiles } = useMobilePreferences()
  const [expanded, setExpanded] = useApplicationState<boolean | null>(null)
  const showFiles = expanded ?? !collapseChangedFiles
  const [kind, setKind] = useApplicationState<FileKind | undefined>(undefined)
  const changedFiles = useMemo(
    () =>
      turn?.checkpoint
        ? [
            ...checkpointFiles(turn.checkpoint),
            ...(turn.checkpoint.linked ?? []).flatMap(checkpointFiles),
          ].map((file) => ({
            ...file,
            ...(!file.preview || file.preview.savedCheckpoint ? fileStats(file) : {}),
          }))
        : [],
    [turn?.checkpoint],
  )
  return (
    <View style={{ gap: 4 }}>
      <ChangeSummary
        files={changedFiles}
        total={checkpoint.files}
        expanded={showFiles}
        onExpandedChange={setExpanded}
        value={kind}
        onChange={setKind}
        testID={`Turn changes · ${checkpoint.files} ${checkpoint.files === 1 ? 'file' : 'files'}`}
        accessibilityLabel={uiText('Turn changes · {value0} {value1}', {
          value0: checkpoint.files,
          value1: checkpoint.files === 1 ? 'file' : 'files',
        })}
        actions={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Open turn diff')}
            hitSlop={8}
            onPress={() => openCheckpoint(checkpoint.turnId)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              height: 28,
              paddingHorizontal: 10,
              borderRadius: 999,
              borderWidth: highContrast ? 1 : 0.5,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.selection : colors.elevated,
            })}
          >
            <Text style={{ fontSize: 12, lineHeight: 15, fontWeight: '600', color: colors.text }}>
              <InterfaceText>{'Open diff'}</InterfaceText>
            </Text>
            <Icon name="next" size={11} color={colors.muted} />
          </Pressable>
        }
      >
        <CheckpointFiles
          kind={kind}
          files={turn?.checkpoint?.files ?? []}
          omitted={turn?.checkpoint?.omitted ?? []}
          onOpen={(path) => openCheckpoint(checkpoint.turnId, path)}
        />
        {turn?.checkpoint?.linked?.map((link) => (
          <View key={link.checkoutId} style={{ gap: 4 }}>
            <Text style={styles.muted}>
              <InterfaceText
                values={{
                  value0: link.repositoryName ?? link.repositoryId,
                  value1: link.branch ?? uiText('Linked checkout'),
                  value2: checkpointFiles(link).length,
                }}
              >
                {'{value0} · {value1} · {value2} changed files'}
              </InterfaceText>
            </Text>
            <CheckpointFiles
              kind={kind}
              files={link.files}
              omitted={link.omitted}
              onOpen={(path) => openCheckpoint(checkpoint.turnId, path, link.checkoutId)}
            />
          </View>
        ))}
      </ChangeSummary>
      {turn?.checkpoint?.linked?.map((link) =>
        link.error ? (
          <Text key={link.checkoutId} style={styles.error}>
            {link.repositoryName ?? link.repositoryId} · {link.error}
          </Text>
        ) : null,
      )}
      {!!checkpoint.error && <Text style={styles.error}>{checkpoint.error}</Text>}
      {turn?.checkpoint?.sharedCheckout && (
        <Text style={styles.muted}>
          <InterfaceText>{sharedCheckoutCheckpointNotice}</InterfaceText>
        </Text>
      )}
    </View>
  )
}
const toolSchema = mutableStruct({
  ...activitySchema.fields.events.schema.value.fields,
  ...{
    status: Schema.String,
    turnId: Schema.optional(Schema.String),
    inputPayload: Schema.optional(Schema.String),
  },
})
function ToolPart({ artifact }: ToolCallMessagePartProps<unknown, unknown>) {
  const showDirectorActivity = useContext(DirectorActivityContext)
  if (useCarMode() || !showDirectorActivity) return null
  return <ToolActivityRow event={decode(toolSchema, artifact)} />
}
function ReasoningPart({ data }: DataMessagePartProps<unknown>) {
  const showDirectorActivity = useContext(DirectorActivityContext)
  if (useCarMode() || !showDirectorActivity) return null
  return <ReasoningActivity events={decode(mutableArray(toolSchema), data)} />
}
function AssistantText({ text, status }: TextMessagePartProps) {
  const messageId = useAuiState((state) => state.message.id)
  const streaming = status.type === 'running'
  return (
    <ThreadMarkdown
      text={text}
      variant="chat"
      streaming={streaming}
      quoteMessageId={streaming ? undefined : messageId}
    />
  )
}
/** Car mode and clean Director view hide each turn's commands, edits and searches. */
function WorkGroup(props: Parameters<typeof ConversationWorkGroup>[0]) {
  const showDirectorActivity = useContext(DirectorActivityContext)
  return useCarMode() || !showDirectorActivity ? null : <ConversationWorkGroup {...props} />
}
function WorkingIndicator({ turn }: { turn: TaskTurn }) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const powerConstrained = usePowerConstrained()
  const startupLabel = useConversationSelector((value) => providerStartupLabel(value.task))
  const [now, setNow] = useApplicationState(Date.now())
  const startedAtMs = Date.parse(turn.startedAt)
  const elapsedMs = Number.isFinite(startedAtMs) ? Math.max(0, now - startedAtMs) : 0
  useForegroundInterval(
    () => setNow(Date.now()),
    startupLabel ? null : powerConstrained || elapsedMs >= 60_000 ? 15_000 : 1000,
  )
  const duration = formatTurnDuration(now - startedAtMs)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
      <ActivityIndicator size="small" color={colors.muted} />
      <Text accessibilityRole="text" style={[styles.muted, { fontSize: 13 }]}>
        {startupLabel ? (
          uiText(startupLabel)
        ) : (
          <InterfaceText values={{ value0: duration }}>{'Working for {value0}'}</InterfaceText>
        )}
      </Text>
    </View>
  )
}
const parts = {
  Text: AssistantText,
  ToolGroup: WorkGroup,
  tools: {
    Fallback: ToolPart,
  },
  data: {
    by_name: {
      'dovo.attachments': AttachmentPart,
      'dovo.checkpoint': CheckpointPart,
      'dovo.reasoning': ReasoningPart,
      'dovo.compaction': CompactionPart,
      'dovo.turn-summary': TurnSummaryPart,
    },
  },
}
function UserText({ text }: { text: string }) {
  return <ThreadMarkdown text={text} plainText />
}
const userParts = {
  ...parts,
  Text: UserText,
}
const emptyKeptOpenTurns: ReadonlySet<string> = new Set()
const ConversationKeptOpenTurnsContext = createContext<ReadonlySet<string>>(emptyKeptOpenTurns)

const AssistantParts = memo(function AssistantParts({ footer = false }: { footer?: boolean }) {
  const { colors, styles } = useTheme()

  const id = useAuiState((state) => state.message.id)
  const content = useAuiState((state) => state.message.content)
  const presentation = useConversationPresentation(id)
  const turn = presentation?.groupTurn
  const turnId = presentation?.groupId ?? id
  const collapsed = useConversationSelector(
    useCallback((value) => value.collapsedTurns[turnId], [turnId]),
  )
  const toggleTurn = useConversationSelector((value) => value.toggleTurn)
  const keptOpenTurns = useContext(ConversationKeptOpenTurnsContext)
  const keptOpenWhileReading = keptOpenTurns.has(turnId)
  const open = !(collapsed ?? (turn?.status === 'completed' && !keptOpenWhileReading))
  const car = useCarMode()
  const { finalIndex, end } = turnPartBoundaries(
    content,
    turn?.status === 'running' || !presentation?.final,
  )
  if (footer)
    return (
      <>
        {(open || presentation?.footer ? content.slice(end) : []).map((_, index) => (
          <MessagePrimitive.PartByIndex key={end + index} index={end + index} components={parts} />
        ))}
      </>
    )
  if (!turn || car)
    return (
      <>
        {car && turn?.status === 'running' && !content.length ? (
          <WorkingIndicator turn={turn} />
        ) : (
          content
            .slice(0, end)
            .map((_, index) => (
              <MessagePrimitive.PartByIndex key={index} index={index} components={parts} />
            ))
        )}
      </>
    )
  const renderRange = (start: number, end: number) => {
    const elements = []
    for (let index = start; index < end; index++) {
      const part = content[index]
      if (part.type === 'tool-call') {
        const first = index
        index = toolPartGroupEnd(content, first, end)
        elements.push(
          <WorkGroup
            key={part.toolCallId}
            startIndex={first}
            endIndex={index}
            artifactsOnly={
              !open &&
              !content
                .slice(first, index + 1)
                .some((part) => part.type === 'tool-call' && part.isError)
            }
          >
            {Array.from({ length: index - first + 1 }, (_, offset) => (
              <MessagePrimitive.PartByIndex
                key={first + offset}
                index={first + offset}
                components={parts}
              />
            ))}
          </WorkGroup>,
        )
      } else {
        elements.push(<MessagePrimitive.PartByIndex key={index} index={index} components={parts} />)
      }
    }
    return elements
  }
  const seconds = Math.max(
    0,
    Math.round((Date.parse(turn.finishedAt ?? turn.startedAt) - Date.parse(turn.startedAt)) / 1000),
  )
  const duration = formatTurnDuration(seconds * 1000)
  const label =
    turn.status === 'running'
      ? 'Working…'
      : turn.status === 'completed'
        ? `Worked for ${duration}`
        : turn.status === 'failed'
          ? 'Turn failed'
          : 'Turn stopped'
  return (
    <>
      {presentation?.header && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ expanded: open }}
          onPress={() => toggleTurn(turnId, open)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8 }}
        >
          {(turn.status !== 'running' || content.length > 0 || !open) && (
            <Icon name={open ? 'down' : 'next'} size={14} color={colors.muted} />
          )}
          {turn.status === 'running' ? (
            <WorkingIndicator turn={turn} />
          ) : (
            <Text style={[styles.muted, { fontSize: 13 }]}>{label}</Text>
          )}
        </Pressable>
      )}
      {presentation?.header && providerRetryLabel(turn) && (
        <Text accessibilityLiveRegion="polite" style={[styles.muted, { fontSize: 13 }]}>
          {providerRetryLabel(turn)}
        </Text>
      )}
      {open
        ? renderRange(0, end)
        : foldedTurnPartRanges(content, finalIndex, end).flatMap((range) =>
            renderRange(range.start, range.end),
          )}
    </>
  )
})
const Message = memo(function Message() {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const id = useAuiState((state) => state.message.id)
  const pendingMessage = usePendingConversationMessage(id)
  const latest = useAuiState((state) => state.thread.messages.at(-1)?.id === state.message.id)
  const onRecentLayout = useConversationSelector((value) => value.onRecentLayout)
  const user = useAuiState((state) => state.message.role === 'user')
  const childResult = useConversationSelector(
    useCallback((value) => value.childResultIds.has(id), [id]),
  )
  const createdAt = useAuiState((state) => state.message.createdAt)
  const streaming = useAuiState((state) => state.message.status?.type === 'running')
  const presentation = useConversationPresentation(id)
  const keptOpenTurns = useContext(ConversationKeptOpenTurnsContext)
  const keptOpenWhileReading = presentation ? keptOpenTurns.has(presentation.groupId) : false
  const collapsed = useConversationSelector(
    useCallback(
      (value) => (presentation ? value.collapsedTurns[presentation.groupId] : undefined),
      [presentation?.groupId],
    ),
  )
  const hasFailure = useAuiState((state) =>
    state.message.content.some((part) => part.type === 'tool-call' && part.isError),
  )
  const hasRichResults = useAuiState((state) =>
    state.message.content.some(
      (part) => toolPartArtifacts(part).length > 0 || toolPartHasImages(part),
    ),
  )
  const showContent =
    hasFailure ||
    hasRichResults ||
    user ||
    !presentation?.groupTurn ||
    !(collapsed ?? (presentation.groupTurn.status === 'completed' && !keptOpenWhileReading)) ||
    presentation.final ||
    presentation.footer
  const text = useAuiState((state) =>
    state.message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n'),
  )
  const taskId = useConversationSelector((value) => value.task.id)
  const send = useConversationSelector((value) => value.send)
  const canSend = useConversationSelector((value) => value.actions?.canSend ?? false)
  const source = useConversationSelector(useCallback((value) => value.messageSources.get(id), [id]))
  const card = useConversationSelector(useCallback((value) => value.cards?.get(id), [id]))
  const watch = card ?? (user ? watchMessage({ id, text, source }) : null)
  const car = useCarMode()
  const showDirectorActivity = useContext(DirectorActivityContext)
  const [showActions, setShowActions] = useState(false)
  const time = createdAt && formatTime(createdAt, { hour: '2-digit', minute: '2-digit' })
  if (card === null || (!showContent && !presentation?.header)) return null
  return (
    <MessagePrimitive.Root
      onLayout={latest ? onRecentLayout : undefined}
      style={{
        gap: 4,
        marginBottom: 10,
        alignItems: user && !watch ? 'flex-end' : 'stretch',
      }}
    >
      {user && !watch && source && source.kind !== 'user' && (
        <MessageSource source={source} taskId={taskId} />
      )}
      {watch ? (
        <WatchMessageCard
          update={watch}
          taskId={taskId}
          compact={!showDirectorActivity}
          renderTitle={
            watch.kind === 'thread' && watch.thread
              ? (content) => (
                  <MessageSource
                    source={{
                      kind: 'thread',
                      runtimeId: watch.thread!.runtimeId,
                      ...(watch.thread!.runtimeIdentity
                        ? { runtimeIdentity: watch.thread!.runtimeIdentity }
                        : {}),
                      threadId: watch.thread!.threadId,
                      title: watch.title,
                      ...(watch.thread!.computerName
                        ? { computerName: watch.thread!.computerName }
                        : {}),
                    }}
                    taskId={taskId}
                    style={{ minHeight: 36, minWidth: 0, justifyContent: 'center' }}
                  >
                    {content}
                  </MessageSource>
                )
              : undefined
          }
        />
      ) : (
        <Pressable
          // Keep rich assistant text, links and tool controls independently accessible.
          // Grouping this whole gesture target hides native Markdown descendants on iOS.
          accessible={user}
          testID={user ? 'User message bubble' : undefined}
          onPress={() => setShowActions((value) => !value)}
          accessibilityHint={uiText('Tap to show message actions and time')}
          style={
            user
              ? {
                  alignSelf: 'flex-end',
                  maxWidth: '88%',
                  paddingHorizontal: 13,
                  paddingVertical: 9,
                  borderRadius: 18,
                  backgroundColor: colors.selection,
                  borderWidth: 1,
                  borderColor: colors.border,
                  gap: 4,
                }
              : {
                  gap: 5,
                }
          }
        >
          {childResult && (
            <Text style={[styles.muted, { fontSize: 12 }]}>
              <InterfaceText>{'Dovo child result'}</InterfaceText>
            </Text>
          )}
          {user ? <MessagePrimitive.Parts components={userParts} /> : <AssistantParts />}
        </Pressable>
      )}
      {pendingMessage?.message.id === id &&
        (pendingMessage.state === 'failed' ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 8,
            }}
          >
            <Text accessibilityRole="text" style={[styles.muted, { fontSize: 12 }]}>
              {uiText('Not confirmed')}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Retry')}
              accessibilityState={{ disabled: !canSend }}
              disabled={!canSend}
              hitSlop={6}
              onPress={() => send(undefined)}
              style={({ pressed }) => ({
                opacity: !canSend ? 0.45 : 1,
                backgroundColor: pressed ? colors.selection : 'transparent',
                borderRadius: 6,
                paddingVertical: 2,
                paddingHorizontal: 4,
              })}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: colors.accent,
                  textDecorationLine: 'underline',
                }}
              >
                {uiText('Retry')}
              </Text>
            </Pressable>
          </View>
        ) : (
          <Text
            accessibilityRole="text"
            style={[styles.muted, { fontSize: 12, paddingHorizontal: 8 }]}
          >
            {pendingMessage.state === 'saved'
              ? uiText('Saved · pending delivery')
              : pendingMessage.state === 'accepted'
                ? uiText('Accepted')
                : uiText('Sending…')}
          </Text>
        ))}
      {showContent && (showActions || !!watch) && !car && (user || !streaming) && (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            maxWidth: '100%',
            alignItems: 'center',
            gap: 2,
            paddingHorizontal: user ? 8 : 0,
            marginLeft: user ? 0 : -10,
          }}
        >
          {user && <Text style={[styles.muted, { fontSize: 13 }]}>{time}</Text>}
          {!!text && <MessageActions text={text} user={user} messageId={id} />}
          {!user && <Text style={[styles.muted, { fontSize: 13 }]}>{time}</Text>}
        </View>
      )}
      {!user && <AssistantParts footer />}
    </MessagePrimitive.Root>
  )
})
const messageComponents = { Message }
const messageKey = (id: string) => id
// Inverted lists anchor naturally at offset 0 (the visual bottom) when following.
// Keep native MVCP only while paused on earlier messages, skipping the live tail so
// in-place growth of the streaming message shifts the anchor view's origin.y by exact +dH.
// Disable MVCP during active drag/deceleration (while freezing live stream commits) so
// Fabric never cancels iOS UIScrollView velocity mid-flick and never jumps under a finger.
const readingPositionConfigs = [
  { minIndexForVisible: 0 },
  { minIndexForVisible: 1 },
  { minIndexForVisible: 2 },
] as const

const ConversationRow = memo(function ConversationRow({
  item,
  handoff,
  cellViews,
  scheduleRestore,
}: {
  item: string
  handoff: HarnessHandoffMarker | undefined
  cellViews: { current: Map<string, ComponentRef<typeof View>> }
  scheduleRestore: () => void
}) {
  const setRef = useCallback(
    (node: ComponentRef<typeof View> | null) => {
      if (node) cellViews.current.set(item, node)
      else cellViews.current.delete(item)
    },
    [cellViews, item],
  )
  return (
    <View collapsable={false} ref={setRef} onLayout={scheduleRestore}>
      {handoff && <HarnessHandoffDivider {...handoff} />}
      <ThreadPrimitive.Unstable_MessageById messageId={item} components={messageComponents} />
      <ConversationThreadActions messageId={item} />
    </View>
  )
})

function HarnessHandoffDivider({
  provider,
  label,
  previousProvider,
  previousLabel,
}: HarnessHandoffMarker) {
  const { colors } = useTheme()
  const name = label ?? providerDisplayName(provider)
  const previousName =
    previousLabel ?? (previousProvider ? providerDisplayName(previousProvider) : undefined)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 8 }}>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
      <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center', flexShrink: 1 }}>
        {previousName && previousName !== name ? (
          <InterfaceText values={{ value0: previousName, value1: name }}>
            {'Harness switched from {value0} to {value1}'}
          </InterfaceText>
        ) : (
          <InterfaceText values={{ value0: name }}>{'Continued with {value0}'}</InterfaceText>
        )}
      </Text>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
    </View>
  )
}

export function Conversation({
  setup,
  startModes,
  bottomInset = 0,
  showFailure = true,
  children,
}: {
  setup?: ReactNode
  startModes?: ReactNode
  bottomInset?: number
  showFailure?: boolean
  children?: ReactNode
}) {
  const uiText = useInterfaceText()

  const { colors, styles, reduceMotion } = useTheme()

  const history = useConversationSelector((value) => value.history)
  const task = useConversationSelector((value) => value.task)
  const presentation = useConversationSelector((value) => value.presentation)
  const legacyEvents = useConversationSelector((value) => value.legacyEvents)
  const announcementSteps = useConversationSelector((value) => value.announcementSteps)
  const activityError = useConversationSelector((value) => value.activityError)
  const visible = useConversationSelector((value) => value.visible)
  const followRequest = useConversationSelector((value) => value.followRequest)
  const recentReady = useConversationSelector((value) => value.recentReady)
  const onRecentLayout = useConversationSelector((value) => value.onRecentLayout)
  const setScrollFrozen = useConversationSelector((value) => value.setScrollFrozen)
  const bookmarks = history.bookmarks
  const car = useCarMode()
  const directorActive = isDirector(task)
  const [showDirectorActivity, setShowDirectorActivity] = useState(false)
  const activityVisible = !directorActive || showDirectorActivity
  const {
    activeId,
    connected,
    connection,
    project,
    acpInstallations,
    scopedDefaults,
    workspaceAgents,
    needsYou,
  } = useRuntimeSelector(
    useCallback(
      (runtime) => {
        const snap = runtime.snapshot
        const tasks = snap?.workspace?.tasks ?? []
        return {
          activeId: runtime.activeId,
          connected: runtime.connected,
          connection: runtime.connection,
          project: snap?.workspace?.repositories?.find((repo) => repo.id === task.repositoryId),
          acpInstallations: snap?.acpInstallations,
          scopedDefaults: snap?.defaults,
          workspaceAgents: snap?.workspace?.agents,
          needsYou: Boolean(
            snap &&
            ((snap.approvals ?? []).some((item) => taskInputVisible(tasks, task.id, item)) ||
              (snap.questions ?? []).some(
                (item) => item.routing !== 'parent' && taskInputVisible(tasks, task.id, item),
              ) ||
              (snap.secureInputs ?? []).some((item) => taskInputVisible(tasks, task.id, item))),
          ),
        }
      },
      [task.repositoryId, task.id],
    ),
    sameRuntimeFields,
  )
  const handoffAgents = useMemo(
    () =>
      resolveScopedAgents(scopedDefaults, task.bot ? undefined : project, workspaceAgents ?? []),
    [scopedDefaults, task.bot, project, workspaceAgents],
  )
  const handoffs = useMemo(
    () =>
      conversationHarnessHandoffs(task, history.hasMore, undefined, {
        agents: handoffAgents,
        acpInstallations,
      }),
    [
      task.messages,
      task.turns,
      task.harnessHandoff,
      task.harness,
      task.agentId,
      history.hasMore,
      handoffAgents,
      acpInstallations,
    ],
  )
  const reveal = useMessageReveal()
  const positionKey = JSON.stringify([connection?.address, connection?.token, task.id])
  const messageIds = unstable_useThreadMessageIds()
  const messageCount = messageIds.length
  const emptyDraft =
    task.status === 'draft' &&
    !messageCount &&
    !task.queue?.length &&
    !task.turns?.length &&
    !history.hasMore &&
    !history.error &&
    !history.cacheError &&
    !activityError
  const newestFirst = useMemo(() => [...messageIds].reverse(), [messageIds])
  const runningMessageIds = useMemo(() => {
    const active = new Set<string>()
    for (const turn of task.turns ?? []) {
      if (turn.status === 'running' && turn.assistantId) active.add(turn.assistantId)
    }
    if (presentation) {
      for (const [messageId, item] of presentation) {
        if (item.final && item.groupTurn?.status === 'running') active.add(messageId)
      }
    }
    return active
  }, [task.turns, presentation])
  const preserveReadingPosition =
    readingPositionConfigs[invertedReadingAnchorMinIndex(newestFirst, runningMessageIds)]!
  const list = useRef<RNFlatList<string>>(null)
  const viewportView = useRef<ComponentRef<typeof View>>(null)
  const viewport = useMemo(
    () =>
      createNotificationViewport((callback) => {
        viewportView.current?.measureInWindow?.((x, y, width, height) =>
          callback({ x, y, width, height }),
        )
      }),
    [],
  )
  const scroll = useMemo(() => createConversationScroll({ inverted: true }), [positionKey])
  const [following, setFollowing] = useApplicationState(true)
  const followingRef = useRef(following)
  followingRef.current = following
  const [keptOpenState, setKeptOpenState] = useState(() =>
    createKeptOpenTurnGroupsState(positionKey),
  )
  const nextKeptOpen = nextKeptOpenTurnGroups(keptOpenState, positionKey, presentation, following)
  if (nextKeptOpen !== keptOpenState) setKeptOpenState(nextKeptOpen)
  const keptOpenTurns = nextKeptOpen.kept
  const latestAssistantSignal = useMemo(() => {
    for (let i = task.messages.length - 1; i >= 0; i--) {
      const msg = task.messages[i]
      if (msg?.role === 'assistant' && msg.text && msg.audience !== 'agent')
        return `${msg.id}:${msg.text.length}`
    }
    return ''
  }, [task.messages])
  const lastSeenSignalRef = useRef({ key: positionKey, signal: latestAssistantSignal })
  const [hasNewReply, setHasNewReply] = useState(false)
  useEffect(() => {
    if (lastSeenSignalRef.current.key !== positionKey || following) {
      lastSeenSignalRef.current = { key: positionKey, signal: latestAssistantSignal }
      setHasNewReply(false)
      return
    }
    if (latestAssistantSignal && latestAssistantSignal !== lastSeenSignalRef.current.signal) {
      setHasNewReply(true)
    }
  }, [positionKey, following, latestAssistantSignal])
  const [scrolling, setScrolling] = useState(false)
  const scrollingRef = useRef(false)
  const draggingRef = useRef(false)
  const [streamFrozen, setStreamFrozen] = useState(false)
  const streamFrozenRef = useRef(false)
  const setScrollFrozenRef = useRef(setScrollFrozen)
  setScrollFrozenRef.current = setScrollFrozen
  const unfreezeFrame = useRef<number | null>(null)
  const unfreezeSecondFrame = useRef<number | null>(null)
  const momentumFallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const momentumIdleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const clearMomentumFallback = useCallback(() => {
    if (momentumFallback.current !== undefined) {
      clearTimeout(momentumFallback.current)
      momentumFallback.current = undefined
    }
  }, [])
  const clearMomentumIdle = useCallback(() => {
    if (momentumIdleTimer.current !== undefined) {
      clearTimeout(momentumIdleTimer.current)
      momentumIdleTimer.current = undefined
    }
  }, [])
  const cancelUnfreeze = useCallback(() => {
    if (unfreezeFrame.current !== null) {
      cancelAnimationFrame(unfreezeFrame.current)
      unfreezeFrame.current = null
    }
    if (unfreezeSecondFrame.current !== null) {
      cancelAnimationFrame(unfreezeSecondFrame.current)
      unfreezeSecondFrame.current = null
    }
  }, [])
  const syncStreamFrozen = useCallback(
    (next: boolean) => {
      cancelUnfreeze()
      if (streamFrozenRef.current === next) return
      streamFrozenRef.current = next
      setStreamFrozen(next)
      setScrollFrozenRef.current?.(next)
    },
    [cancelUnfreeze],
  )
  const syncFollowing = useCallback(
    (next: boolean) => {
      if (followingRef.current === next) return
      followingRef.current = next
      setFollowing(next)
    },
    [setFollowing],
  )
  const syncScrolling = useCallback((next: boolean) => {
    if (scrollingRef.current === next) return
    scrollingRef.current = next
    setScrolling(next)
  }, [])
  // Keep stream updates frozen through the commit that re-enables native MVCP so
  // RCTScrollViewComponentView.updateProps mounts MVCP before buffered tokens grow the list.
  useEffect(() => {
    if (scrolling || !streamFrozen) return
    if (following) {
      syncStreamFrozen(false)
      return
    }
    cancelUnfreeze()
    unfreezeFrame.current = requestAnimationFrame(() => {
      unfreezeFrame.current = null
      unfreezeSecondFrame.current = requestAnimationFrame(() => {
        unfreezeSecondFrame.current = null
        if (!scrollingRef.current) syncStreamFrozen(false)
      })
    })
    return cancelUnfreeze
  }, [scrolling, streamFrozen, following, cancelUnfreeze, syncStreamFrozen])
  const [settledBottomInset, setSettledBottomInset] = useState(bottomInset)
  if (!streamFrozen && settledBottomInset !== bottomInset) setSettledBottomInset(bottomInset)
  const listBottomInset = streamFrozen ? settledBottomInset : bottomInset
  const [revealStatus, setRevealStatus] = useApplicationState({
    key: '',
    message: '',
    failed: false,
  })
  const frame = useRef<number | null>(null)
  const pendingOffset = useRef<number | undefined>(undefined)
  const indexRetry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const restoreFrame = useRef<number | undefined>(undefined)
  const restoreStep = useRef<() => void>(() => {})
  const restoration = useRef<
    | {
        key: string
        position: ConversationReadingPosition
        started: boolean
        attempts: number
        stable: number
        search?: boolean
      }
    | undefined
  >(undefined)
  const historyInteraction = useRef(false)
  const hadMessages = useRef({ key: positionKey, value: messageCount > 0 })
  const offset = useRef(0)
  const offsetScope = useRef(positionKey)
  const cellViews = useRef(new Map<string, ComponentRef<typeof View>>())
  const visibleIds = useRef<string[]>([])
  const replySignal = useRef({ key: positionKey, signal: latestAssistantSignal })
  const pendingReply = useRef<string | undefined>(undefined)
  const reportVisibleReply = () => {
    if (!pendingReply.current || !visibleIds.current.includes(pendingReply.current)) return
    pendingReply.current = undefined
    markMobileResume('visible-live-reply')
  }
  useEffect(() => {
    const previous = replySignal.current
    replySignal.current = { key: positionKey, signal: latestAssistantSignal }
    if (!visible || !connected || previous.key !== positionKey || !latestAssistantSignal) {
      pendingReply.current = undefined
      return
    }
    if (previous.signal !== latestAssistantSignal)
      pendingReply.current = latestAssistantSignal.slice(0, latestAssistantSignal.lastIndexOf(':'))
    if (pendingReply.current) {
      const frame = requestAnimationFrame(reportVisibleReply)
      return () => cancelAnimationFrame(frame)
    }
  }, [visible, connected, positionKey, latestAssistantSignal])
  const currentScope = useRef({ key: positionKey, visible })
  currentScope.current = { key: positionKey, visible }
  const retryTrim = useRef<() => void>(() => {})
  const cancelRestore = useCallback(() => {
    restoration.current = undefined
    if (restoreFrame.current !== undefined) cancelAnimationFrame(restoreFrame.current)
    restoreFrame.current = undefined
    retryTrim.current()
  }, [])
  const scheduleRestore = useCallback(() => {
    if (!restoration.current || restoreFrame.current !== undefined) return
    restoreFrame.current = requestAnimationFrame(() => {
      restoreFrame.current = undefined
      restoreStep.current()
    })
  }, [])
  const cancelMove = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    pendingOffset.current = undefined
    clearTimeout(indexRetry.current)
    indexRetry.current = undefined
    clearMomentumFallback()
    clearMomentumIdle()
  }, [clearMomentumFallback, clearMomentumIdle])
  useEffect(
    () => () => {
      cancelMove()
      cancelUnfreeze()
      setScrollFrozenRef.current?.(false)
      viewport.cancel()
    },
    [cancelMove, cancelUnfreeze, viewport],
  )
  const move = useCallback((offset: number | undefined) => {
    if (offset === undefined) return
    pendingOffset.current = offset
    // Streaming and Markdown measurements can arrive together. Apply only the latest extent per frame.
    if (frame.current !== null) return
    frame.current = requestAnimationFrame(() => {
      frame.current = null
      if (pendingOffset.current !== undefined)
        list.current?.scrollToOffset({ offset: pendingOffset.current, animated: false })
      pendingOffset.current = undefined
    })
  }, [])
  const latest = useCallback(() => {
    draggingRef.current = false
    clearMomentumFallback()
    clearMomentumIdle()
    cancelRestore()
    cancelMove()
    offset.current = 0
    move(scroll.latest() ?? 0)
    syncScrolling(false)
    syncStreamFrozen(false)
    syncFollowing(true)
  }, [
    clearMomentumFallback,
    clearMomentumIdle,
    cancelRestore,
    cancelMove,
    move,
    scroll,
    syncScrolling,
    syncStreamFrozen,
    syncFollowing,
  ])
  const previousFollow = useRef({ key: positionKey, value: followRequest })
  useEffect(() => {
    const before = previousFollow.current
    previousFollow.current = { key: positionKey, value: followRequest }
    // A new send/jump owns positioning; mounting a thread does not imply a new jump.
    if (before.key === positionKey && before.value !== followRequest) latest()
  }, [positionKey, followRequest, latest])
  useLayoutEffect(() => {
    cancelRestore()
    cancelMove()
    historyInteraction.current = false
    if (offsetScope.current !== positionKey) {
      offsetScope.current = positionKey
      offset.current = 0
      hadMessages.current = { key: positionKey, value: false }
    }
    if (!visible) {
      syncStreamFrozen(false)
      return
    }
    latest()
    return cancelRestore
  }, [positionKey, visible, latest, cancelMove, cancelRestore, syncStreamFrozen])
  useLayoutEffect(() => {
    const hasMessages = messageCount > 0
    const previous = hadMessages.current
    hadMessages.current = { key: positionKey, value: hasMessages }
    if (
      visible &&
      hasMessages &&
      (previous.key !== positionKey || !previous.value) &&
      scroll.following &&
      !historyInteraction.current &&
      !restoration.current
    )
      move(0)
  }, [positionKey, visible, messageCount, scroll, move])
  useEffect(() => {
    if (!visible || !recentReady || reveal?.scope !== positionKey) return
    draggingRef.current = false
    cancelRestore()
    cancelMove()
    scroll.pause()
    syncScrolling(false)
    syncStreamFrozen(false)
    syncFollowing(false)
    const position: ConversationReadingPosition = {
      anchorId: reveal.messageId,
      anchorOffset: 0,
      scrollOffset: offset.current,
      atEnd: false,
    }
    restoration.current = { key: positionKey, position, started: false, attempts: 0, stable: 0 }
    restoration.current.search = true
    setRevealStatus({
      key: positionKey,
      message: 'Finding message in conversation history…',
      failed: false,
    })
    consumeMessageReveal(reveal)
    if (history.hasMore && !history.busy && connected) void history.load()
    scheduleRestore()
  }, [
    reveal,
    visible,
    recentReady,
    positionKey,
    cancelRestore,
    cancelMove,
    scroll,
    syncFollowing,
    syncScrolling,
    syncStreamFrozen,
    history.hasMore,
    history.busy,
    history.load,
    connected,
    scheduleRestore,
  ])
  restoreStep.current = () => {
    const pending = restoration.current
    if (!pending || pending.key !== positionKey || !visible) return
    const index = newestFirst.indexOf(pending.position.anchorId ?? '')
    if (index < 0) {
      if (history.hasMore && connected && !history.error) return
      if (pending.search)
        setRevealStatus({
          key: positionKey,
          message: connected
            ? history.error || 'This message is no longer available.'
            : 'Reconnect this computer to open the message.',
          failed: true,
        })
      move(pending.position.scrollOffset)
      cancelRestore()
      return
    }
    if (!pending.started) {
      pending.started = true
      list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 })
    }
    pending.attempts++
    const cell = cellViews.current.get(newestFirst[index])
    if (!cell || !viewportView.current) {
      if (pending.attempts >= 60) {
        if (pending.search)
          setRevealStatus({
            key: positionKey,
            message: 'Could not show this message. Open the search result again to retry.',
            failed: true,
          })
        move(pending.position.scrollOffset)
        cancelRestore()
      } else scheduleRestore()
      return
    }
    viewportView.current.measureInWindow((_x, viewportY) =>
      cell.measureInWindow((_cx, cellY) => {
        if (restoration.current !== pending || !Number.isFinite(cellY - viewportY)) return
        const target = readingPositionOffset(
          offset.current,
          cellY - viewportY,
          pending.position.anchorOffset,
          true,
        )
        if (Math.abs(target - offset.current) > 1) {
          pending.stable = 0
          move(target)
        } else pending.stable++
        if (pending.stable >= 3 || pending.attempts >= 60) {
          if (pending.search)
            setRevealStatus({
              key: positionKey,
              message:
                pending.stable >= 3
                  ? ''
                  : 'Could not show this message. Open the search result again to retry.',
              failed: pending.stable < 3,
            })
          cancelRestore()
        } else scheduleRestore()
      }),
    )
  }
  useEffect(() => {
    const pending = restoration.current
    if (!pending) return
    if (
      !newestFirst.includes(pending.position.anchorId ?? '') &&
      history.hasMore &&
      !history.busy &&
      !history.error &&
      connected
    )
      void history.load()
    else scheduleRestore()
  }, [
    newestFirst,
    history.hasMore,
    history.busy,
    history.error,
    history.load,
    connected,
    scheduleRestore,
  ])
  const retention = useRef({ history, newestFirst })
  retention.current = { history, newestFirst }
  const trimTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const scheduleTrim = useCallback(() => {
    clearTimeout(trimTimer.current)
    trimTimer.current = setTimeout(() => {
      if (restoration.current || !currentScope.current.visible) return
      const { history, newestFirst } = retention.current
      if (history.busy) return
      const oldestVisible = visibleIds.current.reduce(
        (index, id) => Math.max(index, newestFirst.indexOf(id)),
        -1,
      )
      // Protect some rows beyond the viewport as well as the active reading anchor.
      if (oldestVisible >= 0)
        history.trim(newestFirst[Math.min(newestFirst.length - 1, oldestVisible + 50)])
    }, 1000)
  }, [])
  retryTrim.current = scheduleTrim
  useEffect(() => {
    if (visible && !history.busy) scheduleTrim()
    return () => clearTimeout(trimTimer.current)
  }, [positionKey, visible, history.busy, messageCount, scheduleTrim])
  const viewability = useRef(
    ({ viewableItems }: { viewableItems: Array<{ item: string; isViewable: boolean }> }) => {
      visibleIds.current = viewableItems.filter((item) => item.isViewable).map((item) => item.item)
      reportVisibleReply()
      scheduleTrim()
    },
  )
  const renderMessage = useCallback(
    ({ item }: { item: string }) => (
      <ConversationRow
        item={item}
        handoff={handoffs.before.get(item)}
        cellViews={cellViews}
        scheduleRestore={scheduleRestore}
      />
    ),
    [scheduleRestore, handoffs.before],
  )
  const scrollEnv = useRef({
    visible,
    recentReady,
    connected,
    history,
    scroll,
    messageCount,
    onRecentLayout,
    reduceMotion,
  })
  scrollEnv.current = {
    visible,
    recentReady,
    connected,
    history,
    scroll,
    messageCount,
    onRecentLayout,
    reduceMotion,
  }
  const handleEndReached = useCallback(() => {
    const { visible, recentReady, connected, history, scroll } = scrollEnv.current
    // Native end events during measurement must not drain older history.
    // Additional pages follow an actual reader interaction with the list.
    if (
      visible &&
      historyInteraction.current &&
      !scroll.following &&
      recentReady &&
      history.hasMore &&
      !history.busy &&
      !history.error &&
      connected
    )
      void history.load()
  }, [])
  const handleScrollToIndexFailed = useCallback(
    ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
      const { scroll, reduceMotion } = scrollEnv.current
      if (restoration.current) {
        restoration.current.started = false
        list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })
        scheduleRestore()
        return
      }
      if (scroll.following) {
        latest()
        return
      }
      list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false })
      indexRetry.current = setTimeout(
        () =>
          list.current?.scrollToIndex({
            index,
            animated: !reduceMotion,
            viewPosition: 0.3,
          }),
        100,
      )
    },
    [latest, scheduleRestore],
  )
  const handleContentSizeChange = useCallback(
    (_width: number, height: number) => {
      viewport.scheduleRefresh()
      move(scrollEnv.current.scroll.content(height))
      scheduleRestore()
    },
    [viewport, move, scheduleRestore],
  )
  const handleLayout = useCallback(
    ({ nativeEvent }: { nativeEvent: { layout: { height: number } } }) => {
      viewport.refresh()
      move(scrollEnv.current.scroll.viewport(nativeEvent.layout.height))
      scheduleRestore()
      if (!scrollEnv.current.messageCount) scrollEnv.current.onRecentLayout()
    },
    [viewport, move, scheduleRestore],
  )
  const scheduleMomentumIdle = useCallback(() => {
    clearMomentumIdle()
    // Failsafe if UIKit drops onMomentumScrollEnd after momentum finishes.
    momentumIdleTimer.current = setTimeout(() => {
      momentumIdleTimer.current = undefined
      if (draggingRef.current || !scrollingRef.current) return
      scrollEnv.current.scroll.endInteraction(offset.current)
      syncFollowing(scrollEnv.current.scroll.following)
      syncScrolling(false)
      viewport.refresh()
    }, 400)
  }, [clearMomentumIdle, syncFollowing, syncScrolling, viewport])
  const handleScrollBeginDrag = useCallback(() => {
    historyInteraction.current = true
    draggingRef.current = true
    cancelRestore()
    cancelMove()
    scrollEnv.current.scroll.beginInteraction()
    syncStreamFrozen(true)
    syncScrolling(true)
  }, [cancelRestore, cancelMove, syncStreamFrozen, syncScrolling])
  const handleMomentumScrollBegin = useCallback(() => {
    draggingRef.current = false
    clearMomentumFallback()
    scrollEnv.current.scroll.beginMomentum()
    const active = scrollEnv.current.scroll.interacting
    if (active) {
      syncStreamFrozen(true)
      scheduleMomentumIdle()
    } else {
      clearMomentumIdle()
    }
    syncScrolling(active)
  }, [
    clearMomentumFallback,
    clearMomentumIdle,
    scheduleMomentumIdle,
    syncStreamFrozen,
    syncScrolling,
  ])
  const recordScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { visible, scroll } = scrollEnv.current
      viewport.scheduleRefresh()
      offset.current = nativeEvent.contentOffset.y
      scroll.scroll(nativeEvent.contentOffset.y)
      syncFollowing(scroll.following)
      if (!draggingRef.current && scrollingRef.current) scheduleMomentumIdle()
      if (visible && scroll.anchored && !restoration.current && nativeEvent.contentOffset.y > 1)
        move(0)
    },
    [viewport, syncFollowing, scheduleMomentumIdle, move],
  )
  const handleScrollEndDrag = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { scroll } = scrollEnv.current
      draggingRef.current = false
      offset.current = nativeEvent.contentOffset.y
      scroll.endDrag(
        nativeEvent.contentOffset.y,
        nativeEvent.velocity?.y,
        nativeEvent.targetContentOffset?.y,
      )
      syncFollowing(scroll.following)
      clearMomentumFallback()
      clearMomentumIdle()
      if (scroll.interacting) {
        syncScrolling(true)
        // If UIKit decides not to decelerate after announcing a small velocity, settle MVCP cleanly.
        momentumFallback.current = setTimeout(() => {
          momentumFallback.current = undefined
          scrollEnv.current.scroll.settleDragFallback(offset.current)
          syncFollowing(scrollEnv.current.scroll.following)
          syncScrolling(false)
          viewport.refresh()
        }, 150)
      } else {
        syncScrolling(false)
        viewport.refresh()
      }
    },
    [clearMomentumFallback, clearMomentumIdle, syncFollowing, syncScrolling, viewport],
  )
  const endInteraction = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { scroll } = scrollEnv.current
      draggingRef.current = false
      clearMomentumFallback()
      clearMomentumIdle()
      offset.current = nativeEvent.contentOffset.y
      scroll.endInteraction(nativeEvent.contentOffset.y)
      syncFollowing(scroll.following)
      syncScrolling(false)
      viewport.refresh()
    },
    [clearMomentumFallback, clearMomentumIdle, syncFollowing, syncScrolling, viewport],
  )
  const chrome = useChromeInsets()
  const revealing = revealStatus.key === positionKey && !!revealStatus.message
  const pinnedBar = revealing || bookmarks.length > 0
  // Pinned bars start below a floating header, which leaves the list clear of it.
  const topInset = pinnedBar ? 0 : chrome.top
  const contentContainerStyle = useMemo(
    () => [
      styles.content,
      emptyDraft && { flexGrow: 1 },
      {
        // Status pills and the floating Liquid Glass composer sit over the list.
        paddingTop: listBottomInset > 0 ? listBottomInset + 14 : 44,
        paddingHorizontal: 20,
        // Inverted: the bottom padding is what the reader sees above the oldest message.
        paddingBottom: topInset + 12,
      },
    ],
    [styles.content, emptyDraft, listBottomInset, topInset],
  )
  const listEmpty = useMemo(
    () =>
      emptyDraft ? (
        // FlatList applies its inversion and measurement props to this native view.
        <View style={{ flex: 1 }}>
          {task.bot ? (
            <View style={{ gap: 8, padding: 16 }}>
              <Text style={styles.title}>{task.title}</Text>
              <Text>{task.bot.role}</Text>
              <Text>
                <InterfaceText>{'Send a message to this Bot to start work.'}</InterfaceText>
              </Text>
            </View>
          ) : (
            <TaskEmptyState
              startModes={startModes}
              projectName={project?.kind !== 'scratch' ? project?.name : undefined}
            />
          )}
        </View>
      ) : undefined,
    [emptyDraft, task.bot, task.title, styles.title, startModes, project?.kind, project?.name],
  )
  const showHistoryBusy = history.busy && (!following || !messageCount)
  const firstReply = useTemporaryFirstReplyStatus()
  const listFooter = useMemo(
    () => (
      <View
        collapsable={false}
        style={{ padding: 12, minHeight: 44, alignItems: 'center', gap: 6 }}
      >
        {!task.bot && task.autoProjectFallback && (
          <Text style={[styles.muted, { fontSize: 12 }]}>
            <InterfaceText>
              {'Scope found no matching project; continued without a project.'}
            </InterfaceText>
          </Text>
        )}
        {showHistoryBusy && <ActivityIndicator size="small" color={colors.muted} />}
        {history.hasMore && !!history.error && (
          <Action
            label={uiText('Retry older messages')}
            variant="ghost"
            disabled={history.busy || !connected}
            onPress={() => void history.retryOlderPage()}
          />
        )}
        {!!history.error && <Text style={styles.error}>{history.error}</Text>}
        {!!history.cacheError && <Text style={styles.error}>{history.cacheError}</Text>}
      </View>
    ),
    [
      task.bot,
      task.autoProjectFallback,
      styles.muted,
      styles.error,
      showHistoryBusy,
      colors.muted,
      history.hasMore,
      history.error,
      history.busy,
      history.retryOlderPage,
      history.cacheError,
      connected,
      uiText,
    ],
  )
  const listHeader = useMemo(
    () => (
      <View
        style={{
          gap: 10,
        }}
      >
        {handoffs.latest && <HarnessHandoffDivider {...handoffs.latest} />}
        {firstReply?.status && (
          <View
            accessibilityRole="text"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingVertical: 4,
            }}
          >
            <Text style={[styles.muted, { fontSize: 13, flex: 1 }]}>{firstReply.status.label}</Text>
            {firstReply.status.canRefreshConversation && (
              <Action
                label={uiText('Refresh conversation')}
                variant="ghost"
                disabled={firstReply.refreshing || !connected}
                onPress={() => void firstReply.refreshConversation()}
              />
            )}
          </View>
        )}
        <ConversationThreadActions />
        {!car && activityVisible && (
          <TaskActivity task={task} events={legacyEvents} error={activityError} />
        )}
        {!car && visible && !task.replica && (
          <ThreadMcpSignIn taskId={task.id} status={task.status} />
        )}
        {showFailure && (task.error || task.status === 'failed') && <FailedTaskRetry task={task} />}
        {directorActive && !car && (
          <DirectorStatusLine
            task={task}
            showActivity={showDirectorActivity}
            onToggleActivity={() => setShowDirectorActivity((value) => !value)}
          />
        )}
        {/* The inverted list's header follows the latest message. Expanded task panels
        share its scroll space, leaving the composer outside the scroll view. */}
        {children && <View style={{ marginHorizontal: -20, gap: 6 }}>{children}</View>}
      </View>
    ),
    [
      handoffs.latest,
      firstReply,
      styles.muted,
      uiText,
      connected,
      car,
      activityVisible,
      directorActive,
      showDirectorActivity,
      task,
      legacyEvents,
      activityError,
      visible,
      showFailure,
      children,
    ],
  )
  const conversation = (
    <ThreadPrimitive.Root
      style={{
        flex: 1,
      }}
    >
      {pinnedBar && <View style={{ height: chrome.top }} />}
      {revealing && (
        <Text
          accessibilityRole={revealStatus.failed ? 'alert' : 'status'}
          style={revealStatus.failed ? styles.error : styles.muted}
        >
          {revealStatus.message}
        </Text>
      )}
      {!!bookmarks.length && (
        <ScrollView
          horizontal
          persistentScrollbar={false}
          style={{ flexGrow: 0, flexShrink: 0 }}
          accessibilityLabel={uiText('Bookmarked replies')}
          contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 5 }}
        >
          {bookmarks.map((messageId, position) => (
            <Pressable
              key={messageId}
              accessibilityRole="button"
              accessibilityLabel={uiText('Jump to bookmarked reply {value0}', {
                value0: position + 1,
              })}
              onPress={() => {
                historyInteraction.current = true
                draggingRef.current = false
                cancelRestore()
                cancelMove()
                scroll.pause()
                syncScrolling(false)
                syncStreamFrozen(false)
                syncFollowing(false)
                const index = newestFirst.indexOf(messageId)
                if (index >= 0) {
                  list.current?.scrollToIndex({ index, animated: !reduceMotion, viewPosition: 0.3 })
                } else {
                  // Reuse history-aware restoration to seek a bookmark whose body was released.
                  restoration.current = {
                    key: positionKey,
                    position: {
                      anchorId: messageId,
                      anchorOffset: 0,
                      scrollOffset: offset.current,
                      atEnd: false,
                    },
                    started: false,
                    attempts: 0,
                    stable: 0,
                  }
                  if (history.hasMore && !history.busy && connected) void history.load()
                  scheduleRestore()
                }
              }}
              style={{
                minHeight: 44,
                justifyContent: 'center',
                paddingHorizontal: 8,
                paddingVertical: 5,
                borderRadius: 8,
                backgroundColor: colors.elevated,
              }}
            >
              <Text style={styles.muted}>★ {position + 1}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      <NotificationViewportContext.Provider value={viewport}>
        <View
          ref={viewportView}
          collapsable={false}
          style={{ flex: 1 }}
          onLayout={viewport.refresh}
        >
          {emptyDraft && !task.bot && !!startModes && !newestFirst.length ? (
            <ScrollView
              testID="Conversation messages"
              keyboardShouldPersistTaps="handled"
              contentInsetAdjustmentBehavior="automatic"
              scrollIndicatorInsets={{
                bottom: Math.max(0, bottomInset - chrome.bottom),
                right: 1,
              }}
              style={{ flex: 1 }}
              contentContainerStyle={{
                ...visibleFill({ top: topInset, bottom: chrome.bottom }),
                justifyContent: 'center',
                paddingTop: 12,
                paddingHorizontal: 16,
                paddingBottom: bottomInset > 0 ? bottomInset + 12 : 12,
                gap: 12,
              }}
            >
              <View style={{ width: '100%', alignItems: 'center' }}>
                <TaskEmptyState
                  startModes={startModes}
                  projectName={project?.kind !== 'scratch' ? project?.name : undefined}
                />
              </View>
              {children && (
                <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center', gap: 6 }}>
                  {children}
                </View>
              )}
            </ScrollView>
          ) : (
            <DirectorActivityContext.Provider value={activityVisible}>
              <ConversationKeptOpenTurnsContext.Provider value={keptOpenTurns}>
                <ClearScrollEdge bottom>
                  <FlatList
                    key={positionKey}
                    data={newestFirst}
                    inverted
                    renderItem={renderMessage}
                    onViewableItemsChanged={viewability.current}
                    keyExtractor={messageKey}
                    maintainVisibleContentPosition={
                      following || scrolling ? undefined : preserveReadingPosition
                    }
                    initialNumToRender={10}
                    maxToRenderPerBatch={3}
                    updateCellsBatchingPeriod={60}
                    windowSize={7}
                    removeClippedSubviews={Platform.OS === 'android'}
                    onEndReached={handleEndReached}
                    onEndReachedThreshold={0.5}
                    ref={list}
                    onScrollToIndexFailed={handleScrollToIndexFailed}
                    testID="Conversation messages"
                    // Offset zero is the latest reply, independent of older Markdown measurements.
                    onContentSizeChange={handleContentSizeChange}
                    onLayout={handleLayout}
                    onScrollBeginDrag={handleScrollBeginDrag}
                    onMomentumScrollBegin={handleMomentumScrollBegin}
                    onScroll={recordScroll}
                    onScrollEndDrag={handleScrollEndDrag}
                    onMomentumScrollEnd={endInteraction}
                    scrollEventThrottle={16}
                    keyboardDismissMode="interactive"
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={contentContainerStyle}
                    // UIKit would inset the wrong ends of a flipped list, so both are set by hand.
                    contentInsetAdjustmentBehavior="never"
                    automaticallyAdjustContentInsets={false}
                    automaticallyAdjustsScrollIndicatorInsets={false}
                    scrollIndicatorInsets={{ top: listBottomInset, bottom: topInset, right: 1 }}
                    ListEmptyComponent={listEmpty}
                    ListFooterComponent={listFooter}
                    ListHeaderComponent={listHeader}
                  />
                </ClearScrollEdge>
              </ConversationKeptOpenTurnsContext.Provider>
            </DirectorActivityContext.Provider>
          )}
        </View>
      </NotificationViewportContext.Provider>
      {/* Floating status stack just above the composer. */}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          bottom: bottomInset > 0 ? bottomInset + 8 : 4,
          left: 0,
          right: 0,
          alignItems: 'center',
          gap: 8,
        }}
      >
        <ConnectionPill runtimeId={activeId} />
        {!following && (
          <Pill
            testID="Latest message"
            icon="down"
            label={
              needsYou
                ? uiText('Needs you')
                : hasNewReply
                  ? uiText('New reply')
                  : uiText('Latest message')
            }
            onPress={latest}
          />
        )}
      </View>
    </ThreadPrimitive.Root>
  )
  return (
    <>
      <TurnAnnouncer
        key={positionKey}
        scope={positionKey}
        task={task}
        steps={announcementSteps}
        active={visible && recentReady && connected}
      />
      {conversation}
      {setup && (
        <View
          style={{ paddingHorizontal: 12, paddingBottom: bottomInset > 0 ? bottomInset + 4 : 4 }}
        >
          {setup}
        </View>
      )}
    </>
  )
}
