import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useConfirmation } from '@dovo/studio-core'
import { useEffect, useRef } from 'react'
import { useApplicationState } from '@dovo/studio-core/state'
import { useSettingsDraft, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  randomUUID,
  deviceHostSettingsResultSchema,
  deviceHostTestResultSchema,
  deviceHostTransport,
  iosDeployConfigResultSchema,
  runtimeComputerName,
  sshConfigImportResultSchema,
  type DeviceHost,
  type IosDeployConfigResult,
  type RuntimeProfile,
  type SshConfigHost,
} from '@dovo/protocol'
import {
  Badge,
  Button,
  ChoicePicker,
  FormField,
  Input,
  SettingRow,
  SettingsGroup,
  Toggle,
} from '@dovo/studio-ui'
import { HostPage } from './host-page'
import { QuickUnlockDialog } from './locked-use/quick-unlock-dialog'

export default function DeviceHostsView({ entityId }: { entityId?: string }) {
  const uiText = useInterfaceText()

  return (
    <HostPage
      initialRuntimeId={entityId}
      title={uiText('Device previews')}
      description="Use simulators and phones on this computer or another paired computer directly over your LAN/VPN or over SSH."
    >
      <DeviceHostSettings />
    </HostPage>
  )
}

function selectDeviceHostWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    connected: store.connected,
    connection: store.connection,
    runtimes: store.runtimes,
    iosDeployConfigSupported: store.snapshot?.iosDeployConfigSupported === true,
    launchInstalledSupported: store.snapshot?.launchInstalledSupported === true,
    directDeviceHostsSupported: store.snapshot?.directDeviceHostsSupported === true,
    sshConfigImportSupported: store.snapshot?.sshConfigImportSupported === true,
  }
}

function sameDeviceHostWorkspace(
  left: ReturnType<typeof selectDeviceHostWorkspace>,
  right: ReturnType<typeof selectDeviceHostWorkspace>,
): boolean {
  if (
    left.request !== right.request ||
    left.connected !== right.connected ||
    left.connection !== right.connection ||
    left.iosDeployConfigSupported !== right.iosDeployConfigSupported ||
    left.launchInstalledSupported !== right.launchInstalledSupported ||
    left.directDeviceHostsSupported !== right.directDeviceHostsSupported ||
    left.sshConfigImportSupported !== right.sshConfigImportSupported
  )
    return false
  if (left.runtimes === right.runtimes) return true
  if (left.runtimes.length !== right.runtimes.length) return false
  for (let i = 0; i < left.runtimes.length; i++) {
    if (
      left.runtimes[i]!.profile !== right.runtimes[i]!.profile ||
      left.runtimes[i]!.snapshot?.desktopLockSummary?.state !==
        right.runtimes[i]!.snapshot?.desktopLockSummary?.state
    )
      return false
  }
  return true
}

