import { formatTurnDuration, turnEndLabel } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect } from 'react'
import type { TaskTurn } from '@dovo/studio-core'
export function TurnLabel({ turn, startup }: { turn: TaskTurn; startup?: string }) {
  const uiText = useInterfaceText()
  const [now, setNow] = useApplicationState(Date.now())
  useEffect(() => {
    if (turn.finishedAt || turn.status !== 'running') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [turn.finishedAt, turn.status])
  if (turn.status === 'running' && startup)
    return <span className="text-xs text-muted-foreground">{uiText(startup)}</span>
  const startedAt = Date.parse(turn.startedAt)
  const elapsed = turn.finishedAt
    ? Math.round((Date.parse(turn.finishedAt) - startedAt) / 1000) * 1000
    : now - startedAt
  const endLabel = turnEndLabel(turn)
  if (endLabel)
    return (
      <span className="text-xs text-muted-foreground">
        {uiText(endLabel)} · {formatTurnDuration(elapsed)}
      </span>
    )
  return (
    <span className="text-xs text-muted-foreground">
      {turn.status === 'running'
        ? 'Working for'
        : turn.status === 'failed'
          ? 'Failed after'
          : turn.status === 'cancelled'
            ? 'Stopped after'
            : 'Worked for'}{' '}
      {formatTurnDuration(elapsed)}
    </span>
  )
}
