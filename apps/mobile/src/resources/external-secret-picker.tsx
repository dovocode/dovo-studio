import { useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, TextInput, View } from 'react-native'
import type {
  ExternalSecretProviderKind,
  ExternalSecretReference,
  ExternalSecretTestResult,
} from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

export function MobileExternalSecretPicker({
  onSelect,
}: {
  onSelect: (ref: ExternalSecretReference) => void
}) {
  const uiText = useInterfaceText()
  const { connected, call } = useRuntime()
  const { colors, styles } = useTheme()
  const [provider, setProvider] = useState<ExternalSecretProviderKind>('keychain')
  const [service, setService] = useState('')
  const [account, setAccount] = useState('')
  const [opRef, setOpRef] = useState('')
  const [region, setRegion] = useState('us-east-1')
  const [secretId, setSecretId] = useState('')
  const [result, setResult] = useState<ExternalSecretTestResult>()
  const [busy, setBusy] = useState(false)

  const currentRef = (): ExternalSecretReference =>
    provider === 'keychain'
      ? { provider: 'keychain', service, account }
      : provider === '1password'
        ? { provider: '1password', reference: opRef }
        : { provider: 'aws-sm', region, secretId }

  const inputStyle = {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: colors.text,
  }

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {(['keychain', '1password', 'aws-sm'] as const).map((kind) => (
          <Pressable
            key={kind}
            onPress={() => setProvider(kind)}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: provider === kind ? colors.accent : colors.border,
            }}
          >
            <Text style={{ fontSize: 12 }}>
              {kind === 'keychain'
                ? uiText('OS Keychain')
                : kind === '1password'
                  ? uiText('1Password')
                  : uiText('AWS SM')}
            </Text>
          </Pressable>
        ))}
      </View>

      {provider === 'keychain' && (
        <>
          <TextInput
            value={service}
            onChangeText={setService}
            placeholder={uiText('Keychain service')}
            placeholderTextColor={colors.muted}
            style={inputStyle}
          />
          <TextInput
            value={account}
            onChangeText={setAccount}
            placeholder={uiText('Account name')}
            placeholderTextColor={colors.muted}
            style={inputStyle}
          />
        </>
      )}
      {provider === '1password' && (
        <TextInput
          value={opRef}
          onChangeText={setOpRef}
          placeholder={uiText('op://Vault/Item/field')}
          placeholderTextColor={colors.muted}
          style={inputStyle}
        />
      )}
      {provider === 'aws-sm' && (
        <>
          <TextInput
            value={region}
            onChangeText={setRegion}
            placeholder={uiText('us-east-1')}
            placeholderTextColor={colors.muted}
            style={inputStyle}
          />
          <TextInput
            value={secretId}
            onChangeText={setSecretId}
            placeholder={uiText('prod/api/key')}
            placeholderTextColor={colors.muted}
            style={inputStyle}
          />
        </>
      )}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Action
          secondary
          label={uiText(busy ? 'Testing…' : 'Test resolution')}
          disabled={!connected || busy}
          onPress={async () => {
            setBusy(true)
            try {
              const res = (await call(
                '/api/secrets/test-reference',
                { reference: currentRef() },
                Schema.Unknown,
              )) as ExternalSecretTestResult
              setResult(res)
            } finally {
              setBusy(false)
            }
          }}
        />
        <Action label={uiText('Save')} onPress={() => onSelect(currentRef())} />
      </View>

      {!!result && (
        <Text style={result.ok ? styles.muted : styles.error}>
          {result.ok ? `${result.hint} (${result.length})` : result.error}
        </Text>
      )}
    </View>
  )
}
