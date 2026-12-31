import { useCallback, useEffect, useState } from 'react'
import { Globe, Monitor, Smartphone, type LucideIcon } from 'lucide-react'
import { liveViewsSchema, type LiveViews, type Task } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@dovo/studio-ui'
import { liveThumbnailKey, useLiveThumbnail } from '@dovo/extension-runtime/live-thumbnails'
import {
  frameAge,
  liveController,
  liveControllerLabels,
  liveViewLabels,
  type LiveView,
} from './live-view-model'
import { useNow } from './use-now'

const icons = {
  browser: Globe,
  devices: Smartphone,
  desktop: Monitor,
} satisfies Record<LiveView['kind'], LucideIcon>

const controllerVariant = {
  bot: 'success',
  you: 'warning',
  'view-only': 'info',
  idle: 'secondary',
} as const

export function LiveViewsDialog({
  task,
  runtimeId,
  request,
  onOpen,
  onClose,
}: {
  task: Task
  runtimeId: string | null | undefined
  request: WorkspaceContextValue['request']
  onOpen: (kind: LiveView['kind'], takeover: boolean) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const [views, setViews] = useState<LiveViews>()
  const [failed, setFailed] = useState(false)
  const load = useCallback(
    () => request('/api/previews/live-views', { taskId: task.id }, liveViewsSchema),
    [request, task.id],
  )
  useEffect(() => {
    let live = true
    const read = () =>
      void load()
        .then((next) => {
          if (!live) return
          setViews(next)
          setFailed(false)
        })
        .catch(() => {
          if (live) setFailed(true)
        })
    read()
    const timer = setInterval(() => {
      if (!document.hidden) read()
    }, 5000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [load])
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85dvh] max-w-2xl flex-col overflow-hidden">
        <DialogTitle className="shrink-0">
          {[task.title, views?.computer].filter(Boolean).join(' · ') || uiText('Live views')}
        </DialogTitle>
        <DialogDescription className="shrink-0">
          {uiText('Open a view and take control separately for each screen.')}
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {uiText('Could not load live views. Reconnect and try again.')}
            </p>
          )}
          {!views && !failed && (
            <p role="status" className="text-sm text-muted-foreground">
              {uiText('Loading live views…')}
            </p>
          )}
          <ul className="grid gap-3 sm:grid-cols-2">
            {views?.views.map((view) => (
              <LiveViewCard
                key={view.kind}
                view={view}
                thumbnailKey={liveThumbnailKey(runtimeId, task.id, view.kind)}
                onOpen={(takeover) => onOpen(view.kind, takeover)}
              />
            ))}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function LiveViewCard({
  view,
  thumbnailKey,
  onOpen,
}: {
  view: LiveView
  thumbnailKey: string
  onOpen: (takeover: boolean) => void
}) {
  const uiText = useInterfaceText()
  const now = useNow(1000)
  const thumbnail = useLiveThumbnail(thumbnailKey)
  const Icon = icons[view.kind]
  const label = uiText(liveViewLabels[view.kind])
  const controller = liveController(view.controller)
  const age = frameAge(view.lastFrame, now)
  return (
    <li
      data-live-view={view.kind}
      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2 text-xs"
    >
      <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-md bg-muted/50">
        {thumbnail ? (
          <img
            src={thumbnail.image}
            alt={uiText('{value0}, last seen {value1}', {
              value0: label,
              value1: frameAge(new Date(thumbnail.takenAt).toISOString(), now) ?? '',
            })}
            className="size-full object-cover object-top"
          />
        ) : (
          <Icon aria-hidden="true" className="size-6 text-muted-foreground/60" />
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <Badge variant={controllerVariant[controller]}>
          {uiText(liveControllerLabels[controller])}
        </Badge>
      </div>
      <p className="text-muted-foreground">
        {view.unavailable ??
          (age ? uiText('Last frame {value0}', { value0: age }) : uiText('No frame reported'))}
      </p>
      <div className="mt-auto flex gap-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={!!view.unavailable}
          aria-label={uiText('Open {value0}', { value0: label })}
          onClick={() => onOpen(false)}
        >
          {uiText('Open')}
        </Button>
        {/* Browser and device views have their own Take control button inside the screen. */}
        {view.kind === 'desktop' && controller !== 'you' && (
          <Button size="sm" disabled={!!view.unavailable} onClick={() => onOpen(true)}>
            {uiText('Take over')}
          </Button>
        )}
      </div>
    </li>
  )
}
