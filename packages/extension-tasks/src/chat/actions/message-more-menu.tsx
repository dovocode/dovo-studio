import { useCallback, useMemo, useRef, useState } from 'react'
import { Schema } from 'effect'
import {
  BookmarkPlus,
  Copy,
  Ellipsis,
  GitBranchPlus,
  GitFork,
  Link2,
  Minimize2,
  Pencil,
  Quote,
  RotateCcw,
  SquareTerminal,
  Star,
} from 'lucide-react'
import { SavedPromptsDialog, suggestSavedPromptName } from '../../dialogs/saved-prompts-dialog'
import {
  botResultSchema,
  codeBlockLabel,
  fencedCodeBlocks,
  forkFileDescription,
  forkMessagePreview,
  messageForkBlocker,
  mutableStruct,
  randomUUID,
  resolveTaskDefaults,
  shellCommand,
  taskForkResultSchema,
  taskIsWorking,
  threadForkBlocker,
  turnForkResultSchema,
  turnForkSnapshotPending,
  type ChatMessage,
  type ConversationTurn,
  type TaskTurn,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  responses,
  sameWorkspaceFields,
  useConfirmation,
  useStudioHost,
  useToast,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import {
  DropdownMenu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MessageAction,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

const selectiveCompactApplyResponseSchema = mutableStruct({
  snapshot: mutableStruct({ compactionId: Schema.String, summaryText: Schema.String }),
})
const selectiveCompactRestoreResponseSchema = mutableStruct({ ok: Schema.Boolean })

export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function MessageMoreMenu({
  taskId,
  message,
  turn,
  groupStatus,
  ownsFooter,
  isPending,
  onQuote,
  onEditAndResend,
  onBookmark,
  onTerminal,
}: {
  taskId: string
  message: ChatMessage
  turn?: TaskTurn
  groupStatus: ConversationTurn['status']
  ownsFooter: boolean
  isPending: boolean
  onQuote?: () => void
  onEditAndResend?: (text: string) => void
  onBookmark?: (messageId: string, bookmarked: boolean) => void
  onTerminal?: (terminalId: string) => void
}) {
  const uiText = useInterfaceText()
  const toast = useToast()
  const confirm = useConfirmation()
  const host = useStudioHost()
  const forkId = useRef<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [savePromptOpen, setSavePromptOpen] = useState(false)

  const select = useCallback(
    (value: WorkspaceContextValue) => {
      const task = value.workspace.tasks.find((item) => item.id === taskId)
      const project = task
        ? value.workspace.repositories?.find((repo) => repo.id === task.repositoryId)
        : undefined
      return {
        request: value.request,
        connected: value.connected,
        activeRuntimeId: value.activeRuntimeId,
        runtimeId: value.snapshot?.runtimeId,
        task,
        project,
        messageForkSupported: value.snapshot?.messageForkSupported,
        liveSwarmExecutionSupported: value.snapshot?.liveSwarmExecutionSupported === true,
        botContextResetSupported: value.snapshot?.botContextResetSupported,
        defaults: value.snapshot?.defaults,
      }
    },
    [taskId],
  )
  const {
    request,
    connected,
    activeRuntimeId,
    runtimeId,
    task,
    project,
    messageForkSupported,
    liveSwarmExecutionSupported,
    botContextResetSupported,
    defaults,
  } = useWorkspaceSelector(select, sameWorkspaceFields)

  const commands = useMemo(
    () =>
      message.role === 'assistant' && turn?.status !== 'running' && onTerminal
        ? fencedCodeBlocks(message.text).flatMap((block, index) => {
            const command = shellCommand(block)
            return command ? [{ command, label: codeBlockLabel(block, index) }] : []
          })
        : [],
    [message.role, message.text, onTerminal, turn?.status],
  )

  const canBookmark = message.role === 'assistant' && turn?.status !== 'running'
  const canQuote = message.role === 'assistant' && !!message.text && !!onQuote
  const canCopyPlainText = !!message.text.trim()
  const canCopyLink = !isPending
  const canEditAndResend =
    !isPending && message.role === 'user' && !!message.text.trim() && !!onEditAndResend
  const canSaveAsPrompt =
    !isPending &&
    message.role === 'user' &&
    !!message.text.trim() &&
    !!task?.repositoryId &&
    !!project &&
    project.kind !== 'scratch'
  const canSelectiveCompact =
    !isPending &&
    !!task &&
    liveSwarmExecutionSupported &&
    task.status !== 'running' &&
    task.messages.length >= 3 &&
    task.messages[0]?.id !== message.id
  const canForkMessage =
    !isPending &&
    !!task &&
    !task.bot &&
    !!messageForkSupported &&
    !messageForkBlocker(message, groupStatus, task.status === 'running')
  const canForkTurn = !!task && !task.bot && ownsFooter && !!turn && turn.status !== 'running'
  const snapshotTree = canForkTurn ? turn?.checkpoint?.after : undefined
  const savingSnapshot = canForkTurn && !!turn && turnForkSnapshotPending(task, turn)
  const canResetBotContext = !!task?.bot && ownsFooter && !!turn && turn.status !== 'running'
  const showForkConversation = canForkMessage && (!canForkTurn || !!snapshotTree)
  const showTurnFork = canForkTurn && (!!snapshotTree || !canForkMessage)

  const hasAnyItem =
    canBookmark ||
    canQuote ||
    canCopyPlainText ||
    canCopyLink ||
    canEditAndResend ||
    canSaveAsPrompt ||
    canSelectiveCompact ||
    commands.length > 0 ||
    showForkConversation ||
    showTurnFork ||
    canResetBotContext

  if (!hasAnyItem) return null

  const copyPlainText = () => {
    const plain = markdownToPlainText(message.text)
    void copyTextToClipboard(plain)
      .then(() => toast.notify({ title: uiText('Copied plain text') }))
      .catch((cause: unknown) =>
        toast.notify({
          title: uiText('Could not copy text'),
          description: cause instanceof Error ? cause.message : String(cause),
          tone: 'error',
        }),
      )
  }

  const copyMessageLink = () => {
    const ref = `studio:${runtimeId ?? activeRuntimeId ?? 'local'}:thread:${taskId}#message-${message.id}`
    void copyTextToClipboard(ref)
      .then(() => toast.notify({ title: uiText('Copied message link') }))
      .catch((cause: unknown) =>
        toast.notify({
          title: uiText('Could not copy link'),
          description: cause instanceof Error ? cause.message : String(cause),
          tone: 'error',
        }),
      )
  }

  const compactOlderTurns = async () => {
    if (!connected || busy || !canSelectiveCompact) return
    setBusy(true)
    try {
      const result = await request(
        '/api/tasks/selective-compact/apply',
        { taskId, direction: 'up_to_here', anchorMessageId: message.id },
        selectiveCompactApplyResponseSchema,
      )
      const compactionId = result.snapshot.compactionId
      toast.notify({
        title: uiText('Compacted older turns'),
        description: 'Older turns up to this message were summarized.',
        action: {
          label: uiText('Undo'),
          onClick: async () => {
            await request(
              '/api/tasks/selective-compact/restore',
              { compactionId },
              selectiveCompactRestoreResponseSchema,
            )
            toast.notify({ title: uiText('Restored compacted turns') })
          },
        },
      })
    } catch (cause) {
      toast.notify({
        title: uiText('Could not compact turns'),
        description: cause instanceof Error ? cause.message : String(cause),
        tone: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  const toggleBookmark = () => {
    if (!connected || busy) return
    setBusy(true)
    const next = !message.bookmarked
    void request(
      '/api/tasks/message/bookmark',
      { id: taskId, messageId: message.id, bookmarked: next },
      responses.ok,
    )
      .then(() => {
        onBookmark?.(message.id, next)
        toast.notify({
          title: next ? uiText('Bookmarked reply') : uiText('Bookmark removed'),
        })
      })
      .catch((cause: unknown) =>
        toast.notify({
          title: uiText('Could not update bookmark'),
          description: cause instanceof Error ? cause.message : String(cause),
          tone: 'error',
        }),
      )
      .finally(() => setBusy(false))
  }

  const runCommand = (command: string) => {
    if (!connected || busy || !onTerminal) return
    setBusy(true)
    void request('/api/terminals/run', { taskId, command }, responses.terminal)
      .then((terminal) => onTerminal(terminal.id))
      .catch((cause: unknown) =>
        toast.notify({
          title: uiText('Could not run command in terminal'),
          description: cause instanceof Error ? cause.message : String(cause),
          tone: 'error',
        }),
      )
      .finally(() => setBusy(false))
  }

  const forkConversation = async () => {
    if (!task || !connected || busy) return
    const blocker = threadForkBlocker(task)
    if (blocker) {
      toast.notify({ title: uiText('Could not fork'), description: blocker, tone: 'error' })
      return
    }
    const navigationCurrent = host.taskNavigationGuard?.()
    const resolvedDefaults = resolveTaskDefaults(defaults, project)
    const selected = message.role === 'assistant' ? 'reply' : 'message'
    if (
      !(await confirm({
        title: uiText('Fork conversation?'),
        description: `The new thread includes the conversation up to and including this ${selected}. It uses this thread’s harness, model and access. Files are not rewound. ${forkFileDescription(resolvedDefaults.execution, project?.kind)}`,
        details: `Selected ${selected}: ${forkMessagePreview(message) || '(No message text)'}`,
        confirmLabel: uiText('Fork'),
      }))
    )
      return
    setBusy(true)
    try {
      const result = await request(
        '/api/tasks/fork-message',
        { id: taskId, messageId: message.id, forkId: (forkId.current ??= randomUUID()) },
        taskForkResultSchema,
      )
      forkId.current = undefined
      if (!navigationCurrent || navigationCurrent())
        host.navigate({ viewId: 'tasks', entityId: result.id, messageId: message.id })
    } catch (cause) {
      toast.notify({
        title: uiText('Could not fork'),
        description: cause instanceof Error ? cause.message : String(cause),
        tone: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  const forkTurn = async () => {
    if (!task || !turn || !connected || busy || savingSnapshot) return
    const navigationCurrent = host.taskNavigationGuard?.()
    const label = snapshotTree
      ? uiText('Fork with files from this turn')
      : uiText('Fork from this reply')
    const files = forkFileDescription(task.execution, project?.kind, snapshotTree)
    if (
      !(await confirm({
        title: `${label}?`,
        description: `The new thread includes the conversation up to and including this reply. ${snapshotTree ? '' : 'This turn has no saved file snapshot. '}${files}`,
        details: `Selected reply: ${forkMessagePreview(message) || '(No reply text)'}`,
        confirmLabel: uiText('Fork'),
      }))
    )
      return
    setBusy(true)
    try {
      const result = await request(
        '/api/tasks/fork',
        { id: taskId, turnId: turn.id },
        turnForkResultSchema,
      )
      if (!navigationCurrent || navigationCurrent())
        host.navigate({
          viewId: 'tasks',
          entityId: result.id,
          ...(result.messageId ? { messageId: result.messageId } : {}),
        })
    } catch (cause) {
      toast.notify({
        title: uiText('Could not fork'),
        description: cause instanceof Error ? cause.message : String(cause),
        tone: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  const resetBotContext = async () => {
    if (!task?.bot || !turn || !connected || busy) return
    if (
      !(await confirm({
        title: uiText('Reset Bot context to this reply?'),
        description:
          'Future replies will use the conversation up to this point. Later messages stay visible for reference. Files and completed actions stay unchanged.',
        confirmLabel: uiText('Reset context'),
      }))
    )
      return
    setBusy(true)
    try {
      await request(
        '/api/bots/reset-context',
        { id: taskId, turnId: turn.id, expectedRevision: task.bot.revision },
        botResultSchema,
      )
      toast.notify({ title: uiText('Bot context reset to this reply') })
    } catch (cause) {
      toast.notify({
        title: uiText('Could not reset context'),
        description: cause instanceof Error ? cause.message : String(cause),
        tone: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  const hasPrimaryItems =
    canBookmark ||
    canQuote ||
    canCopyPlainText ||
    canCopyLink ||
    canEditAndResend ||
    canSaveAsPrompt ||
    commands.length > 0
  const hasForkItems =
    canSelectiveCompact || showTurnFork || showForkConversation || canResetBotContext

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <MessageAction
            label={uiText('More message actions')}
            className="size-6 text-muted-foreground hover:text-foreground"
            disabled={busy}
          >
            <Ellipsis size={13} />
          </MessageAction>
        </DropdownMenu.Trigger>
        <MenuContent align="start" className="min-w-48 max-w-80">
          {canBookmark && (
            <MenuItem disabled={!connected || busy} onSelect={toggleBookmark}>
              <Star className={message.bookmarked ? 'fill-current text-primary' : ''} />
              {message.bookmarked ? uiText('Remove bookmark') : uiText('Bookmark reply')}
            </MenuItem>
          )}
          {canQuote && (
            <MenuItem onSelect={() => onQuote?.()}>
              <Quote />
              {uiText('Quote selection…')}
            </MenuItem>
          )}
          {canEditAndResend && (
            <MenuItem onSelect={() => onEditAndResend?.(message.text)}>
              <Pencil />
              {uiText('Edit and resend')}
            </MenuItem>
          )}
          {canSaveAsPrompt && (
            <MenuItem onSelect={() => setSavePromptOpen(true)}>
              <BookmarkPlus />
              {uiText('Save as prompt…')}
            </MenuItem>
          )}
          {canCopyPlainText && (
            <MenuItem onSelect={copyPlainText}>
              <Copy />
              {uiText('Copy plain text')}
            </MenuItem>
          )}
          {canCopyLink && (
            <MenuItem onSelect={copyMessageLink}>
              <Link2 />
              {uiText('Copy link to message')}
            </MenuItem>
          )}
          {commands.length === 1 && (
            <MenuItem
              disabled={!connected || busy}
              onSelect={() => runCommand(commands[0].command)}
            >
              <SquareTerminal />
              <span className="truncate">
                {uiText('Run in terminal')}: {commands[0].command.split('\n')[0]}
              </span>
            </MenuItem>
          )}
          {commands.length > 1 && (
            <>
              <MenuLabel>{uiText('Run in terminal')}</MenuLabel>
              {commands.map((entry, index) => (
                <MenuItem
                  key={index}
                  disabled={!connected || busy}
                  className="font-mono"
                  onSelect={() => runCommand(entry.command)}
                >
                  <SquareTerminal />
                  <span className="truncate">{entry.label}</span>
                </MenuItem>
              ))}
            </>
          )}
          {hasPrimaryItems && hasForkItems && <MenuSeparator />}
          {canSelectiveCompact && (
            <MenuItem disabled={!connected || busy} onSelect={() => void compactOlderTurns()}>
              <Minimize2 />
              {uiText('Compact older turns up to here')}
            </MenuItem>
          )}
          {showTurnFork && (
            <MenuItem
              disabled={!connected || busy || savingSnapshot}
              onSelect={() => void forkTurn()}
            >
              <GitBranchPlus />
              {savingSnapshot
                ? uiText('Saving the file snapshot…')
                : snapshotTree
                  ? uiText('Fork with files from this turn')
                  : uiText('Fork from this reply')}
            </MenuItem>
          )}
          {showForkConversation && (
            <MenuItem disabled={!connected || busy} onSelect={() => void forkConversation()}>
              <GitFork />
              {showTurnFork ? uiText('Fork conversation only') : uiText('Fork conversation')}
            </MenuItem>
          )}
          {canResetBotContext && (
            <MenuItem
              disabled={
                !connected ||
                busy ||
                !botContextResetSupported ||
                taskIsWorking(task) ||
                !!task.queue?.length
              }
              onSelect={() => void resetBotContext()}
            >
              <RotateCcw />
              {uiText('Reset context to here')}
            </MenuItem>
          )}
        </MenuContent>
      </DropdownMenu.Root>
      {savePromptOpen && task?.repositoryId && (
        <SavedPromptsDialog
          repositoryId={task.repositoryId}
          initialPrompt={{
            name: suggestSavedPromptName(message.text),
            text: message.text,
          }}
          onClose={() => setSavePromptOpen(false)}
        />
      )}
    </>
  )
}
