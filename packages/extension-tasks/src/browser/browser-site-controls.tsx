import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState, type Ref } from 'react'
import {
  LockKeyhole,
  Globe2,
  Mic,
  Camera,
  Bell,
  Clipboard,
  Volume2,
  VolumeX,
  RotateCw,
  ZoomIn,
  Monitor,
  UserRound,
  Database,
  PictureInPicture2,
  MapPin,
  FolderOpen,
  Type,
  Usb,
  Bluetooth,
  Music,
  MousePointer2,
  Keyboard,
  PanelsTopLeft,
} from 'lucide-react'
import { Schema } from 'effect'
import {
  updateAppPreferences,
  useAppPreferences,
  useStudioHost,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Checkbox,
  FormField,
  IconButton,
  Input,
  Popover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import {
  browserCertificateEntries,
  type BrowserCertBypass,
  type BrowserCommand,
  type BrowserPageCertificate,
  type BrowserProtocolHandler,
  type BrowserProxyConfig,
  type BrowserSavedCredentialSummary,
  type BrowserSitePermissions,
} from '@dovo/protocol'

const controls = [
  { permission: 'notifications', label: 'Notifications', Icon: Bell },
  { permission: 'microphone', label: 'Microphone', Icon: Mic },
  { permission: 'camera', label: 'Camera', Icon: Camera },
  { permission: 'clipboard-read', label: 'Read clipboard', Icon: Clipboard },
  { permission: 'clipboard-sanitized-write', label: 'Write clipboard', Icon: Clipboard },
  { permission: 'speaker-selection', label: 'Speaker selection', Icon: Volume2 },
  { permission: 'screen-wake-lock', label: 'Keep screen awake', Icon: Monitor },
  { permission: 'idle-detection', label: 'Device presence', Icon: UserRound },
  { permission: 'persistent-storage', label: 'Persistent storage', Icon: Database },
  { permission: 'automatic-pip', label: 'Automatic PiP', Icon: PictureInPicture2 },
  { permission: 'geolocation', label: 'Precise location', Icon: MapPin },
  { permission: 'geolocation-approximate', label: 'Approximate location', Icon: MapPin },
  { permission: 'fileSystem', label: 'Files and folders you choose', Icon: FolderOpen },
  { permission: 'local-fonts', label: 'Installed fonts', Icon: Type },
  { permission: 'usb', label: 'USB devices', Icon: Usb },
  { permission: 'hid', label: 'HID devices', Icon: Usb },
  { permission: 'serial', label: 'Serial ports', Icon: Usb },
  { permission: 'bluetooth', label: 'Bluetooth devices', Icon: Bluetooth },
  { permission: 'midi', label: 'MIDI devices (including SysEx)', Icon: Music },
  { permission: 'pointerLock', label: 'Capture mouse pointer', Icon: MousePointer2 },
  { permission: 'keyboardLock', label: 'Capture keyboard shortcuts', Icon: Keyboard },
  { permission: 'window-management', label: 'Displays and window placement', Icon: PanelsTopLeft },
] as const

/** Every command is resolved against the native page's current origin and profile. */
export function BrowserSiteControls({
  tabKey,
  url,
  documentRevision,
  profileName,
  zoomFactor,
  onResetZoom,
  onHardReload,
  onToggleAlwaysMute,
  triggerRef,
}: {
  tabKey: string
  url: string
  documentRevision: number
  profileName: string
  zoomFactor?: number
  onResetZoom?: () => void
  onHardReload?: () => void
  onToggleAlwaysMute?: (origin: string, muted: boolean) => void
  triggerRef?: Ref<HTMLButtonElement>
}) {
  const uiText = useInterfaceText()

  const { browser } = useStudioHost()
  const { browserMutedOrigins = [] } = useAppPreferences(['browserMutedOrigins'])
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<BrowserSitePermissions>()
  const [snapshot, setSnapshot] = useState<{
    revision: number
    certificate: BrowserPageCertificate
  }>()
  const certificate = snapshot?.revision === documentRevision ? snapshot.certificate : undefined
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const pending = useRef(false)
  let page: URL | undefined
  try {
    const parsed = new URL(url)
    if (/^https?:$/.test(parsed.protocol)) page = parsed
  } catch {
    /* New tabs have no origin. */
  }
  const origin = page?.origin
  const alwaysMuted = Boolean(origin && browserMutedOrigins.includes(origin))
  const zoomPercent = zoomFactor !== undefined ? Math.round(zoomFactor * 100) : 100
  const call = async (command: BrowserCommand) => {
    if (!browser || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await browser(command)
      if (command.action === 'site-certificate') {
        if (!result?.certificate || result.certificate.origin !== command.origin)
          throw new Error('Certificate details are unavailable for this page.')
        setSnapshot({ revision: documentRevision, certificate: result.certificate })
      } else if (result?.sitePermissions) setState(result.sitePermissions)
      else
        throw new Error('Website controls are unavailable. Update the desktop app and try again.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setOpen(true)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={(value) => {
        setOpen(value)
        setConfirmClear(false)
        setSnapshot(undefined)
        if (value && browser) void call({ action: 'site-permissions', key: tabKey })
      }}
    >
      <Popover.Trigger asChild>
        <IconButton
          ref={triggerRef}
          type="button"
          label="Website permissions and site data"
          disabled={!page}
          className="size-8 shrink-0 rounded-full"
        >
          {page?.protocol === 'https:' ? <LockKeyhole size={15} /> : <Globe2 size={15} />}
        </IconButton>
      </Popover.Trigger>
      <Popover.Content
        align="start"
        sideOffset={8}
        aria-label="Website permissions"
        className="studio-menu-surface studio-browser-site-controls z-50 max-h-[min(calc(100dvh-6rem),var(--available-height))] w-80 max-w-[calc(100vw-1rem)] space-y-4 overflow-y-auto overscroll-contain rounded-2xl border bg-[var(--studio-floating-fill)] p-4 text-popover-foreground"
      >
        <div>
          <h2 className="truncate text-sm font-medium">{page?.host}</h2>
          <p className="text-xs text-muted-foreground">{profileName}</p>
        </div>
        {origin && (
          <div className="space-y-2 rounded-xl border border-border-hairline bg-surface-l2/50 p-2.5">
            {zoomFactor !== undefined && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <ZoomIn size={13} aria-hidden="true" />
                  Saved zoom
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-medium tabular-nums">{zoomPercent}%</span>
                  {zoomPercent !== 100 && onResetZoom && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-micro"
                      onClick={onResetZoom}
                    >
                      Reset
                    </Button>
                  )}
                </div>
              </div>
            )}
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 text-foreground">
                <VolumeX size={13} className="text-muted-foreground" aria-hidden="true" />
                Always mute this site
              </span>
              <Checkbox
                checked={alwaysMuted}
                aria-label="Always mute this site"
                onCheckedChange={(checked) => {
                  const nextMuted = checked === true
                  const nextOrigins = nextMuted
                    ? Array.from(new Set([...browserMutedOrigins, origin]))
                    : browserMutedOrigins.filter((entry) => entry !== origin)
                  updateAppPreferences({ browserMutedOrigins: nextOrigins })
                  onToggleAlwaysMute?.(origin, nextMuted)
                }}
              />
            </label>
            {onHardReload && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 w-full justify-start gap-1.5 text-xs"
                onClick={() => {
                  setOpen(false)
                  onHardReload()
                }}
              >
                <RotateCw size={13} aria-hidden="true" />
                Reload bypassing cache
              </Button>
            )}
          </div>
        )}
        {page?.protocol === 'https:' ? (
          browser ? (
            <div className="space-y-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (certificate) setSnapshot(undefined)
                  else void call({ action: 'site-certificate', key: tabKey, origin: page.origin })
                }}
                aria-expanded={!!certificate}
              >
                <LockKeyhole size={14} />
                {certificate ? 'Hide certificate' : 'View certificate'}
              </Button>
              {certificate && <CertificateChain certificate={certificate} />}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Your web browser manages this connection.{' '}
              <a href={page.href} target="_blank" rel="noopener noreferrer" className="underline">
                Open the website in a tab
              </a>{' '}
              to view its certificate.
            </p>
          )
        ) : (
          <p className="text-xs text-muted-foreground">
            HTTP connection. This page has no TLS certificate.
          </p>
        )}
        {browser && (
          <>
            <div className="space-y-3" aria-busy={busy}>
              {controls
                .filter(
                  ({ permission }) =>
                    permission === 'notifications' ||
                    permission === 'automatic-pip' ||
                    (state?.origin === page?.origin && state?.requested?.includes(permission)),
                )
                .map(({ permission, label, Icon }) => (
                  <div key={permission} className="flex items-center gap-2">
                    <Icon size={15} className="shrink-0 text-muted-foreground" />
                    <label htmlFor={`${tabKey}-${permission}`} className="flex-1 text-sm">
                      {label}
                    </label>
                    <Select
                      disabled={busy || !state || !page}
                      value={state?.permissions[permission] ?? 'ask'}
                      onValueChange={(value) => {
                        if (value === 'ask' || value === 'allow' || value === 'block')
                          void call({
                            action: 'set-site-permission',
                            origin: page!.origin,
                            key: tabKey,
                            permission,
                            setting: value,
                          })
                      }}
                    >
                      <SelectTrigger
                        id={`${tabKey}-${permission}`}
                        aria-label={`${label} permission`}
                        className="h-7 w-32 text-xs"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="z-[80]">
                        {permission !== 'automatic-pip' && (
                          <SelectItem value="ask">Ask every time</SelectItem>
                        )}
                        <SelectItem value="allow">Allow</SelectItem>
                        <SelectItem value="block">Block</SelectItem>
                      </SelectContent>
                    </Select>
                    {(permission === 'camera' ||
                      permission === 'microphone' ||
                      permission === 'notifications') && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy || !state || !page}
                        aria-label={`Request ${label.toLowerCase()} permission`}
                        onClick={() => {
                          setOpen(false)
                          void call({
                            action: 'request-site-permission',
                            origin: page!.origin,
                            key: tabKey,
                            permission,
                          })
                        }}
                      >
                        Ask
                      </Button>
                    )}
                  </div>
                ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Reload to stop existing access. Automatic PiP requires a call window from the site.
            </p>
            <div className="border-t pt-3">
              {confirmClear ? (
                <div className="space-y-2">
                  <p className="text-xs">Clear cookies and site data? This may sign you out.</p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        void call({
                          action: 'clear-site-data',
                          key: tabKey,
                          origin: page!.origin,
                        })
                        setConfirmClear(false)
                      }}
                    >
                      Clear site data
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmClear(false)}
                    >
                      {uiText('Cancel')}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmClear(true)}
                >
                  Cookies and site data…
                </Button>
              )}
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {browser && <BrowserProfileNativeSection tabKey={tabKey} origin={page?.origin} />}
        <BrowserCookieImportSection origin={page?.origin} />
      </Popover.Content>
    </Popover.Root>
  )
}

