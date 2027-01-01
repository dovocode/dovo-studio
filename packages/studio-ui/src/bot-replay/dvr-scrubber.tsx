import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, EyeOff } from 'lucide-react'
import type { BotDvrFrame } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { IconButton } from '../components/icon-button'
import { Button } from '../components/ui/button'
import { dvrIndex, dvrTimeline } from './dvr-timeline'

const actionLabels = {
  cdp_click: 'Browser click',
  cua_click: 'Desktop click',
  type: 'Typed text',
  navigate: 'Opened a page',
  download: 'Downloaded a file',
  takeover_paused: 'You had control',
} as const satisfies Record<BotDvrFrame['actionKind'], string>

export function BotDvrScrubber({
  frames,
  imageUrl,
}: {
  frames: readonly BotDvrFrame[]
  /** Resolve a stored keyframe. It is never called for a private frame. */
  imageUrl?: (frame: BotDvrFrame) => string | undefined
}) {
  const uiText = useInterfaceText()
  const [selected, setSelected] = useState<number>()
  const timeline = useMemo(() => dvrTimeline(frames), [frames])
  const index = dvrIndex(timeline, selected)
  const frame = timeline[index]
  if (!frame)
    return <p className="text-xs text-muted-foreground">{uiText('No recorded actions yet.')}</p>
  const label = uiText(actionLabels[frame.actionKind])
  const position = uiText('Action {value0} of {value1}', {
    value0: index + 1,
    value1: timeline.length,
  })
  const image = frame.redactedForTakeover ? undefined : imageUrl?.(frame)
  const select = (next: number) =>
    setSelected(next >= timeline.length - 1 ? undefined : timeline[next]?.seq)
  return (
    <section aria-label={uiText('Bot recording')} className="grid min-w-0 gap-2">
      {image && (
        <img
          src={image}
          alt={label}
          className="max-h-80 w-full rounded-lg border border-border object-contain"
        />
      )}
      <div className="flex min-w-0 items-center gap-1.5">
        <IconButton
          label={uiText('Previous action')}
          disabled={index <= 0}
          onClick={() => select(index - 1)}
        >
          <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        </IconButton>
        <input
          type="range"
          min={0}
          max={timeline.length - 1}
          step={1}
          value={index}
          onChange={(event) => select(Number(event.target.value))}
          aria-label={uiText('Recording position')}
          aria-valuetext={`${position}. ${label}`}
          className="min-w-0 flex-1 accent-primary"
        />
        <IconButton
          label={uiText('Next action')}
          disabled={index >= timeline.length - 1}
          onClick={() => select(index + 1)}
        >
          <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />
        </IconButton>
        {selected !== undefined && (
          <Button size="sm" variant="ghost" onClick={() => setSelected(undefined)}>
            {uiText('Latest')}
          </Button>
        )}
      </div>
      <div className="grid gap-0.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{label}</span>
          <span className="tabular-nums text-muted-foreground">
            {position} · {new Date(frame.timestamp).toLocaleTimeString()}
          </span>
        </div>
        {frame.redactedForTakeover ? (
          <p className="flex items-center gap-1 text-muted-foreground">
            <EyeOff aria-hidden="true" className="size-3" />
            {uiText('Hidden because you had control.')}
          </p>
        ) : (
          <p className="break-words text-muted-foreground">
            {frame.label !== frame.actionKind && frame.label}
            {frame.url && <span className="block break-all">{frame.url}</span>}
          </p>
        )}
      </div>
    </section>
  )
}
