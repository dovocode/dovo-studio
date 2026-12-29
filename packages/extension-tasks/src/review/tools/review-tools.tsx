import { useState } from 'react'
import { Layers, Scale, ShieldAlert, Users, Wrench } from 'lucide-react'
import { readFileLocks } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetRead } from '@dovo/studio-core/use-fleet'
import {
  Button,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DropdownMenu,
  MenuContent,
  MenuItem,
} from '@dovo/studio-ui'
import { FileCollisionPill } from '@dovo/studio-ui/file-collision-pill'
import { useStudioHost } from '@dovo/studio-core'
import { CounterfactualReview } from './counterfactual-witness'
import { PairRoom } from './pair-room'
import { RedTeamReview } from './red-team'
import { StackPreview } from './stack-preview'

const tools = {
  stack: {
    title: 'Pull request stack',
    description: 'Split this diff into small pull requests that build on each other.',
    icon: Layers,
  },
  'red-team': {
    title: 'Red-team review',
    description: 'Check the recorded failures for these files before you ask for a review.',
    icon: ShieldAlert,
  },
  pair: {
    title: 'Pair review',
    description: 'Comment on this diff together with another paired device.',
    icon: Users,
  },
  sovereignty: {
    title: 'Counterfactual review',
    description: 'Compare distinguishing inputs, deny/ask rules, and uncovered dark branches.',
    icon: Scale,
  },
} as const
type ReviewTool = keyof typeof tools

export function ReviewToolsMenu({
  taskId,
  revision,
  paths,
  selected,
  disabled,
  onOpenFile,
  onReference,
}: {
  taskId: string
  revision: string
  paths: readonly string[]
  selected: string
  disabled: boolean
  onOpenFile: (path: string) => void
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState<ReviewTool>()
  const close = () => setOpen(undefined)
  const reference =
    onReference &&
    ((text: string) => {
      onReference(text)
      close()
    })
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-ink-secondary hover:text-ink-primary"
            disabled={disabled}
            aria-label={uiText('Review tools')}
          >
            <Wrench size={14} />
          </Button>
        </DropdownMenu.Trigger>
        <MenuContent align="end">
          {(Object.keys(tools) as ReviewTool[]).map((id) => {
            const Icon = tools[id].icon
            return (
              <MenuItem key={id} onSelect={() => setOpen(id)}>
                <Icon aria-hidden="true" className="size-3.5" />
                {uiText(tools[id].title)}
              </MenuItem>
            )
          })}
        </MenuContent>
      </DropdownMenu.Root>
      <Drawer open={!!open} onOpenChange={(next) => !next && close()}>
        {open && (
          <DrawerContent className="overflow-y-auto">
            <DrawerHeader>
              <DrawerTitle>{uiText(tools[open].title)}</DrawerTitle>
              <DrawerDescription>{uiText(tools[open].description)}</DrawerDescription>
            </DrawerHeader>
            {open === 'stack' && (
              <StackPreview taskId={taskId} revision={revision} onReference={reference} />
            )}
            {open === 'red-team' && (
              <RedTeamReview
                taskId={taskId}
                revision={revision}
                paths={paths}
                onReference={reference}
                onOpenFile={(path) => {
                  onOpenFile(path)
                  close()
                }}
              />
            )}
            {open === 'pair' && (
              <PairRoom taskId={taskId} filePath={selected} onReference={onReference} />
            )}
            {open === 'sovereignty' && (
              <CounterfactualReview taskId={taskId} revision={revision} onReference={reference} />
            )}
          </DrawerContent>
        )}
      </Drawer>
    </>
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
