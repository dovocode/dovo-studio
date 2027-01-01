import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { SecretReferenceCheck } from './secret-reference-check'
import {
  defaultSecretReference,
  secretReferenceProviders,
  type AgentSecretReference,
} from '@dovo/protocol'
import { FormField } from './components/form-field'
import { Input } from './components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/ui/select'

/** One host-resolved secret reference. Values are read on the runtime host only. */
export function SecretReferenceFields({
  value,
  onChange,
  disabled,
  extendedSecretsSupported,
}: {
  value: AgentSecretReference
  onChange: (value: AgentSecretReference) => void
  disabled?: boolean
  extendedSecretsSupported?: boolean
}) {
  const uiText = useInterfaceText()

  return (
    <>
      <FormField label={uiText('Secret manager')}>
        <Select
          value={value.provider}
          disabled={disabled}
          onValueChange={(provider) => {
            const option = secretReferenceProviders.find((item) => item.id === provider)
            if (option) onChange(defaultSecretReference(option.id))
          }}
        >
          <SelectTrigger aria-label={uiText('Secret manager')} className="w-full">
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
      </FormField>
      {extendedSecretsSupported === false && (
        <p className="text-micro text-muted-foreground">
          {uiText(
            'Update Dovo on this computer to resolve HashiCorp Vault, AWS Secrets Manager, and GCP Secret Manager references.',
          )}
        </p>
      )}
      <FormField
        label={
          value.provider === 'onepassword'
            ? uiText('Secret reference')
            : value.provider === 'bitwarden'
              ? uiText('Item ID')
              : value.provider === 'infisical'
                ? uiText('Secret name')
                : uiText('Host environment variable')
        }
      >
        <Input
          required
          value={value.reference}
          disabled={disabled}
          autoCapitalize="off"
          spellCheck={false}
          placeholder={
            value.provider === 'onepassword'
              ? 'op://vault/item/field'
              : value.provider === 'bitwarden'
                ? uiText('Item ID')
                : 'HOST_VARIABLE'
          }
          onChange={(event) => onChange({ ...value, reference: event.target.value })}
        />
      </FormField>
      {value.provider === 'onepassword' && (
        <FormField label={uiText('1Password account (optional)')}>
          <Input
            value={value.account ?? ''}
            disabled={disabled}
            spellCheck={false}
            onChange={(event) => onChange({ ...value, account: event.target.value || undefined })}
          />
        </FormField>
      )}
      {value.provider === 'bitwarden' && (
        <FormField label={uiText('Bitwarden field')}>
          <Select
            value={value.field ?? 'password'}
            disabled={disabled}
            onValueChange={(field) => {
              if (field === 'password' || field === 'username')
                onChange({ ...value, field: field === 'password' ? undefined : field })
            }}
          >
            <SelectTrigger aria-label={uiText('Bitwarden field')} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="password">{uiText('Password')}</SelectItem>
              <SelectItem value="username">{uiText('Username')}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      )}
      {value.provider === 'infisical' && (
        <>
          <FormField label={uiText('Infisical project ID')}>
            <Input
              required
              value={value.projectId}
              disabled={disabled}
              spellCheck={false}
              onChange={(event) => onChange({ ...value, projectId: event.target.value })}
            />
          </FormField>
          <FormField label={uiText('Infisical environment')}>
            <Input
              required
              value={value.environment}
              disabled={disabled}
              spellCheck={false}
              placeholder="dev"
              onChange={(event) => onChange({ ...value, environment: event.target.value })}
            />
          </FormField>
          <FormField label={uiText('Infisical secret folder')}>
            <Input
              required
              value={value.path}
              disabled={disabled}
              spellCheck={false}
              placeholder="/"
              onChange={(event) => onChange({ ...value, path: event.target.value })}
            />
          </FormField>
          <FormField label={uiText('Infisical domain (optional)')}>
            <Input
              type="url"
              value={value.domain ?? ''}
              disabled={disabled}
              spellCheck={false}
              placeholder={uiText('CLI default')}
              onChange={(event) => onChange({ ...value, domain: event.target.value || undefined })}
            />
          </FormField>
        </>
      )}
      <SecretReferenceCheck reference={value} disabled={disabled} />
    </>
  )
}
