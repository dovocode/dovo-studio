import { Battery, Lock, MoreHorizontal, Smartphone, Tablet } from 'lucide-react'
import type { PreviewDevice } from '@dovo/studio-core'
import { Button, DropdownMenu, IconButton } from '@dovo/studio-ui'
import { runningVirtualDevices } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

type Action = 'boot' | 'shutdown' | 'open' | 'screenshot' | 'devicehub'

function formatRuntimeSummary(device: PreviewDevice, uiText: ReturnType<typeof useInterfaceText>) {
  const parts: string[] = []
  if (device.osVersion) {
    parts.push(device.osVersion)
  } else if (device.kind === 'physical') {
    parts.push(device.connection ?? uiText('Connected'))
  } else {
    parts.push(
      device.runtime
        .replace('com.apple.CoreSimulator.SimRuntime.', '')
        .replace(/^iOS-/, 'iOS ')
        .replace(/-/g, '.'),
    )
  }
  if (device.kind === 'physical' && device.osVersion && device.connection) {
    parts.push(device.connection)
  }
  if (device.kind === 'physical') {
    parts.push(device.state === 'booted' ? uiText('Ready') : uiText('Unavailable'))
  }
  return parts.join(' · ')
}

export function DeviceList({
  devices,
  host,
  busy,
  connected,
  onOpen,
  onAction,
  onStopAll,
  onDeploy,
  onControls,
  isHostLocked,
  onUnlockHost,
}: {
  devices: PreviewDevice[]
  host: string
  busy: boolean
  connected: boolean
  onOpen: (device: PreviewDevice) => void
  onAction: (device: PreviewDevice, action: Action) => void
  onStopAll: (devices: PreviewDevice[]) => void
  onDeploy?: (device: PreviewDevice) => void
  onControls?: (device: PreviewDevice) => void
  isHostLocked?: (device: PreviewDevice) => boolean
  onUnlockHost?: (device: PreviewDevice) => void
}) {
  const uiText = useInterfaceText()
  const running = runningVirtualDevices(devices)
  const groups = [
    { name: 'Physical devices', items: devices.filter((d) => d.kind === 'physical') },
    {
      name: 'iOS Simulators',
      items: devices.filter((d) => d.kind !== 'physical' && d.platform === 'ios'),
    },
    {
      name: 'Android Emulators',
      items: devices.filter((d) => d.kind !== 'physical' && d.platform === 'android'),
    },
  ]
  return (
    <div className="space-y-3">
      {running.length > 1 && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !connected}
          onClick={() => onStopAll(running)}
        >
          {uiText('Stop all simulators and emulators')}
        </Button>
      )}
      {groups
        .filter((group) => group.items.length)
        .map((group) => (
          <section key={group.name} aria-label={group.name}>
            <h3 className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Smartphone size={14} />
              {group.name}
            </h3>
            <div className="overflow-hidden rounded-lg border border-border/60 divide-y divide-border/50">
              {group.items.map((device) => {
                const physical = device.kind === 'physical'
                const running = device.state === 'booted'
                const previewUnavailable = running && device.liveSupported === false
                const disabled =
                  busy ||
                  !connected ||
                  device.state === 'starting' ||
                  (physical && !running) ||
                  previewUnavailable
                const hostLocked = isHostLocked?.(device) === true
                const Icon = /ipad|tablet/i.test(device.name) ? Tablet : Smartphone
                const readinessBadge =
                  device.readinessState === 'locked'
                    ? { label: 'Locked', className: 'bg-status-warning/15 text-status-warning' }
                    : device.readinessState === 'trust_required'
                      ? {
                          label: 'Trust required',
                          className: 'bg-status-warning/15 text-status-warning',
                        }
                      : !physical && running
                        ? {
                            label: 'Running',
                            className: 'bg-status-success/15 text-status-success',
                          }
                        : !physical && device.state === 'starting'
                          ? { label: 'Starting…', className: 'bg-muted text-muted-foreground' }
                          : null
                const actions: Array<{ action: Action; label: string; disabled?: boolean }> = [
                  {
                    action: 'screenshot',
                    label: 'Take screenshot',
                    disabled: !physical && !running,
                  },
                  ...(physical && device.platform === 'ios'
                    ? [{ action: 'devicehub' as const, label: 'Open in Device Hub' }]
                    : []),
                  ...(!physical
                    ? [
                        ...(onDeploy
                          ? [{ action: 'open' as const, label: 'Open URL', disabled: !running }]
                          : []),
                        {
                          action: running ? ('shutdown' as const) : ('boot' as const),
                          label: running ? 'Shut down' : 'Start',
                        },
                      ]
                    : []),
                ]
                return (
                  <div key={device.id} className="group flex items-center pr-1 hover:bg-muted/30">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left outline-none focus-visible:bg-muted disabled:opacity-50"
                      disabled={disabled}
                      onClick={() => (running ? onOpen(device) : onAction(device, 'boot'))}
                    >
                      <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
                        <Icon size={17} />
                      </span>
                      <span className="min-w-0 flex-1 space-y-0.5">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-medium">{device.name}</span>
                          {readinessBadge && (
                            <span
                              className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-micro font-medium leading-none ${readinessBadge.className}`}
                            >
                              {readinessBadge.label}
                            </span>
                          )}
                          {device.batteryLevel !== undefined && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-micro leading-none text-muted-foreground">
                              <Battery size={10} aria-hidden="true" />
                              {device.batteryLevel}%{device.batteryState === 'charging' ? '+' : ''}
                            </span>
                          )}
                          {device.reservation && (
                            <span className="inline-flex max-w-36 shrink-0 items-center truncate rounded bg-accent/60 px-1.5 py-0.5 text-micro leading-none text-accent-foreground">
                              Reserved: {device.reservation.owner}
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-micro text-muted-foreground">
                          {device.hostName ?? host} · {formatRuntimeSummary(device, uiText)}
                        </span>
                      </span>
                      {(!physical || running) && (
                        <span className="max-w-32 shrink-0 text-right text-xs text-muted-foreground">
                          {device.state === 'starting'
                            ? uiText('Starting…')
                            : previewUnavailable
                              ? uiText('Live preview unavailable')
                              : running
                                ? uiText('Open')
                                : uiText('Start')}
                        </span>
                      )}
                    </button>
                    {hostLocked && onUnlockHost && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 shrink-0 gap-1 px-2 text-xs text-status-warning"
                        onClick={() => onUnlockHost(device)}
                      >
                        <Lock size={12} aria-hidden="true" />
                        Unlock Mac
                      </Button>
                    )}
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <IconButton
                          label={`Actions for ${device.name}`}
                          className="size-7 shrink-0 text-muted-foreground"
                          disabled={busy || !connected}
                        >
                          <MoreHorizontal size={15} />
                        </IconButton>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Content
                        align="end"
                        sideOffset={4}
                        className="studio-menu-surface z-[70] max-h-[var(--available-height)] min-w-44 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
                      >
                        {onControls && (
                          <DropdownMenu.Item
                            disabled={!running}
                            onSelect={() => onControls(device)}
                            className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40"
                          >
                            Controls, apps &amp; logs
                          </DropdownMenu.Item>
                        )}
                        {onDeploy && (
                          <DropdownMenu.Item
                            disabled={!running}
                            onSelect={() => onDeploy(device)}
                            className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40"
                          >
                            Install or launch app
                          </DropdownMenu.Item>
                        )}
                        {actions.map((item) => (
                          <DropdownMenu.Item
                            key={item.action}
                            disabled={item.disabled}
                            onSelect={() => onAction(device, item.action)}
                            className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40"
                          >
                            {item.label}
                          </DropdownMenu.Item>
                        ))}
                      </DropdownMenu.Content>
                    </DropdownMenu.Root>
                  </div>
                )
              })}
            </div>
          </section>
        ))}
    </div>
  )
}
