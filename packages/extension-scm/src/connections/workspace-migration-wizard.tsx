import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Schema } from 'effect'
import { FolderOpen, ShieldAlert, CheckCircle2, ArrowRightLeft } from 'lucide-react'
import { workspaceMigrationPlanSchema, type WorkspaceMigrationPlan } from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { Button, ChoicePicker, FormField, Input } from '@dovo/studio-ui'

const scanResponseSchema = Schema.Struct({
  plan: workspaceMigrationPlanSchema,
})

const commitResponseSchema = Schema.Struct({
  plan: workspaceMigrationPlanSchema,
  alreadyImported: Schema.Boolean,
  repositoryId: Schema.optional(Schema.String),
  repositoryName: Schema.optional(Schema.String),
  botId: Schema.optional(Schema.String),
  pausedRoutinesCreated: Schema.Number,
  scriptsUntrustedUntilReviewed: Schema.Boolean,
})

export function WorkspaceMigrationWizard({
  directoryPath,
  onDirectoryPathChange,
  onBrowse,
  onImported,
  onCancel,
}: {
  directoryPath: string
  onDirectoryPathChange: (value: string) => void
  onBrowse: () => void
  onImported?: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()

  const { connected, request } = useWorkspace()
  const [source, setSource] = useState<'auto' | 'orca' | 'conductor'>('auto')
  const [plan, setPlan] = useState<WorkspaceMigrationPlan | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [resultMessage, setResultMessage] = useState('')

  const runScan = async () => {
    if (!directoryPath.trim()) {
      setError('Enter or browse a local Orca or Conductor workspace folder first.')
      return
    }
    setBusy(true)
    setError('')
    setResultMessage('')
    try {
      const res = await request(
        '/api/migration/scan',
        {
          directoryPath: directoryPath.trim(),
          ...(source === 'auto' ? {} : { source }),
        },
        scanResponseSchema,
      )
      setPlan(res.plan)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setPlan(null)
    } finally {
      setBusy(false)
    }
  }

  const runCommit = async () => {
    if (!plan) return
    setBusy(true)
    setError('')
    try {
      const res = await request(
        '/api/migration/commit',
        {
          directoryPath: plan.sourcePath,
          source: plan.source,
        },
        commitResponseSchema,
      )
      const parts = [
        res.alreadyImported ? 'Already imported (no duplicates created).' : 'Workspace imported.',
        res.repositoryName ? `Linked project "${res.repositoryName}" in place.` : '',
        res.botId ? 'Imported Bot with skills.' : '',
        res.pausedRoutinesCreated > 0
          ? `${res.pausedRoutinesCreated} routine(s) imported paused.`
          : '',
        res.scriptsUntrustedUntilReviewed
          ? 'Repo setup scripts stay untrusted until you explicitly approve them.'
          : '',
      ].filter(Boolean)
      setResultMessage(parts.join(' '))
      onImported?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-3 text-xs">
      <p className="text-muted-foreground">
        Scan an existing Orca or Conductor workspace on this computer. Dovo links Git checkouts in
        place, refuses secrets and cloud-relay files, imports routines paused, and keeps converted{' '}
        <code>dovo.yaml</code> scripts untrusted until you approve them.
      </p>
      <div className="grid gap-2">
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <FormField label="Workspace folder on runtime host">
              <Input
                value={directoryPath}
                disabled={busy}
                onChange={(e) => {
                  onDirectoryPathChange(e.target.value)
                  setPlan(null)
                }}
                placeholder="~/Code/my-orca-workspace"
                spellCheck={false}
                autoComplete="off"
              />
            </FormField>
          </div>
          <Button type="button" variant="outline" disabled={!connected || busy} onClick={onBrowse}>
            <FolderOpen className="size-4" />
            Browse
          </Button>
        </div>
        <FormField label="Source format">
          <ChoicePicker
            aria-label="Source format"
            value={source}
            disabled={busy}
            onValueChange={(value) => {
              if (value === 'auto' || value === 'orca' || value === 'conductor') setSource(value)
            }}
          >
            <option value="auto">Auto-detect (Orca or Conductor)</option>
            <option value="orca">Orca (orca.yaml / bots)</option>
            <option value="conductor">Conductor (conductor.json)</option>
          </ChoicePicker>
        </FormField>
      </div>

      <div className="mt-1 flex items-center justify-end gap-2 border-t border-border/60 pt-4">
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
          {uiText('Close')}
        </Button>
        <Button
          type="button"
          variant={plan ? 'outline' : 'default'}
          disabled={!connected || busy}
          onClick={() => void runScan()}
        >
          {busy ? 'Scanning…' : 'Scan workspace'}
        </Button>
        {plan && (
          <Button type="button" disabled={!connected || busy} onClick={() => void runCommit()}>
            {busy ? uiText('Importing…') : 'Import workspace'}
          </Button>
        )}
      </div>

      {plan && (
        <div className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3">
          <div className="font-medium text-foreground">
            Migration preview ({plan.source}) · {plan.sourcePath}
          </div>
          <div>
            <div className="mb-1 flex items-center gap-1 font-medium text-status-success">
              <CheckCircle2 className="size-3.5" />
              Comes over ({plan.comesOver.length})
            </div>
            {plan.comesOver.length ? (
              <ul className="list-disc pl-4 text-muted-foreground">
                {plan.comesOver.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No Git repositories or Bots detected.</p>
            )}
          </div>
          <div>
            <div className="mb-1 flex items-center gap-1 font-medium text-status-warning">
              <ArrowRightLeft className="size-3.5" />
              Converted ({plan.converted.length})
            </div>
            {plan.converted.length ? (
              <ul className="list-disc pl-4 text-muted-foreground">
                {plan.converted.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No config conversions needed.</p>
            )}
          </div>
          <div>
            <div className="mb-1 flex items-center gap-1 font-medium text-status-danger">
              <ShieldAlert className="size-3.5" />
              Stays behind ({plan.staysBehind.length})
            </div>
            {plan.staysBehind.length ? (
              <ul className="list-disc pl-4 text-muted-foreground">
                {plan.staysBehind.map((item, idx) => (
                  <li key={idx}>
                    <code>{item.path}</code>: {item.reason}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No blocked files or credentials found.</p>
            )}
          </div>
        </div>
      )}

      {resultMessage && (
        <p className="rounded-md border border-status-success-border bg-status-success-soft p-2 text-status-success">
          {resultMessage}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive break-words">
          {error}
        </p>
      )}
    </div>
  )
}
