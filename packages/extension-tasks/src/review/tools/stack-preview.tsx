import type { StackedPrSlice } from '@dovo/protocol'
import { previewStackPlan } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import { UnifiedBlockView, unifiedBlock } from '@dovo/studio-ui/unified-block'
import { stackPrompt } from './intent-model'
import { ReadStatus } from './read-status'

export function StackPreview({
  taskId,
  revision,
  onReference,
}: {
  taskId: string
  revision: string
  onReference?: (text: string) => void
}) {
  const state = useFleetRead(
    'frontier-workflows',
    taskId,
    (client) => previewStackPlan(client, { taskId }),
    { revision },
  )
  return (
    <ReadStatus state={state}>
      {({ slices }) => <StackSlices slices={slices} onReference={onReference} />}
    </ReadStatus>
  )
}

export function StackSlices({
  slices,
  onReference,
}: {
  slices: readonly StackedPrSlice[]
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const ordered = [...slices].sort((a, b) => a.order - b.order)
  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">
        {uiText('This is a preview. No branch or pull request exists yet.')}
      </p>
      <UnifiedBlockView
        empty={
          <p className="text-xs text-muted-foreground">
            {uiText('No changed files to split into pull requests.')}
          </p>
        }
        spec={unifiedBlock(
          'Steps',
          ordered.map((slice) => ({
            title: `${slice.order}. ${slice.title}`,
            status: slice.compilesCleanly ? ('done' as const) : ('pending' as const),
            detail: [
              slice.branchName,
              uiText(slice.compilesCleanly ? 'Builds on its own' : 'Not built on its own yet'),
              slice.files.join(', '),
            ].join(' · '),
          })),
          { title: uiText('Pull request stack') },
        )}
      />
      {onReference && ordered.length > 0 && (
        <Button
          size="sm"
          className="justify-self-start"
          onClick={() => onReference(stackPrompt(ordered))}
        >
          {uiText('Add this plan to your message')}
        </Button>
      )}
    </div>
  )
}
