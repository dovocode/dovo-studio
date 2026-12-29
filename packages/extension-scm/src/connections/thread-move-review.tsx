import { useEffect, useRef, useState } from 'react'
import {
  sideConversationDetail,
  threadMoveReviewSchema,
  type Task,
  type ThreadMoveReview,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'

/** What must finish before a thread moves, and which conversations stay on their computers. */
export function ThreadMoveReviewDetails({ review }: { review: ThreadMoveReview }) {
  if (review.issue)
    return (
      <p role="alert" className="text-xs text-destructive">
        {review.issue}
      </p>
    )
  return (
    <div className="space-y-3 text-xs">
      {review.waitingFor.length > 0 && (
        <div>
          <p className="font-medium">This move waits for:</p>
          <ul aria-label="What this move waits for" className="list-disc space-y-0.5 pl-5">
            {review.waitingFor.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      {review.sideConversations.length > 0 && (
        <div>
          <p className="font-medium">These conversations stay where they are:</p>
          <ul aria-label="Conversations that stay" className="space-y-1 pt-1">
            {review.sideConversations.map((conversation) => (
              <li key={`${conversation.runtimeId}:${conversation.threadId}`} className="min-w-0">
                <p className="truncate">{conversation.title}</p>
                <p className="text-muted-foreground">
                  {sideConversationDetail(conversation)}
                  {conversation.offline && ' · offline now'}
                </p>
              </li>
            ))}
          </ul>
          <p className="pt-1 text-muted-foreground">
            They keep their history and checkout. The moved thread links back to them.
          </p>
        </div>
      )}
    </div>
  )
}

/** Reads the review again whenever the thread's own work changes. */
export function useThreadMoveReview(task: Task | undefined): ThreadMoveReview | undefined {
  const { request, snapshot, connected } = useWorkspace()
  const supported = snapshot?.scheduledThreadMovesSupported === true
  const taskId = task?.id
  const work = JSON.stringify([
    task?.status,
    task?.runPhase,
    task?.queue?.length,
    task?.subagentInbox?.length,
    !!task?.draftTurnSettings,
    snapshot?.terminals?.filter((terminal) => terminal.taskId === taskId && !terminal.exited)
      .length,
  ])
  const [saved, setSaved] = useState<{ taskId: string; review: ThreadMoveReview }>()
  const latestRequest = useRef(request)
  latestRequest.current = request
  useEffect(() => {
    if (!taskId || !supported || !connected) return
    let current = true
    latestRequest
      .current('/api/scm/project-transfer/review', { id: taskId }, threadMoveReviewSchema)
      .then((review) => current && setSaved({ taskId, review }))
      // Without a review the move button still works, and the runtime still checks every block.
      .catch(() => current && setSaved(undefined))
    return () => {
      current = false
    }
  }, [taskId, supported, connected, work])
  return saved?.taskId === taskId ? saved?.review : undefined
}
