import { FlaskConical, Play, RotateCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { AutomationDryRunFields } from '@dovo/protocol'
import type { Automation, WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import { DryRunPanel } from './dry-run'
import { validateGraph } from './graph'
import type { JobActions } from './use-job-actions'

export function JobControls({
  flow,
  onEnabled,
  actions,
  onRun,
  children,
  configuringTriggers = false,
  dryRunSeed,
  onClearDryRunSeed,
}: {
  flow: Automation
  onEnabled: (enabled: boolean) => void
  actions: JobActions
  onRun: (id: string) => void
  children?: ReactNode
  configuringTriggers?: boolean
  dryRunSeed?: { key: string; fields: AutomationDryRunFields } | null
  onClearDryRunSeed?: () => void
}) {
  const { connected, snapshot, workspace, flush, syncError } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      connected: store.connected,
      snapshot: store.snapshot,
      workspace: store.workspace,
      flush: store.flush,
      syncError: store.syncError,
    }),
  )
  const validation = validateGraph(flow, workspace)
  const active = snapshot?.runs.some(
    (run) => run.automationId === flow.id && (run.status === 'running' || run.status === 'waiting'),
  )
  const pending = actions.pendingStart(flow.id)
  const queues =
    snapshot?.automationConcurrencySupported && flow.policy?.concurrencyLimit !== undefined
  const webhook = actions.webhook(flow.id)
  const disabled = !connected || actions.busy || !!syncError
  const [dryRun, setDryRun] = useState(false)
  const dryRunOpen = dryRun || !!dryRunSeed
  return (
    <div className="shrink-0 space-y-1.5 border-b border-border-hairline px-4 py-1.5">
      <div className="flex min-h-7.5 flex-wrap items-center gap-1.5">
        {children}
        <span className="flex-1" />
        {!connected && (
          <span className="text-xs text-muted-foreground">
            Connect a computer to run this automation.
          </span>
        )}
        {configuringTriggers &&
          snapshot?.owner &&
          flow.nodes.some(
            (node) => node.data.kind === 'trigger' && node.data.trigger === 'webhook',
          ) && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7.5 px-2.5 text-xs"
              disabled={disabled}
              onClick={() => void actions.rotateWebhook(flow.id)}
            >
              Rotate webhook credential
            </Button>
          )}
        {configuringTriggers && (
          <Button
            size="sm"
            variant="outline"
            className="h-7.5 px-2.5 text-xs"
            disabled={disabled || (!flow.enabled && validation.length > 0)}
            onClick={() =>
              void actions.act(async () => {
                onEnabled(!flow.enabled)
                await flush()
              })
            }
          >
            {flow.enabled ? 'Disable triggers' : 'Enable triggers'}
          </Button>
        )}
        {snapshot?.automationDryRunSupported && (
          <Button
            size="sm"
            variant="outline"
            className="h-7.5 px-2.5 text-xs"
            disabled={!connected || !!syncError}
            onClick={() => setDryRun(true)}
          >
            <FlaskConical className="size-3.5" />
            Dry run
          </Button>
        )}
        <Button
          size="sm"
          className="h-7.5 px-2.5 text-xs"
          disabled={disabled || (!!active && !pending && !queues) || validation.length > 0}
          onClick={() => void actions.start(flow.id, onRun)}
        >
          {pending ? <RotateCw className="size-3.5" /> : <Play className="size-3.5" />}
          {pending
            ? 'Retry start'
            : configuringTriggers && !flow.enabled
              ? 'Test run'
              : 'Run automation'}
        </Button>
      </div>
      {configuringTriggers && !flow.enabled && (
        <p className="text-xs text-muted-foreground">
          Test run performs real work with the saved tools and access. It keeps triggers disabled
          and does not move the next scheduled run.
        </p>
      )}
      {validation.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {validation.length} issue{validation.length === 1 ? '' : 's'} to fix before running
          </summary>
          <ul className="mt-2 list-inside list-disc space-y-1">
            {validation.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </details>
      )}
      {syncError && (
        <p role="alert" className="text-xs text-destructive">
          {syncError}
        </p>
      )}
      {actions.error && (
        <p role="alert" className="text-xs text-destructive">
          {actions.error}
          {pending && ' Retry start checks the same request without starting a duplicate run.'}
        </p>
      )}
      <Dialog
        open={dryRunOpen}
        onOpenChange={(open) => {
          setDryRun(open)
          if (!open) onClearDryRunSeed?.()
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-2xl">
          <DialogTitle>Dry run “{flow.name}”</DialogTitle>
          <DialogDescription className="sr-only">
            Test this automation with sample data without running its tasks.
          </DialogDescription>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <DryRunPanel
              key={`${flow.id}:${dryRunSeed?.key ?? 'default'}`}
              flow={flow}
              initialFields={dryRunSeed?.fields}
            />
          </div>
        </DialogContent>
      </Dialog>
      {configuringTriggers && webhook && (
        <div className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2.5 text-xs">
          <p>POST {webhook.path} · Bearer token (shown once):</p>
          <code className="break-all select-all">{webhook.secret}</code>
          <p>Send X-Idempotency-Key for each unique delivery.</p>
        </div>
      )}
    </div>
  )
}
