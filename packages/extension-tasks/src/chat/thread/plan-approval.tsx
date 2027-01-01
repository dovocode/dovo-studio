import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ClipboardCheck, MessageSquarePlus, X } from 'lucide-react'
import {
  buildPlanImplementationPrompt,
  latestPlanMarkdown,
  parsePlanSteps,
  planAwaitingApproval,
  randomUUID,
  type PlanStepEdit,
} from '@dovo/protocol'
import { responses, useWorkspaceSelector, sameWorkspaceFields, type Task } from '@dovo/studio-core'
import { selectRequestConnection } from './workspace-selection'
import { Button, Input } from '@dovo/studio-ui'

/** Interactive plan approval: strike steps to skip, attach inline notes, and send a compact delta. */
export function PlanApproval({ task, embedded = false }: { task: Task; embedded?: boolean }) {
  const { request, connected } = useWorkspaceSelector(selectRequestConnection, sameWorkspaceFields)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [edits, setEdits] = useState<Record<number, PlanStepEdit>>({})
  const [editingNoteStep, setEditingNoteStep] = useState<number | null>(null)
  const sectionRef = useRef<HTMLElement>(null)

  const planTask = planAwaitingApproval(task) ? task : null

  const steps = useMemo(() => {
    if (!planTask) return []
    const md = latestPlanMarkdown(planTask.messages)
    return md ? parsePlanSteps(md) : []
  }, [planTask])

  const toggleSkip = useCallback((index: number) => {
    setEdits((prev) => {
      const current = prev[index]
      return { ...prev, [index]: { ...current, skip: !current?.skip } }
    })
  }, [])

  const updateNote = useCallback((index: number, note: string) => {
    setEdits((prev) => ({ ...prev, [index]: { ...prev[index], note, skip: false } }))
  }, [])

  const implement = useCallback(() => {
    if (busy || !connected || !planTask) return
    setBusy(true)
    setError('')
    const text = buildPlanImplementationPrompt(steps, edits)
    void request('/api/tasks/message', { id: task.id, messageId: randomUUID(), text }, responses.ok)
      .then(() => {
        setEdits({})
        setEditingNoteStep(null)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }, [busy, connected, edits, planTask, request, steps, task.id])

  useEffect(() => {
    if (!planTask) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || busy) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key === 'Enter'
      ) {
        if (!connected) return
        if (!target || target === document.body || sectionRef.current?.contains(target)) {
          event.preventDefault()
          implement()
        }
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      const num = Number(event.key)
      if (!Number.isInteger(num) || num < 1 || num > 9) return
      const step = steps.find((item) => item.index === num) ?? steps[num - 1]
      if (!step) return
      event.preventDefault()
      toggleSkip(step.index)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, connected, implement, planTask, steps, toggleSkip])

  if (!planTask) return null

  const editCount = Object.values(edits).filter((e) => e.skip || e.note?.trim()).length

  return (
    <section
      ref={sectionRef}
      aria-label="Plan ready"
      className={embedded ? 'w-full' : 'mx-auto w-full max-w-[var(--chat-max)] px-5 pb-2'}
    >
      <div
        className={
          embedded
            ? 'flex flex-col gap-2 text-xs'
            : 'flex flex-col gap-2 rounded-[var(--radius-card)] border border-primary/25 bg-card px-3.5 py-2.5 text-xs'
        }
      >
        {steps.length > 0 && (
          <ol className="space-y-1">
            {steps.map((step) => {
              const edit = edits[step.index]
              const skipped = !!edit?.skip
              return (
                <li key={step.index} className="group flex flex-col gap-1">
                  <div className="flex items-start gap-1.5">
                    <span className="mt-0.5 shrink-0 font-mono text-micro text-muted-foreground">
                      {step.index}.
                    </span>
                    <span className={`min-w-0 flex-1 ${skipped ? 'line-through opacity-50' : ''}`}>
                      {step.text}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-70 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => toggleSkip(step.index)}
                        title={skipped ? 'Restore step' : 'Skip step'}
                        className="rounded-[var(--radius-sm)] p-0.5 text-muted-foreground transition-colors hover:bg-control-hover hover:text-foreground"
                      >
                        <X className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingNoteStep((curr) => (curr === step.index ? null : step.index))
                        }
                        title="Add note for this step"
                        className="rounded-[var(--radius-sm)] p-0.5 text-muted-foreground transition-colors hover:bg-control-hover hover:text-foreground"
                      >
                        <MessageSquarePlus className="size-3" />
                      </button>
                    </div>
                  </div>
                  {(editingNoteStep === step.index || edit?.note) && !skipped && (
                    <Input
                      type="text"
                      value={edit?.note ?? ''}
                      onChange={(event) => updateNote(step.index, event.target.value)}
                      aria-label={`Note for step ${step.index + 1}`}
                      placeholder="Short note for this step…"
                      className="ml-4 h-7 w-auto px-2 py-0.5 text-micro"
                    />
                  )}
                </li>
              )
            })}
          </ol>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <ClipboardCheck className="size-3.5 text-primary" aria-hidden />
            {error ? (
              <span className="text-destructive">{error}</span>
            ) : editCount > 0 ? (
              <span>
                {editCount} {editCount === 1 ? 'adjustment' : 'adjustments'}
              </span>
            ) : (
              <span>Plan ready</span>
            )}
          </span>
          <Button size="sm" className="h-7" disabled={!connected || busy} onClick={implement}>
            {editCount > 0 ? 'Implement with edits' : 'Implement plan'}
          </Button>
        </div>
      </div>
    </section>
  )
}
