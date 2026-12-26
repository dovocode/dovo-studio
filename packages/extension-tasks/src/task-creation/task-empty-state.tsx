import { Bot, History } from 'lucide-react'
import { Button } from '@dovo/studio-ui'
import type { Task } from '@dovo/studio-core'
import type { SelectRemoteProject } from '../chat/composer/composer-project'
import { StartupHeading } from './startup-heading'

export function TaskEmptyState({
  onBrowse,
  projectName: _projectName,
  welcome = false,
  task,
  disabled: _disabled = false,
  onMoving: _onMoving,
  onSelectRemote: _onSelectRemote,
}: {
  onBrowse?: () => void
  projectName?: string
  welcome?: boolean
  task?: Task
  disabled?: boolean
  onMoving?: (moving: boolean) => void
  onSelectRemote?: SelectRemoteProject
}) {
  if (task?.bot)
    return (
      <section
        data-thread-start=""
        className="mx-auto my-6 grid w-[min(90%,30rem)] justify-items-center gap-2 rounded-[var(--radius-card)] border border-border-hairline bg-card px-6 py-5 text-center"
        aria-label="Bot introduction"
      >
        <Bot className="size-8 rounded-lg bg-accent p-1.5 text-foreground" aria-hidden="true" />
        <h2 className="max-w-full break-words text-xl font-semibold tracking-tight">
          {task.title}
        </h2>
        <p className="text-sm text-muted-foreground">{task.bot.role}</p>
        <p className="text-sm text-muted-foreground">
          Send a message to start working with your Bot.
        </p>
      </section>
    )
  return (
    <StartupHeading data-thread-start="" welcome={welcome}>
      {onBrowse && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onBrowse}
          className="h-7 rounded-full px-2.5 text-xs font-normal text-muted-foreground hover:text-foreground"
        >
          <History className="size-3.5" aria-hidden="true" />
          Browse threads
        </Button>
      )}
    </StartupHeading>
  )
}
