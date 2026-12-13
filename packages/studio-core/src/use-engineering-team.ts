import { useEffect, useRef, useState } from 'react'
import {
  createRuntimeClient,
  randomUUID,
  teamResponseSchema,
  type TeamRequest,
  type TeamResponse,
  type ReviewCheckpoint,
  type RuntimeConnection,
} from '@dovo/protocol'
import { useInterfaceText } from './interface-language'

export function useEngineeringTeam(
  connection: RuntimeConnection,
  entry: ReviewCheckpoint | undefined,
  note: string,
  select: (id: string) => void,
) {
  const text = useInterfaceText()
  const [data, setData] = useState<TeamResponse>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const retry = useRef<{ key: string; id: string } | undefined>(undefined)
  const active = useRef<AbortController | undefined>(undefined)
  const checkpoint = entry
    ? { taskId: entry.taskId, turnId: entry.turnId, revision: entry.revision }
    : undefined
  const { run, recommendation, specialist } = data ?? {}
  const running = run && ['building', 'checking', 'repairing'].includes(run.stage)
  async function request(command: TeamRequest) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setError('')
    setPending(true)
    try {
      const result = await createRuntimeClient(connection).request(
        '/api/tasks/engineering-team',
        command,
        teamResponseSchema,
        { signal: controller.signal },
      )
      if (!controller.signal.aborted) setData(result)
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (active.current === controller) {
        active.current = undefined
        setPending(false)
      }
    }
  }
  const refresh = () => checkpoint && void request({ ...checkpoint, action: 'read' })
  useEffect(() => {
    setData(undefined)
    setError('')
    setPending(false)
    refresh()
    return () => {
      active.current?.abort()
      active.current = undefined
    }
  }, [entry, connection.address, connection.token])
  useEffect(() => {
    if (!running || pending || error) return
    const timer = setTimeout(refresh, 2500)
    return () => clearTimeout(timer)
  }, [running, pending, error, entry])
  if (!checkpoint) return
  const start = (model?: string, specialistId?: string) => {
    const values = {
      ...checkpoint,
      previous: run?.requestId,
      objective: note.trim(),
      model,
      specialistId,
    }
    const key = JSON.stringify(values)
    if (retry.current?.key !== key) retry.current = { key, id: randomUUID() }
    void request({ ...values, action: 'start', requestId: retry.current.id })
  }
  const actions: { label: string; run: () => void; disabled?: boolean }[] = []
  const lines = [
    text(
      'Use the note above as the objective. Two agents work in separate checkouts. Offline Docker tests allow one repair. Stops after 15 minutes.',
    ),
  ]
  if (run) {
    lines.push(run.objective, run.model + ' · ' + run.detail)
    const measurements = [...(run.baseline ? [run.baseline] : []), ...run.attempts]
    for (const [index, result] of measurements.entries()) {
      const label =
        index === 0 ? text('Starting checkpoint') : text('Attempt {count}', { count: index })
      lines.push(
        label +
          ' · ' +
          result.revision.slice(0, 8) +
          ' · ' +
          text('{passed} passed · {failed} failed', result),
      )
    }
    actions.push(
      { label: text('Open builder'), run: () => select(run.builder) },
      { label: text('Open challenger'), run: () => select(run.challenger) },
    )
    if (running)
      actions.push({
        label: text('Stop team'),
        run: () => void request({ ...checkpoint, action: 'stop', requestId: run.requestId }),
      })
    if (run.stage === 'interrupted' || run.stage === 'blocked')
      actions.push({
        label: text('Recheck saved work'),
        run: () => void request({ ...checkpoint, action: 'recheck', requestId: run.requestId }),
      })
    if (run.verified && run.proposal && run.attempts.length === 2 && !specialist) {
      lines.push(text('Proposed project instruction · {value}', { value: run.proposal }))
      actions.push({
        label: text('Approve specialist'),
        run: () => void request({ ...checkpoint, action: 'approve', requestId: run.requestId }),
      })
    }
  }
  if (!running && data) {
    const disabled = !note.trim()
    actions.push({
      label: run ? text('Start another team') : text('Start engineering team'),
      run: () => start(),
      disabled,
    })
    if (recommendation) {
      lines.push(
        text('Project history · {count} verified runs · {rate}% passed', {
          count: recommendation.verifiedRuns,
          rate: Math.round(recommendation.passRate * 100),
        }),
      )
      if (recommendation.averageCostUsd !== undefined)
        lines.push(
          text('Average per run · USD {cost}', { cost: recommendation.averageCostUsd.toFixed(3) }),
        )
      actions.push({
        label: text('Start with {model}', { model: recommendation.model }),
        run: () => start(recommendation.model),
        disabled,
      })
    }
    if (specialist) {
      lines.push(text('Project specialist · {value}', { value: specialist.instruction }))
      actions.push(
        {
          label: text('Start with specialist'),
          run: () => start(undefined, specialist.requestId),
          disabled,
        },
        {
          label: text('Remove specialist'),
          run: () =>
            void request({ ...checkpoint, action: 'remove', requestId: specialist.requestId }),
        },
      )
    }
  }
  if (error) lines.push(error)
  actions.push({ label: text('Refresh team'), run: refresh })
  return { title: text('Engineering team'), lines, actions, pending }
}
