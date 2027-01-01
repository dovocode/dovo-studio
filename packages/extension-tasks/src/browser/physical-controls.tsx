import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  previewResultSchema,
  previewUrl,
  useConfirmation,
  type PreviewDevice,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { deviceDeepLink } from '@dovo/protocol'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useSelectedWorkspace } from '../workspace-selector'
import { Copy, RefreshCw, SlidersHorizontal } from 'lucide-react'
import {
  Button,
  ChoicePicker,
  Input,
  IconButton,
  Popover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Toggle,
} from '@dovo/studio-ui'

type Tab = 'apps' | 'controls' | 'logs'

const LOCATION_PRESETS = [
  { label: 'San Francisco', lat: '37.7749', lon: '-122.4194' },
  { label: 'Amsterdam', lat: '52.3676', lon: '4.9041' },
  { label: 'Tokyo', lat: '35.6762', lon: '139.6503' },
] as const

function selectPhysicalControlsWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    connection: store.connection,
    connected: store.connected,
    controlsV2: store.snapshot?.deviceHubControlsV2Supported === true,
  }
}

export function PhysicalControls({
  taskId,
  device,
  inline = false,
}: {
  taskId: string
  device: PreviewDevice
  inline?: boolean
}) {
  const { request, connection, connected, controlsV2 } = useSelectedWorkspace(
    selectPhysicalControlsWorkspace,
  )
  const [open, setOpen] = useApplicationState(inline)
  const [tab, setTab] = useState<Tab>('apps')
  const [appsLoaded, setAppsLoaded] = useApplicationState(false)
  const [appsFailed, setAppsFailed] = useApplicationState(false)
  const appsRequest = useRef(0)
  const [apps, setApps] = useApplicationState<Array<{ name: string; bundleId: string }>>([])
  const [selected, setSelected] = useApplicationState('')
  const [url, setUrl] = useApplicationState('')
  const [clipboardText, setClipboardText] = useState('')
  const [latitude, setLatitude] = useState('37.7749')
  const [longitude, setLongitude] = useState('-122.4194')
  const [readinessState, setReadinessState] = useState<string>(device.readinessState ?? '')
  const [logFilter, setLogFilter] = useState('')
  const [logLevel, setLogLevel] = useState<'debug' | 'info' | 'warn' | 'error'>('info')
  const [logLines, setLogLines] = useState<string[]>([])
  const [logNotice, setLogNotice] = useState('')
  const [autoRefreshLogs, setAutoRefreshLogs] = useState(false)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [message, setMessage] = useApplicationState('')
  const confirm = useConfirmation(JSON.stringify([device.id, selected, busy]))

  const isVisible = inline || open
  const isPhysicalIos = device.kind === 'physical' && device.platform === 'ios'
  const isIosSimulator = device.kind !== 'physical' && device.platform === 'ios'
  const isAndroid = device.platform === 'android'
  const supportsOrientation = isAndroid || isPhysicalIos
  const supportsLocation = device.kind !== 'physical'
  const supportsClipboardAndStatusBar = isAndroid || isIosSimulator

  useEffect(() => {
    setApps([])
    setSelected('')
    setAppsLoaded(false)
    setError('')
    setMessage('')
    setLogLines([])
    setLogNotice('')
    setReadinessState(device.readinessState ?? '')
  }, [device.id, device.readinessState, taskId])

  // A reply for the previous device must not fill this device's list.
  useEffect(
    () => () => {
      appsRequest.current++
    },
    [device.id, taskId],
  )

  const loadApps = useCallback(async () => {
    if (!connected) return
    const current = ++appsRequest.current
    setError('')
    setAppsFailed(false)
    try {
      const result = await request(
        '/api/previews/action',
        { taskId, id: device.id, action: 'apps' },
        previewResultSchema,
      )
      if (current !== appsRequest.current) return
      setApps(result.apps ?? [])
      setSelected((current) => current || (result.apps?.[0]?.bundleId ?? ''))
      setAppsLoaded(true)
    } catch (cause) {
      if (current !== appsRequest.current) return
      setAppsFailed(true)
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [
    connected,
    device.id,
    request,
    setApps,
    setAppsFailed,
    setAppsLoaded,
    setError,
    setSelected,
    taskId,
  ])
  const noAppsLabel = appsLoaded
    ? 'No apps found'
    : !connected
      ? 'Computer offline'
      : appsFailed
        ? 'Could not load apps'
        : 'Loading apps…'

  useEffect(() => {
    if (!isVisible || appsLoaded || !connected) return
    void loadApps()
  }, [isVisible, appsLoaded, connected, loadApps])

  const fetchLogs = useCallback(async () => {
    if (!connected || !controlsV2) return
    setError('')
    try {
      const result = await request(
        '/api/previews/action',
        {
          taskId,
          id: device.id,
          action: 'logs',
          level: logLevel,
          lines: 200,
          ...(logFilter.trim() ? { filter: logFilter.trim() } : {}),
        },
        previewResultSchema,
      )
      setLogLines(result.logs ?? [])
      setLogNotice(result.message ?? '')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [connected, controlsV2, device.id, logFilter, logLevel, request, setError, taskId])

  useEffect(() => {
    if (!isVisible || tab !== 'logs' || !controlsV2 || !connected) return
    void fetchLogs()
  }, [isVisible, tab, controlsV2, connected, fetchLogs])

  useEffect(() => {
    if (!isVisible || tab !== 'logs' || !autoRefreshLogs || !controlsV2 || !connected) return
    const timer = setInterval(() => void fetchLogs(), 3000)
    return () => clearInterval(timer)
  }, [isVisible, tab, autoRefreshLogs, controlsV2, connected, fetchLogs])

  const runAction = async (
    action: string,
    extra: Record<string, unknown> = {},
    successText?: string,
  ) => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await request(
        '/api/previews/action',
        {
          taskId,
          id: device.id,
          action,
          ...extra,
        },
        previewResultSchema,
      )
      if (result.readiness) setReadinessState(result.readiness.state)
      if (result.clipboard !== undefined) setClipboardText(result.clipboard)
      setMessage(result.message ?? successText ?? `Applied on ${device.name}`)
      return result
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return undefined
    } finally {
      setBusy(false)
    }
  }

  const content = (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium">Device control center</h3>
          <p className="truncate text-micro text-muted-foreground">
            {device.name}
            {device.osVersion ? ` · ${device.osVersion}` : ''}
            {device.batteryLevel !== undefined ? ` · ${device.batteryLevel}%` : ''}
          </p>
        </div>
        <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-xs" role="tablist">
          {(['apps', 'controls', 'logs'] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              className={`rounded px-2 py-1 capitalize transition-colors ${
                tab === item
                  ? 'bg-background font-medium text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setTab(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {tab === 'apps' && (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5">
            <Select value={selected} onValueChange={setSelected} disabled={busy || !apps.length}>
              <SelectTrigger aria-label="Installed app" className="min-w-0 flex-1">
                <SelectValue placeholder={noAppsLabel} />
              </SelectTrigger>
              <SelectContent className="z-[80]">
                {apps.map((app) => (
                  <SelectItem key={app.bundleId} value={app.bundleId}>
                    {app.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <IconButton
              label="Refresh installed apps"
              className="size-8 shrink-0"
              disabled={busy || !connected}
              onClick={() => void loadApps()}
            >
              <RefreshCw size={14} />
            </IconButton>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              disabled={busy || !selected}
              onClick={() => void runAction('launch', { bundleId: selected })}
            >
              Launch
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy || !selected}
              onClick={() => void runAction('relaunch', { bundleId: selected })}
            >
              Relaunch
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !selected}
              onClick={() => void runAction('stop', { bundleId: selected }, 'App stopped')}
            >
              Stop
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={busy || !selected}
              onClick={async () => {
                if (
                  await confirm({
                    title: `Uninstall ${apps.find((a) => a.bundleId === selected)?.name ?? selected}?`,
                    description: `Removes ${selected} from ${device.name}.`,
                    confirmLabel: 'Uninstall',
                    destructive: true,
                  })
                ) {
                  const res = await runAction(
                    'uninstall',
                    { bundleId: selected },
                    'App uninstalled',
                  )
                  if (res) void loadApps()
                }
              }}
            >
              Uninstall
            </Button>
          </div>
          <form
            className="space-y-2 border-t pt-3"
            onSubmit={(event) => {
              event.preventDefault()
              const trimmed = url.trim()
              if (!trimmed) return
              if (/^https?:\/\//i.test(trimmed) || !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
                void runAction('open', {
                  url: previewUrl(trimmed, device.hostId ? undefined : connection?.address),
                })
              } else {
                void runAction('deep-link', {
                  url: deviceDeepLink(trimmed),
                  ...(isPhysicalIos && selected ? { bundleId: selected } : {}),
                })
              }
            }}
          >
            <Input
              aria-label="Open URL or deep link"
              placeholder="https://… or myapp://path"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" type="submit" disabled={busy || !url.trim()}>
                Open URL / Deep link
              </Button>
            </div>
          </form>
        </div>
      )}

      {tab === 'controls' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs">
            <span>
              Readiness:{' '}
              <strong className="font-medium capitalize">
                {(readinessState || 'unknown').replace(/_/g, ' ')}
              </strong>
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || !connected}
              onClick={() => void runAction('readiness', {}, 'Readiness checked')}
            >
              Check
            </Button>
          </div>

          <div className="space-y-1.5">
            <p className="text-micro font-medium text-muted-foreground">Appearance &amp; layout</p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void runAction('light')}
              >
                Light
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void runAction('dark')}
              >
                Dark
              </Button>
              {supportsOrientation && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void runAction('portrait')}
                  >
                    Portrait
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void runAction('landscape')}
                  >
                    Landscape
                  </Button>
                </>
              )}
            </div>
          </div>

          {controlsV2 && (
            <>
              <div className="space-y-1.5">
                <p className="text-micro font-medium text-muted-foreground">
                  Hardware &amp; developer actions
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {isAndroid && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void runAction('home')}
                      >
                        Home
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void runAction('back')}
                      >
                        Back
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void runAction('wake')}
                      >
                        Wake
                      </Button>
                    </>
                  )}
                  {(isAndroid || isIosSimulator) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void runAction('shake', {}, 'Triggered dev menu / shake')}
                    >
                      Shake / Dev menu
                    </Button>
                  )}
                  {supportsClipboardAndStatusBar && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void runAction('status_bar', { clean: true }, 'Applied clean status bar')
                        }
                      >
                        Clean status bar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          void runAction('status_bar', { clean: false }, 'Restored status bar')
                        }
                      >
                        Reset bar
                      </Button>
                    </>
                  )}
                  {isIosSimulator && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      disabled={busy}
                      onClick={async () => {
                        if (
                          await confirm({
                            title: `Erase ${device.name}?`,
                            description:
                              'Shuts down this iOS Simulator and erases all installed apps and data.',
                            confirmLabel: 'Erase simulator',
                            destructive: true,
                          })
                        ) {
                          void runAction('erase')
                        }
                      }}
                    >
                      Erase simulator
                    </Button>
                  )}
                </div>
              </div>

              {supportsClipboardAndStatusBar && (
                <div className="space-y-1.5 border-t pt-2.5">
                  <p className="text-micro font-medium text-muted-foreground">Device clipboard</p>
                  <Input
                    aria-label="Device clipboard text"
                    placeholder="Text to push to or read from device"
                    value={clipboardText}
                    onChange={(event) => setClipboardText(event.target.value)}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !clipboardText}
                      onClick={() =>
                        void runAction('clipboard_set', { text: clipboardText }, 'Copied to device')
                      }
                    >
                      Push to device
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void runAction('clipboard_get', {}, 'Read device clipboard')}
                    >
                      Read from device
                    </Button>
                  </div>
                </div>
              )}

              {supportsLocation && (
                <div className="space-y-1.5 border-t pt-2.5">
                  <p className="text-micro font-medium text-muted-foreground">GPS location</p>
                  <div className="flex flex-wrap gap-1">
                    {LOCATION_PRESETS.map((preset) => (
                      <Button
                        key={preset.label}
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-micro"
                        disabled={busy}
                        onClick={() => {
                          setLatitude(preset.lat)
                          setLongitude(preset.lon)
                        }}
                      >
                        {preset.label}
                      </Button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input
                      aria-label="Latitude"
                      placeholder="Latitude"
                      value={latitude}
                      onChange={(event) => setLatitude(event.target.value)}
                    />
                    <Input
                      aria-label="Longitude"
                      placeholder="Longitude"
                      value={longitude}
                      onChange={(event) => setLongitude(event.target.value)}
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      busy ||
                      !Number.isFinite(Number(latitude)) ||
                      !Number.isFinite(Number(longitude))
                    }
                    onClick={() =>
                      void runAction(
                        'location_set',
                        { latitude: Number(latitude), longitude: Number(longitude) },
                        'Location updated',
                      )
                    }
                  >
                    Set location
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-2.5">
          {!controlsV2 ? (
            <p className="text-xs text-muted-foreground">
              Update the Dovo runtime on this computer to inspect live device logs.
            </p>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label="Filter device logs"
                  placeholder="Filter logs…"
                  value={logFilter}
                  onChange={(event) => setLogFilter(event.target.value)}
                />
                <ChoicePicker
                  aria-label="Log level"
                  value={logLevel}
                  onValueChange={(value) =>
                    setLogLevel(value as 'debug' | 'info' | 'warn' | 'error')
                  }
                  className="w-24 shrink-0"
                >
                  <option value="debug">Debug</option>
                  <option value="info">Info</option>
                  <option value="warn">Warn</option>
                  <option value="error">Error</option>
                </ChoicePicker>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="flex items-center gap-1.5 text-muted-foreground">
                  <Toggle
                    label="Auto-refresh logs"
                    checked={autoRefreshLogs}
                    onChange={setAutoRefreshLogs}
                  />
                  <span>Auto-refresh</span>
                </label>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !connected}
                    onClick={() => void fetchLogs()}
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    Refresh
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!logLines.length}
                    onClick={() => {
                      void copyTextToClipboard(logLines.join('\n'))
                      setMessage('Copied logs to clipboard')
                    }}
                  >
                    <Copy size={12} aria-hidden="true" />
                    Copy
                  </Button>
                </div>
              </div>
              {logNotice && <p className="text-xs text-muted-foreground">{logNotice}</p>}
              <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 font-mono text-micro leading-snug whitespace-pre-wrap break-all">
                {logLines.length ? logLines.join('\n') : 'No matching log lines yet.'}
              </pre>
            </>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-xs text-muted-foreground">
          {message}
        </p>
      )}
    </div>
  )

  if (inline) return content

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <IconButton label="Device controls, apps & logs" className="size-7">
          <SlidersHorizontal size={15} />
        </IconButton>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={8}
        className="studio-menu-surface z-[70] flex max-h-[min(75dvh,var(--available-height))] w-96 max-w-[calc(100vw-24px)] flex-col overflow-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-4"
      >
        {content}
      </Popover.Content>
    </Popover.Root>
  )
}
