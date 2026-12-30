import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { filePreviewLabel, type ReviewGroup } from '@dovo/protocol'
import type { ChangedFile } from '@dovo/studio-core'
import type { ReactNode } from 'react'
import { Button, ReviewFiles } from '@dovo/studio-ui'
import { ResizableSidebar } from '../detail/resizable-sidebar'
export function FileTree({
  files,
  stats,
  selected,
  onSelect,
  groups = [],
  related = false,
  onRelatedChange = () => {},
  disabled = false,
  weightBy = 'files',
  byPurpose = false,
  onByPurposeChange,
  purposes,
}: {
  files: ChangedFile[]
  stats: { path: string; additions: number; deletions: number }[]
  selected: string
  onSelect: (path: string) => void
  groups?: ReviewGroup[]
  related?: boolean
  onRelatedChange?: (value: boolean) => void
  disabled?: boolean
  weightBy?: 'files' | 'lines'
  byPurpose?: boolean
  /** Absent when this computer cannot group files by purpose. */
  onByPurposeChange?: (value: boolean) => void
  /** The same files as groups. They replace the list while `byPurpose` is on. */
  purposes?: ReactNode
}) {
  const uiText = useInterfaceText()

  const amounts = new Map(stats.map((stat) => [stat.path, stat]))
  return (
    <ResizableSidebar
      preference="diffFilesSidebarWidth"
      side="right"
      label="diff files pane"
      maxFraction={0.4}
      maxWidth={640}
      className="studio-thread-tools-panel flex min-h-0 flex-col bg-sidebar"
      aria-label="Changed files"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
        <header className="studio-thread-tools-header flex shrink-0 items-center gap-2 border-b px-3 py-2 text-xs font-medium">
          <span>{uiText('Files')}</span>
          <span className="tabular-nums text-muted-foreground">{files.length}</span>
          {onByPurposeChange && (
            <Button
              size="sm"
              variant={byPurpose ? 'secondary' : 'ghost'}
              className="ml-auto h-6 px-2 text-micro"
              aria-pressed={byPurpose}
              onClick={() => onByPurposeChange(!byPurpose)}
            >
              {uiText('Group by purpose')}
            </Button>
          )}
        </header>
        {byPurpose && onByPurposeChange ? (
          <div className="min-h-0 flex-1 overflow-y-auto">{purposes}</div>
        ) : (
          <ReviewFiles
            files={files.map((file) => {
              const stats = amounts.get(file.path)
              const limited = file.preview && !file.preview.savedCheckpoint
              return {
                path: file.path,
                viewed: file.viewed,
                changedSinceViewed: file.changedSinceViewed,
                label: limited ? filePreviewLabel(file) : undefined,
                additions: limited ? undefined : (stats?.additions ?? 0),
                deletions: limited ? undefined : (stats?.deletions ?? 0),
              }
            })}
            weightBy={weightBy}
            groups={groups}
            related={related}
            onRelatedChange={onRelatedChange}
            selected={selected}
            onSelect={onSelect}
            disabled={disabled}
          />
        )}
      </div>
    </ResizableSidebar>
  )
}
