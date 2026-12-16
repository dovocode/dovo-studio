import { Layers, Plus, RefreshCw } from 'lucide-react'
import { pullHeadBranch, pullStackLabel, type PullDetail } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
export function PullStack({
  detail,
  connected,
  stackMergeSupported = false,
  mergingStack = false,
  onSelect,
  onCreate,
  onUpdate,
  onMergeStack,
}: {
  detail: PullDetail
  connected: boolean
  stackMergeSupported?: boolean
  mergingStack?: boolean
  onSelect: (number: number) => void
  onCreate: () => void
  onUpdate: () => void
  onMergeStack?: () => void
}) {
  const stack = detail.stack
  if (!stack && detail.pull.state !== 'open') return null
  return (
    <section
      aria-label="Pull request stack"
      className={
        stack
          ? 'space-y-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-3.5 text-xs'
          : 'space-y-2 text-xs'
      }
      title={
        !stack
          ? 'Create the next PR against this PR’s branch to keep its changes separate.'
          : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Layers className="size-3.5 text-ink-tertiary" aria-hidden />
        <span
          className={
            stack
              ? 'mr-auto font-medium text-ink-primary'
              : 'mr-auto text-[11px] font-medium uppercase tracking-wider text-ink-tertiary'
          }
        >
          {stack ? pullStackLabel(stack) : 'Build a stack'}
        </span>
        {stack && onMergeStack && detail.pull.state === 'open' && (
          <Button
            size="sm"
            variant="outline"
            disabled={!connected || !stackMergeSupported || mergingStack}
            title={
              stackMergeSupported
                ? 'Merge this pull request stack bottom-up in one call'
                : 'Update this computer to merge stacked PRs in one call'
            }
            onClick={onMergeStack}
          >
            {mergingStack ? 'Merging stack…' : 'Merge stack'}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
          disabled={!connected || detail.pull.state !== 'open' || !pullHeadBranch(detail.pull)}
          onClick={onCreate}
        >
          <Plus className="size-3" />
          Stack a PR
        </Button>
        {stack && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
            disabled={!connected || detail.stale}
            onClick={onUpdate}
          >
            <RefreshCw className="size-3" />
            Ask agent to update stack
          </Button>
        )}
      </div>
      {stack ? (
        <>
          {!stack.complete && (
            <p className="text-ink-secondary">
              Partial stack: refresh to verify all dependencies before updating.
            </p>
          )}
          <ol className="space-y-1">
            {stack.members.map((pull) => (
              <li key={pull.number} style={{ paddingLeft: pull.depth * 12 }}>
                <button
                  type="button"
                  aria-current={pull.number === detail.pull.number ? 'true' : undefined}
                  disabled={pull.number === detail.pull.number}
                  onClick={() => onSelect(pull.number)}
                  className={`flex w-full items-center gap-2 rounded-[var(--radius-control)] border border-transparent px-2.5 py-1.5 text-left motion-safe:transition-colors hover:bg-control-hover ${pull.number === detail.pull.number ? 'studio-selected-surface' : ''}`}
                >
                  <span className="shrink-0 font-mono text-ink-tertiary">#{pull.number}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-primary">
                    {pull.title}
                  </span>
                  <span className="shrink-0 text-ink-tertiary">
                    {pull.parentNumber ? `on #${pull.parentNumber}` : 'Base PR'}
                    {pull.draft ? ' · Draft' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ol>
          <p className="text-ink-tertiary">
            Review and merge parents before their dependent PRs. Update stack opens a draft for your
            agent.
          </p>
        </>
      ) : null}
    </section>
  )
}
