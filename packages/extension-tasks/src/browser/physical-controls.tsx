import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect } from 'react'
import {
  previewResultSchema,
  previewUrl,
  type PreviewDevice,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { SlidersHorizontal } from 'lucide-react'
import {
  Button,
  Input,
  IconButton,
  Popover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
function selectPhysicalControlsWorkspace(store: WorkspaceContextValue) {
  return { request: store.request, connection: store.connection }
}

export function PhysicalControls({ taskId, device }: { taskId: string; device: PreviewDevice }) {
  const { request, connection } = useSelectedWorkspace(selectPhysicalControlsWorkspace)
  const [open, setOpen] = useApplicationState(false)
  const [appsLoaded, setAppsLoaded] = useApplicationState(false)
  const [apps, setApps] = useApplicationState<
    Array<{
      name: string
      bundleId: string
    }>
  >([])
  const [selected, setSelected] = useApplicationState(''),
    [url, setUrl] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false),
    [error, setError] = useApplicationState(''),
    [message, setMessage] = useApplicationState('')
  useEffect(() => {
    setApps([])
    setSelected('')
    setAppsLoaded(false)
    setError('')
    setMessage('')
  }, [device.id, taskId])
  useEffect(() => {
    if (!open || appsLoaded) return
    let live = true
    setError('')
    void request(
      '/api/previews/action',
      {
        taskId,
        id: device.id,
        action: 'apps',
      },
      previewResultSchema,
    )
      .then((result) => {
        if (live) {
          setApps(result.apps ?? [])
          setSelected((current) => current || (result.apps?.[0]?.bundleId ?? ''))
          setAppsLoaded(true)
        }
      })
      .catch((error) => {
        if (live) setError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      live = false
    }
  }, [open, appsLoaded, device.id, taskId, request])
  const act = async (action: string) => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await request(
        '/api/previews/action',
        {
          taskId,
          id: device.id,
          action,
          bundleId: selected || undefined,
          url:
            action === 'open'
              ? previewUrl(url, device.hostId ? undefined : connection?.address)
              : undefined,
        },
        previewResultSchema,
      )
      setMessage('Applied on ' + device.name)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton label="Device settings" className="size-7">
          <SlidersHorizontal size={15} />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="z-[70] flex max-h-[70vh] w-80 max-w-[calc(100vw-24px)] flex-col gap-3 overflow-auto rounded-xl border bg-popover p-4 text-popover-foreground shadow-xl"
        >
          <h3 className="text-sm font-medium">Device settings</h3>
          <p className="text-xs text-muted-foreground">
            Direct device connection. Tap, drag, hold, scroll, or type in the preview. No Device Hub
            window needed.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={selected} onValueChange={setSelected} disabled={busy || !apps.length}>
              <SelectTrigger aria-label="Developer app" className="min-w-0 flex-1">
                <SelectValue placeholder="No developer apps installed" />
              </SelectTrigger>
              <SelectContent className="z-[80]">
                {apps.map((app) => (
                  <SelectItem key={app.bundleId} value={app.bundleId}>
                    {app.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" disabled={busy || !selected} onClick={() => void act('launch')}>
              Launch
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy || !selected}
              onClick={() => void act('relaunch')}
            >
              Relaunch
            </Button>
          </div>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              void act('open')
            }}
          >
            <Input
              aria-label="Open URL on phone"
              placeholder="https:// or your Mac’s LAN address"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
            <Button size="sm" disabled={busy || !url.trim()}>
              Open URL
            </Button>
          </form>
          <div className="flex flex-wrap gap-2">
            {(['portrait', 'landscape', 'light', 'dark'] as const).map((action) => (
              <Button
                key={action}
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void act(action)}
              >
                {action[0].toUpperCase() + action.slice(1)}
              </Button>
            ))}
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {message && (
            <p role="status" className="text-xs text-muted-foreground">
              {message}
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
