import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import {
  Button,
  Checkbox,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import {
  AlertTriangle,
  ArrowLeft,
  KeyRound,
  Languages,
  Link2,
  RefreshCw,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react'
import type {
  BrowserClientCertificateRequest,
  BrowserCredentialSavePrompt,
  BrowserLoadError,
  BrowserProtocolHandlerRequest,
  BrowserTranslationState,
} from '@dovo/protocol'

const TRANSLATE_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'nl', label: 'Dutch' },
  { code: 'de', label: 'German' },
  { code: 'fr', label: 'French' },
  { code: 'es', label: 'Spanish' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ko', label: 'Korean' },
] as const

function formatCertEpoch(seconds: number) {
  if (!seconds) return 'Unknown'
  try {
    return new Date(seconds * 1000).toLocaleDateString()
  } catch {
    return String(seconds)
  }
}

export function BrowserLoadErrorPage({
  loadError,
  canGoBack,
  onGoBack,
  onRetry,
  onProceedCertBypass,
  onAskAgent,
}: {
  loadError: BrowserLoadError
  canGoBack: boolean
  onGoBack: () => void
  onRetry: () => void
  onProceedCertBypass?: (host: string, fingerprint: string) => void
  onAskAgent?: () => void
}) {
  const uiText = useInterfaceText()

  const [showAdvanced, setShowAdvanced] = useState(false)
  const cert = loadError.certificate

  const copy = {
    certificate: {
      title: 'Your connection is not private',
      body: 'This server presented a TLS certificate that Chromium does not trust. Local dev servers, LAN appliances, and staging hosts often use self-signed or expired certificates.',
      Icon: ShieldAlert,
    },
    offline: {
      title: 'No internet connection',
      body: 'This computer appears to be offline. Reconnect to a network and retry.',
      Icon: WifiOff,
    },
    dns: {
      title: 'Server not found',
      body: 'The hostname could not be resolved. Check the address, VPN, or local DNS settings.',
      Icon: AlertTriangle,
    },
    timeout: {
      title: 'Connection timed out',
      body: 'The server took too long to respond. Confirm it is running and reachable.',
      Icon: AlertTriangle,
    },
    connection: {
      title: 'Could not connect to server',
      body: 'The connection was refused or interrupted. Confirm the server and port are listening.',
      Icon: AlertTriangle,
    },
    other: {
      title: 'This page could not be loaded',
      body: 'Chromium encountered an error while loading this address.',
      Icon: AlertTriangle,
    },
  }[loadError.category]

  const Icon = copy.Icon

  return (
    <div
      className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background p-6"
      role="alert"
    >
      <div className="w-full max-w-lg space-y-4 rounded-[var(--radius-overlay)] border border-border-hairline bg-surface-l4 p-6 shadow-[var(--skin-shadow-elevation-3)]">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-destructive/10 p-2.5 text-destructive">
            <Icon size={20} />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-base font-semibold">{copy.title}</h2>
            <p className="text-xs text-muted-foreground">{copy.body}</p>
            <p className="wrap-anywhere pt-1 font-mono text-micro text-muted-foreground">
              {loadError.url} · {loadError.errorDescription} ({loadError.errorCode})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canGoBack && (
            <Button type="button" size="sm" variant="default" onClick={onGoBack}>
              <ArrowLeft size={14} />
              Go back
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={canGoBack ? 'outline' : 'default'}
            onClick={onRetry}
          >
            <RefreshCw size={14} />
            {uiText('Retry')}
          </Button>
          {cert && onProceedCertBypass && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowAdvanced((value) => !value)}
            >
              {showAdvanced ? uiText('Hide details') : uiText('Advanced')}
            </Button>
          )}
          {onAskAgent && (
            <Button type="button" size="sm" variant="ghost" onClick={onAskAgent}>
              Ask agent to debug
            </Button>
          )}
        </div>

        {cert && showAdvanced && onProceedCertBypass && (
          <div className="space-y-3 rounded-xl border border-status-warning/30 bg-status-warning/5 p-3.5 text-xs">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">Host</dt>
              <dd className="font-mono">{cert.host}</dd>
              <dt className="text-muted-foreground">Subject</dt>
              <dd className="wrap-anywhere">{cert.subjectName}</dd>
              <dt className="text-muted-foreground">Issuer</dt>
              <dd className="wrap-anywhere">
                {cert.issuerName}
                {cert.selfSigned ? ' (self-signed)' : ''}
              </dd>
              <dt className="text-muted-foreground">Validity</dt>
              <dd>
                {formatCertEpoch(cert.validStart)} – {formatCertEpoch(cert.validExpiry)}
              </dd>
              <dt className="text-muted-foreground">Fingerprint</dt>
              <dd className="wrap-anywhere font-mono text-micro">{cert.fingerprint}</dd>
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-status-warning/20 pt-2.5">
              <span className="text-micro text-muted-foreground">
                Bypass applies only to this host, certificate fingerprint, and browser session. You
                can revoke it anytime in Site Controls.
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onProceedCertBypass(cert.host, cert.fingerprint)}
              >
                Proceed to {cert.host} (this session)
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function BrowserClientCertDialog({
  request,
  onRespond,
}: {
  request: BrowserClientCertificateRequest
  onRespond: (id: string, fingerprint?: string, remember?: boolean) => void
}) {
  const uiText = useInterfaceText()

  const [selected, setSelected] = useState(request.certificates[0]?.fingerprint ?? '')
  const [remember, setRemember] = useState(true)

  return (
    <div
      className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-background/95 p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Select client certificate"
    >
      <div className="flex max-h-full w-full max-w-lg flex-col gap-4 overflow-hidden rounded-[var(--radius-overlay)] border border-border-hairline bg-surface-l4 p-6 shadow-[var(--skin-shadow-elevation-3)]">
        <div className="shrink-0 space-y-1">
          <h2 className="text-base font-semibold">Select a client certificate</h2>
          <p className="text-xs text-muted-foreground">
            <span className="font-mono text-foreground">{request.origin}</span> requested a client
            certificate for mutual TLS authentication.
          </p>
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          {request.certificates.map((cert) => {
            const active = selected === cert.fingerprint
            return (
              <button
                key={cert.fingerprint}
                type="button"
                onClick={() => setSelected(cert.fingerprint)}
                className={`w-full rounded-xl border p-3 text-left text-xs transition-colors ${
                  active ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40'
                }`}
              >
                <div className="font-medium">{cert.subjectName}</div>
                <div className="text-muted-foreground">Issued by {cert.issuerName}</div>
                <div className="mt-1 font-mono text-micro text-muted-foreground">
                  Serial {cert.serialNumber || '-'} · Valid {formatCertEpoch(cert.validStart)} to{' '}
                  {formatCertEpoch(cert.validExpiry)}
                </div>
              </button>
            )
          })}
        </div>

        <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={remember}
            onCheckedChange={(checked) => setRemember(checked === true)}
          />
          Remember this certificate for {request.origin} in this session
        </label>

        <div className="flex shrink-0 justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onRespond(request.id, undefined, false)}
          >
            {uiText('Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="default"
            disabled={!selected}
            onClick={() => onRespond(request.id, selected, remember)}
          >
            Use certificate
          </Button>
        </div>
      </div>
    </div>
  )
}

export function BrowserActionBanners({
  credentialPrompt,
  onRespondCredential,
  protocolRequest,
  onRespondProtocol,
  translateOpen,
  translation,
  translateBusy,
  translateError,
  targetLanguage,
  onTargetLanguageChange,
  onTranslate,
  onRestoreTranslation,
  onCloseTranslate,
}: {
  credentialPrompt?: BrowserCredentialSavePrompt
  onRespondCredential: (id: string, decision: 'save' | 'dismiss' | 'never') => void
  protocolRequest?: BrowserProtocolHandlerRequest
  onRespondProtocol: (id: string, allow: boolean) => void
  translateOpen: boolean
  translation?: BrowserTranslationState
  translateBusy: boolean
  translateError: string
  targetLanguage: string
  onTargetLanguageChange: (code: string) => void
  onTranslate: () => void
  onRestoreTranslation: () => void
  onCloseTranslate: () => void
}) {
  const uiText = useInterfaceText()

  if (!credentialPrompt && !protocolRequest && !translateOpen && !translation?.active) return null

  return (
    <div className="flex shrink-0 flex-col gap-1 border-b bg-muted/20 px-3 py-1.5 text-xs">
      {credentialPrompt && (
        <div className="flex flex-wrap items-center gap-2" role="region" aria-label="Save login">
          <KeyRound size={14} className="shrink-0 text-primary" />
          <span className="min-w-0 flex-1 truncate">
            {credentialPrompt.isUpdate ? 'Update saved login' : 'Save login'} for{' '}
            <strong className="font-medium">{credentialPrompt.username}</strong> on{' '}
            <span className="font-mono text-micro">{credentialPrompt.origin}</span>?
          </span>
          <Button
            type="button"
            size="sm"
            variant="default"
            className="h-6 px-2.5 text-xs"
            onClick={() => onRespondCredential(credentialPrompt.id, 'save')}
          >
            {credentialPrompt.isUpdate ? 'Update' : uiText('Save')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 px-2 text-xs"
            onClick={() => onRespondCredential(credentialPrompt.id, 'never')}
          >
            {uiText('Never')}
          </Button>
          <IconButton
            type="button"
            label="Dismiss save login"
            className="size-6"
            onClick={() => onRespondCredential(credentialPrompt.id, 'dismiss')}
          >
            <X size={13} />
          </IconButton>
        </div>
      )}

      {protocolRequest && (
        <div
          className="flex flex-wrap items-center gap-2"
          role="region"
          aria-label="Protocol handler request"
        >
          <Link2 size={14} className="shrink-0 text-primary" />
          <span className="min-w-0 flex-1 truncate">
            Allow <span className="font-mono text-micro">{protocolRequest.origin}</span> to open{' '}
            <strong className="font-medium">{protocolRequest.scheme}:</strong> links?
          </span>
          <Button
            type="button"
            size="sm"
            variant="default"
            className="h-6 px-2.5 text-xs"
            onClick={() => onRespondProtocol(protocolRequest.id, true)}
          >
            Allow
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 px-2 text-xs"
            onClick={() => onRespondProtocol(protocolRequest.id, false)}
          >
            Block
          </Button>
        </div>
      )}

      {(translateOpen || translation?.active) && (
        <div
          className="flex flex-wrap items-center gap-2"
          role="region"
          aria-label="Translate page"
        >
          <Languages size={14} className="shrink-0 text-primary" />
          <span className="font-medium">Translate page</span>
          <Select value={targetLanguage} onValueChange={onTargetLanguageChange}>
            <SelectTrigger aria-label="Translate to" className="h-6 w-32 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TRANSLATE_LANGUAGES.map((lang) => (
                <SelectItem key={lang.code} value={lang.code}>
                  {lang.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="sm"
            variant="default"
            className="h-6 px-2.5 text-xs"
            disabled={translateBusy}
            onClick={onTranslate}
          >
            {translateBusy ? 'Translating…' : 'Translate'}
          </Button>
          {translation?.active && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 text-xs"
              disabled={translateBusy}
              onClick={onRestoreTranslation}
            >
              Show original ({translation.translatedNodes})
            </Button>
          )}
          {translateError && <span className="text-destructive">{translateError}</span>}
          <IconButton
            type="button"
            label="Close translate bar"
            className="ml-auto size-6"
            onClick={onCloseTranslate}
          >
            <X size={13} />
          </IconButton>
        </div>
      )}
    </div>
  )
}
