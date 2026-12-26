import { useEffect, useRef, useState } from 'react'
import {
  firstRaceCandidateToReview,
  createRuntimeClient,
  raceComparisonResponseSchema,
  type RaceComparison,
  type RuntimeConnection,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { useInterfaceText } from './interface-language'

type State = { scope: string } & (
  | { phase: 'read' | 'run' | 'pending' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; comparison?: RaceComparison }
)

export function useRaceComparison(
  connection: RuntimeConnection | null | undefined,
  snapshot: RuntimeSnapshot | null | undefined,
  raceId: string | undefined,
  active = true,
) {
  const uiText = useInterfaceText()
  const enabled = connection && raceId && snapshot?.modelRaceComparisonSupported
  const tasks = enabled
    ? snapshot.workspace.tasks.filter((t) => t.raceId === raceId && !t.archived && !t.archivedAt)
    : []
  const available =
    tasks.length >= 2 && tasks.every((t) => t.status === 'review' || t.status === 'done')
  const owner = JSON.stringify([connection?.address, connection?.token, raceId])
  const scope = JSON.stringify([owner, tasks.map((t) => [t.id, t.updatedAt, t.turns?.at(-1)?.id])])
  const [open, setOpen] = useState<string>()
  const expanded = available && open === owner
  const [state, setState] = useState<State>()
  const current = expanded && state?.scope === scope ? state : undefined
  const controller = useRef<AbortController | undefined>(undefined)
  async function load(action: 'read' | 'run') {
    if (!expanded || !connection || controller.current) return
    const operation = new AbortController()
    controller.current = operation
    setState({ scope, phase: action })
    try {
      const response = await createRuntimeClient(connection).request(
        '/api/tasks/race/compare',
        { raceId, action },
        raceComparisonResponseSchema,
        { signal: operation.signal, timeoutMs: action === 'run' ? 145000 : undefined },
      )
      if (!operation.signal.aborted)
        setState(
          response.pending
            ? { scope, phase: 'pending' }
            : { scope, phase: 'ready', comparison: response.comparison },
        )
    } catch (error) {
      if (!operation.signal.aborted)
        setState({
          scope,
          phase: 'error',
          message:
            error instanceof Error ? error.message : uiText('Could not compare checkpoints.'),
        })
    } finally {
      if (controller.current === operation) controller.current = undefined
    }
  }
  useEffect(() => {
    if (expanded && active) void load('read')
    return () => {
      controller.current?.abort()
      controller.current = undefined
    }
  }, [scope, expanded, active])
  useEffect(() => {
    if (
      !active ||
      current?.phase !== 'pending' ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    )
      return
    const timer = setTimeout(() => void load('read'), 2000)
    return () => clearTimeout(timer)
  }, [current, active])
  const comparison = current?.phase === 'ready' ? current.comparison : undefined
  const recommended = comparison && firstRaceCandidateToReview(comparison)
  const totals = (row: RaceComparison['baseline']) =>
    uiText('{passed} passed · {failed} failed', { passed: row.passed, failed: row.failed })
  const rows = comparison
    ? [
        {
          id: 'base',
          label: uiText('Starting checkpoint'),
          revision: comparison.baseline.revision,
          result: totals(comparison.baseline),
        },
        ...comparison.candidates.map((c) => {
          const task = tasks.find((t) => t.id === c.taskId)
          return {
            id: c.taskId,
            label: task?.raceLabel || task?.title || c.taskId,
            revision: c.revision,
            result:
              'passed' in c
                ? totals(c)
                : c.status === 'changed-inputs'
                  ? uiText('Excluded · tests or other inputs changed')
                  : c.status === 'different-tests'
                    ? uiText('Excluded · test list or count changed')
                    : uiText('Check unavailable'),
          }
        }),
      ]
    : []
  return {
    available,
    expanded,
    toggle: () => setOpen(expanded ? undefined : owner),
    rows,
    recommendation: recommended
      ? uiText('Review {label} first. Only this version passed the failing suite.', {
          label: rows.find((row) => row.id === recommended)?.label ?? recommended,
        })
      : undefined,
    checkedAt: comparison?.checkedAt,
    error: current?.phase === 'error' ? current.message : undefined,
    busy:
      !current ||
      current.phase === 'read' ||
      current.phase === 'run' ||
      current.phase === 'pending',
    title: uiText('Compare Node tests'),
    description: uiText(
      'Run dependency-free tests on saved checkpoints in offline Docker containers. Only JavaScript and TypeScript source changes qualify.',
    ),
    action:
      current?.phase === 'run' || current?.phase === 'pending'
        ? uiText('Testing checkpoints…')
        : uiText('Run offline tests'),
    run: () => load('run'),
    refresh: () => load('read'),
  }
}
