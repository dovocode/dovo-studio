import { SecretReferenceCheck as ReferenceCheck } from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import {
  decodeResult,
  agentEnvironmentNameSchema,
  defaultSecretReference,
  responses,
  secretReferenceProviders,
  type AgentSecretReferences,
  type AgentSecretReference,
} from '@dovo/protocol'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { useSelectedWorkspace } from './workspace-selector'
import {
  extractEnvVarNamesFromDotenv,
  readLastSecretProvider,
  writeLastSecretProvider,
} from './agents-refinements'

export function SecretEnvironmentEditor({
  value = {},
  onChange,
  onRefresh,
  disabled,
}: {
  value?: AgentSecretReferences
  onChange: (value: AgentSecretReferences) => void
  onRefresh: () => Promise<void>
  disabled?: boolean
}) {
  const uiText = useInterfaceText()
  const { request, connected, secretReferenceCheckSupported } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    secretReferenceCheckSupported: store.snapshot?.secretReferenceCheckSupported === true,
  }))
  const storage = (() => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : undefined
    } catch {
      return undefined
    }
  })()
  const [name, setName] = useState('')
  const [lastProvider, setLastProvider] = useState<AgentSecretReference['provider']>(() =>
    readLastSecretProvider(storage),
  )
  const [dotenvOpen, setDotenvOpen] = useState(false)
  const [dotenvText, setDotenvText] = useState('')
  const [checkingAll, setCheckingAll] = useState(false)
  const [batchCheckSummary, setBatchCheckSummary] = useState('')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [status, setStatus] = useState('')
  const update = (key: string, reference: AgentSecretReference) =>
    onChange({ ...value, [key]: reference })
  const rememberProvider = (provider: AgentSecretReference['provider']) => {
    setLastProvider(provider)
    writeLastSecretProvider(storage, provider)
  }
  const checkAllReferences = async () => {
    const entries = Object.entries(value)
    if (!entries.length || !connected || !secretReferenceCheckSupported || checkingAll) return
    setCheckingAll(true)
    setBatchCheckSummary('')
    setError('')
    let passed = 0
    const failedKeys: string[] = []
    try {
      for (const [key, reference] of entries) {
        try {
          await request('/api/agents/secrets/check', { reference }, responses.ok)
          passed += 1
        } catch {
          failedKeys.push(key)
        }
      }
      setBatchCheckSummary(
        failedKeys.length === 0
          ? `All ${passed} secret references resolved.`
          : `${passed} of ${entries.length} resolved. Failed: ${failedKeys.join(', ')}.`,
      )
    } finally {
      setCheckingAll(false)
    }
  }
  return (
    <section className="space-y-3" aria-label={uiText('Secret environment references')}>
      <p className="text-xs font-medium">{uiText('Secret environment references')}</p>
      <p className="text-xs text-muted-foreground">
        Store references here. Values are resolved on this computer at launch using its provider CLI
        login. A reference overrides a literal environment value with the same name.
      </p>
      {Object.entries(value).map(([key, reference]) => (
        <div key={key} className="space-y-2 rounded-md border p-3">
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all text-xs">{key}</code>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                const next = { ...value }
                delete next[key]
                onChange(next)
              }}
            >
              {uiText('Remove')} {key}
            </Button>
          </div>
          <ReferenceCheck reference={reference} disabled={disabled} />
          <Select
            value={reference.provider}
            disabled={disabled}
            onValueChange={(provider) => {
              const option = secretReferenceProviders.find((item) => item.id === provider)
              if (option) {
                rememberProvider(option.id)
                update(key, defaultSecretReference(option.id))
              }
            }}
          >
            <SelectTrigger aria-label={`Secret provider for ${key}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {secretReferenceProviders.map((provider) => (
                <SelectItem key={provider.id} value={provider.id}>
                  {provider.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            aria-label={`Secret reference for ${key}`}
            value={reference.reference}
            disabled={disabled}
            placeholder={
              reference.provider === 'onepassword'
                ? 'op://vault/item/field'
                : reference.provider === 'bitwarden'
                  ? uiText('Item ID')
                  : reference.provider === 'infisical'
                    ? 'SECRET_KEY'
                    : 'HOST_VARIABLE'
            }
            onChange={(event) => update(key, { ...reference, reference: event.target.value })}
          />
          {reference.provider === 'onepassword' && (
            <Input
              aria-label={`1Password account for ${key}`}
              placeholder={uiText('Account (optional)')}
              value={reference.account ?? ''}
              disabled={disabled}
              onChange={(event) =>
                update(key, { ...reference, account: event.target.value || undefined })
              }
            />
          )}
          {reference.provider === 'bitwarden' && (
            <Select
              value={reference.field ?? 'password'}
              disabled={disabled}
              onValueChange={(field) => {
                if (field === 'password' || field === 'username' || field === 'totp')
                  update(key, { ...reference, field })
              }}
            >
              <SelectTrigger aria-label={`Bitwarden field for ${key}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['password', 'username', 'totp'].map((field) => (
                  <SelectItem key={field} value={field}>
                    {field}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {reference.provider === 'infisical' && (
            <>
              <Input
                aria-label={`Infisical project for ${key}`}
                placeholder="Project ID"
                value={reference.projectId}
                disabled={disabled}
                onChange={(event) => update(key, { ...reference, projectId: event.target.value })}
              />
              <Input
                aria-label={`Infisical environment for ${key}`}
                placeholder="Environment (e.g. dev)"
                value={reference.environment}
                disabled={disabled}
                onChange={(event) => update(key, { ...reference, environment: event.target.value })}
              />
              <Input
                aria-label={`Infisical path for ${key}`}
                placeholder="Secret folder (e.g. /backend)"
                value={reference.path}
                disabled={disabled}
                onChange={(event) => update(key, { ...reference, path: event.target.value })}
              />
              <Input
                aria-label={`Infisical domain for ${key}`}
                placeholder="Domain (optional; CLI default)"
                value={reference.domain ?? ''}
                disabled={disabled}
                onChange={(event) =>
                  update(key, { ...reference, domain: event.target.value || undefined })
                }
              />
            </>
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Input
          className="min-w-0 flex-1"
          aria-label={uiText('New secret environment variable')}
          value={name}
          placeholder="API_KEY"
          disabled={disabled}
          onChange={(event) => setName(event.target.value)}
        />
        <Button
          type="button"
          size="sm"
          disabled={disabled || Object.keys(value).length >= 64}
          onClick={() => {
            const key = name.trim()
            if (
              !decodeResult(agentEnvironmentNameSchema, key).success ||
              Object.hasOwn(value, key)
            ) {
              setError(
                'Enter a unique environment variable name. Runtime credentials cannot be referenced.',
              )
              return
            }
            onChange({ ...value, [key]: defaultSecretReference(lastProvider) })
            setName('')
            setError('')
          }}
        >
          {uiText('Add reference')}
        </Button>
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled || Object.keys(value).length >= 64}
            onClick={() => setDotenvOpen((prev) => !prev)}
          >
            {dotenvOpen ? uiText('Close .env import') : uiText('Import keys from .env')}
          </Button>
          {secretReferenceCheckSupported && Object.keys(value).length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || !connected || checkingAll}
              onClick={() => void checkAllReferences()}
            >
              {checkingAll ? uiText('Checking all…') : uiText('Check all references')}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || refreshing}
            onClick={() => {
              setRefreshing(true)
              setError('')
              setStatus('')
              void onRefresh()
                .then(() => setStatus('References will be read again on the next launch.'))
                .catch((cause: unknown) =>
                  setError(cause instanceof Error ? cause.message : String(cause)),
                )
                .finally(() => setRefreshing(false))
            }}
          >
            {uiText('Refresh secret references')}
          </Button>
        </div>
        {dotenvOpen && (
          <div className="space-y-2 rounded-md border border-border-hairline bg-muted/20 p-2.5">
            <p className="text-micro text-muted-foreground">
              Paste a .env file or variable list. Only variable names are imported; values after =
              are discarded immediately and never saved.
            </p>
            <textarea
              rows={4}
              aria-label="Paste .env keys"
              placeholder={'OPENAI_API_KEY=\nDATABASE_URL='}
              className="w-full rounded-md border border-border-default bg-surface-l1 px-2.5 py-2 font-mono text-xs text-ink-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={dotenvText}
              onChange={(event) => setDotenvText(event.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled || !dotenvText.trim()}
                onClick={() => {
                  const { validKeys, skippedCount } = extractEnvVarNamesFromDotenv(dotenvText)
                  const existingCount = Object.keys(value).length
                  const remaining = Math.max(0, 64 - existingCount)
                  const toAdd = validKeys
                    .filter((key) => !Object.hasOwn(value, key))
                    .slice(0, remaining)
                  if (toAdd.length > 0) {
                    const next: Record<string, AgentSecretReference> = { ...value }
                    for (const key of toAdd) {
                      next[key] = defaultSecretReference(lastProvider)
                    }
                    onChange(next)
                  }
                  setDotenvText('')
                  setDotenvOpen(false)
                  setError('')
                  setStatus(
                    `Imported ${toAdd.length} key${toAdd.length === 1 ? '' : 's'} (values discarded${skippedCount > 0 ? `, ${skippedCount} invalid skipped` : ''}).`,
                  )
                }}
              >
                Import key names only
              </Button>
            </div>
          </div>
        )}
      </div>
      {batchCheckSummary && (
        <p role="status" className="text-xs text-muted-foreground">
          {batchCheckSummary}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-xs text-muted-foreground">
          {status}
        </p>
      )}
    </section>
  )
}
