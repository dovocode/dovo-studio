import { readFileLocks } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetRead } from '@dovo/studio-core/use-fleet'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@dovo/studio-ui'
import { FileCollisionPill } from '@dovo/studio-ui/file-collision-pill'
import { useStudioHost } from '@dovo/studio-core'
import { CounterfactualReview } from './counterfactual-witness'
import { PairRoom } from './pair-room'
import { StackPreview } from './stack-preview'

export const reviewTools = {
  compare: {
    title: 'Compare approaches',
    description: 'See inputs that give different results, and branches that no test runs.',
  },
  invite: {
    title: 'Invite reviewer',
    description: 'Comment on this diff together with another paired device.',
  },
  stack: {
    title: 'Split into stacked PRs',
    description: 'Preview small pull requests that build on each other.',
  },
} as const
export type ReviewTool = keyof typeof reviewTools

/** One side panel for the tools that a person opens now and then. */
export function ReviewDrawer({
  tool,
  taskId,
  revision,
  selected = '',
  onClose,
  onReference,
}: {
  tool?: ReviewTool
  taskId: string
  revision: string
  selected?: string
  onClose: () => void
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const reference =
    onReference &&
    ((text: string) => {
      onReference(text)
      onClose()
    })
  return (
    <Drawer open={!!tool} onOpenChange={(open) => !open && onClose()}>
      {tool && (
        <DrawerContent className="overflow-y-auto">
          <DrawerHeader>
            <DrawerTitle>{uiText(reviewTools[tool].title)}</DrawerTitle>
            <DrawerDescription>{uiText(reviewTools[tool].description)}</DrawerDescription>
          </DrawerHeader>
          {tool === 'compare' && (
            <CounterfactualReview taskId={taskId} revision={revision} onReference={reference} />
          )}
          {tool === 'invite' && (
            <PairRoom taskId={taskId} filePath={selected} onReference={onReference} />
          )}
          {tool === 'stack' && (
            <StackPreview taskId={taskId} revision={revision} onReference={reference} />
          )}
        </DrawerContent>
      )}
    </Drawer>
  )
}

/** Warn when another running thread edits the open file. */
export function FileCollision({
  taskId,
  repositoryId,
  revision,
  path,
}: {
  taskId: string
  repositoryId: string
  revision: string
  path: string
}) {
  const host = useStudioHost()
  const locks = useFleetRead(
    'frontier-workflows',
    repositoryId,
    (client) => readFileLocks(client, repositoryId),
    { revision },
  )
  const collision = locks.data?.collisions.find(
    (entry) =>
      entry.filePath === path &&
      (entry.ownerTaskId === taskId || entry.challengerTaskId === taskId),
  )
  if (!collision) return null
  const otherId =
    collision.ownerTaskId === taskId ? collision.challengerTaskId : collision.ownerTaskId
  const other = locks.data?.claims.find((claim) => claim.taskId === otherId)
  return (
    <div className="border-b border-border-hairline px-3 py-1.5">
      <FileCollisionPill
        collision={collision}
        otherThread={other?.taskTitle || otherId}
        onOpenThread={() => host.navigate({ viewId: 'tasks', entityId: otherId })}
      />
    </div>
  )
}
