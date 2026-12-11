import type { RecordingPrivacyConfig } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

/** Toolbar for Recording Mode privacy toggle, thread tag filters, multi-project chips, and Clean chat toggle. */
export function ThreadPrivacyBar({
  recordingPrivacy,
  hiddenCount,
  hideToolCalls,
  selectedProjectIds,
  projects,
  onToggleRecordingMode,
  onToggleHideToolCalls,
  onToggleProjectFilter,
}: {
  recordingPrivacy: RecordingPrivacyConfig
  hiddenCount: number
  hideToolCalls: boolean
  selectedProjectIds: readonly string[]
  projects?: readonly { id: string; name: string }[]
  onToggleRecordingMode: (enabled: boolean) => void
  onToggleHideToolCalls: (hide: boolean) => void
  onToggleProjectFilter?: (projectId: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/20 px-2.5 py-1.5 text-xs">
      <Button
        type="button"
        size="sm"
        variant={recordingPrivacy.recordingMode ? 'default' : 'outline'}
        onClick={() => onToggleRecordingMode(!recordingPrivacy.recordingMode)}
      >
        {recordingPrivacy.recordingMode
          ? `Recording mode on (${hiddenCount} hidden)`
          : 'Recording mode'}
      </Button>
      <Button
        type="button"
        size="sm"
        variant={hideToolCalls ? 'default' : 'outline'}
        onClick={() => onToggleHideToolCalls(!hideToolCalls)}
      >
        {hideToolCalls ? 'Clean chat: On' : 'Clean chat'}
      </Button>
      {projects && projects.length > 1 && onToggleProjectFilter && (
        <div className="flex flex-wrap items-center gap-1">
          {projects.slice(0, 6).map((project) => {
            const active = selectedProjectIds.includes(project.id)
            return (
              <button
                key={project.id}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleProjectFilter(project.id)}
                className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                  active
                    ? 'border-primary bg-primary/15 font-medium text-foreground'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                {project.name}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
