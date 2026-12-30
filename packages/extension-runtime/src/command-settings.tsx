import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useConfirmation } from '@dovo/studio-core'
import {
  settingsChangeCount,
  settingsChanges,
  responses,
  lockedUseCanonicalPayload,
  cuaComputerUseStatusSchema,
  type LockedUseChallenge,
  cuaActions,
  cuaActionDisabled,
  cuaActionResponse,
  cuaInstallHelp,
  type CuaCheck,
  type CuaAction,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { ChevronDown } from 'lucide-react'
import { useEffect, useRef } from 'react'
import {
  commandFields,
  commandSettingsResponse,
  cuaCheckResponse,
  useSettingsDraft,
  type CommandSettings as Settings,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { LockedUsePanel } from './locked-use/locked-use-panel'
import {
  Button,
  FormField,
  Input,
  Textarea,
  Toggle,
  SettingRow,
  SettingsGroup,
  SettingsSaveBar,
} from '@dovo/studio-ui'
function selectCommandSettingsWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    snapshot: store.snapshot,
    connected: store.connected,
    bundledCuaSupported: Boolean(store.snapshot?.bundledCuaSupported),
    cuaPerceptionSupported: Boolean(store.snapshot?.cuaPerceptionSupported),
  }
}

type ComputerSwitch =
  | 'cuaEnabled'
  | 'cuaPrivateDesktop'
  | 'cuaPreventDisplaySleep'
  | 'cuaLockedUseEnabled'