function DeviceHostSettings() {
  const uiText = useInterfaceText()

  const {
    request,
    connected,
    runtimes,
    connection,
    iosDeployConfigSupported,
    launchInstalledSupported,
    directDeviceHostsSupported,
    sshConfigImportSupported,
  } = useSelectedWorkspace(selectDeviceHostWorkspace, sameDeviceHostWorkspace)
  const [unlockTarget, setUnlockTarget] = useApplicationState<{
    profile: RuntimeProfile
    computerName: string
  } | null>(null)
  const [settings, setSettings] = useApplicationState<
    typeof deviceHostSettingsResultSchema.Type | null
  >(null)
  const [iosDeploy, setIosDeploy] = useApplicationState<IosDeployConfigResult | null>(null)
  const [deployRepo, setDeployRepo] = useApplicationState('')
  const [deployTeamId, setDeployTeamId] = useApplicationState('')
  const [deployNotice, setDeployNotice] = useApplicationState('')
  const [draft, setDraft] = useApplicationState<DeviceHost | null>(null)
  const [sshHosts, setSshHosts] = useApplicationState<SshConfigHost[] | null>(null)
  const [sshImportNotice, setSshImportNotice] = useApplicationState('')
  const [pairedId, setPairedId] = useApplicationState('')
  const [result, setResult] = useApplicationState<typeof deviceHostTestResultSchema.Type | null>(
    null,
  )
  const [busy, setBusy] = useApplicationState(false)
  const [ready, setReady] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [retry, setRetry] = useApplicationState(0)
  const confirm = useConfirmation(JSON.stringify([settings, draft, busy]))
  const generation = useRef(0)
  const draftBase = useRef<DeviceHost | undefined>(undefined)
  const lock = useRef(false)
  const canWrite = connected && ready && !busy
  const iosDeployDirty =
    iosDeploy !== null &&
    iosDeploy.supported &&
    (deployRepo.trim() !== (iosDeploy.repository ?? '') ||
      deployTeamId.trim().toUpperCase() !== (iosDeploy.teamId ?? ''))
  useSettingsDraft(draft !== null || iosDeployDirty, busy)
  const applyIosDeployState = (value: IosDeployConfigResult) => {
    setIosDeploy(value)
    setDeployRepo(value.repository ?? value.detectedRepositories[0]?.path ?? '')
    setDeployTeamId(value.teamId ?? value.detectedTeams[0]?.teamId ?? '')
  }
  useEffect(() => {
    const current = ++generation.current
    setReady(false)
    setResult(null)
    setError('')
    setDeployNotice('')
    setIosDeploy(null)
    setBusy(false)
    lock.current = false
    if (connected) {
      void request('/api/device-hosts', undefined, deviceHostSettingsResultSchema, 'GET')
        .then((value) => {
          if (current !== generation.current) return
          setSettings(value)
          setReady(true)
        })
        .catch((failure) => {
          if (current === generation.current) setError(String(failure))
        })
      if (iosDeployConfigSupported)
        void request('/api/device-hosts/ios-deploy', undefined, iosDeployConfigResultSchema, 'GET')
          .then((value) => {
            if (current === generation.current) applyIosDeployState(value)
          })
          .catch(() => {
            /* Keep Device Hub settings usable even if iOS deploy discovery fails. */
          })
    }
    return () => {
      generation.current++
    }
  }, [
    request,
    connected,
    iosDeployConfigSupported,
    retry,
    setSettings,
    setIosDeploy,
    setDeployRepo,
    setDeployTeamId,
    setDeployNotice,
    setReady,
    setResult,
    setError,
    setBusy,
  ])
  const act = async (operation: () => Promise<void>) => {
    if (!canWrite || lock.current) return
    lock.current = true
    const current = generation.current
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (failure) {
      if (current === generation.current) setError(String(failure))
    } finally {
      if (current === generation.current) {
        lock.current = false
        setBusy(false)
      }
    }
  }
  const change = (update: Partial<DeviceHost>) => {
    if (draft) {
      setDraft({ ...draft, ...update })
      setResult(null)
    }
  }
  const destinations = runtimes.filter(
    (entry) => entry.profile.connection.address !== connection?.address,
  )
  const unlinkedDestinations = directDeviceHostsSupported
    ? destinations.filter(
        (entry) =>
          !(settings?.hosts ?? []).some(
            (host) => host.runtimeAddress === entry.profile.connection.address,
          ),
      )
    : []
  const keepsPairing = (value: DeviceHost) => {
    const transport = deviceHostTransport(value)
    return (
      settings?.hosts.some((host) => {
        if (
          host.id !== value.id ||
          !host.hasToken ||
          deviceHostTransport(host) !== transport ||
          host.runtimeAddress !== value.runtimeAddress
        )
          return false
        if (transport === 'direct') return true
        return (
          host.sshHost === value.sshHost &&
          host.sshUser === value.sshUser &&
          host.sshPort === value.sshPort
        )
      }) ?? false
    )
  }
  const candidate = () => {
    if (!draft) throw new Error('Choose a device host.')
    const profile = destinations.find((entry) => entry.profile.id === pairedId)?.profile
    if (!profile && !keepsPairing(draft))
      throw new Error('Connection changed. Choose a paired destination before testing or saving.')
    const transport = deviceHostTransport(draft)
    return {
      ...draft,
      transport,
      ...(transport === 'direct'
        ? { sshHost: undefined, sshUser: undefined, sshPort: undefined, identityFile: undefined }
        : {}),
      ...(profile ? { token: profile.connection.token } : {}),
    }
  }
  const updateSettings = async (value: {
    enabled?: boolean
    hosts: DeviceHost[]
    defaultHostId?: string
  }) => {
    const current = generation.current
    const next = await request(
      '/api/device-hosts',
      {
        ...value,
        enabled: value.enabled ?? settings?.enabled ?? false,
        revision: settings?.revision ?? 0,
      },
      deviceHostSettingsResultSchema,
    )
    if (current === generation.current) setSettings(next)
  }
  return (
    <div className="space-y-5">
      {canWrite && settings && !error && (
        <p className="text-control leading-normal text-foreground/80">
          Device Hub and default host choices save immediately on this computer. Host edits use Save
          host.
        </p>
      )}
      <SettingsGroup
        title={uiText('Device Hub')}
        description="Optional device previews and controls on this runtime. Off by default."
      >
        <SettingRow
          label={uiText('Enable Device Hub')}
          description="Discover simulators and phones, open live previews, and use configured SSH device hosts. Turning this off closes previews and forwarding helpers while devices keep running."
        >
          <Toggle
            label={uiText('Enable Device Hub')}
            checked={settings?.enabled ?? false}
            disabled={!canWrite || !settings || !!draft}
            onChange={(enabled) => {
              if (settings) void act(() => updateSettings({ ...settings, enabled }))
            }}
          />
        </SettingRow>
      </SettingsGroup>
      {iosDeployConfigSupported && iosDeploy?.supported && (
        <SettingsGroup
          title={uiText('Signed iPhone deployment')}
          description={
            launchInstalledSupported
              ? 'Configure this Mac to build, install, and relaunch verified Dovo Studio builds on paired iPhones through device_deploy. Changes apply immediately without restarting the runtime.'
              : 'Configure this Mac to build and install Dovo Studio on paired iPhones through device_deploy. Update this Mac to verify and relaunch already-installed builds without rebuilding.'
          }
        >
          <SettingRow
            label={uiText('Status')}
            description={
              iosDeploy.configured
                ? `${iosDeploy.repository} · Team ${iosDeploy.teamId} · ${iosDeploy.envFileConfigured ? 'Saved for restarts.' : 'Active for this session.'}`
                : 'Not configured. Select a detected Dovo Studio checkout and Apple Team ID or enter them below.'
            }
          >
            <Button
              size="sm"
              variant="outline"
              disabled={!canWrite || !!draft}
              onClick={() =>
                void act(async () => {
                  const current = generation.current
                  const refreshed = await request(
                    '/api/device-hosts/ios-deploy',
                    undefined,
                    iosDeployConfigResultSchema,
                    'GET',
                  )
                  if (current === generation.current) {
                    applyIosDeployState(refreshed)
                    setDeployNotice('Refreshed local checkouts and Apple teams.')
                  }
                })
              }
            >
              Refresh detection
            </Button>
          </SettingRow>
          <form
            className="space-y-4 px-4 py-3"
            onSubmit={(event) => {
              event.preventDefault()
              void act(async () => {
                const current = generation.current
                const updated = await request(
                  '/api/device-hosts/ios-deploy',
                  {
                    repository: deployRepo.trim(),
                    teamId: deployTeamId.trim().toUpperCase(),
                  },
                  iosDeployConfigResultSchema,
                )
                if (current === generation.current) {
                  applyIosDeployState(updated)
                  setDeployNotice(
                    updated.configured
                      ? 'Signed iPhone deployment enabled immediately.'
                      : 'Signed iPhone deployment disabled.',
                  )
                }
              })
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                {iosDeploy.detectedRepositories.length > 0 && (
                  <FormField label="Detected Dovo Studio checkout">
                    <ChoicePicker
                      aria-label="Detected Dovo Studio checkout"
                      disabled={!canWrite || !!draft}
                      value={
                        iosDeploy.detectedRepositories.some((repo) => repo.path === deployRepo)
                          ? deployRepo
                          : ''
                      }
                      onValueChange={(value) => {
                        if (value) {
                          setDeployRepo(value)
                          setDeployNotice('')
                        }
                      }}
                    >
                      <option value="">Custom path</option>
                      {iosDeploy.detectedRepositories.map((repo) => (
                        <option key={repo.path} value={repo.path}>
                          {repo.name} ({repo.path})
                        </option>
                      ))}
                    </ChoicePicker>
                  </FormField>
                )}
                <FormField label="Dovo Studio checkout path">
                  <Input
                    value={deployRepo}
                    disabled={!canWrite || !!draft}
                    onChange={(event) => {
                      setDeployRepo(event.target.value)
                      setDeployNotice('')
                    }}
                    placeholder="/Users/you/Code/dovocode/dovo-studio"
                  />
                </FormField>
              </div>
              <div className="space-y-2">
                {iosDeploy.detectedTeams.length > 0 && (
                  <FormField label="Detected Apple developer team">
                    <ChoicePicker
                      aria-label="Detected Apple developer team"
                      disabled={!canWrite || !!draft}
                      value={
                        iosDeploy.detectedTeams.some(
                          (team) => team.teamId === deployTeamId.trim().toUpperCase(),
                        )
                          ? deployTeamId.trim().toUpperCase()
                          : ''
                      }
                      onValueChange={(value) => {
                        if (value) {
                          setDeployTeamId(value)
                          setDeployNotice('')
                        }
                      }}
                    >
                      <option value="">Custom Team ID</option>
                      {iosDeploy.detectedTeams.map((team) => (
                        <option key={team.teamId} value={team.teamId}>
                          {team.name} ({team.teamId})
                          {team.hasDovoProfile
                            ? ' · Dovo profile'
                            : team.hasSigningIdentity
                              ? ' · Signing identity'
                              : ''}
                        </option>
                      ))}
                    </ChoicePicker>
                  </FormField>
                )}
                <FormField label="Apple Team ID">
                  <Input
                    value={deployTeamId}
                    maxLength={10}
                    disabled={!canWrite || !!draft}
                    onChange={(event) => {
                      setDeployTeamId(event.target.value.toUpperCase())
                      setDeployNotice('')
                    }}
                    placeholder="VDXV4YX2UK"
                  />
                </FormField>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="submit"
                size="sm"
                disabled={!canWrite || !!draft || !deployRepo.trim() || !deployTeamId.trim()}
              >
                {busy ? uiText('Saving…') : 'Save iPhone deployment'}
              </Button>
              {iosDeploy.configured && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canWrite || !!draft}
                  onClick={() =>
                    void act(async () => {
                      const current = generation.current
                      const cleared = await request(
                        '/api/device-hosts/ios-deploy',
                        { repository: '', teamId: '' },
                        iosDeployConfigResultSchema,
                      )
                      if (current === generation.current) {
                        applyIosDeployState(cleared)
                        setDeployNotice('Signed iPhone deployment disabled.')
                      }
                    })
                  }
                >
                  Disable deployment
                </Button>
              )}
              {deployNotice && (
                <span role="status" className="text-xs text-muted-foreground">
                  {deployNotice}
                </span>
              )}
            </div>
          </form>
        </SettingsGroup>
      )}
      {settings?.enabled && (
        <>
          <SettingsGroup
            title={uiText('Device hosts')}
            description={
              directDeviceHostsSupported
                ? 'Connect directly to paired runtimes on your LAN or VPN with zero SSH setup, or add an SSH tunnel host when direct network access is unavailable.'
                : 'SSH commands run from this computer. Key paths and SSH aliases belong to this computer, even when you configure them from your phone.'
            }
          >
            <SettingRow
              label={uiText('This computer')}
              description="Local simulators and connected phones remain available without SSH."
            >
              <span className="text-xs text-muted-foreground">Local</span>
            </SettingRow>
            {settings?.hosts.map((host) => {
              const transport = deviceHostTransport(host)
              const matchedRuntime = destinations.find(
                (entry) => entry.profile.connection.address === host.runtimeAddress,
              )
              const isLocked = matchedRuntime?.snapshot?.desktopLockSummary?.state === 'locked'
              const endpointSummary =
                transport === 'direct'
                  ? `Direct · ${host.runtimeAddress}`
                  : `SSH · ${host.sshUser}@${host.sshHost}:${host.sshPort}`
              return (
                <SettingRow
                  key={host.id}
                  label={`${host.name}${isLocked ? ' · Locked' : ''}`}
                  description={`${endpointSummary} · ${host.agentAccess ? 'Agent access allowed' : 'Agent access off'}${host.hasToken ? '' : ' · Pairing missing'}`}
                >
                  <div className="flex flex-wrap gap-2">
                    {isLocked && matchedRuntime && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          setUnlockTarget({
                            profile: matchedRuntime.profile,
                            computerName: runtimeComputerName({
                              profile: matchedRuntime.profile,
                              snapshot: matchedRuntime.snapshot,
                            }),
                          })
                        }
                      >
                        Unlock Mac
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canWrite || !!draft}
                      onClick={() => {
                        draftBase.current = host
                        setDraft({ ...host, transport })
                        setPairedId(matchedRuntime?.profile.id ?? '')
                        setResult(null)
                      }}
                    >
                      {uiText('Edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canWrite || !!draft}
                      onClick={() =>
                        void act(async () => {
                          const current = generation.current
                          const check = await request(
                            '/api/device-hosts/test',
                            host,
                            deviceHostTestResultSchema,
                          )
                          if (current === generation.current) setResult(check)
                        })
                      }
                    >
                      {uiText('Test connection')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canWrite || !!draft}
                      onClick={async () => {
                        if (
                          await confirm({
                            title: `Remove ${host.name}?`,
                            description: 'Its devices will keep running.',
                            confirmLabel: 'Remove host',
                            destructive: true,
                          })
                        )
                          void act(() =>
                            updateSettings({
                              hosts: settings.hosts.filter((entry) => entry.id !== host.id),
                              ...(settings.defaultHostId && settings.defaultHostId !== host.id
                                ? { defaultHostId: settings.defaultHostId }
                                : {}),
                            }),
                          )
                      }}
                    >
                      {uiText('Remove')}
                    </Button>
                  </div>
                </SettingRow>
              )
            })}
            {unlinkedDestinations.map((entry) => {
              const label = runtimeComputerName({
                profile: entry.profile,
                snapshot: entry.snapshot,
              })
              return (
                <SettingRow
                  key={`quick:${entry.profile.id}`}
                  label={label}
                  description={`Already paired at ${entry.profile.connection.address}. Connect directly without SSH.`}
                >
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canWrite || !!draft || !settings || settings.hosts.length >= 20}
                    onClick={() =>
                      void act(async () => {
                        if (!settings?.enabled) return
                        const host: DeviceHost = {
                          id: randomUUID(),
                          name: label,
                          transport: 'direct',
                          runtimeAddress: entry.profile.connection.address,
                          token: entry.profile.connection.token,
                          agentAccess: false,
                        }
                        const current = generation.current
                        await updateSettings({
                          ...settings,
                          hosts: [...settings.hosts, host],
                        })
                        const check = await request(
                          '/api/device-hosts/test',
                          host,
                          deviceHostTestResultSchema,
                        )
                        if (current === generation.current) setResult(check)
                      })
                    }
                  >
                    Connect directly
                  </Button>
                </SettingRow>
              )
            })}
            <SettingRow
              label={uiText('Add a remote computer')}
              description="Pair the destination in Devices & runtime first. Dovo must be running there."
            >
              <Button
                size="sm"
                disabled={!canWrite || !!draft || !settings || settings.hosts.length >= 20}
                onClick={() => {
                  draftBase.current = undefined
                  setDraft({
                    id: randomUUID(),
                    name: '',
                    transport: directDeviceHostsSupported ? 'direct' : 'ssh',
                    sshHost: '',
                    sshUser: '',
                    sshPort: 22,
                    runtimeAddress: '',
                    agentAccess: false,
                  })
                  setPairedId('')
                  setResult(null)
                }}
              >
                {uiText('Add device host')}
              </Button>
            </SettingRow>
          </SettingsGroup>
          {settings && (
            <SettingsGroup
              title={uiText('Default device host')}
              description="Choose which computer is preferred when opening the device picker. You can still select devices on other hosts."
            >
              <SettingRow label={uiText('Preferred computer')}>
                <ChoicePicker
                  aria-label={uiText('Default device host')}
                  disabled={!canWrite || !!draft}
                  value={settings.defaultHostId ?? ''}
                  onValueChange={(id) =>
                    void act(() =>
                      updateSettings({
                        hosts: settings.hosts,
                        ...(id ? { defaultHostId: id } : {}),
                      }),
                    )
                  }
                >
                  <option value="">{uiText('This computer')}</option>
                  {settings.hosts.map((host) => (
                    <option key={host.id} value={host.id}>
                      {host.name}
                    </option>
                  ))}
                </ChoicePicker>
              </SettingRow>
            </SettingsGroup>
          )}
        </>
      )}
      {draft && (
        <form
          className="space-y-4 rounded-lg border bg-card p-4"
          onSubmit={(event) => {
            event.preventDefault()
            void act(async () => {
              if (!settings?.enabled) return
              const host = candidate()
              const savedHost = settings?.hosts.find((item) => item.id === host.id)
              if (JSON.stringify(savedHost) !== JSON.stringify(draftBase.current))
                throw new Error(
                  'This host changed on the computer. Cancel the edit and reopen the saved host.',
                )
              const current = generation.current
              await updateSettings({
                ...settings,
                hosts: [...settings.hosts.filter((entry) => entry.id !== host.id), host],
              })
              if (current === generation.current) {
                setDraft(null)
                setResult(null)
              }
            })
          }}
        >
          <h2 className="text-sm font-semibold">
            {settings?.hosts.some((host) => host.id === draft.id)
              ? 'Edit device host'
              : uiText('Add device host')}
          </h2>
          <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
            {directDeviceHostsSupported && (
              <FormField label="Connection transport">
                <ChoicePicker
                  aria-label="Connection transport"
                  value={deviceHostTransport(draft)}
                  onValueChange={(value) =>
                    change({
                      transport: value === 'direct' ? 'direct' : 'ssh',
                      ...(value === 'ssh' && !draft.sshPort ? { sshPort: 22 } : {}),
                    })
                  }
                >
                  <option value="direct">Direct paired runtime (recommended)</option>
                  <option value="ssh">{uiText('SSH tunnel')}</option>
                </ChoicePicker>
              </FormField>
            )}
            <FormField label={uiText('Name')}>
              <Input
                required
                value={draft.name}
                maxLength={100}
                onChange={(event) => change({ name: event.target.value })}
                placeholder="Mac mini"
              />
            </FormField>
            <FormField label="Paired destination">
              <ChoicePicker
                aria-label="Paired destination"
                value={pairedId}
                onValueChange={(id) => {
                  const profile = destinations.find((entry) => entry.profile.id === id)?.profile
                  setPairedId(id)
                  if (profile)
                    change({
                      runtimeAddress: profile.connection.address,
                      name: draft.name || profile.name,
                      sshHost:
                        draft.sshHost ||
                        new URL(profile.connection.address).hostname.replace(/^\[|\]$/g, ''),
                    })
                }}
              >
                <option value="">{uiText('Choose a paired computer')}</option>
                {destinations.map((entry) => (
                  <option key={entry.profile.id} value={entry.profile.id}>
                    {entry.profile.name}
                  </option>
                ))}
              </ChoicePicker>
            </FormField>
            {deviceHostTransport(draft) === 'ssh' && (
              <>
                {sshConfigImportSupported && (
                  <div className="space-y-2 sm:col-span-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canWrite}
                        onClick={() =>
                          void act(async () => {
                            const current = generation.current
                            const discovered = await request(
                              '/api/device-hosts/ssh-config',
                              undefined,
                              sshConfigImportResultSchema,
                              'GET',
                            )
                            if (current === generation.current) {
                              setSshHosts(discovered.hosts)
                              setSshImportNotice(
                                discovered.hosts.length
                                  ? `Found ${discovered.hosts.length} host(s) in ~/.ssh/config.`
                                  : 'No concrete Host entries found in ~/.ssh/config.',
                              )
                            }
                          })
                        }
                      >
                        Import from ~/.ssh/config
                      </Button>
                      {sshImportNotice && (
                        <span role="status" className="text-xs text-muted-foreground">
                          {sshImportNotice}
                        </span>
                      )}
                    </div>
                    {sshHosts && sshHosts.length > 0 && (
                      <FormField label="Pick an SSH config host">
                        <ChoicePicker
                          aria-label="Pick an SSH config host"
                          value=""
                          onValueChange={(alias) => {
                            const picked = sshHosts.find((entry) => entry.alias === alias)
                            if (!picked) return
                            change({
                              name: draft.name || picked.alias,
                              sshHost: picked.alias,
                              ...(picked.user ? { sshUser: picked.user } : {}),
                              ...(picked.port !== undefined ? { sshPort: picked.port } : {}),
                              ...(picked.identityFile ? { identityFile: picked.identityFile } : {}),
                            })
                          }}
                        >
                          <option value="">Choose a host to pre-fill…</option>
                          {sshHosts.map((entry) => (
                            <option key={entry.alias} value={entry.alias}>
                              {entry.alias} ({entry.user ? `${entry.user}@` : ''}
                              {entry.hostName}
                              {entry.port && entry.port !== 22 ? `:${entry.port}` : ''})
                            </option>
                          ))}
                        </ChoicePicker>
                      </FormField>
                    )}
                  </div>
                )}
                <FormField label="SSH host or alias">
                  <Input
                    required
                    value={draft.sshHost ?? ''}
                    onChange={(event) => change({ sshHost: event.target.value })}
                    placeholder="mac-mini"
                  />
                </FormField>
                <FormField label={uiText('SSH user')}>
                  <Input
                    required
                    value={draft.sshUser ?? ''}
                    onChange={(event) => change({ sshUser: event.target.value })}
                    placeholder="dominic"
                  />
                </FormField>
                <FormField label={uiText('SSH port')}>
                  <Input
                    required
                    type="number"
                    min={1}
                    max={65535}
                    value={draft.sshPort ?? 22}
                    onChange={(event) => change({ sshPort: Number(event.target.value) })}
                  />
                </FormField>
                <FormField label="SSH key path (optional)">
                  <Input
                    value={draft.identityFile ?? ''}
                    onChange={(event) => change({ identityFile: event.target.value || undefined })}
                    placeholder="Use SSH agent or ~/.ssh/config"
                  />
                </FormField>
              </>
            )}
            <FormField label={uiText('Destination runtime address')}>
              <Input
                required
                value={draft.runtimeAddress}
                onChange={(event) => change({ runtimeAddress: event.target.value })}
                placeholder={
                  deviceHostTransport(draft) === 'direct'
                    ? 'http://mac-mini.local:3001'
                    : 'http://127.0.0.1:3001'
                }
              />
            </FormField>
          </fieldset>
          <p className="text-xs text-muted-foreground">
            {deviceHostTransport(draft) === 'direct'
              ? 'Connects directly over HTTP or HTTPS using the paired device token (great for LAN, Tailscale, and NetBird). Artifact installs and dev-server forwarding run over the paired runtime without SSH.'
              : 'The address is reached from the SSH host. Select a paired destination to authorize access; its token is stored privately on this computer. SSH uses keys and verified host keys. No passwords or private key uploads.'}
          </p>
          <SettingRow
            label={uiText('Allow agents to use this host')}
            description="Make this host available through agent device tools in threads on this computer."
          >
            <Toggle
              label={uiText('Allow agents to use this host')}
              checked={draft.agentAccess}
              disabled={busy}
              onChange={(value) => change({ agentAccess: value })}
            />
          </SettingRow>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={
                !canWrite ||
                !settings?.enabled ||
                !draft.runtimeAddress ||
                (deviceHostTransport(draft) === 'ssh' && (!draft.sshHost || !draft.sshUser))
              }
              onClick={() =>
                void act(async () => {
                  const current = generation.current
                  const check = await request(
                    '/api/device-hosts/test',
                    candidate(),
                    deviceHostTestResultSchema,
                  )
                  if (current === generation.current) setResult(check)
                })
              }
            >
              {busy ? uiText('Working…') : uiText('Test connection')}
            </Button>
            <Button
              type="submit"
              disabled={!canWrite || !settings?.enabled || (!pairedId && !keepsPairing(draft))}
            >
              Save host
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setDraft(null)
                setResult(null)
              }}
            >
              {uiText('Cancel')}
            </Button>
          </div>
        </form>
      )}
      {result && (
        <SettingsGroup
          title={result.ok ? uiText('Connection ready') : uiText('Setup needs attention')}
        >
          {(result.rttMs !== undefined ||
            result.runtimeVersion ||
            (result.sdks && result.sdks.length > 0)) && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border-hairline px-4 py-2.5 text-xs">
              {result.rttMs !== undefined && (
                <Badge variant="outline" className="tabular-nums">
                  RTT {result.rttMs} ms
                </Badge>
              )}
              {result.runtimeVersion && (
                <Badge variant="secondary">Runtime {result.runtimeVersion}</Badge>
              )}
              {result.sdks?.map((sdk) => (
                <Badge key={sdk} variant="outline">
                  {sdk}
                </Badge>
              ))}
            </div>
          )}
          {result.checks.map((check, index) => (
            <SettingRow
              key={`${check.name}:${index}`}
              label={check.name}
              description={check.message}
            >
              <span
                className={check.ok ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}
              >
                {check.ok ? uiText('Ready') : 'Check setup'}
              </span>
            </SettingRow>
          ))}
        </SettingsGroup>
      )}
      {error && (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-destructive">{error}</p>
          {settings && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setRetry((value) => value + 1)}
            >
              {uiText('Reload settings')}
            </Button>
          )}
          {!settings && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setRetry((value) => value + 1)}
            >
              {uiText('Retry')}
            </Button>
          )}
        </div>
      )}
      {!settings && !error && connected && (
        <p role="status" className="text-sm text-muted-foreground">
          {uiText('Loading device hosts…')}
        </p>
      )}
      {unlockTarget && (
        <QuickUnlockDialog
          open
          onOpenChange={(open) => {
            if (!open) setUnlockTarget(null)
          }}
          profile={unlockTarget.profile}
          computerName={unlockTarget.computerName}
        />
      )}
    </div>
  )
}
