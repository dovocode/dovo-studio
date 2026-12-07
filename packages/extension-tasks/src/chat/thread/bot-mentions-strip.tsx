import { useCallback, useState } from 'react'
import { Bot, ExternalLink, Play } from 'lucide-react'
import { latestTaskTurn, randomUUID, responses, taskIsWorking, type Task } from '@dovo/protocol'
import { useStudioHost, useWorkspaceSelector } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

type BotMentionRow = {
  child: Task
  botTitle?: string
}

export function BotMentionsStrip({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const { rows, request, connected, activeRuntimeId } = useWorkspaceSelector(
    useCallback(
      (value) => {
        const tasks = value.workspace?.tasks ?? []
        const rows: BotMentionRow[] = []
        for (const candidate of tasks) {
          if (candidate.archivedAt || candidate.botMention?.sourceTaskId !== task.id) continue
          const botTitle = tasks.find((entry) => entry.id === candidate.botMention!.botId)?.title
          rows.push({ child: candidate, botTitle })
        }
        return {
          rows,
          request: value.request,
          connected: value.connected,
          activeRuntimeId: value.activeRuntimeId,
        }
      },
      [task.id],
    ),
    (a, b) =>
      a.connected === b.connected &&
      a.request === b.request &&
      a.activeRuntimeId === b.activeRuntimeId &&
      a.rows.length === b.rows.length &&
      a.rows.every(
        (row, index) =>
          row.child === b.rows[index]?.child && row.botTitle === b.rows[index]?.botTitle,
      ),
  )
  const [runningId, setRunningId] = useState('')

  if (!rows.length) return null

  const runChild = (childId: string) => {
    if (!connected || runningId) return
    setRunningId(childId)
    void request(
      '/api/tasks/message',
      {
        id: childId,
        messageId: randomUUID(),
        text: 'Respond to the @mention in the conversation above.',
        attachmentIds: [],
      },
      responses.ok,
    ).finally(() => setRunningId(''))
  }

  return (
    <div className="flex flex-col gap-1.5 px-5 pb-2">
      {rows.map(({ child, botTitle }) => {
        const working = taskIsWorking(child)
        const latest = latestTaskTurn(child)
        const hasTurn = Boolean(latest)
        const status = working
          ? uiText('Working')
          : child.status === 'failed'
            ? uiText('Failed')
            : hasTurn
              ? uiText('Ready')
              : uiText('Saved')
        const preview = latest?.error
        return (
          <div
            key={child.id}
            className="flex items-center justify-between gap-2 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-1.5 text-xs"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Bot
                className={
                  working
                    ? 'h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]'
                    : 'h-3.5 w-3.5 shrink-0 text-[var(--studio-muted)]'
                }
              />
              <span className="truncate font-medium text-[var(--studio-text)]">
                @{botTitle ?? uiText('Bot')}
              </span>
              <span className="shrink-0 text-[11px] text-[var(--studio-muted)]">{status}</span>
              {preview && (
                <span className="truncate text-[11px] text-[var(--studio-danger)]">{preview}</span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {!working && !hasTurn && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-[11px]"
                  disabled={!connected || runningId === child.id}
                  onClick={() => runChild(child.id)}
                >
                  <Play className="h-3 w-3" />
                  {uiText('Run')}
                </Button>
              )}
              {host.openThread && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-[11px]"
                  onClick={() =>
                    host.openThread?.({
                      threadId: child.id,
                      title: child.title,
                      runtimeId: activeRuntimeId ?? null,
                    })
                  }
                >
                  <ExternalLink className="h-3 w-3" />
                  {uiText('Open')}
                </Button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