function base64(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}
async function signingKey(id: string, enroll: boolean) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('dovo-locked-use', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('keys')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
  try {
    const saved = await new Promise<CryptoKeyPair | undefined>((resolve, reject) => {
      const read = db.transaction('keys').objectStore('keys').get(id)
      read.onsuccess = () => resolve(read.result)
      read.onerror = () => reject(read.error)
    })
    if (!saved && !enroll) throw new Error('Enroll this browser while the Mac is unlocked.')
    const pair =
      saved ??
      ((await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair)
    if (!saved)
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('keys', 'readwrite')
        tx.objectStore('keys').add(pair, id)
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    return {
      publicKey: base64(await crypto.subtle.exportKey('spki', pair.publicKey)),
      privateKey: pair.privateKey,
    }
  } finally {
    db.close()
  }
}
async function signedRequest(runtimeId: string, challenge?: LockedUseChallenge) {
  if (
    challenge &&
    (challenge.runtimeId !== runtimeId || !(Date.parse(challenge.expiresAt) > Date.now()))
  )
    throw new Error('Unlock request expired or belongs to another Mac.')
  try {
    const key = await signingKey(runtimeId, !challenge)
    if (!challenge) return { algorithm: 'ed25519', publicKey: key.publicKey }
    const bytes = new TextEncoder().encode(lockedUseCanonicalPayload(challenge))
    return {
      challengeId: challenge.challengeId,
      signature: base64(await crypto.subtle.sign('Ed25519', key.privateKey, bytes)),
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Enroll')) throw error
    throw new Error(
      'Secure Ed25519 signing unavailable. Use another enrolled device or unlock locally.',
    )
  }
}
export function CommandSettings({ computerUse = false }: { computerUse?: boolean }) {
  const uiText = useInterfaceText()

  const { request, snapshot, connected, bundledCuaSupported, cuaPerceptionSupported } =
    useSelectedWorkspace(selectCommandSettingsWorkspace)
  const [settings, setSettings] = useApplicationState<Settings | null>(null)
  const [baseline, setBaseline] = useApplicationState<Settings | null>(null)
  const [defaultShell, setDefaultShell] = useApplicationState('')
  const [error, setError] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const cuaGeneration = useRef(0)
  const actionPending = useRef(false)
  const [cua, setCua] = useApplicationState<CuaCheck | null>(null)
  const [output, setOutput] = useApplicationState('')
  const [saved, setSaved] = useApplicationState(false)
  const form = useRef<HTMLFormElement>(null)
  const formSettings =
    computerUse && settings && baseline
      ? { ...settings, cuaEnabled: baseline.cuaEnabled }
      : settings
  const dirty = !!baseline && JSON.stringify(formSettings) !== JSON.stringify(baseline)
  const protectDraft = useRef(false)
  protectDraft.current = dirty
  const [retry, setRetry] = useApplicationState(0)
  const confirm = useConfirmation(JSON.stringify([computerUse, settings, busy]))
  useSettingsDraft(dirty, busy)
  useEffect(() => {
    const generation = ++cuaGeneration.current
    if (actionPending.current) {
      actionPending.current = false
      setBusy(false)
    }
    if (protectDraft.current) return
    let stopped = false
    setSettings(null)
    setBaseline(null)
    setError('')
    setBusy(false)
    setCua(null)
    setOutput('')
    if (connected)
      void request('/api/commands/read', {}, commandSettingsResponse)
        .then((result) => {
          if (!stopped) {
            setSettings(result.settings)
            setBaseline(result.settings)
            setDefaultShell(result.defaultShell)
            if (computerUse)
              void request(
                '/api/commands/cua/check',
                { path: result.settings.cua },
                cuaCheckResponse,
              )
                .then((check) => {
                  if (!stopped && generation === cuaGeneration.current) setCua(check)
                })
                .catch((error) => {
                  if (!stopped && generation === cuaGeneration.current) setError(String(error))
                })
          }
        })
        .catch((error) => {
          if (!stopped) setError(String(error))
        })
    return () => {
      stopped = true
      cuaGeneration.current++
    }
  }, [request, connected, computerUse, retry])
  const change = (next: Settings) => {
    if (next.cua !== settings?.cua) {
      cuaGeneration.current++
      setCua(null)
      setOutput('')
    }
    setSettings(next)
    setSaved(false)
  }
  const toggleComputerUse = (checked: boolean, field: ComputerSwitch) => {
    if (!settings || !baseline || busy || !connected) return
    const previousBaseline = baseline
    const draftCua = settings.cua
    const generation = ++cuaGeneration.current
    actionPending.current = true
    setBusy(true)
    setError('')
    setSaved(false)
    setSettings({ ...settings, [field]: checked })
    void request(
      '/api/commands/save',
      {
        before: previousBaseline,
        after: { ...previousBaseline, [field]: checked },
      },
      commandSettingsResponse,
    )
      .then((result) => {
        if (generation !== cuaGeneration.current) return
        setBaseline(result.settings)
        setSettings(
          draftCua !== previousBaseline.cua
            ? { ...result.settings, cua: draftCua }
            : result.settings,
        )
        setSaved(true)
        return request('/api/commands/cua/check', { path: result.settings.cua }, cuaCheckResponse)
          .then((check) => {
            if (generation === cuaGeneration.current) setCua(check)
          })
          .catch(() => {})
      })
      .catch((saveError) => {
        if (generation === cuaGeneration.current) {
          setSettings({ ...previousBaseline, cua: draftCua })
          setError(String(saveError))
        }
      })
      .finally(() => {
        if (generation === cuaGeneration.current) {
          actionPending.current = false
          setBusy(false)
        }
      })
  }
  const monitor = computerUse && connected && !busy && snapshot?.cuaLockAwarenessSupported && !!cua
  useEffect(() => {
    if (!monitor) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const computerUse = await request(
          '/api/commands/cua/computer-use',
          {},
          cuaComputerUseStatusSchema,
        )
        if (!stopped) setCua((current) => (current ? { ...current, computerUse } : current))
      } catch {
        if (!stopped) setCua((current) => (current ? { ...current, computerUse: null } : current))
      } finally {
        if (!stopped) timer = setTimeout(refresh, 5000)
      }
    }
    timer = setTimeout(refresh, 5000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [monitor, request, snapshot?.runtimeId])
  const status = cua?.computerUse
  const locked = status?.lockedUse
  const signing = Boolean(globalThis.crypto?.subtle && typeof indexedDB !== 'undefined')
  const switches = [
    [
      snapshot?.cuaDisplaySleepGuardSupported === true,
      'cuaPreventDisplaySleep',
      'Keep display awake during computer use',
    ],
    [
      snapshot?.cuaPrivateDesktopSupported && cua?.platform === 'linux',
      'cuaPrivateDesktop',
      'Private virtual desktop (Xvfb)',
    ],
    [
      snapshot?.cuaLockedUseSupported && cua?.platform === 'darwin',
      'cuaLockedUseEnabled',
      'Locked computer access (device-signed)',
    ],
  ] as const
  const lockedAction = (
    action: 'enroll' | 'unenroll' | 'approve' | 'deny',
    deviceId?: string,
    challenge?: LockedUseChallenge,
  ) => {
    const runtimeId = snapshot?.runtimeId
    if (!runtimeId || !settings || busy || !connected) return
    const generation = ++cuaGeneration.current
    const work = async () => {
      if (action === 'approve' && !challenge) return
      const body =
        action === 'enroll' || action === 'approve'
          ? await signedRequest(runtimeId, challenge)
          : action === 'deny'
            ? { challengeId: challenge?.challengeId }
            : { deviceId }
      if (generation !== cuaGeneration.current) return
      const path = '/api/commands/cua/locked-use/' + action
      await request(path, body, responses.ok)
      const computerUse = await request(
        '/api/commands/cua/computer-use',
        {},
        cuaComputerUseStatusSchema,
      )
      if (generation === cuaGeneration.current)
        setCua((current) => (current ? { ...current, computerUse } : current))
    }
    setBusy(true)
    setError('')
    void work()
      .catch((error) => {
        if (generation === cuaGeneration.current) setError(String(error))
      })
      .finally(() => {
        if (generation === cuaGeneration.current) setBusy(false)
      })
  }
  const runAction = (action: CuaAction) => {
    if (!settings) return
    const generation = ++cuaGeneration.current
    actionPending.current = true
    setBusy(true)
    setError('')
    setOutput('')
    void request('/api/commands/cua/action', { path: settings.cua, action }, cuaActionResponse)
      .then((result) => {
        if (generation !== cuaGeneration.current) return
        setOutput(result.output)
        setCua(result.check)
      })
      .catch((error) => {
        if (generation === cuaGeneration.current) setError(String(error))
      })
      .finally(() => {
        if (generation === cuaGeneration.current) {
          actionPending.current = false
          setBusy(false)
        }
      })
  }
  return (
    <article className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {computerUse
          ? 'CuaDriver runs on this computer and manages desktop permissions.'
          : 'Enter executable names or paths without shell quoting. Agent overrides take precedence; changes apply to new processes.'}
      </p>
      {settings && (
        <form
          ref={form}
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (!baseline || busy || !connected || !dirty) return
            setBusy(true)
            setError('')
            setSaved(false)
            void request(
              '/api/commands/save',
              {
                before: baseline,
                after: computerUse
                  ? { ...baseline, cua: settings.cua }
                  : { ...settings, shellArgs: settings.shellArgs.filter(Boolean) },
              },
              commandSettingsResponse,
            )
              .then((result) => {
                setSettings(result.settings)
                setBaseline(result.settings)
                setSaved(true)
                if (computerUse) {
                  const generation = ++cuaGeneration.current
                  void request(
                    '/api/commands/cua/check',
                    { path: result.settings.cua },
                    cuaCheckResponse,
                  )
                    .then((check) => {
                      if (generation === cuaGeneration.current) setCua(check)
                    })
                    .catch(() => {})
                }
              })
              .catch((error) => setError(String(error)))
              .finally(() => setBusy(false))
          }}
        >
          {computerUse && (
            <div className="space-y-4">
              <SettingsGroup title={uiText('Agent access')}>
                <SettingRow
                  label={uiText('Enable agent computer use on this computer')}
                  description="Writable agents share your desktop and app state. Read-only agents are excluded. Starts or stops the local daemon automatically and applies to new turns."
                >
                  <Toggle
                    label={uiText('Enable agent computer use on this computer')}
                    checked={settings.cuaEnabled}
                    disabled={busy || !connected}
                    onChange={(checked) => toggleComputerUse(checked, 'cuaEnabled')}
                  />
                </SettingRow>
                {snapshot?.cuaLockAwarenessSupported && status && (
                  <div className="px-4 py-2.5 text-xs text-muted-foreground">
                    Desktop readiness ·{' '}
                    <span className="font-medium text-foreground">{status.readiness.state}</span> ·{' '}
                    {status.readiness.target}
                  </div>
                )}
                {switches.map(
                  ([supported, field, label]) =>
                    supported && (
                      <SettingRow key={field} label={label}>
                        <Toggle
                          label={label}
                          checked={settings[field]}
                          disabled={busy || !connected}
                          onChange={(value) => toggleComputerUse(value, field)}
                        />
                      </SettingRow>
                    ),
                )}
              </SettingsGroup>
              {snapshot?.cuaLockedUseSupported && cua?.platform === 'darwin' && locked && (
                <SettingsGroup
                  title="Locked computer access (device-signed)"
                  description={`State: ${locked.state} · Plug-in ${locked.pluginInstalled ? 'installed' : 'missing'} · Broker ${locked.brokerRunning ? 'running' : 'stopped'} · Grant ${locked.grant.state}`}
                >
                  {locked.error && (
                    <p className="px-4 py-2.5 text-xs text-destructive">{locked.error}</p>
                  )}
                  {!signing && (
                    <p className="px-4 py-2.5 text-xs text-muted-foreground">
                      Secure Ed25519 signing unavailable. Use an enrolled device or unlock locally.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 px-4 py-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => lockedAction('enroll')}
                      disabled={
                        busy ||
                        !connected ||
                        !signing ||
                        status?.readiness.state !== 'ready' ||
                        locked.grant.state !== 'none'
                      }
                    >
                      {'Enroll this browser/device'}
                    </Button>
                    {cuaActions
                      .filter(
                        (a) =>
                          a.group === 'locked-use' &&
                          (snapshot.cuaLockedUseSetupSupported ||
                            a.id === 'locked-use-revoke' ||
                            a.id === 'locked-use-status'),
                      )
                      .map((a) => (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          key={a.id}
                          onClick={() => runAction(a.id)}
                          disabled={busy || !connected || cuaActionDisabled(a.id, cua)}
                        >
                          {a.label}
                        </Button>
                      ))}
                  </div>
                  {locked.enrolledDevices.map((device) => (
                    <div
                      key={device.deviceId}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                    >
                      <span className="min-w-0 break-words">
                        <span className="font-medium">{device.deviceName || device.deviceId}</span>
                        <span className="text-muted-foreground"> · {device.keyFingerprint}</span>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => lockedAction('unenroll', device.deviceId)}
                        disabled={busy || !connected}
                      >
                        {'Unenroll'}
                      </Button>
                    </div>
                  ))}
                  {snapshot.lockedUseChallenges
                    ?.filter((c) => c.runtimeId === snapshot.runtimeId)
                    .map((c) => (
                      <div
                        key={c.challengeId}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="font-medium">
                            Unlock this Mac for {c.scope} · Task {c.taskId}
                          </p>
                          <p className="text-muted-foreground">
                            {c.purpose} · Expires {new Date(c.expiresAt).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => lockedAction('approve', undefined, c)}
                            disabled={
                              busy ||
                              !connected ||
                              !signing ||
                              Date.parse(c.expiresAt) <= Date.now()
                            }
                          >
                            {'Approve & Sign'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => lockedAction('deny', undefined, c)}
                            disabled={busy || !connected}
                          >
                            {'Deny'}
                          </Button>
                        </div>
                      </div>
                    ))}
                </SettingsGroup>
              )}
              {locked &&
                ((snapshot?.cuaLockedUseSupported && cua?.platform === 'darwin') ||
                  (snapshot?.cuaPrivateDesktopSupported && cua?.platform === 'linux')) && (
                  <LockedUsePanel
                    devices={locked.enrolledDevices}
                    inUse={
                      locked.grant.state === 'active' || status?.privateDesktop.running === true
                    }
                  />
                )}
              {bundledCuaSupported && cua?.bundled && (
                <SettingsGroup title="1. Bundled Cua Driver ready">
                  <div className="space-y-2 px-4 py-3 text-xs leading-relaxed">
                    <p>
                      Dovo Studio bundles Cua Driver and manages its local daemon automatically. No
                      separate install or Cua account is required.
                    </p>
                    {cua.embeddedHost && (
                      <p className="text-muted-foreground">
                        Embedded host: {cua.embeddedHost.state}
                        {cua.embeddedHost.pid ? ` · PID ${cua.embeddedHost.pid}` : ''}
                        {cua.embeddedHost.permissionsSupported
                          ? ` · macOS permissions: ${cua.embeddedHost.permissionsGranted ? 'granted' : 'required'}`
                          : ''}
                      </p>
                    )}
                    {cua.embeddedHost?.lastError && (
                      <p
                        className={
                          cua.embeddedHost.state === 'failed'
                            ? 'whitespace-pre-wrap break-words text-destructive'
                            : 'whitespace-pre-wrap break-words text-muted-foreground'
                        }
                      >
                        {cua.embeddedHost.lastError}
                      </p>
                    )}
                  </div>
                </SettingsGroup>
              )}
              {cua && !(bundledCuaSupported && cua.bundled) && (
                <SettingsGroup title={uiText('1. Install on this computer')}>
                  <div className="space-y-2.5 px-4 py-3 text-xs leading-relaxed">
                    <p>{cuaInstallHelp(cua.platform).prerequisites}</p>
                    <p className="text-muted-foreground">
                      Run the official installer on this computer, then check status below. No Cua
                      account is required.
                    </p>
                    <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2.5 font-mono text-micro select-text">
                      {cuaInstallHelp(cua.platform).commands}
                    </pre>
                    {cua.platform === 'linux' && (
                      <p className="text-muted-foreground">
                        On minimal systems install libxi6 and at-spi2-core. GNOME also needs Cua’s
                        bundled WinRects helper; see the installation guide.
                      </p>
                    )}
                  </div>
                </SettingsGroup>
              )}
            </div>
          )}
          {connected && baseline && (
            <p className="text-xs leading-normal text-muted-foreground">
              Edits apply on this computer after saving.
            </p>
          )}
          <fieldset disabled={busy || !connected} className="space-y-4">
            {(computerUse
              ? [{ title: 'Cua Driver', ids: ['cua'] }]
              : [
                  { title: 'Terminal shell', ids: ['shell'] },
                  {
                    title: 'Source control tools',
                    ids: ['git', 'gh', 'az', 'tea', 'bb', 'fj', 'acli'],
                  },
                  {
                    title: 'Agent commands',
                    ids: [
                      'codex',
                      'pi',
                      'claude',
                      'vibe',
                      'hermes',
                      'copilot',
                      'grok',
                      'muse',
                      'acp',
                    ],
                  },
                ]
            ).map((group) =>
              computerUse ? (
                <SettingsGroup key={group.title} title={group.title}>
                  <div className="space-y-2.5 px-4 py-3.5">
                    {commandFields
                      .filter((field) => group.ids.includes(field.id))
                      .map((field) => (
                        <FormField key={field.id} label={field.label} layout="settings">
                          <Input
                            aria-label={field.label}
                            value={settings[field.id]}
                            spellCheck={false}
                            autoCapitalize="off"
                            placeholder={field.placeholder}
                            onChange={(event) =>
                              change({ ...settings, [field.id]: event.target.value })
                            }
                          />
                        </FormField>
                      ))}
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {bundledCuaSupported
                        ? 'Leave the path empty to use Dovo Studio’s bundled Cua Driver (or detect it on PATH / its standard installation folder).'
                        : 'Leave the path empty to detect Cua Driver on PATH or in its standard installation folder.'}
                    </p>
                  </div>
                </SettingsGroup>
              ) : (
                <section key={group.title} className="space-y-2">
                  <h2 className="text-sm font-semibold tracking-tight">{group.title}</h2>
                  <div className="grid items-start gap-4 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 px-4 py-3.5 sm:grid-cols-2">
                    {commandFields
                      .filter((field) => group.ids.includes(field.id))
                      .map((field) => (
                        <FormField key={field.id} label={field.label}>
                          <Input
                            aria-label={field.label}
                            value={settings[field.id]}
                            spellCheck={false}
                            autoCapitalize="off"
                            placeholder={field.id === 'shell' ? defaultShell : field.placeholder}
                            onChange={(event) =>
                              change({ ...settings, [field.id]: event.target.value })
                            }
                          />
                        </FormField>
                      ))}
                    {group.ids.includes('shell') && (
                      <>
                        <FormField label={uiText('Shell arguments (one per line)')}>
                          <Textarea
                            aria-label="Shell arguments"
                            spellCheck={false}
                            value={settings.shellArgs.join('\n')}
                            onChange={(event) =>
                              change({ ...settings, shellArgs: event.target.value.split('\n') })
                            }
                            rows={3}
                          />
                        </FormField>
                        <p className="text-xs leading-relaxed text-muted-foreground sm:col-span-2">
                          Leave the shell empty to use {defaultShell}. Default argument: -l (login
                          shell). Empty arguments use the shell’s normal interactive startup.
                        </p>
                      </>
                    )}
                  </div>
                </section>
              ),
            )}
          </fieldset>
          {computerUse && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 px-4 py-2.5 text-xs">
                <a
                  className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
                  href="https://cua.ai/docs/cua-driver/quickstart"
                  target="_blank"
                  rel="noreferrer"
                >
                  {uiText('Install and set up Cua Driver')}
                </a>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || !connected}
                  onClick={() => {
                    const generation = ++cuaGeneration.current
                    actionPending.current = true
                    setBusy(true)
                    setError('')
                    setCua(null)
                    if (computerUse)
                      void request(
                        '/api/commands/cua/check',
                        { path: settings.cua },
                        cuaCheckResponse,
                      )
                        .then((result) => {
                          if (generation === cuaGeneration.current) setCua(result)
                        })
                        .catch((error) => {
                          if (generation === cuaGeneration.current) setError(String(error))
                        })
                        .finally(() => {
                          if (generation === cuaGeneration.current) {
                            actionPending.current = false
                            setBusy(false)
                          }
                        })
                  }}
                >
                  {busy ? uiText('Checking…') : 'Check Cua Driver'}
                </Button>
              </div>
              {cua?.available && (
                <div className="space-y-4">
                  {(
                    [
                      'setup',
                      ...(cuaPerceptionSupported ? (['extensions'] as const) : []),
                      'skills',
                    ] as const
                  ).map((group) => (
                    <SettingsGroup
                      key={group}
                      title={
                        group === 'setup'
                          ? uiText('2. Permissions & desktop access')
                          : group === 'extensions'
                            ? uiText('Extensions · Cua Perception (optional visual grounding)')
                            : '3. Agent MCP & skills'
                      }
                      description={
                        group === 'setup'
                          ? 'On macOS, grant Accessibility and Screen Recording and accept the relaunch. Enabling computer use starts the local daemon automatically. Starting or stopping the daemon affects active sessions.'
                          : group === 'extensions'
                            ? uiText(
                                'Opt-in local visual grounding (OmniParser + PP-OCR, ~405 MB) downloaded from official signed Cua GitHub releases and verified with Ed25519 and SHA-256. Licenses: AGPL-3.0-only (OmniParser) and Apache-2.0 (PP-OCR). Reversible at any time.',
                              )
                            : 'Toggle computer use on above to connect new writable turns automatically. The optional official skill pack links detected agents on this computer.'
                      }
                    >
                      <div className="flex flex-wrap gap-2 px-4 py-3">
                        {cuaActions
                          .filter(
                            (action) =>
                              action.group === group &&
                              (action.id !== 'permissions' || cua.platform === 'darwin') &&
                              ((action.id !== 'autostart-enable' &&
                                action.id !== 'autostart-disable') ||
                                cua.platform === 'win32') &&
                              (action.id !== 'update' ||
                                (cua.updateInfo?.update_available === true && !cua.bundled)),
                          )
                          .map((action) => (
                            <Button
                              key={action.id}
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy || !connected || cuaActionDisabled(action.id, cua)}
                              onClick={async () => {
                                if (
                                  action.id === 'extension-install-perception' &&
                                  !(await confirm({
                                    title: 'Install Cua Perception (~405 MB)?',
                                    description:
                                      'Downloads the signed official Cua Perception v0.2.1 archive from github.com/trycua/cua, verifies its Ed25519 signature and SHA-256, and installs it locally. Includes OmniParser (AGPL-3.0-only) and PP-OCR (Apache-2.0). You can remove it at any time.',
                                    confirmLabel: 'Download and install',
                                  }))
                                )
                                  return
                                runAction(action.id)
                              }}
                            >
                              {action.label}
                            </Button>
                          ))}
                      </div>
                      {group === 'skills' && cua.skills && (
                        <pre className="whitespace-pre-wrap break-all px-4 py-2.5 font-mono text-micro text-muted-foreground">
                          {cua.skills}
                        </pre>
                      )}
                    </SettingsGroup>
                  ))}
                </div>
              )}
              {output && (
                <pre
                  role="status"
                  className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-[var(--radius-card)] border border-border-hairline bg-surface-inset p-3 font-mono text-xs"
                >
                  {output}
                </pre>
              )}
              {cua && (
                <details className="studio-disclosure rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 px-4 py-2.5 text-xs">
                  <summary className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <ChevronDown aria-hidden="true" />
                    <span>
                      {cua.available
                        ? uiText('Cua Driver found')
                        : uiText('Cua Driver unavailable')}
                      {cua.version ? ` · ${cua.version}` : ''}
                      {cua.channel ? ` · ${cua.channel.selected_channel} channel` : ''}
                    </span>
                  </summary>
                  <div role="status" className="space-y-1.5 text-xs text-muted-foreground">
                    {cua.path && <p className="break-all font-mono text-micro">{cua.path}</p>}
                    <p>{cua.detail}</p>
                    {cua.updateInfo?.update_available && cua.updateInfo.latest_version && (
                      <p className="font-medium text-foreground">
                        Update available: {cua.updateInfo.current_version} to{' '}
                        {cua.updateInfo.latest_version}
                      </p>
                    )}
                    {cua.healthReport && (
                      <div className="space-y-1 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2.5">
                        <p className="font-medium text-foreground">
                          Health report: {cua.healthReport.overall} (v
                          {cua.healthReport.driver_version})
                        </p>
                        <ul className="space-y-0.5">
                          {cua.healthReport.checks.map((item) => (
                            <li key={item.name}>
                              <span>
                                {item.status === 'pass'
                                  ? '[pass]'
                                  : item.status === 'fail'
                                    ? '[fail]'
                                    : '[skip]'}{' '}
                                {item.name}: {item.message}
                              </span>
                              {item.hint && item.status === 'fail' ? ` (${item.hint})` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {cua.extensions && cua.extensions.length > 0 && (
                      <p>
                        Extensions:{' '}
                        {cua.extensions
                          .map(
                            (ext) =>
                              `${ext.display_name} (${ext.installed ? (ext.active_version ?? 'installed') : 'not installed'})`,
                          )
                          .join(', ')}
                      </p>
                    )}
                    {cua.cursorThemes && cua.cursorThemes.length > 0 && (
                      <p>Cursor themes: {cua.cursorThemes.join(', ')}</p>
                    )}
                    {cua.daemon && (
                      <pre className="whitespace-pre-wrap break-all font-mono text-micro">
                        Daemon: {cua.daemon}
                      </pre>
                    )}
                    {cua.permissions && (
                      <pre className="whitespace-pre-wrap break-all font-mono text-micro">
                        Permissions: {cua.permissions}
                      </pre>
                    )}
                    <p>
                      {cua.platform === 'darwin'
                        ? uiText(
                            'Grant Accessibility and Screen Recording to CuaDriver on this Mac, then restart its daemon.',
                          )
                        : cua.platform === 'win32'
                          ? uiText('Run Cua Driver in an interactive Windows desktop session.')
                          : uiText(
                              'Cua Driver needs a Linux desktop session. A WSL runtime checks Linux tools, not the Windows desktop.',
                            )}
                    </p>
                  </div>
                </details>
              )}
            </div>
          )}
          <SettingsSaveBar
            changes={settingsChanges(baseline ?? {}, formSettings ?? {})}
            saveError={error}
            readLatestChanges={async () =>
              settingsChanges(
                baseline ?? {},
                (await request('/api/commands/read', {}, commandSettingsResponse)).settings,
              )
            }
            dirty={dirty}
            changeCount={settingsChangeCount(baseline ?? {}, formSettings ?? {})}
            saving={busy}
            disabled={!connected || !baseline}
            saved={saved}
            description={
              computerUse
                ? 'Executable changes apply to new processes; toggling computer use saves immediately.'
                : 'Changes apply to new processes.'
            }
            onSave={() => form.current?.requestSubmit()}
            onDiscard={() => {
              if (baseline) change(baseline)
              setError('')
            }}
          />
        </form>
      )}
      {connected && !settings && !error && (
        <p role="status" className="text-xs text-muted-foreground">
          Loading command settings…
        </p>
      )}
      {!connected && (
        <p className="text-xs text-muted-foreground">
          Reconnect this computer to change command settings.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
          <Button
            variant="ghost"
            disabled={!connected || busy}
            onClick={async () => {
              if (
                dirty &&
                !(await confirm({
                  title: 'Reload saved settings?',
                  description:
                    'Your unsaved edits will be discarded and replaced with the latest saved settings.',
                  confirmLabel: 'Discard and reload',
                  destructive: true,
                }))
              )
                return
              protectDraft.current = false
              setBaseline(null)
              setRetry((value) => value + 1)
            }}
          >
            {uiText('Reload settings')}
          </Button>
        </p>
      )}
    </article>
  )
}
