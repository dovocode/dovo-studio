import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import {
  Bot,
  Check,
  Download,
  GitPullRequest,
  ListFilter,
  Terminal,
  GitFork,
  LoaderCircle,
  RotateCcw,
  ScanSearch,
  SlidersHorizontal,
  WandSparkles,
  X,
} from 'lucide-react'
import { preparationElapsed, preparationActivity, type TaskPreparation } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

/** Step-by-step progress while the runtime selects projects/models and prepares the agent. */
export function PreparationProgress({
  preparation,
  onRetry,
  retrying = false,
  retryError = '',
}: {
  preparation: TaskPreparation
  /** Offered when setup failed; starts the run again from the failed step. */
  onRetry?: () => void
  retrying?: boolean
  retryError?: string
}) {
  const uiText = useInterfaceText()
  const [errorExpanded, setErrorExpanded] = useState(false)

  const [now, setNow] = useState(() => Date.now())
  const { failed } = preparation
  useEffect(() => {
    if (failed) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [failed])
  const active = preparation.steps.find(
    (step) => step.state === 'active' || step.state === 'failed',
  )
  const activity = preparationActivity(preparation)
  const ActivityIcon = activity
    ? {
        scope: ScanSearch,
        tune: SlidersHorizontal,
        maestro: WandSparkles,
        worktree: GitFork,
        restore: RotateCcw,
        fetch: Download,
        pull: GitPullRequest,
        setup: Terminal,
        models: ListFilter,
        agent: Bot,
        other: LoaderCircle,
      }[activity.id]
    : LoaderCircle
  const stepIndex = preparation.steps.findIndex((step) => step === active)
  const elapsed = failed ? '' : preparationElapsed(preparation.startedAt, now)
  const stepCounter =
    stepIndex >= 0 ? `Step ${stepIndex + 1} of ${preparation.steps.length}` : undefined
  const headerMeta = [stepCounter, elapsed].filter(Boolean).join(' · ')
  return (
    <section
      aria-label="Thread startup progress"
      className="mx-auto w-full max-w-[var(--chat-max)] px-5 py-2 motion-safe:animate-[dovo-fade-in_180ms_ease-out]"
    >
      <div
        className={`overflow-hidden rounded-[var(--radius-card)] border bg-card ${failed ? 'border-destructive/40' : 'border-border-hairline'}`}
      >
        <div className="flex items-center gap-2 border-b border-border-hairline px-3.5 py-2.5 text-xs">
          <GitFork className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex-1 font-medium text-foreground">
            {failed ? 'Thread startup stopped' : 'Starting thread'}
          </span>
          {headerMeta && (
            <span className="shrink-0 tabular-nums text-muted-foreground">{headerMeta}</span>
          )}
        </div>
        {activity && (
          <div className="flex items-start gap-3 px-3.5 pt-3.5" data-activity={activity.id}>
            <div
              className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] ${failed ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'}`}
              aria-hidden
            >
              <ActivityIcon className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium leading-snug text-foreground" key={activity.id}>
                {failed ? activity.stopped : activity.title}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {activity.description}
              </p>
            </div>
          </div>
        )}
        <ol className="space-y-1.5 px-3.5 py-3">
          {preparation.steps.map((step) => (
            <li
              key={step.id}
              aria-current={step.state === 'active' ? 'step' : undefined}
              className="flex min-w-0 items-center gap-2.5 text-xs"
            >
              <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden>
                {step.state === 'done' ? (
                  <span className="flex size-4 items-center justify-center rounded-full bg-status-success/15 text-status-success">
                    <Check className="size-2.5" strokeWidth={3} />
                  </span>
                ) : step.state === 'failed' ? (
                  <span className="flex size-4 items-center justify-center rounded-full bg-destructive/15 text-destructive">
                    <X className="size-2.5" strokeWidth={3} />
                  </span>
                ) : step.state === 'active' ? (
                  <LoaderCircle
                    data-step-spinner
                    className="size-3.5 text-primary motion-safe:animate-spin"
                  />
                ) : (
                  <span className="size-1.5 rounded-full bg-muted-foreground/35" />
                )}
              </span>
              <span
                className={
                  step.state === 'pending'
                    ? 'text-muted-foreground/80'
                    : step.state === 'failed'
                      ? 'font-medium text-destructive'
                      : step.state === 'active'
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground'
                }
              >
                {step.label}
              </span>
              {step.detail && (
                <code
                  title={step.detail}
                  className="min-w-0 truncate rounded-[var(--radius-sm)] bg-surface-inset px-1.5 py-0.5 font-mono text-micro text-muted-foreground"
                >
                  {step.detail}
                </code>
              )}
            </li>
          ))}
        </ol>
        {failed && (
          <div className="space-y-2.5 border-t border-border-hairline bg-destructive/[0.04] px-3.5 py-3">
            {preparation.error && (
              <div className="space-y-1">
                <p
                  role="alert"
                  className="whitespace-pre-wrap break-words text-micro leading-relaxed text-destructive"
                >
                  {preparation.error.length > 240 && !errorExpanded
                    ? `${preparation.error.slice(0, 240)}…`
                    : preparation.error}
                </p>
                {preparation.error.length > 240 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-micro"
                    onClick={() => setErrorExpanded((value) => !value)}
                  >
                    {errorExpanded ? uiText('Show less') : uiText('Show full error')}
                  </Button>
                )}
              </div>
            )}
            {onRetry && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" className="gap-1.5" disabled={retrying} onClick={onRetry}>
                  {retrying ? (
                    <LoaderCircle className="size-3.5 motion-safe:animate-spin" />
                  ) : (
                    <RotateCcw className="size-3.5" />
                  )}
                  {uiText('Retry')}
                </Button>
                <span className="text-micro text-muted-foreground">
                  {retryError && retryError !== preparation.error
                    ? retryError
                    : 'Your message stays queued until the run starts.'}
                </span>
              </div>
            )}
          </div>
        )}
        <div
          hidden={failed}
          role="progressbar"
          aria-label={active ? `${active.label}` : 'Preparing'}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(preparation.progress * 100)}
          className="relative h-0.5 bg-surface-inset"
        >
          <div
            className="absolute inset-0 origin-left bg-primary/85 transition-transform duration-500 ease-out motion-reduce:transition-none"
            style={{ transform: `scaleX(${Math.max(0.04, preparation.progress)})` }}
          />
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {active ? `${active.label}${active.detail ? `: ${active.detail}` : ''}` : ''}
      </p>
    </section>
  )
}
