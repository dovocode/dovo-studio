import { useEffect, useRef, type ReactNode } from 'react'
import type { TaskTurn } from '@dovo/studio-core'
import { Button, useConversationHistory } from '@dovo/studio-ui'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { TurnLabel } from './turn-label'
import { useTurnDisclosure } from './turn-window'

/** Keep the answer outside the work disclosure, including older unsplit replies. */
export function TurnWork({
  turn,
  startup,
  children,
  reveal = false,
  calm = false,
}: {
  turn?: TaskTurn
  startup?: string
  reveal?: boolean
  /** Shows only answers. Work stays folded, and its heading shows only when a turn went wrong. */
  calm?: boolean
  children: (open: boolean, header: ReactNode) => ReactNode
}) {
  const [expanded, setExpanded] = useTurnDisclosure(turn ? `work:${turn.id}` : undefined)
  const { isAtBottom } = useConversationHistory()
  const isAtBottomRef = useRef(isAtBottom)
  isAtBottomRef.current = isAtBottom
  const prevStatusRef = useRef(turn?.status)
  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = turn?.status
    if (
      prev === 'running' &&
      turn?.status === 'completed' &&
      expanded === undefined &&
      !isAtBottomRef.current
    ) {
      setExpanded(true)
    }
  }, [turn?.status, expanded, setExpanded])
  const open = reveal || (expanded ?? (!calm && turn?.status !== 'completed'))
  if (!turn) return children(open, undefined)
  const label =
    turn.status === 'running' || turn.status === 'completed' ? (
      <TurnLabel turn={turn} startup={startup} />
    ) : turn.status === 'failed' ? (
      'Turn failed'
    ) : (
      'Turn stopped'
    )
  const quiet = calm && (turn.status === 'running' || turn.status === 'completed')
  const header = quiet ? undefined : (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 w-fit px-1 text-xs text-muted-foreground"
      aria-expanded={open}
      onClick={() => setExpanded(!open)}
    >
      {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      {label}
    </Button>
  )
  return children(open, header)
}
