import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import type {
  ExternalSecretProviderKind,
  ExternalSecretReference,
  ExternalSecretTestResult,
} from '@dovo/protocol'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'

export function ExternalSecretReferenceEditor({
  value,
  onChange,
  onTest,
  disabled,
}: {
  value?: ExternalSecretReference
  onChange: (next: ExternalSecretReference) => void
  onTest?: (ref: ExternalSecretReference) => Promise<ExternalSecretTestResult>
  disabled?: boolean
}) {
  const uiText = useInterfaceText()

  const [provider, setProvider] = useState<ExternalSecretProviderKind>(
    value?.provider ?? 'keychain',
  )
  const [service, setService] = useState(value?.provider === 'keychain' ? value.service : '')
  const [account, setAccount] = useState(value?.provider === 'keychain' ? value.account : '')
  const [opRef, setOpRef] = useState(value?.provider === '1password' ? value.reference : '')
  const [region, setRegion] = useState(value?.provider === 'aws-sm' ? value.region : 'us-east-1')
  const [secretId, setSecretId] = useState(value?.provider === 'aws-sm' ? value.secretId : '')
  const [jsonKey, setJsonKey] = useState(value?.provider === 'aws-sm' ? (value.jsonKey ?? '') : '')
  const buildRef = (
    p: ExternalSecretProviderKind = provider,
    s = service,
    a = account,
    o = opRef,
    r = region,
    sid = secretId,
    jk = jsonKey,
  ): ExternalSecretReference => {
    if (p === 'keychain') return { provider: 'keychain', service: s, account: a }
    if (p === '1password') return { provider: '1password', reference: o }
    return {
      provider: 'aws-sm',
      region: r,
      secretId: sid,
      ...(jk.trim() ? { jsonKey: jk.trim() } : {}),
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/20 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium">
          <KeyRound className="size-3.5 text-primary" />
          External secret provider
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(['keychain', '1password', 'aws-sm'] as const).map((kind) => (
            <Button
              key={kind}
              type="button"
              size="sm"
              aria-pressed={provider === kind}
              variant={provider === kind ? 'default' : 'outline'}
              disabled={disabled}
              onClick={() => {
                setProvider(kind)
                onChange(buildRef(kind))
              }}
            >
              {kind === 'keychain'
                ? uiText('OS Keychain')
                : kind === '1password'
                  ? uiText('1Password')
                  : uiText('AWS SM')}
            </Button>
          ))}
        </div>
      </div>

      {provider === 'keychain' && (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <Input
            aria-label={uiText('Keychain service')}
            value={service}
            onChange={(e) => {
              setService(e.target.value)
              onChange(buildRef('keychain', e.target.value, account))
            }}
            placeholder={uiText('Keychain service')}
            className="h-7 text-xs"
            disabled={disabled}
          />
          <Input
            aria-label={uiText('Account name')}
            value={account}
            onChange={(e) => {
              setAccount(e.target.value)
              onChange(buildRef('keychain', service, e.target.value))
            }}
            placeholder={uiText('Account name')}
            className="h-7 text-xs"
            disabled={disabled}
          />
        </div>
      )}

      {provider === '1password' && (
        <Input
          aria-label="1Password secret reference"
          value={opRef}
          onChange={(e) => {
            setOpRef(e.target.value)
            onChange(buildRef('1password', service, account, e.target.value))
          }}
          placeholder="op://Vault/Item/field"
          className="h-7 text-xs"
          disabled={disabled}
        />
      )}

      {provider === 'aws-sm' && (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
          <Input
            aria-label="AWS region"
            value={region}
            onChange={(e) => {
              setRegion(e.target.value)
              onChange(
                buildRef('aws-sm', service, account, opRef, e.target.value, secretId, jsonKey),
              )
            }}
            placeholder={uiText('us-east-1')}
            className="h-7 text-xs"
            disabled={disabled}
          />
          <Input
            aria-label="Secret ID"
            value={secretId}
            onChange={(e) => {
              setSecretId(e.target.value)
              onChange(buildRef('aws-sm', service, account, opRef, region, e.target.value, jsonKey))
            }}
            placeholder="prod/api/key"
            className="h-7 text-xs"
            disabled={disabled}
          />
          <Input
            aria-label="Optional JSON key"
            value={jsonKey}
            onChange={(e) => {
              setJsonKey(e.target.value)
              onChange(
                buildRef('aws-sm', service, account, opRef, region, secretId, e.target.value),
              )
            }}
            placeholder="Optional JSON key"
            className="h-7 text-xs"
            disabled={disabled}
          />
        </div>
      )}

      {onTest && (
        <ReferenceTest
          key={JSON.stringify(buildRef())}
          disabled={disabled}
          check={() => onTest(buildRef())}
        />
      )}
    </div>
  )
}

function ReferenceTest({
  check,
  disabled,
}: {
  check: () => Promise<ExternalSecretTestResult>
  disabled?: boolean
}) {
  const uiText = useInterfaceText()
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<ExternalSecretTestResult>()
  const [failed, setFailed] = useState(false)
  return (
    <div className="flex items-center justify-between gap-2 pt-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || testing}
        onClick={async () => {
          setTestResult(undefined)
          setFailed(false)
          setTesting(true)
          try {
            setTestResult(await check())
          } catch {
            setFailed(true)
          } finally {
            setTesting(false)
          }
        }}
      >
        {testing ? uiText('Testing…') : uiText('Test resolution')}
      </Button>
      {failed && (
        <span role="alert">
          {uiText('Could not test this reference. Check the connection and fields.')}
        </span>
      )}
      {testResult && (
        <span role="status" className={testResult.ok ? 'text-status-success' : 'text-destructive'}>
          {testResult.ok
            ? `Resolved (${testResult.hint}, ${testResult.length} chars)`
            : testResult.error}
        </span>
      )}
    </div>
  )
}
