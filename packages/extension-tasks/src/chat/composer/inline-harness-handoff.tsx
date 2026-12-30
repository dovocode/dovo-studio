import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { acpHarnessName } from '@dovo/protocol'
import { useHarnessHandoff } from '@dovo/studio-core/harness-handoff'
import { providers, responses, type Task, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { Button } from '@dovo/studio-ui'

const selectInlineHarnessHandoffWorkspace = (store: WorkspaceContextValue) => ({
  request: store.request,
  flush: store.flush,
  runtimeId: store.snapshot?.runtimeId,
  threadHandoffsSupported: store.snapshot?.threadHandoffsSupported === true,
  keepsQueue: store.snapshot?.harnessSwitchKeepsQueueSupported === true,
  pendingBotHarnessSupported: store.snapshot?.pendingBotHarnessSupported === true,
  acpInstallations: store.snapshot?.acpInstallations,
  connected: store.connected,
  activeRuntimeId: store.activeRuntimeId,
  connection: store.connection,
})
export function useInlineHarnessHandoff(task: Task, enabled = true) {
  const uiText = useInterfaceText()

  const {
    request,
    flush,
    runtimeId,
    threadHandoffsSupported,
    keepsQueue,
    pendingBotHarnessSupported,
    acpInstallations: rawAcpInstallations,
    connected,
    activeRuntimeId,
    connection,
  } = useSelectedWorkspace(selectInlineHarnessHandoffWorkspace)
  const handoff = useHarnessHandoff({
    task,
    scope: JSON.stringify([
      activeRuntimeId,
      runtimeId ?? connection?.runtimeId ?? connection?.address ?? '',
    ]),
    supported: enabled && threadHandoffsSupported,
    connected,
    keepsQueue,
    request: async (input) => {
      await flush()
      return request('/api/tasks/continue-harness', input, responses.ok)
    },
    defer:
      task.bot && pendingBotHarnessSupported
        ? async (input) => {
            await flush()
            return request('/api/tasks/pending-harness', input, responses.ok)
          }
        : undefined,
  })
  const acpInstallations = rawAcpInstallations ?? []
  const pendingName =
    handoff.pending &&
    (acpHarnessName(handoff.pending, acpInstallations) ??
      providers[handoff.pending.provider]?.short ??
      handoff.pending.provider)
  const switchLabel =
    task.status === 'running'
      ? 'Stop and switch harness'
      : handoff.heldQueue.length
        ? 'Switch and keep drafts'
        : 'Retry harness switch'
  return {
    ...handoff,
    notice: (
      <>
        {task.pendingHarness && (
          <div className="w-full border-b border-border-hairline px-3 py-2 text-xs" role="status">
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
          <div
            className="w-full space-y-2 border-b border-border-hairline px-3 py-2 text-xs"
            role="status"
          >
            <p>Continue with {pendingName}. Your saved conversation stays in this thread.</p>
            {handoff.heldQueue.length > 0 && (
              <>
                <p>
                  Nothing is sent to {pendingName} now. When you resume a message or send a new one,{' '}
                  {pendingName} receives this conversation and its attached files.
                </p>
                <p className="font-medium">Kept as paused drafts, in this order:</p>
                <ol
                  aria-label="Messages kept as paused drafts"
                  className="list-decimal space-y-1 pl-5"
                >
                  {handoff.heldQueue.map((message) => (
                    <li key={message.id}>
                      <span className="line-clamp-2 break-words">
                        {[message.text, message.files.join(', ')].filter(Boolean).join(' · ')}
                      </span>
                      {message.issue && <p className="text-status-warning">{message.issue}</p>}
                    </li>
                  ))}
                </ol>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={!connected || handoff.busy}
                onClick={() => void handoff.confirm()}
              >
                {handoff.busy ? 'Switching…' : switchLabel}
              </Button>
              <Button size="sm" variant="ghost" disabled={handoff.busy} onClick={handoff.cancel}>
                {uiText('Cancel')}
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
            className="flex w-full items-center justify-between gap-2 border-b border-border-hairline px-3 py-1.5 text-xs text-muted-foreground"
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
