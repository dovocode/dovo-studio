import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import {
  planWorkflowResume,
  type AutomationRunWaiting,
  type CustomEventSource,
  type GateScriptConfig,
  type WorkflowNodeExecution,
} from '@dovo/protocol'
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

/** #1: Zero-token pre-flight gate script editor for scheduled automations and routines. */
export function GateScriptEditor({
  supported,
  value,
  onChange,
}: {
  supported: boolean
  value: GateScriptConfig
  onChange: (next: GateScriptConfig) => void
}) {
  if (!supported) {
    return (
      <div className="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        Pre-flight gate scripts require an updated Dovo runtime. This routine will run normally
        without a gate script.
      </div>
    )
  }

  return (
    <section
      aria-label="Pre-flight gate script"
      className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 className="font-medium text-foreground">Zero-token pre-flight gate script</h4>
          <p className="text-micro text-muted-foreground">
            Exit 0 to run the agent, or non-zero to skip without spending tokens. Persist cursor
            state in{' '}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-micro">
              $DOVO_GATE_STATE_FILE
            </code>
            .
          </p>
        </div>
        <label className="flex items-center gap-1.5 text-micro text-muted-foreground">
          Timeout (s)
          <input
            aria-label="Gate script timeout seconds"
            type="number"
            min={5}
            max={300}
            value={value.gateTimeoutSeconds ?? 30}
            onChange={(event) =>
              onChange({
                ...value,
                gateTimeoutSeconds: Math.max(5, Math.min(300, Number(event.target.value) || 30)),
              })
            }
            className="w-16 rounded border border-input bg-background px-1.5 py-0.5 text-right font-mono text-xs text-foreground"
          />
        </label>
      </div>
      <textarea
        aria-label="Pre-flight gate script"
        rows={3}
        placeholder="gh pr list --state open --json number | jq -e 'length > 0'"
        value={value.gateScript ?? ''}
        onChange={(event) =>
          onChange({
            ...value,
            gateScript: event.target.value,
          })
        }
        className="w-full rounded-md border border-input bg-background p-2 font-mono text-micro text-foreground placeholder:text-muted-foreground"
      />
    </section>
  )
}

/** #6: Derived wait-state pill + one-click Resume button for failed/stopped multi-step workflows. */
export function WorkflowWaitAndResumeBar({
  supported,
  runId,
  runStatus,
  waiting,
  nodes,
  onResume,
}: {
  supported: boolean
  runId: string
  runStatus: string
  waiting?: AutomationRunWaiting
  nodes: readonly WorkflowNodeExecution[]
  onResume?: (plan: ReturnType<typeof planWorkflowResume>) => void
}) {
  if (!supported) return null
  const plan = planWorkflowResume({ runId, runStatus, nodes })

  if (!waiting && !plan.canResume) return null

  const waitLabel =
    waiting?.on === 'permission'
      ? `Waiting on permission${waiting.what ? ` · ${waiting.what}` : ''}`
      : waiting?.on === 'question'
        ? `Waiting on question${waiting.what ? ` · ${waiting.what}` : ''}`
        : waiting?.on === 'quiet'
          ? waiting.what || 'Quiet run'
          : undefined

  return (
    <div
      aria-label="Workflow run status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        {waitLabel && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-status-warning/40 bg-status-warning/10 px-2 py-0.5 text-micro font-medium text-status-warning">
            <span className="size-1.5 rounded-full bg-status-warning" />
            {waitLabel}
          </span>
        )}
        {plan.canResume && <span className="text-micro text-muted-foreground">{plan.reason}</span>}
      </div>
      {plan.canResume && onResume && (
        <Button size="sm" variant="outline" onClick={() => onResume(plan)}>
          Resume from failed step ({plan.resumeNodeIds.length})
        </Button>
      )}
    </div>
  )
}

/** #9: Editable and deletable custom event sources panel (webhooks, file watchers, HTTP polls). */
export function CustomEventSourcesManager({
  supported,
  sources,
  onSave,
  onToggle,
  onDelete,
}: {
  supported: boolean
  sources: readonly CustomEventSource[]
  onSave: (draft: {
    id?: string
    name: string
    kind: CustomEventSource['kind']
    targetUrl?: string
    pollIntervalSeconds?: number
    filterExpression?: string
  }) => void
  onToggle: (id: string, enabled: boolean) => void
  onDelete: (id: string) => void
}) {
  const uiText = useInterfaceText()

  const [name, setName] = useState('')
  const [kind, setKind] = useState<CustomEventSource['kind']>('webhook')
  const [targetUrl, setTargetUrl] = useState('')
  const [filterExpression, setFilterExpression] = useState('')

  if (!supported) {
    return (
      <div className="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        Custom event sources require an updated Dovo runtime.
      </div>
    )
  }

  const handleAdd = () => {
    if (!name.trim()) return
    onSave({
      name: name.trim(),
      kind,
      ...(targetUrl.trim() ? { targetUrl: targetUrl.trim() } : {}),
      ...(filterExpression.trim() ? { filterExpression: filterExpression.trim() } : {}),
    })
    setName('')
    setTargetUrl('')
    setFilterExpression('')
  }

  return (
    <section
      aria-label="Custom event sources"
      className="space-y-3 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="flex items-center justify-between">
        <div>
          <h4 className="font-medium text-foreground">Custom event sources</h4>
          <p className="text-micro text-muted-foreground">
            Trigger automations from webhooks, cron scripts, file watches, or HTTP polls without
            recreating the routine.
          </p>
        </div>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
          {sources.length} configured
        </span>
      </div>

      {sources.length > 0 && (
        <ul className="space-y-1.5">
          {sources.map((source) => (
            <li
              key={source.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-background px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-foreground">{source.name}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
                    {source.kind}
                  </span>
                </div>
                {source.targetUrl && (
                  <p className="truncate font-mono text-micro text-muted-foreground">
                    {source.targetUrl}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onToggle(source.id, !source.enabled)}
                >
                  {source.enabled ? uiText('Disable') : uiText('Enable')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onDelete(source.id)}>
                  {uiText('Delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
        <input
          aria-label="Event source name"
          placeholder="Name (e.g. Deploy webhook)"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="rounded border border-input bg-background px-2 py-1 text-xs text-foreground"
        />
        <Select value={kind} onValueChange={(value) => setKind(value as CustomEventSource['kind'])}>
          <SelectTrigger aria-label="Event source kind" className="text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="webhook">Webhook</SelectItem>
            <SelectItem value="http-poll">HTTP poll</SelectItem>
            <SelectItem value="cron-script">Cron script</SelectItem>
            <SelectItem value="file-watch">File watch</SelectItem>
          </SelectContent>
        </Select>
        <input
          aria-label="Target URL or path"
          placeholder="URL or path (optional)"
          value={targetUrl}
          onChange={(event) => setTargetUrl(event.target.value)}
          className="rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
        />
        <Button size="sm" onClick={handleAdd} disabled={!name.trim()}>
          Add source
        </Button>
      </div>
    </section>
  )
}