function BrowserProfileNativeSection({ tabKey, origin }: { tabKey: string; origin?: string }) {
  const uiText = useInterfaceText()

  const { browser } = useStudioHost()
  const [certBypasses, setCertBypasses] = useState<BrowserCertBypass[]>([])
  const [credentials, setCredentials] = useState<BrowserSavedCredentialSummary[]>([])
  const [encAvailable, setEncAvailable] = useState<boolean | undefined>(undefined)
  const [addingLogin, setAddingLogin] = useState(false)
  const [newUser, setNewUser] = useState('')
  const [newPass, setNewPass] = useState('')
  const [spellcheck, setSpellcheck] = useState<{
    enabled: boolean
    languages: string[]
    availableLanguages: string[]
  }>()
  const [proxy, setProxy] = useState<BrowserProxyConfig>({ mode: 'system' })
  const [proxyRules, setProxyRules] = useState('')
  const [proxyBypass, setProxyBypass] = useState('')
  const [pacScript, setPacScript] = useState('')
  const [handlers, setHandlers] = useState<BrowserProtocolHandler[]>([])
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!browser) return
    let cancelled = false
    const load = async () => {
      try {
        const [bypassesRes, credsRes, spellRes, proxyRes, handlersRes] = await Promise.all([
          browser({ action: 'cert-bypasses', key: tabKey }).catch(() => undefined),
          browser({ action: 'passwords-list', key: tabKey, ...(origin ? { origin } : {}) }).catch(
            () => undefined,
          ),
          browser({ action: 'spellcheck-info', key: tabKey }).catch(() => undefined),
          browser({ action: 'proxy-get', key: tabKey }).catch(() => undefined),
          browser({ action: 'protocol-handlers-list', key: tabKey }).catch(() => undefined),
        ])
        if (cancelled) return
        if (bypassesRes?.certBypasses) setCertBypasses(bypassesRes.certBypasses)
        if (credsRes?.savedCredentials) setCredentials(credsRes.savedCredentials)
        if (credsRes?.passwordsEncryptionAvailable !== undefined)
          setEncAvailable(credsRes.passwordsEncryptionAvailable)
        if (spellRes?.spellcheck) setSpellcheck(spellRes.spellcheck)
        if (proxyRes?.proxy) {
          setProxy(proxyRes.proxy)
          setProxyRules(proxyRes.proxy.proxyRules ?? '')
          setProxyBypass(proxyRes.proxy.proxyBypassRules ?? '')
          setPacScript(proxyRes.proxy.pacScript ?? '')
        }
        if (handlersRes?.protocolHandlers) setHandlers(handlersRes.protocolHandlers)
      } catch {
        // Older desktop bridges omit these commands.
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [browser, tabKey, origin])

  if (!browser) return null

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setNotice('')
    try {
      await fn()
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 border-t pt-3 text-xs">
      {certBypasses.length > 0 && (
        <section aria-label="TLS certificate bypasses" className="space-y-1.5">
          <div className="font-medium text-status-warning">Session TLS bypasses</div>
          {certBypasses.map((item) => (
            <div
              key={`${item.host}:${item.fingerprint}`}
              className="flex items-center justify-between gap-2 rounded border border-status-warning/30 bg-status-warning/5 px-2 py-1"
            >
              <span className="truncate font-mono text-micro">{item.host}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const res = await browser({
                      action: 'cert-bypass',
                      key: tabKey,
                      host: item.host,
                      fingerprint: item.fingerprint,
                      allow: false,
                    })
                    setCertBypasses(res?.certBypasses ?? [])
                    setNotice(`Revoked TLS bypass for ${item.host}.`)
                  })
                }
              >
                Revoke
              </Button>
            </div>
          ))}
        </section>
      )}

      {origin && (
        <section aria-label="Saved logins" className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">Saved logins</span>
            {encAvailable !== false && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => setAddingLogin((v) => !v)}
              >
                {addingLogin ? uiText('Cancel') : uiText('Add')}
              </Button>
            )}
          </div>
          {encAvailable === false && (
            <p className="text-micro text-muted-foreground">
              OS keychain encryption is unavailable; password storage is disabled.
            </p>
          )}
          {addingLogin && (
            <div className="space-y-1.5 rounded-lg border p-2">
              <FormField label={uiText('Username or email')}>
                <Input
                  type="text"
                  value={newUser}
                  onChange={(e) => setNewUser(e.target.value)}
                  className="h-7 w-full text-xs"
                />
              </FormField>
              <FormField label={uiText('Password')}>
                <Input
                  type="password"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="h-7 w-full text-xs"
                />
              </FormField>
              <Button
                type="button"
                size="sm"
                className="h-7 w-full"
                disabled={busy || !newUser.trim() || !newPass}
                onClick={() =>
                  void run(async () => {
                    const res = await browser({
                      action: 'passwords-save-manual',
                      key: tabKey,
                      origin,
                      username: newUser.trim(),
                      password: newPass,
                    })
                    setCredentials(
                      (res?.savedCredentials ?? []).filter((item) => item.origin === origin),
                    )
                    setNewUser('')
                    setNewPass('')
                    setAddingLogin(false)
                    setNotice('Saved login encrypted in OS keychain.')
                  })
                }
              >
                Save login
              </Button>
            </div>
          )}
          {credentials.length > 0 ? (
            <div className="space-y-1">
              {credentials.map((cred) => (
                <div
                  key={cred.id}
                  className="flex items-center justify-between gap-1.5 rounded border px-2 py-1"
                >
                  <span className="min-w-0 flex-1 truncate">{cred.username}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-xs"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const res = await browser({
                          action: 'passwords-fill',
                          key: tabKey,
                          id: cred.id,
                        })
                        setNotice(
                          res?.filledFields
                            ? `Filled ${res.filledFields} field(s).`
                            : 'No matching login fields visible on this page.',
                        )
                      })
                    }
                  >
                    Fill
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-xs text-muted-foreground"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const res = await browser({
                          action: 'passwords-delete',
                          key: tabKey,
                          id: cred.id,
                        })
                        setCredentials(
                          (res?.savedCredentials ?? []).filter((item) => item.origin === origin),
                        )
                      })
                    }
                  >
                    {uiText('Remove')}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            !addingLogin &&
            encAvailable !== false && (
              <p className="text-micro text-muted-foreground">No saved logins for this origin.</p>
            )
          )}
        </section>
      )}

      {spellcheck && (
        <details className="rounded-lg border p-2">
          <summary className="cursor-pointer font-medium">
            Spellcheck ({spellcheck.enabled ? spellcheck.languages.join(', ') : uiText('Off')})
          </summary>
          <div className="mt-2 space-y-2">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={spellcheck.enabled}
                disabled={busy}
                onCheckedChange={(checked) =>
                  void run(async () => {
                    const res = await browser({
                      action: 'spellcheck-set',
                      key: tabKey,
                      enabled: checked === true,
                      languages: spellcheck.languages,
                    })
                    if (res?.spellcheck) setSpellcheck(res.spellcheck)
                  })
                }
              />
              Enable spellcheck for this profile
            </label>
            {spellcheck.enabled && spellcheck.availableLanguages.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {spellcheck.availableLanguages.slice(0, 16).map((lang) => {
                  const active = spellcheck.languages.includes(lang)
                  return (
                    <button
                      key={lang}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const next = active
                          ? spellcheck.languages.filter((l) => l !== lang)
                          : [...spellcheck.languages, lang]
                        if (!next.length) return
                        void run(async () => {
                          const res = await browser({
                            action: 'spellcheck-set',
                            key: tabKey,
                            enabled: true,
                            languages: next,
                          })
                          if (res?.spellcheck) setSpellcheck(res.spellcheck)
                        })
                      }}
                      className={`rounded border px-1.5 py-0.5 text-micro ${
                        active
                          ? 'border-primary bg-primary/10 font-medium text-primary'
                          : 'border-border text-muted-foreground'
                      }`}
                    >
                      {lang}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </details>
      )}

      <details className="rounded-lg border p-2">
        <summary className="cursor-pointer font-medium">
          Profile proxy ({proxy.mode === 'system' ? 'System' : proxy.mode})
        </summary>
        <div className="mt-2 space-y-2">
          <Select
            value={proxy.mode}
            onValueChange={(value) =>
              setProxy({ ...proxy, mode: value as BrowserProxyConfig['mode'] })
            }
          >
            <SelectTrigger aria-label="Proxy mode" className="h-7 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system">System proxy</SelectItem>
              <SelectItem value="direct">Direct (no proxy)</SelectItem>
              <SelectItem value="fixed_servers">Manual proxy servers</SelectItem>
              <SelectItem value="pac_script">PAC script URL</SelectItem>
            </SelectContent>
          </Select>
          {proxy.mode === 'fixed_servers' && (
            <FormField label="Proxy servers">
              <Input
                type="text"
                value={proxyRules}
                onChange={(e) => setProxyRules(e.target.value)}
                placeholder="http=127.0.0.1:8080;https=127.0.0.1:8080"
                className="h-7 w-full font-mono text-micro"
              />
            </FormField>
          )}
          {proxy.mode === 'pac_script' && (
            <FormField label="PAC script URL">
              <Input
                type="text"
                value={pacScript}
                onChange={(e) => setPacScript(e.target.value)}
                placeholder="http://127.0.0.1:8080/proxy.pac"
                className="h-7 w-full font-mono text-micro"
              />
            </FormField>
          )}
          {(proxy.mode === 'fixed_servers' || proxy.mode === 'pac_script') && (
            <FormField label="Bypass rules">
              <Input
                type="text"
                value={proxyBypass}
                onChange={(e) => setProxyBypass(e.target.value)}
                placeholder="localhost,127.0.0.1"
                className="h-7 w-full font-mono text-micro"
              />
            </FormField>
          )}
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              className="h-7"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const next: BrowserProxyConfig =
                    proxy.mode === 'fixed_servers'
                      ? {
                          mode: 'fixed_servers',
                          proxyRules: proxyRules.trim(),
                          ...(proxyBypass.trim() ? { proxyBypassRules: proxyBypass.trim() } : {}),
                        }
                      : proxy.mode === 'pac_script'
                        ? {
                            mode: 'pac_script',
                            pacScript: pacScript.trim(),
                            ...(proxyBypass.trim() ? { proxyBypassRules: proxyBypass.trim() } : {}),
                          }
                        : { mode: proxy.mode }
                  const res = await browser({ action: 'proxy-set', key: tabKey, proxy: next })
                  if (res?.proxy) setProxy(res.proxy)
                  setNotice('Profile proxy updated.')
                })
              }
            >
              Apply
            </Button>
            {proxy.mode !== 'system' && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const res = await browser({
                      action: 'proxy-set',
                      key: tabKey,
                      proxy: { mode: 'system' },
                    })
                    if (res?.proxy) setProxy(res.proxy)
                    setNotice('Proxy reset to System.')
                  })
                }
              >
                {uiText('Reset')}
              </Button>
            )}
          </div>
        </div>
      </details>

      {handlers.length > 0 && (
        <section aria-label="Protocol handlers" className="space-y-1">
          <div className="font-medium">Protocol handlers</div>
          {handlers.map((handler) => (
            <div
              key={handler.scheme}
              className="flex items-center justify-between gap-2 rounded border px-2 py-1"
            >
              <span className="truncate font-mono text-micro">
                {handler.scheme}: → {handler.origin}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const res = await browser({
                      action: 'protocol-handler-remove',
                      key: tabKey,
                      scheme: handler.scheme,
                    })
                    setHandlers(res?.protocolHandlers ?? [])
                  })
                }
              >
                {uiText('Remove')}
              </Button>
            </div>
          ))}
        </section>
      )}

      {notice && <p className="text-micro text-muted-foreground">{notice}</p>}
    </div>
  )
}

