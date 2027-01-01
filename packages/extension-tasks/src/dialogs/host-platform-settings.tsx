import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  sameWorkspaceFields,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useEffect, useMemo, useState } from 'react'
import { errorText } from '../error-text'
import {
  HookSummaryPanel,
  HostProfilePanel,
  OrchestratorDualModelPanel,
  OtlpExportPanel,
  SupervisedSidecarsPanel,
  VoiceAndAuditPanel,
} from './competitive-settings-panels'
import { auditCsvResponse, createHostSettings } from './host-settings-requests'

function selectHostPlatform({ request, connected, snapshot }: WorkspaceContextValue) {
  return {
    request,
    connected,
    hasSnapshot: !!snapshot,
    pairing: snapshot?.dualModelOrchestratorSupported === true,
    sidecars: snapshot?.sidecarsSupported === true,
    profile: snapshot?.hostProfileAndAuditExportSupported === true,
    otlp: snapshot?.otlpExportSupported === true,
    hooks:
      snapshot?.managedHooksSupported === true &&
      snapshot.strictPluginSourcePolicySupported === true,
  }
}

export function HostPlatformSettings() {
  const uiText = useInterfaceText()
  const { request, connected, hasSnapshot, ...supported } = useWorkspaceSelector(
    selectHostPlatform,
    sameWorkspaceFields,
  )
  const settings = useMemo(() => createHostSettings(request), [request])
  const { pairing, sidecars, profile, otlp, hooks } = supported
  useEffect(() => {
    if (!connected) return
    if (pairing) void settings.pairing.load()
    if (sidecars) void settings.sidecars.load()
    if (profile) {
      void settings.profile.load()
      void settings.voice.load()
    }
    if (otlp) void settings.otlp.load()
    if (hooks) void settings.hooks.load()
  }, [settings, connected, pairing, sidecars, profile, otlp, hooks])

  if (!Object.values(supported).some(Boolean))
    return (
      <p role="status" className="text-muted-foreground">
        {hasSnapshot
          ? uiText('Update Dovo on this computer to change its pairing and host settings.')
          : uiText('Connect to this computer to change its pairing and host settings.')}
      </p>
    )
  return (
    <div className="space-y-3 pr-1">
      {pairing && <OrchestratorDualModelPanel setting={settings.pairing} connected={connected} />}
      {sidecars && <SupervisedSidecarsPanel setting={settings.sidecars} connected={connected} />}
      {profile && (
        <>
          <HostProfilePanel setting={settings.profile} connected={connected} />
          <VoiceAndAuditPanel
            setting={settings.voice}
            connected={connected}
            auditExport={<AuditExport request={request} connected={connected} />}
          />
        </>
      )}
      {otlp && <OtlpExportPanel setting={settings.otlp} connected={connected} />}
      {hooks && <HookSummaryPanel setting={settings.hooks} connected={connected} />}
    </div>
  )
}

function AuditExport({
  request,
  connected,
}: {
  request: WorkspaceContextValue['request']
  connected: boolean
}) {
  const uiText = useInterfaceText()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ copied: true } | { error: string } | null>(null)
  const copyAuditCsv = async () => {
    setBusy(true)
    setResult(null)
    try {
      const { csv } = await request('/api/diagnostics/audit-csv', { rows: [] }, auditCsvResponse)
      await copyTextToClipboard(csv)
      setResult({ copied: true })
    } catch (cause) {
      setResult({ error: errorText(cause) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <span className="font-medium text-foreground">{uiText('Audit trail')}</span>
      <div className="flex flex-wrap items-center gap-2">
        {result &&
          ('error' in result ? (
            <p role="alert" className="min-w-0 break-words text-destructive">
              {uiText('Could not copy the audit trail: {value0}', { value0: result.error })}
            </p>
          ) : (
            <p role="status" className="text-muted-foreground">
              {uiText('Audit CSV copied to clipboard.')}
            </p>
          ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!connected}
          loading={busy}
          onClick={() => void copyAuditCsv()}
        >
          {uiText('Copy audit trail CSV')}
        </Button>
      </div>
    </>
  )
}
