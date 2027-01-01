import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  formatDateTime,
  useAppPreferences,
  useToast,
  completedStreamingText,
  responses,
  type Task,
  type TaskTurn,
  type useWorkspace,
} from '@dovo/studio-core'
import {
  responseReply,
  responseSelectionReply,
  parseUserMessageQuotes,
  artifactReferences,
  watchMessage,
  hasToolImages,
  turnSummary,
  type ConversationTurn,
  type PendingMessage,
  type recentTools,
} from '@dovo/protocol'
import { WatchMessageCard } from './watch-message'
import { MessageSource } from './message-source'
import { Message, MessageAction, MessageContent } from '@dovo/studio-ui'
import { TaskMessageResponse } from './task-message-response'
import { Quote, Reply, Star } from 'lucide-react'
import { threadTimeline, finalReplyIndex } from './thread-timeline'
import { TurnCheckpoint } from './turn-checkpoint'
import { MessageAttachments } from '../composer/message-attachments'
import { MessageCopy } from './message-copy'
import { MessageMoreMenu } from '../actions/message-more-menu'
import { SuggestRoutine } from '../actions/suggest-routine'
import { RetryTurn } from '../actions/retry-turn'
import { TaskActivity } from './task-activity'
import { ProofReceiptCard } from './proof-receipt-card'
import { QuoteSelection } from './quote-selection'
import { soundClips } from './sound-clips'
import { inlineCodeAt, selectContents, trimCopiedSelection } from './message-gestures'

const streamingPreferenceKeys = ['responseStreaming'] as const
/** Artifacts, images and sound clips stay visible while the work of a turn is folded. */
const hasRichResult = ({ payload }: { payload: string }) =>
  artifactReferences(payload).length > 0 || hasToolImages(payload) || soundClips(payload).length > 0
const QUOTE_MENU_HEIGHT = 28
const QUOTE_MENU_WIDTH = 84
const QUOTE_MENU_GAP = 8

export interface RectLike {
  top: number
  bottom: number
  left: number
  right: number
  width: number
  height: number
}

export interface SelectionQuotePlacement {
  top: number
  left: number
  placement: 'above' | 'below'
}

/**
 * Place the quote menu above the selection when it fits in both container and viewport;
 * otherwise place it below so it never covers selected lines. Returns null if selection
 * scrolled completely outside the visible viewport.
 */
export function computeSelectionQuotePosition({
  selectionRect,
  containerRect,
  viewportRect,
  menuWidth = QUOTE_MENU_WIDTH,
  menuHeight = QUOTE_MENU_HEIGHT,
  gap = QUOTE_MENU_GAP,
}: {
  selectionRect: RectLike
  containerRect: RectLike
  viewportRect: RectLike
  menuWidth?: number
  menuHeight?: number
  gap?: number
}): SelectionQuotePlacement | null {
  if (!selectionRect.width && !selectionRect.height) return null
  if (selectionRect.bottom <= viewportRect.top || selectionRect.top >= viewportRect.bottom) {
    return null
  }
  const visibleTop = Math.max(viewportRect.top, containerRect.top)
  const spaceAbove = selectionRect.top - visibleTop
  const spaceBelow = viewportRect.bottom - selectionRect.bottom
  const needed = menuHeight + gap

  let placement: 'above' | 'below'
  let viewportTop: number
  if (spaceAbove >= needed) {
    placement = 'above'
    viewportTop = selectionRect.top - gap - menuHeight
  } else if (spaceBelow >= needed) {
    placement = 'below'
    viewportTop = selectionRect.bottom + gap
  } else if (spaceBelow >= spaceAbove) {
    placement = 'below'
    viewportTop = Math.min(selectionRect.bottom + gap, viewportRect.bottom - menuHeight)
  } else {
    placement = 'above'
    viewportTop = Math.max(visibleTop, selectionRect.top - gap - menuHeight)
  }

  const minLeft = Math.max(containerRect.left, viewportRect.left)
  const maxLeft = Math.max(minLeft, Math.min(containerRect.right, viewportRect.right) - menuWidth)
  const clampedViewportLeft = Math.max(minLeft, Math.min(selectionRect.left, maxLeft))

  return {
    top: Math.round(viewportTop - containerRect.top),
    left: Math.round(clampedViewportLeft - containerRect.left),
    placement,
  }
}

