import { useState } from 'react'

import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  formatExternalSecretUri,
  type CredentialField,
  type ExternalSecretReference,
  externalSecretTestResultSchema,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { Button, Input } from '@dovo/studio-ui'
import { ExternalSecretReferenceEditor } from '../external-secret-picker'

export function CredentialEditor({
  fields,
  onChange,
  disabled,
}: {
  fields: CredentialField[]
  onChange: (fields: CredentialField[]) => void
  disabled: boolean
}) {
  const uiText = useInterfaceText()
  const workspace = useWorkspace()
  const externalSecretsSupported = workspace?.snapshot?.externalSecretsSupported === true
  const [showExternalPicker, setShowExternalPicker] = useState(false)
  const [draftRef, setDraftRef] = useState<ExternalSecretReference>({
    provider: 'keychain',
    service: '',
    account: '',
  })

  const change = (index: number, patch: Partial<CredentialField>) =>
    onChange(fields.map((field, i) => (i === index ? { ...field, ...patch } : field)))
  return (
    <div className="space-y-3">
      {fields.map((field, index) => (
        <div key={index} className="space-y-2 rounded border p-3">
          <Input
            aria-label={`Credential ${index + 1} name`}
            placeholder="Name, e.g. API_KEY"
            value={field.name}
            disabled={disabled || field.saved !== undefined}
            onChange={(event) => change(index, { name: event.target.value })}
          />
          {field.saved !== undefined && !field.replacing ? (
            <p className="text-xs text-muted-foreground">{uiText('Configured · value hidden')}</p>
          ) : (
            <Input
              aria-label={`Value for ${field.name || 'new credential'}`}
              type="password"
              autoComplete="new-password"
              value={field.value}
              disabled={disabled}
              onChange={(event) => change(index, { value: event.target.value })}
            />
          )}
          <div className="flex gap-2">
            {field.saved !== undefined && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => change(index, { replacing: !field.replacing, value: '' })}
              >
                {field.replacing ? uiText('Keep saved value') : uiText('Replace')}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => onChange(fields.filter((_, i) => i !== index))}
            >
              {uiText('Remove')}
            </Button>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => onChange([...fields, { name: '', value: '', replacing: true }])}
        >
          {uiText('Add credential')}
        </Button>
        {externalSecretsSupported && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => setShowExternalPicker((prev) => !prev)}
          >
            {uiText('Use reference')}
          </Button>
        )}
      </div>
      {externalSecretsSupported && showExternalPicker && (
        <div className="space-y-2">
          <ExternalSecretReferenceEditor
            key={workspace?.activeRuntimeId}
            value={draftRef}
            onChange={setDraftRef}
            disabled={disabled}
            onTest={
              workspace?.connected
                ? (reference) =>
                    workspace.request(
                      '/api/secrets/test-reference',
                      { reference },
                      externalSecretTestResultSchema,
                    )
                : undefined
            }
          />
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange([
                ...fields,
                { name: '', value: formatExternalSecretUri(draftRef), replacing: true },
              ])
              setShowExternalPicker(false)
            }}
          >
            {uiText('Insert reference')}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {uiText('Changes take effect when you save. Remove a row to clear its saved value.')}
      </p>
    </div>
  )
}
