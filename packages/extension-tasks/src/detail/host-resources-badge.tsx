import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import type { HostResources } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

function formatGiB(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

/** Displays live CPU, memory, and disk telemetry with a dismissible warning pill under load. */
export function HostResourcesBadge({
  resources,
  compact = false,
}: {
  resources?: HostResources
  compact?: boolean
}) {
  const uiText = useInterfaceText()

  const [dismissed, setDismissed] = useState(false)
  if (!resources) return null

  const isPressured = resources.pressure !== 'normal'
  if (compact) {
    if (!isPressured || dismissed) return null
    return (
      <div
        role="status"
        className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
          resources.pressure === 'critical'
            ? 'border-destructive/50 bg-destructive/10 text-destructive'
            : 'border-status-warning/40 bg-status-warning/10 text-status-warning'
        }`}
      >
        <span className="truncate">
          {resources.reasons[0] ?? `Host load ${resources.pressure}`}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-1.5 text-micro"
          onClick={() => setDismissed(true)}
        >
          {uiText('Hide')}
        </Button>
      </div>
    )
  }

  return (
    <section
      aria-label="Host resources"
      className="space-y-1.5 rounded-lg border border-border p-3 text-xs"
    >
      <div className="flex items-center justify-between">
        <span className="font-medium text-foreground">Computer load</span>
        <span
          className={
            resources.pressure === 'critical'
              ? 'font-medium text-destructive'
              : resources.pressure === 'elevated'
                ? 'font-medium text-status-warning'
                : 'text-muted-foreground'
          }
        >
          {resources.pressure}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 text-muted-foreground">
        <div>
          <div className="text-micro">CPU</div>
          <div className="font-medium text-foreground">
            {Math.round(resources.cpuPercent)}% ({resources.cpuCores}c)
          </div>
        </div>
        <div>
          <div className="text-micro">Memory</div>
          <div className="font-medium text-foreground">
            {Math.round(resources.memoryPercent)}% ({formatGiB(resources.memoryUsedBytes)})
          </div>
        </div>
        {resources.diskFreeBytes !== undefined && (
          <div>
            <div className="text-micro">Disk free</div>
            <div className="font-medium text-foreground">{formatGiB(resources.diskFreeBytes)}</div>
          </div>
        )}
      </div>
      {resources.reasons.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
          {resources.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
