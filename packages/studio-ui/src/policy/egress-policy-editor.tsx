import { useState } from 'react'
import { evaluateEgressRequest, type EgressPolicy } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { SegmentedControl } from '@dovo/web-ui/primitives'
import { FormField } from '../components/form-field'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Switch } from '../components/ui/switch'
import { Textarea } from '../components/ui/textarea'
import {
  applyEgressDraft,
  domainIssue,
  domainLimit,
  egressDraftChanged,
  egressPolicyDraft,
  type EgressPolicyDraft,
} from './egress-policy-draft'

const modeText = {
  off: 'Every host is allowed. Blocked hosts still apply.',
  allowlisted: 'Allowed hosts connect. Other hosts need your approval.',
  strict: 'Only allowed hosts connect. Other hosts are blocked.',
} as const satisfies Record<EgressPolicy['mode'], string>
const decisionText = {
  allowed: { label: 'Allowed', variant: 'success' },
  prompted: { label: 'Asks you first', variant: 'warning' },
  blocked: { label: 'Blocked', variant: 'danger' },
} as const

export function EgressPolicyEditor({
  policy,
  connected,
  onSave,
}: {
  policy: EgressPolicy
  connected: boolean
  onSave: (policy: EgressPolicy) => Promise<void>
}) {
  const uiText = useInterfaceText()
  /** Only the edit is kept, so an update from another device shows when nothing is edited. */
  const [edited, setEdited] = useState<EgressPolicyDraft>()
  const [host, setHost] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const draft = edited ?? egressPolicyDraft(policy)
  const change = (updates: Partial<EgressPolicyDraft>) => setEdited({ ...draft, ...updates })
  const changed = egressDraftChanged(policy, draft)
  const issueText = (value: string) => {
    const issue = domainIssue(value)
    if (!issue) return undefined
    return issue.kind === 'too-many'
      ? uiText('Use at most {value0} hosts.', { value0: domainLimit })
      : uiText('"{value0}" is not a host name. Leave out http:// and paths.', {
          value0: issue.entry,
        })
  }
  const allowedIssue = issueText(draft.allowedDomains)
  const blockedIssue = issueText(draft.blockedDomains)
  const next = applyEgressDraft(policy, draft)
  const check = host.trim()
    ? evaluateEgressRequest(next, { host: host.trim(), protocol: 'http' }).decision
    : undefined
  const save = async () => {
    setSaving(true)
    setError('')
    try {
      await onSave(next)
      setEdited(undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }
  return (
    <form
      aria-label={uiText('Network rules')}
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (connected && changed && !allowedIssue && !blockedIssue && !saving) void save()
      }}
    >
      <div className="grid gap-2">
        <SegmentedControl
          label={uiText('Network rule mode')}
          value={draft.mode}
          onValueChange={(mode) => change({ mode })}
          options={[
            { value: 'off', label: uiText('Off') },
            { value: 'allowlisted', label: uiText('Ask for new hosts') },
            { value: 'strict', label: uiText('Allowed hosts only') },
          ]}
        />
        <p className="text-xs text-muted-foreground">{uiText(modeText[draft.mode])}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={uiText('Allowed hosts, one per line')} error={allowedIssue}>
          <Textarea
            rows={5}
            spellCheck={false}
            value={draft.allowedDomains}
            aria-invalid={!!allowedIssue}
            onChange={(event) => change({ allowedDomains: event.target.value })}
          />
        </FormField>
        <FormField label={uiText('Blocked hosts, one per line')} error={blockedIssue}>
          <Textarea
            rows={5}
            spellCheck={false}
            value={draft.blockedDomains}
            aria-invalid={!!blockedIssue}
            onChange={(event) => change({ blockedDomains: event.target.value })}
          />
        </FormField>
      </div>
      <label className="flex items-center justify-between gap-3 text-xs">
        <span>
          <span className="block font-medium">{uiText('Allow LAN and VPN addresses')}</span>
          <span className="text-muted-foreground">
            {uiText('Includes HTTP on your local network, Tailscale and NetBird.')}
          </span>
        </span>
        <Switch
          checked={draft.allowLocalNetwork}
          onCheckedChange={(allowLocalNetwork) => change({ allowLocalNetwork })}
          aria-label={uiText('Allow LAN and VPN addresses')}
        />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <FormField label={uiText('Test a host')}>
          <Input
            value={host}
            spellCheck={false}
            placeholder="registry.npmjs.org"
            onChange={(event) => setHost(event.target.value)}
          />
        </FormField>
        {check && (
          <Badge role="status" variant={decisionText[check].variant} data-egress-decision={check}>
            {uiText(decisionText[check].label)}
          </Badge>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          size="sm"
          loading={saving}
          disabled={!connected || !changed || !!allowedIssue || !!blockedIssue || saving}
        >
          {uiText('Save rules')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!changed || saving}
          onClick={() => setEdited(undefined)}
        >
          {uiText('Discard changes')}
        </Button>
        {!connected && (
          <span className="text-xs text-muted-foreground">
            {uiText('Your edits stay here. Reconnect to save them.')}
          </span>
        )}
      </div>
    </form>
  )
}
