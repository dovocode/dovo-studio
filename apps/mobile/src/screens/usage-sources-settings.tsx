import { randomUUID } from 'expo-crypto'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  customHttpQuotaResponseSchema,
  preferenceSaveInput,
  runtimeComputerName,
  runtimePreferencesSchema,
  type CustomHttpQuotaSnapshot,
  type CustomHttpQuotaSource,
  type RuntimeOverview,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameArrayBy, useSelectedRuntime } from '../runtime/connection/selector'
import { Text } from '../ui/content/text'
import { useAction } from '../ui/controls/use-action'
import { SettingsAction as Action, SettingsField as Field } from './settings-controls'
import { SettingsGroup, SettingsSwitchRow, settingsInset } from './settings-group'
import { useSettingsTheme } from './settings-theme'
import { addUsageSource } from './usage-sources'

/** Settings → Usage & limits → Limits: quota pages of the person's own services. */
export function UsageSources({ computer }: { computer: string }) {
  const uiText = useInterfaceText()
  const hosts = useSelectedRuntime(
    runtimeProvider,
    (runtime) =>
      runtime.overviews.filter(
        (entry) =>
          (computer === 'all' || entry.profile.id === computer) &&
          entry.snapshot?.customHttpQuotaSupported,
      ),
    (a, b) =>
      sameArrayBy(
        a,
        b,
        (left, right) =>
          left.profile === right.profile &&
          left.connected === right.connected &&
          left.snapshot?.runtimeHost === right.snapshot?.runtimeHost,
      ),
  )
  if (!hosts.length) return null
  return (
    <SettingsGroup
      title={uiText('Custom usage sources')}
      footer={uiText(
        'The computer reads each address and shows its quota with your other limits. For a protected address, enter the name of an environment variable on that computer. Do not enter the secret itself.',
      )}
    >
      {hosts.map((entry) => (
        <ComputerSources key={entry.profile.id} entry={entry} />
      ))}
    </SettingsGroup>
  )
}

const emptyDraft = { label: '', url: '', secretName: '' }

function ComputerSources({ entry }: { entry: RuntimeOverview }) {
  const uiText = useInterfaceText()
  const { styles } = useSettingsTheme()
  const readRuntime = useSelectedRuntime(runtimeProvider, (runtime) => runtime.readRuntime)
  const { act, busy, error } = useAction()
  const [sources, setSources] = useState<CustomHttpQuotaSource[]>()
  const [results, setResults] = useState<CustomHttpQuotaSnapshot[]>([])
  const [draft, setDraft] = useState(emptyDraft)
  const [problem, setProblem] = useState('')
  const { profile, connected } = entry
  const name = runtimeComputerName(entry)
  useEffect(() => {
    if (!connected) return
    let active = true
    void readRuntime(profile, '/api/runtime/preferences/read', {}, runtimePreferencesSchema).then(
      (preferences) => active && setSources(preferences.customHttpQuotaSources),
      (cause: unknown) => active && setProblem(String(cause)),
    )
    return () => {
      active = false
    }
  }, [profile, connected, readRuntime])

  /** Reads the saved list again first, so a source from another device is kept. */
  const save = async (change: (current: CustomHttpQuotaSource[]) => CustomHttpQuotaSource[]) => {
    const latest = await readRuntime(
      profile,
      '/api/runtime/preferences/read',
      {},
      runtimePreferencesSchema,
    )
    const saved = await readRuntime(
      profile,
      '/api/runtime/preferences/save',
      preferenceSaveInput(
        { customHttpQuotaSources: change(latest.customHttpQuotaSources) },
        latest,
        entry.snapshot?.preferenceCompareSupported,
      ),
      runtimePreferencesSchema,
    )
    setSources(saved.customHttpQuotaSources)
  }
  const add = () => {
    const id = randomUUID()
    const next = addUsageSource(sources ?? [], { ...draft, id })
    if ('problem' in next) {
      setProblem(
        next.problem === 'name'
          ? uiText('Enter a name.')
          : next.problem === 'address'
            ? uiText('Enter an address that starts with http:// or https://.')
            : next.problem === 'duplicate'
              ? uiText('This address is already in the list.')
              : uiText('A computer can keep up to 16 usage sources.'),
      )
      return
    }
    setProblem('')
    act(async () => {
      await save((current) => {
        const merged = addUsageSource(current, { ...draft, id })
        return 'sources' in merged ? merged.sources : current
      })
      setDraft(emptyDraft)
    })
  }
  const disabled = busy || !connected || !sources
  return (
    <View style={{ paddingVertical: 8, gap: 4 }}>
      <Text style={[styles.text, { paddingHorizontal: settingsInset }]}>{name}</Text>
      {!connected && (
        <Text style={[styles.muted, { paddingHorizontal: settingsInset }]}>
          {uiText('This computer is offline. Reconnect to load and change its preferences.')}
        </Text>
      )}
      {sources?.map((source) => {
        const result = results.find((item) => item.sourceId === source.id)
        return (
          <View key={source.id}>
            <SettingsSwitchRow
              label={source.label}
              value={source.enabled}
              disabled={disabled}
              onValueChange={(enabled) =>
                act(() =>
                  save((current) =>
                    current.map((item) => (item.id === source.id ? { ...item, enabled } : item)),
                  ),
                )
              }
            />
            <View style={{ paddingHorizontal: settingsInset, gap: 2 }}>
              <Text style={styles.muted}>{source.url}</Text>
              {result && (
                <Text style={result.ok ? styles.muted : styles.error}>
                  {result.error ??
                    result.summary ??
                    (result.usedPercent === undefined
                      ? uiText('The address answered without a quota.')
                      : uiText('{value0}% used', { value0: Math.round(result.usedPercent) }))}
                </Text>
              )}
              <Action
                secondary
                destructive
                label={uiText('Remove {value0}', { value0: source.label })}
                disabled={disabled}
                onPress={() =>
                  act(() => save((current) => current.filter((item) => item.id !== source.id)))
                }
              />
            </View>
          </View>
        )
      })}
      {!!sources?.some((source) => source.enabled) && (
        <View style={{ paddingHorizontal: settingsInset }}>
          <Action
            secondary
            label={uiText('Check now')}
            disabled={disabled}
            onPress={() =>
              act(async () => {
                const response = await readRuntime(
                  profile,
                  '/api/usage/custom-http-quota',
                  {},
                  customHttpQuotaResponseSchema,
                )
                setResults(response.snapshots)
              })
            }
          />
        </View>
      )}
      <Field
        label={uiText('Name')}
        maxLength={120}
        value={draft.label}
        editable={!disabled}
        onChangeText={(label) => setDraft((current) => ({ ...current, label }))}
      />
      <Field
        label={uiText('Address')}
        maxLength={1000}
        value={draft.url}
        editable={!disabled}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="http://100.64.0.2:4000/quota"
        onChangeText={(url) => setDraft((current) => ({ ...current, url }))}
      />
      <Field
        label={uiText('Environment variable for the Authorization header')}
        maxLength={160}
        value={draft.secretName}
        editable={!disabled}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={uiText('Optional')}
        onChangeText={(secretName) => setDraft((current) => ({ ...current, secretName }))}
      />
      <View style={{ paddingHorizontal: settingsInset }}>
        <Action label={uiText('Add usage source')} disabled={disabled} onPress={add} />
      </View>
      {!!(problem || error) && (
        <Text
          accessibilityRole="alert"
          style={[styles.error, { paddingHorizontal: settingsInset }]}
        >
          {problem || error}
        </Text>
      )}
    </View>
  )
}