function findScrollViewportRect(element: HTMLElement): RectLike {
  let node = element.parentElement
  let top = 0
  let left = 0
  let right = window.innerWidth
  let bottom = window.innerHeight
  while (node && node !== document.documentElement) {
    const style = window.getComputedStyle(node)
    if (/(auto|scroll|hidden|clip)/.test(`${style.overflowY} ${style.overflowX}`)) {
      const rect = node.getBoundingClientRect()
      top = Math.max(top, rect.top)
      left = Math.max(left, rect.left)
      right = Math.min(right, rect.right)
      bottom = Math.min(bottom, rect.bottom)
    }
    node = node.parentElement
  }
  return {
    top,
    left,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

function selectionSignature(range: Range, text: string): string {
  return `${text.length}:${range.startOffset}:${range.endOffset}:${text.slice(0, 32)}:${text.slice(-32)}`
}

export const ChatMessage = memo(function ChatMessage({
  taskId,
  onUseTemplate,
  message,
  turn,
  groupStatus = 'completed',
  tools,
  summaryTools = tools,
  compactions,
  highlighted,
  pending,
  taskRunning,
  latestTurnId,
  restoreNotice,
  connected,
  request,
  onTerminal,
  onBookmark,
  onJumpToMessage,
  onRetryPending,
  workOpen = true,
  pipelineCard,
  final = true,
  footer = true,
  pullStatus,
  proofSummary,
  recordedChecks,
}: {
  taskId: string
  onUseTemplate?: (prompt: string) => void
  pipelineCard?: ReturnType<typeof watchMessage>
  message: Task['messages'][number]
  turn?: TaskTurn
  /** Status of the request this message belongs to. Only settled history can be forked. */
  groupStatus?: ConversationTurn['status']
  tools: ReturnType<typeof recentTools>
  summaryTools?: ReturnType<typeof recentTools>
  compactions: NonNullable<Task['compactions']>
  highlighted: boolean
  pending: PendingMessage | null
  taskRunning: boolean
  latestTurnId?: string
  restoreNotice?: string
  connected: boolean
  request: ReturnType<typeof useWorkspace>['request']
  onTerminal?: (terminalId: string) => void
  onBookmark?: (messageId: string, bookmarked: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onRetryPending?: (pending: PendingMessage) => void
  workOpen?: boolean
  final?: boolean
  footer?: boolean
  pullStatus?: Task['pullStatus']
  proofSummary?: Task['proofSummary']
  recordedChecks?: Parameters<typeof ProofReceiptCard>[0]['recordedChecks']
}) {
  const uiText = useInterfaceText()
  const toast = useToast()
  const { responseStreaming } = useAppPreferences(streamingPreferenceKeys)
  const [quoting, setQuoting] = useState(false)
  const messageContainerRef = useRef<HTMLDivElement>(null)
  const quoteButtonRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const dismissedSelectionRef = useRef<string | null>(null)
  const [selectionQuote, setSelectionQuote] = useState<{
    text: string
    top: number
    left: number
    placement: 'above' | 'below'
    /** The passage scrolled out of view. The button returns with it. */
    hidden?: boolean
  } | null>(null)
  const updateSelectionQuote = useCallback(
    (allowDismissed = false) => {
      if (message.role !== 'assistant' || !onUseTemplate || !message.text) {
        setSelectionQuote(null)
        return
      }
      const container = messageContainerRef.current
      const selection = window.getSelection()
      if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
        dismissedSelectionRef.current = null
        setSelectionQuote(null)
        return
      }
      const range = selection.getRangeAt(0)
      if (!container.contains(range.commonAncestorContainer)) {
        dismissedSelectionRef.current = null
        setSelectionQuote(null)
        return
      }
      const text = range.toString().trim()
      if (!text) {
        dismissedSelectionRef.current = null
        setSelectionQuote(null)
        return
      }
      const sig = selectionSignature(range, text)
      if (!allowDismissed && dismissedSelectionRef.current === sig) return
      if (allowDismissed) dismissedSelectionRef.current = null
      const rangeRect = range.getBoundingClientRect()
      const containerRect = container.getBoundingClientRect()
      const viewportRect = findScrollViewportRect(container)
      const menuRect = quoteButtonRef.current?.getBoundingClientRect()
      const position = computeSelectionQuotePosition({
        selectionRect: rangeRect,
        containerRect,
        viewportRect,
        menuWidth: menuRect?.width || QUOTE_MENU_WIDTH,
        menuHeight: menuRect?.height || QUOTE_MENU_HEIGHT,
      })
      if (!position) {
        setSelectionQuote((current) => current && { ...current, hidden: true })
        return
      }
      const activeEl = document.activeElement
      if (
        activeEl instanceof HTMLElement &&
        activeEl !== quoteButtonRef.current &&
        activeEl !== document.body
      ) {
        previousFocusRef.current = activeEl
      }
      setSelectionQuote({
        text,
        top: position.top,
        left: position.left,
        placement: position.placement,
      })
    },
    [message.role, message.text, onUseTemplate],
  )
  useEffect(() => {
    if (message.role !== 'assistant' || !onUseTemplate || !message.text) return
    const onSelectionChange = () => updateSelectionQuote(false)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [message.role, message.text, onUseTemplate, updateSelectionQuote])
  useEffect(() => {
    if (!selectionQuote) return
    const reposition = () => updateSelectionQuote(false)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0)
        dismissedSelectionRef.current = selectionSignature(range, range.toString().trim())
      }
      const shouldRestoreFocus = document.activeElement === quoteButtonRef.current
      setSelectionQuote(null)
      if (shouldRestoreFocus) {
        const target =
          previousFocusRef.current && previousFocusRef.current.isConnected
            ? previousFocusRef.current
            : messageContainerRef.current
        target?.focus({ preventScroll: true })
      }
    }
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    document.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
      document.removeEventListener('keydown', onKey)
    }
  }, [selectionQuote, updateSelectionQuote])
  const timeline = useMemo(
    () =>
      message.role === 'assistant'
        ? threadTimeline(message.text, tools, compactions, message.textBreaks)
        : null,
    [message.role, message.text, message.textBreaks, tools, compactions],
  )
  const finalIndex = timeline ? finalReplyIndex(timeline, !final || turn?.status === 'running') : -1
  const hasFailure = tools.some((tool) =>
    ['failed', 'error', 'cancelled', 'interrupted'].includes(tool.status),
  )
  const hasRichResults = tools.some(hasRichResult)
  if (
    message.role === 'assistant' &&
    !workOpen &&
    !final &&
    !footer &&
    !hasFailure &&
    !hasRichResults
  )
    return null
  if (pipelineCard === null) return null
  const watch = pipelineCard ?? (message.role === 'user' ? watchMessage(message) : null)
  const ownsFooter = turn?.assistantId === message.id && (workOpen || footer)
  const showContent =
    !!message.text ||
    !!message.file ||
    !!message.attachments?.length ||
    (turn?.status !== 'running' && !compactions.length)
  return (
    <Message
      id={`message-${taskId}-${message.id}`}
      from={message.role}
      className={
        highlighted
          ? 'rounded-md ring-1 ring-primary/50 ring-offset-4 ring-offset-background'
          : undefined
      }
    >
      <div
        ref={messageContainerRef}
        tabIndex={-1}
        onMouseUp={() => updateSelectionQuote(true)}
        onKeyUp={() => updateSelectionQuote(true)}
        onCopyCapture={trimCopiedSelection}
        onDoubleClick={(event) => {
          const code = inlineCodeAt(event.target)
          if (!code) return
          selectContents(code)
          updateSelectionQuote(true)
        }}
        className="group/message relative flex min-w-0 flex-col gap-2 outline-none"
      >
        {selectionQuote && onUseTemplate && (
          <button
            ref={quoteButtonRef}
            type="button"
            data-surface="solid"
            data-quote-placement={selectionQuote.placement}
            hidden={selectionQuote.hidden}
            style={{ top: selectionQuote.top, left: selectionQuote.left }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onUseTemplate(responseSelectionReply(message.id, selectionQuote.text, ''))
              window.getSelection()?.removeAllRanges()
              dismissedSelectionRef.current = null
              setSelectionQuote(null)
            }}
            className="absolute z-30 inline-flex items-center [&[hidden]]:hidden gap-1 rounded-full border border-border/80 bg-popover px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md transition-colors hover:bg-accent"
          >
            <Quote className="size-3" aria-hidden />
            {uiText('Quote')}
          </button>
        )}
        {!watch && message.role === 'assistant' && taskRunning && turn?.status === 'running' && (
          <span className="sr-only">
            <InterfaceText>{'Working'}</InterfaceText>
          </span>
        )}
        {!watch && message.role === 'user' && message.source && message.source.kind !== 'user' && (
          <MessageSource source={message.source} />
        )}
        {watch ? (
          <WatchMessageCard
            update={watch}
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
                      className="group flex w-full min-w-0 items-start justify-between gap-2 text-left text-control leading-snug font-semibold text-foreground hover:text-primary disabled:cursor-default disabled:hover:text-foreground"
                    >
                      {content}
                    </MessageSource>
                  )
                : undefined
            }
          />
        ) : timeline ? (
          <>
            {(message.file || message.attachments?.length || message.review || message.plan) && (
              <MessageContent>
                <MessageAttachments taskId={taskId} files={message.attachments} />
                {message.review && (
                  <span className="mb-1 w-fit rounded bg-muted px-1.5 py-0.5 text-micro font-medium text-muted-foreground">
                    Review
                  </span>
                )}
                {message.plan && (
                  <span className="mb-1 w-fit rounded bg-primary/15 px-1.5 py-0.5 text-micro font-medium text-primary">
                    Plan mode
                  </span>
                )}
                {message.file && (
                  <span className="mb-1 font-mono text-micro text-muted-foreground">
                    {message.file}
                  </span>
                )}
              </MessageContent>
            )}
            {timeline.map((block, index) =>
              !workOpen &&
              index !== finalIndex &&
              !(
                block.kind === 'activity' &&
                block.tools.some(
                  (tool) =>
                    ['failed', 'error', 'cancelled', 'interrupted'].includes(tool.status) ||
                    hasRichResult(tool),
                )
              ) ? null : block.kind === 'activity' ? (
                <TaskActivity
                  key={block.key}
                  taskId={taskId}
                  connected={connected}
                  request={request}
                  status={turn?.status}
                  tools={block.tools}
                  showReasoning={workOpen}
                  artifactsOnly={
                    !workOpen &&
                    !block.tools.some((tool) =>
                      ['failed', 'error', 'cancelled', 'interrupted'].includes(tool.status),
                    )
                  }
                />
              ) : block.kind === 'compaction' ? (
                <p
                  key={`compaction-${block.event.at}`}
                  role="status"
                  className="text-micro text-muted-foreground"
                >
                  Context compacted {new Date(block.event.at).toLocaleString()} ·{' '}
                  {block.event.trigger === 'auto' ? uiText('Automatic') : 'Manual'}
                </p>
              ) : (
                <MessageContent key={`text-${block.offset}`}>
                  <TaskMessageResponse
                    onUseTemplate={onUseTemplate}
                    taskId={taskId}
                    isStreaming={
                      turn?.status === 'running' &&
                      turn.assistantId === message.id &&
                      index === timeline.length - 1
                    }
                  >
                    {responseStreaming === 'paragraphs' &&
                    turn?.status === 'running' &&
                    index === timeline.length - 1
                      ? completedStreamingText(block.text)
                      : block.text}
                  </TaskMessageResponse>
                </MessageContent>
              ),
            )}
            {workOpen && !message.text && turn?.status !== 'running' && !compactions.length && (
              <MessageContent>
                <span className="text-xs text-muted-foreground">
                  {message.attachments?.length ? '' : 'No response text'}
                </span>
              </MessageContent>
            )}
          </>
        ) : (
          showContent && (
            <MessageContent>
              <MessageAttachments taskId={taskId} files={message.attachments} />
              {message.subagentResultId && (
                <span className="mb-1 w-fit rounded bg-muted px-1.5 py-0.5 text-micro font-medium text-muted-foreground">
                  Dovo child result
                </span>
              )}
              {message.review && (
                <span className="mb-1 w-fit rounded bg-muted px-1.5 py-0.5 text-micro font-medium text-muted-foreground">
                  Review
                </span>
              )}
              {message.plan && (
                <span className="mb-1 w-fit rounded bg-primary/15 px-1.5 py-0.5 text-micro font-medium text-primary">
                  Plan mode
                </span>
              )}
              {message.file && (
                <span className="mb-1 font-mono text-micro text-muted-foreground">
                  {message.file}
                </span>
              )}
              {message.text ? (
                message.role === 'user' ? (
                  (() => {
                    const segments = parseUserMessageQuotes(message.text)
                    if (!segments.some((segment) => segment.kind === 'quote')) {
                      return (
                        <TaskMessageResponse
                          onUseTemplate={onUseTemplate}
                          taskId={taskId}
                          preserveLineBreaks
                          userMessage
                        >
                          {message.text}
                        </TaskMessageResponse>
                      )
                    }
                    return (
                      <div className="flex min-w-0 flex-col gap-2">
                        {segments.map((segment, index) =>
                          segment.kind === 'quote' ? (
                            <blockquote
                              key={`quote-${index}`}
                              className="m-0 flex min-w-0 flex-col gap-1 rounded-lg border border-border/40 border-l-2 border-l-primary/70 bg-background/45 px-3 py-2 text-control leading-relaxed text-foreground/85"
                            >
                              {segment.label &&
                                (segment.messageId ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (onJumpToMessage && segment.messageId) {
                                        onJumpToMessage(segment.messageId)
                                        return
                                      }
                                      const target = document.getElementById(
                                        `message-${taskId}-${segment.messageId}`,
                                      )
                                      target?.scrollIntoView({
                                        behavior: 'smooth',
                                        block: 'center',
                                      })
                                    }}
                                    className="inline-flex w-fit items-center gap-1.5 text-micro font-medium text-muted-foreground transition-colors hover:text-foreground"
                                  >
                                    <Quote
                                      className="size-3 shrink-0 text-primary/80"
                                      aria-hidden
                                    />
                                    <span>{segment.label}</span>
                                  </button>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 text-micro font-medium text-muted-foreground">
                                    <Quote
                                      className="size-3 shrink-0 text-primary/80"
                                      aria-hidden
                                    />
                                    <span>{segment.label}</span>
                                  </span>
                                ))}
                              <p className="m-0 whitespace-pre-wrap break-words text-foreground/85">
                                {segment.quote}
                              </p>
                            </blockquote>
                          ) : (
                            <TaskMessageResponse
                              key={`text-${index}`}
                              onUseTemplate={onUseTemplate}
                              taskId={taskId}
                              preserveLineBreaks
                              userMessage
                            >
                              {segment.text}
                            </TaskMessageResponse>
                          ),
                        )}
                      </div>
                    )
                  })()
                ) : (
                  <TaskMessageResponse
                    onUseTemplate={onUseTemplate}
                    taskId={taskId}
                    preserveLineBreaks
                  >
                    {message.text}
                  </TaskMessageResponse>
                )
              ) : (
                <span className="text-xs text-muted-foreground">
                  {message.attachments?.length ? '' : 'No response text'}
                </span>
              )}
            </MessageContent>
          )
        )}
        {pending?.message.id === message.id && (
          <div role="status" className="flex items-center gap-2 text-micro text-muted-foreground">
            <span>
              {pending.state === 'failed'
                ? 'Not confirmed'
                : pending.state === 'saved'
                  ? 'Saved · waiting for connection'
                  : pending.state === 'accepted'
                    ? 'Accepted'
                    : uiText('Sending…')}
            </span>
            {pending.state === 'failed' && onRetryPending && (
              <button
                type="button"
                disabled={!connected}
                onClick={() => onRetryPending(pending)}
                className="font-medium text-primary underline decoration-dotted underline-offset-2 hover:text-primary/80 disabled:opacity-50"
              >
                {uiText('Retry')}
              </button>
            )}
          </div>
        )}
        {(!!message.text || !!message.createdAt) && turn?.status !== 'running' && (
          <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/message:opacity-100 group-focus-within/message:opacity-100 [@media(hover:none)]:opacity-100 group-[.is-user]:ml-auto">
            {message.createdAt && (
              <time
                dateTime={message.createdAt}
                className="mr-1 text-micro tabular-nums text-muted-foreground"
              >
                {formatDateTime(message.createdAt, {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            )}
            {message.role === 'assistant' && message.bookmarked && (
              <MessageAction
                label={uiText('Remove bookmark')}
                aria-pressed
                className="size-6 text-primary hover:text-primary"
                disabled={!connected}
                onClick={() =>
                  void request(
                    '/api/tasks/message/bookmark',
                    {
                      id: taskId,
                      messageId: message.id,
                      bookmarked: false,
                    },
                    responses.ok,
                  )
                    .then(() => {
                      onBookmark?.(message.id, false)
                      toast.notify({ title: uiText('Bookmark removed') })
                    })
                    .catch((cause: unknown) =>
                      toast.notify({
                        title: uiText('Could not update bookmark'),
                        description: cause instanceof Error ? cause.message : String(cause),
                        tone: 'error',
                      }),
                    )
                }
              >
                <Star size={13} className="fill-current" />
              </MessageAction>
            )}
            {!!message.text && <MessageCopy text={message.text} />}
            {message.role === 'assistant' && !!message.text && onUseTemplate && (
              <MessageAction
                label={uiText('Reply to response')}
                className="size-6 text-muted-foreground hover:text-foreground"
                onClick={() => onUseTemplate(responseReply(message))}
              >
                <Reply size={13} />
              </MessageAction>
            )}
            {ownsFooter && turn && !taskRunning && latestTurnId === turn.id && (
              <RetryTurn taskId={taskId} turn={turn} />
            )}
            {pending?.message.id !== message.id && message.role === 'user' && (
              <SuggestRoutine taskId={taskId} message={message} />
            )}
            <MessageMoreMenu
              taskId={taskId}
              message={message}
              turn={turn}
              groupStatus={groupStatus}
              ownsFooter={ownsFooter}
              isPending={pending?.message.id === message.id}
              onQuote={
                message.role === 'assistant' && !!message.text && onUseTemplate
                  ? () => setQuoting(true)
                  : undefined
              }
              onEditAndResend={
                message.role === 'user' && !!message.text && onUseTemplate
                  ? (text) => onUseTemplate(text)
                  : undefined
              }
              onBookmark={onBookmark}
              onTerminal={onTerminal}
            />
            {quoting && onUseTemplate && (
              <QuoteSelection
                taskId={taskId}
                messageId={message.id}
                text={message.text}
                onQuote={onUseTemplate}
                onClose={() => setQuoting(false)}
              />
            )}
          </div>
        )}
      </div>
      {ownsFooter && turn?.error && (
        <p role="alert" className="text-xs text-destructive">
          {turn.error}
        </p>
      )}
      {ownsFooter && turn && turn.status !== 'running' && (
        <ProofReceiptCard
          taskId={taskId}
          turn={turn}
          tools={summaryTools}
          assistantText={message.text}
          pullStatus={pullStatus}
          proofSummary={proofSummary}
          recordedChecks={recordedChecks}
        />
      )}
      {ownsFooter && turn && (
        <TurnCheckpoint
          turn={turn}
          taskId={taskId}
          taskRunning={taskRunning}
          restoreNotice={restoreNotice}
        />
      )}
      {ownsFooter &&
        turn?.checkpoint?.linked?.map((linked) => (
          <TurnCheckpoint
            key={linked.checkoutId}
            turn={{ ...turn, checkpoint: linked }}
            taskId={taskId}
            taskRunning={taskRunning}
            checkoutId={linked.checkoutId}
            restoreNotice={restoreNotice}
            projectName={`${linked.repositoryName ?? linked.repositoryId} · ${linked.branch ?? 'Linked checkout'}`}
          />
        ))}
      {ownsFooter && turn && turn.status !== 'running' && (
        <p className="text-micro text-muted-foreground" aria-label="Turn summary">
          {turnSummary(turn, summaryTools, false)}
        </p>
      )}
    </Message>
  )
})