function selectCookieImportWorkspace(store: WorkspaceContextValue) {
  return {
    browserCookieImportSupported: store.snapshot?.browserCookieImportSupported === true,
    connected: store.connected,
    request: store.request,
  }
}

function BrowserCookieImportSection({ origin }: { origin?: string }) {
  const uiText = useInterfaceText()

  const { browserCookieImportSupported, connected, request } = useSelectedWorkspace(
    selectCookieImportWorkspace,
  )
  const [profiles, setProfiles] = useState<
    Array<{ id: string; browser: string; profileName: string; cookieDbPath: string }>
  >([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  if (!browserCookieImportSupported) return null
  let hostDomain: string | undefined
  if (origin) {
    try {
      hostDomain = new URL(origin).hostname
    } catch {
      hostDomain = undefined
    }
  }
  return (
    <section aria-label="Import browser cookies" className="space-y-2 border-t pt-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">Import cookies</span>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={!connected || busy}
            onClick={async () => {
              setBusy(true)
              setStatus('')
              try {
                const res = (await request(
                  '/api/browser/cookies/discover',
                  {},
                  Schema.Unknown,
                )) as {
                  profiles?: Array<{
                    id: string
                    browser: string
                    profileName: string
                    cookieDbPath: string
                  }>
                }
                const found = res.profiles ?? []
                setProfiles(found)
                if (!found.length) setStatus('No local Chromium browser profiles found.')
              } catch (cause) {
                setStatus(cause instanceof Error ? cause.message : String(cause))
              } finally {
                setBusy(false)
              }
            }}
          >
            Scan browsers
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!connected || busy}
            onClick={async () => {
              setBusy(true)
              try {
                const res = (await request(
                  '/api/browser/cookies/clear-imported',
                  { dovoProfileId: 'default' },
                  Schema.Unknown,
                )) as { removedCount?: number }
                setStatus(`Cleared ${res.removedCount ?? 0} imported cookies.`)
              } finally {
                setBusy(false)
              }
            }}
          >
            {uiText('Clear')}
          </Button>
        </div>
      </div>
      {profiles.map((p) => (
        <div
          key={p.id}
          className="flex items-center justify-between gap-2 rounded border px-2 py-1"
        >
          <span className="truncate">
            {p.browser} · {p.profileName}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={!connected || busy}
            onClick={async () => {
              setBusy(true)
              try {
                const res = (await request(
                  '/api/browser/cookies/import',
                  {
                    dovoProfileId: 'default',
                    sourceBrowser: p.browser,
                    cookieDbPath: p.cookieDbPath,
                    ...(hostDomain ? { domains: [hostDomain] } : {}),
                  },
                  Schema.Unknown,
                )) as { importedCount?: number; encryptedSkipped?: number }
                setStatus(
                  `Imported ${res.importedCount ?? 0} cookies${res.encryptedSkipped ? ` (${res.encryptedSkipped} OS-encrypted skipped)` : ''}.`,
                )
              } catch (cause) {
                setStatus(cause instanceof Error ? cause.message : String(cause))
              } finally {
                setBusy(false)
              }
            }}
          >
            Import
          </Button>
        </div>
      ))}
      {!!status && <p className="text-muted-foreground">{status}</p>}
    </section>
  )
}

function CertificateChain({ certificate }: { certificate: BrowserPageCertificate }) {
  return (
    <section aria-label="Certificate chain" className="space-y-2 text-xs">
      <p className="text-muted-foreground">
        {[certificate.protocol, certificate.cipher].filter(Boolean).join(' · ')}
      </p>
      {'leaf' in certificate && (
        <p>Chromium did not provide the certificate chain for this page.</p>
      )}
      {browserCertificateEntries(certificate).map((item, index) => (
        <details
          key={item.fingerprint256 ?? index}
          open={index === 0}
          className="rounded-md border p-2"
        >
          <summary className="cursor-pointer font-medium">
            {index === 0 ? 'Site certificate' : `Issuer certificate ${index}`}
          </summary>
          <dl className="mt-2 space-y-1.5">
            {[
              ['Subject', item.subject],
              ['Issuer', item.issuer],
              ['Valid from', item.validFrom],
              ['Valid until', item.validTo],
              ['Subject alternative names', item.subjectAltName],
              ['Serial number', item.serialNumber],
              ['SHA-256 fingerprint', item.fingerprint256],
            ].map(
              ([label, value]) =>
                value && (
                  <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="select-text whitespace-pre-line break-all">{value}</dd>
                  </div>
                ),
            )}
          </dl>
        </details>
      ))}
    </section>
  )
}
