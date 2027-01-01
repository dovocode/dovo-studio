import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { View } from 'react-native'
import {
  browserSearchBangTriggerPattern,
  browserSearchProviders,
  browserSearchEngineSchema,
  customBrowserSearchBangSchema,
  customBrowserSearchBangsSchema,
  decodeResult,
  normalizeBrowserSearchBangTrigger,
  type BrowserSearchEngine,
  type CustomBrowserSearchBang,
} from '@dovo/protocol'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { Action } from '../ui/controls/action'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

export function BrowserSearchSettings({
  value,
  disabled,
  onSave,
  customBangs,
  onSaveCustomBangs,
}: {
  value?: BrowserSearchEngine
  disabled: boolean
  onSave: (search: BrowserSearchEngine) => Promise<void>
  customBangs?: readonly CustomBrowserSearchBang[]
  onSaveCustomBangs?: (next: CustomBrowserSearchBang[]) => void
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()
  const [engine, setEngine] = useState<BrowserSearchEngine['engine']>(value?.engine ?? 'google')
  const [url, setUrl] = useState(value?.engine === 'custom' ? value.url : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [bangTrigger, setBangTrigger] = useState('')
  const [bangName, setBangName] = useState('')
  const [bangUrl, setBangUrl] = useState('')
  const [bangError, setBangError] = useState('')
  const search: BrowserSearchEngine = engine === 'custom' ? { engine, url: url.trim() } : { engine }
  const valid = decodeResult(browserSearchEngineSchema, search).success
  const changed = JSON.stringify(search) !== JSON.stringify(value ?? { engine: 'google' })
  const normalizedTrigger = normalizeBrowserSearchBangTrigger(bangTrigger)
  const existingCustomBangs = customBangs ?? []
  const duplicateTrigger = Boolean(
    normalizedTrigger && existingCustomBangs.some((item) => item.trigger === normalizedTrigger),
  )
  const bangCandidate = {
    trigger: normalizedTrigger,
    name: bangName.trim(),
    url: bangUrl.trim(),
  }
  const canAddBang =
    Boolean(onSaveCustomBangs) &&
    existingCustomBangs.length < 128 &&
    !duplicateTrigger &&
    browserSearchBangTriggerPattern.test(normalizedTrigger) &&
    decodeResult(customBrowserSearchBangSchema, bangCandidate).success
  return (
    <View style={{ gap: 8 }}>
      <Choice
        label={uiText('Default search engine')}
        value={engine}
        disabled={disabled || busy}
        items={[...browserSearchProviders, { id: 'custom', name: uiText('Custom URL') }]}
        onChange={(id) => {
          if (id === 'custom') setEngine(id)
          else {
            const provider = browserSearchProviders.find((provider) => provider.id === id)
            if (provider) setEngine(provider.id)
          }
          setError('')
        }}
      />
      {engine === 'custom' && (
        <>
          <Field
            label={uiText('Search URL')}
            value={url}
            onChangeText={setUrl}
            placeholder="https://example.com/search?q=%s"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!disabled && !busy}
          />
          <Text style={valid ? styles.muted : styles.error}>
            <InterfaceText>
              {'Use an HTTP or HTTPS URL containing %s for the search term, without credentials.'}
            </InterfaceText>
          </Text>
        </>
      )}
      {changed && (
        <Action
          label={busy ? uiText('Saving search engine…') : uiText('Save search engine')}
          disabled={disabled || busy || !valid}
          onPress={() => {
            setBusy(true)
            setError('')
            void onSave(search)
              .catch((cause: unknown) =>
                setError(cause instanceof Error ? cause.message : String(cause)),
              )
              .finally(() => setBusy(false))
          }}
        />
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Text style={styles.muted}>
        <InterfaceText>
          {
            'Type shortcuts like !gh, !mdn, !w, or !yt in the address bar to search a site directly.'
          }
        </InterfaceText>
      </Text>
      {onSaveCustomBangs && (
        <View style={{ gap: 8, paddingTop: 4 }}>
          <Text style={styles.title}>
            <InterfaceText>{'Search bangs'}</InterfaceText>
          </Text>
          {existingCustomBangs.map((bang) => (
            <View key={bang.trigger} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.text}>{`!${bang.trigger} · ${bang.name}`}</Text>
                <Text numberOfLines={1} style={styles.muted}>
                  {bang.url}
                </Text>
              </View>
              <Action
                secondary
                label={uiText('Remove')}
                onPress={() => {
                  const next = existingCustomBangs.filter((item) => item.trigger !== bang.trigger)
                  onSaveCustomBangs(next)
                }}
              />
            </View>
          ))}
          <Field
            label={uiText('Custom shortcut')}
            value={bangTrigger}
            onChangeText={(text) => {
              setBangTrigger(text)
              setBangError('')
            }}
            placeholder="!g"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Field
            label={uiText('Site name')}
            value={bangName}
            onChangeText={(text) => {
              setBangName(text)
              setBangError('')
            }}
            placeholder={uiText('Site name')}
          />
          <Field
            label={uiText('Bang search URL')}
            value={bangUrl}
            onChangeText={(text) => {
              setBangUrl(text)
              setBangError('')
            }}
            placeholder="https://example.com/search?q=%s"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Action
            secondary
            label={uiText('Add bang')}
            disabled={!canAddBang}
            onPress={() => {
              const parsed = decodeResult(customBrowserSearchBangsSchema, [
                ...existingCustomBangs,
                bangCandidate,
              ])
              if (!parsed.success) {
                setBangError(
                  uiText(
                    'Use an HTTP or HTTPS URL containing %s for the search term, without credentials.',
                  ),
                )
                return
              }
              onSaveCustomBangs(parsed.data)
              setBangTrigger('')
              setBangName('')
              setBangUrl('')
              setBangError('')
            }}
          />
          {!!bangError && <Text style={styles.error}>{bangError}</Text>}
        </View>
      )}
    </View>
  )
}
