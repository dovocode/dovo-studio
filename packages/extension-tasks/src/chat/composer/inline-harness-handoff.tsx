import { acpHarnessName } from '@dovo/protocol'
import { useHarnessHandoff } from '@dovo/studio-core/harness-handoff'
import { providers, responses, useWorkspace, type Task } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'

export function useInlineHarnessHandoff(task: Task, enabled = true) {
  const { request, flush, snapshot, connected, activeRuntimeId, connection } = useWorkspace()
  const handoff = useHarnessHandoff({
    task,
    scope: JSON.stringify([
      activeRuntimeId,
      snapshot?.runtimeId ?? connection?.runtimeId ?? connection?.address ?? '',
    ]),
    supported: enabled && snapshot?.threadHandoffsSupported === true,
    connected,
    request: async (input) => {
      await flush()
      return request('/api/tasks/continue-harness', input, responses.ok)
    },
    defer:
      task.bot && snapshot?.pendingBotHarnessSupported
        ? async (input) => {
            await flush()
            return request('/api/tasks/pending-harness', input, responses.ok)
          }
        : undefined,
  })
  const acpInstallations = snapshot?.acpInstallations ?? []
  return {
    ...handoff,
    notice: (
      <>
        {task.pendingHarness && (
          <div className="w-full rounded-lg border p-3 text-xs" role="status">
            After this turn:{' '}
            {acpHarnessName(task.pendingHarness.harness, acpInstallations) ??
              providers[task.pendingHarness.harness.provider]?.short ??
              task.pendingHarness.harness.provider}{' '}
            · {task.pendingHarness.harness.model || 'Default model'}
            <Button
              size="sm"
              variant="ghost"
              disabled={!connected || handoff.busy}
              onClick={() => void handoff.cancelDeferred()}
            >
              Cancel pending change
            </Button>
          </div>
        )}
        {handoff.pending && (
          <div className="w-full space-y-2 rounded-lg border bg-muted/30 p-3 text-xs" role="status">
            <p>
              Continue with{' '}
              {acpHarnessName(handoff.pending, acpInstallations) ??
                providers[handoff.pending.provider]?.short ??
                handoff.pending.provider}
              . Your saved conversation stays in this thread.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={!connected || handoff.busy}
                onClick={() => void handoff.confirm()}
              >
                {handoff.busy
                  ? 'Switching…'
                  : task.status === 'running'
                    ? 'Stop and switch harness'
                    : 'Retry harness switch'}
              </Button>
              <Button size="sm" variant="ghost" disabled={handoff.busy} onClick={handoff.cancel}>
                Cancel
              </Button>
            </div>
          </div>
        )}
        {handoff.error && (
          <p role="alert" className="w-full text-xs text-destructive">
            {handoff.error}
          </p>
        )}
        {handoff.notice && (
          <div
            role="status"
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
          >
            <span>{handoff.notice}</span>
            <button
              type="button"
              aria-label="Dismiss harness switch notice"
              onClick={handoff.dismissNotice}
              className="shrink-0 rounded px-1 text-muted-foreground transition-colors hover:text-foreground"
            >
              ×
            </button>
          </div>
        )}
      </>
    ),
  }
}
