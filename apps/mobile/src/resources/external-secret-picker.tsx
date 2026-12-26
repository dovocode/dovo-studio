import { useState } from 'react'
import { externalSecretTestResultSchema } from '@dovo/protocol'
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
  const { activeId } = useRuntime()
  const { colors } = useTheme()
  const [provider, setProvider] = useState<ExternalSecretProviderKind>('keychain')
  const [service, setService] = useState('')
  const [account, setAccount] = useState('')
  const [opRef, setOpRef] = useState('')
  const [region, setRegion] = useState('us-east-1')
  const [secretId, setSecretId] = useState('')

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
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {(['keychain', '1password', 'aws-sm'] as const).map((kind) => (
          <Pressable
            key={kind}
            accessibilityRole="button"
            accessibilityState={{ selected: provider === kind }}
            onPress={() => setProvider(kind)}
            style={({ pressed }) => ({
              minHeight: 44,
              justifyContent: 'center',
              paddingHorizontal: 12,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: provider === kind ? colors.accent : colors.border,
              backgroundColor: provider === kind || pressed ? colors.selection : 'transparent',
            })}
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
            accessibilityLabel={uiText('Keychain service')}
            placeholder={uiText('Keychain service')}
            placeholderTextColor={colors.muted}
            style={inputStyle}
          />
          <TextInput
            value={account}
            onChangeText={setAccount}
            accessibilityLabel={uiText('Account name')}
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
          accessibilityLabel={uiText('Secret reference')}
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
            accessibilityLabel={`${uiText('AWS SM')} ${uiText('us-east-1')}`}
            placeholder={uiText('us-east-1')}
            placeholderTextColor={colors.muted}
            style={inputStyle}
          />
          <TextInput
            value={secretId}
            onChangeText={setSecretId}
            accessibilityLabel={uiText('Secret name')}
            placeholder={uiText('prod/api/key')}
            placeholderTextColor={colors.muted}
            style={inputStyle}
          />
        </>
      )}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <ReferenceTest key={JSON.stringify([activeId, currentRef()])} reference={currentRef()} />
        <Action label={uiText('Save')} onPress={() => onSelect(currentRef())} />
      </View>
    </View>
  )
}

function ReferenceTest({ reference }: { reference: ExternalSecretReference }) {
  const { connected, call } = useRuntime()
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [result, setResult] = useState<ExternalSecretTestResult>()
  return (
    <View style={{ flex: 1 }}>
      <Action
        secondary
        label={busy ? uiText('Testing…') : uiText('Test resolution')}
        disabled={!connected || busy}
        onPress={async () => {
          setResult(undefined)
          setBusy(true)
          setFailed(false)
          try {
            setResult(
              await call(
                '/api/secrets/test-reference',
                { reference },
                externalSecretTestResultSchema,
              ),
            )
          } catch {
            setFailed(true)
          } finally {
            setBusy(false)
          }
        }}
      />
      {failed && (
        <Text style={styles.error}>
          {uiText('Could not test this reference. Check the connection and fields.')}
        </Text>
      )}
      {result && (
        <Text style={result.ok ? styles.muted : styles.error}>
          {result.ok ? `${result.hint} (${result.length})` : result.error}
        </Text>
      )}
    </View>
  )
}
