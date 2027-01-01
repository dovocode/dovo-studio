import { useState } from 'react'
import { botResultSchema, type Task } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button, Checkbox } from '@dovo/studio-ui'
import { classifyUnifiedDiffLine } from './bot-refinements'

export function BotSkillProposals({
  task,
  onSaved,
}: {
  task: Task
  onSaved?: (result: typeof botResultSchema.Type) => void
}) {
  const { request, connected } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    request: store.request,
    connected: store.connected,
  }))
  const [selected, setSelected] = useState('')
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [ack, setAck] = useState<{ before: string; result: typeof botResultSchema.Type }>()
  const bot = ack && ack.before === task.bot?.revision ? ack.result.bot : task.bot

  const decideBatch = async (proposalIds: readonly string[], accept: boolean) => {
    if (busy || !bot || !proposalIds.length) return
    setBusy(true)
    setError('')
    setNotice('')
    let currentRevision = bot.revision
    let applied = 0
    let latestResult: typeof botResultSchema.Type | undefined
    try {
      for (const proposalId of proposalIds) {
        const result = await request(
          '/api/bots/skill-proposal/decide',
          { id: task.id, proposalId, expectedRevision: currentRevision, accept },
          botResultSchema,
        )
        latestResult = result
        currentRevision = result.bot?.revision ?? currentRevision
        applied += 1
      }
      if (latestResult) {
        setAck({ before: task.bot?.revision ?? '', result: latestResult })
        onSaved?.(latestResult)
      }
      setCheckedIds((prev) => prev.filter((id) => !proposalIds.includes(id)))
      if (proposalIds.includes(selected)) setSelected('')
      if (proposalIds.length > 1) {
        setNotice(
          accept ? `Applied ${applied} skill proposals.` : `Rejected ${applied} skill proposals.`,
        )
      }
    } catch (e) {
      if (latestResult) {
        setAck({ before: task.bot?.revision ?? '', result: latestResult })
        onSaved?.(latestResult)
      }
      const message = e instanceof Error ? e.message : String(e)
      setError(
        applied > 0
          ? `Processed ${applied} of ${proposalIds.length} proposals before error: ${message}`
          : message,
      )
    } finally {
      setBusy(false)
    }
  }

  const allProposals = bot?.skillProposals ?? []
  const proposals = allProposals.filter((p) => p.status === 'pending')
  const decidedProposals = allProposals.filter((p) => p.status !== 'pending')
  const validChecked = checkedIds.filter((id) => proposals.some((p) => p.id === id))
  const allChecked = proposals.length > 0 && validChecked.length === proposals.length

  if (!proposals.length && !decidedProposals.length && !error && !notice) return null

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  return (
    <section aria-label="Skill proposals" data-studio-human-only="true" className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Proposed skills ({proposals.length})</h3>
        {proposals.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                setCheckedIds(allChecked ? [] : proposals.map((proposal) => proposal.id))
              }
            >
              {allChecked ? 'Clear selection' : 'Select all'}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!connected || busy || validChecked.length === 0}
              onClick={() => void decideBatch(validChecked, true)}
            >
              Approve selected ({validChecked.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!connected || busy || validChecked.length === 0}
              onClick={() => void decideBatch(validChecked, false)}
            >
              Reject selected ({validChecked.length})
            </Button>
          </div>
        )}
      </div>
      {proposals.map((p) => (
        <div key={p.id} className="grid gap-2 rounded border p-2">
          <div className="flex items-start gap-2">
            {proposals.length > 1 && (
              <Checkbox
                aria-label={`Select proposal ${p.skill.name}`}
                checked={validChecked.includes(p.id)}
                disabled={busy}
                onCheckedChange={() => toggleChecked(p.id)}
                className="mt-1 shrink-0"
              />
            )}
            <p className="min-w-0 flex-1">
              {p.skill.name} · {p.skill.description}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setSelected(selected === p.id ? '' : p.id)}
          >
            Review skill diff
          </Button>
          {selected === p.id && (
            <>
              <p className="text-xs">
                From a completed worker or conversation turn. Applies only to this Bot’s future
                turns.
              </p>
              <div
                aria-label="Skill unified diff"
                className="overflow-x-auto rounded border border-border-hairline bg-surface-inset font-mono text-xs"
              >
                {p.patch.split('\n').map((line, index) => {
                  const kind = classifyUnifiedDiffLine(line)
                  const tone =
                    kind === 'add'
                      ? 'bg-status-success/15 text-status-success'
                      : kind === 'remove'
                        ? 'bg-destructive/15 text-destructive'
                        : kind === 'hunk'
                          ? 'bg-status-info/15 text-status-info'
                          : kind === 'meta'
                            ? 'text-muted-foreground font-medium'
                            : 'text-foreground'
                  return (
                    <div key={index} className={`whitespace-pre-wrap px-2 py-0.5 ${tone}`}>
                      {line || ' '}
                    </div>
                  )
                })}
              </div>
              <p className="text-xs">
                Description: {p.before?.description ?? '(new skill)'} → {p.skill.description}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!connected || busy}
                  onClick={() => void decideBatch([p.id], true)}
                >
                  Apply skill
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!connected || busy}
                  onClick={() => void decideBatch([p.id], false)}
                >
                  Reject proposal
                </Button>
              </div>
            </>
          )}
        </div>
      ))}
      {decidedProposals.length > 0 && (
        <details className="rounded border border-border-hairline bg-muted/20 p-2 text-xs">
          <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
            Recent decisions ({decidedProposals.length})
          </summary>
          <ul className="mt-2 space-y-1.5">
            {decidedProposals.slice(0, 12).map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 truncate text-foreground">
                  {item.skill.name} ·{' '}
                  <span className="text-muted-foreground">{item.skill.description}</span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-micro font-medium ${
                    item.status === 'applied'
                      ? 'bg-status-success/15 text-status-success'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {item.status === 'applied' ? 'Applied' : 'Rejected'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
