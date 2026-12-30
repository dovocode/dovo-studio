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
        className="mx-auto my-4 grid w-[min(90%,30rem)] justify-items-center gap-1.5 px-4 py-2 text-center"
        aria-label="Bot introduction"
      >
        <Bot className="size-5 text-muted-foreground" aria-hidden="true" />
        <div className="max-w-full space-y-1">
          <h2 className="max-w-full break-words text-base font-medium tracking-tight text-foreground">
            {task.title}
          </h2>
          {task.bot.role && (
            <p className="text-micro font-medium text-muted-foreground">{task.bot.role}</p>
          )}
        </div>
        <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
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
          className="h-7 gap-1.5 px-2 text-xs font-normal text-muted-foreground hover:text-foreground"
        >
          <History className="size-3.5" aria-hidden="true" />
          Browse threads
        </Button>
      )}
    </StartupHeading>
  )
}
