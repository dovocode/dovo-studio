import { useMemo, useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View } from 'react-native'
import { CURATED_BOT_TEMPLATES, type BotImportPlan, type BotTemplateV2 } from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Field } from '../ui/controls/field'
import { useTheme } from '../ui/theme'

export function MobileBotTemplateGallery({
  onSelectTemplate,
  onSelectImportPlan,
}: {
  onSelectTemplate: (template: BotTemplateV2) => void
  onSelectImportPlan?: (plan: BotImportPlan) => void
}) {
  const uiText = useInterfaceText()
  const { connected, call, botImportSupported } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      connected: runtime.connected,
      call: runtime.call,
      botImportSupported: !!runtime.snapshot?.botImportSupported,
    }),
  )
  const { colors, styles } = useTheme()
  const [search, setSearch] = useState('')
  const [importPath, setImportPath] = useState('')
  const [plan, setPlan] = useState<BotImportPlan>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const matches = useMemo(
    () =>
      CURATED_BOT_TEMPLATES.filter((t) =>
        `${t.name} ${t.role}`.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    [search],
  )

  const scanImport = async () => {
    if (!importPath.trim() || !connected) return
    setBusy(true)
    setError('')
    try {
      const res = (await call(
        '/api/bots/import/scan',
        { directoryPath: importPath.trim() },
        Schema.Unknown,
      )) as { plan: BotImportPlan }
      setPlan(res.plan)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={{ gap: 10 }}>
      <Text style={{ fontWeight: '600', fontSize: 13 }}>
        {`${uiText('Starter Templates')} (${CURATED_BOT_TEMPLATES.length})`}
      </Text>
      <Field
        label={uiText('Starter Templates')}
        value={search}
        onChangeText={setSearch}
        placeholder={uiText('Search 27 starter Bot templates…')}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {matches.slice(0, 6).map((template) => (
          <Pressable
            key={template.id}
            accessibilityRole="button"
            onPress={() => onSelectTemplate(template)}
            style={({ pressed }) => ({
              width: 168,
              padding: 10,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.selection : colors.surface,
              gap: 4,
            })}
          >
            <Text style={{ fontWeight: '600', fontSize: 13 }} numberOfLines={1}>
              {template.name}
            </Text>
            <Text style={styles.muted} numberOfLines={2}>
              {template.role}
            </Text>
          </Pressable>
        ))}
      </View>

      {botImportSupported && !!onSelectImportPlan && (
        <View style={{ gap: 6, marginTop: 4 }}>
          <Field
            label={uiText('Import a Bot')}
            value={importPath}
            onChangeText={setImportPath}
            placeholder={uiText('Local folder path on computer…')}
          />
          <Action
            label={uiText(busy ? 'Scanning…' : 'Review import')}
            disabled={!connected || busy || !importPath.trim()}
            onPress={() => void scanImport()}
          />
          {!!error && <Text style={styles.error}>{error}</Text>}
          {!!plan && (
            <View
              style={{
                padding: 10,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: colors.border,
                gap: 4,
              }}
            >
              <Text style={{ fontWeight: '600' }}>{plan.suggestedName}</Text>
              <Text style={styles.muted}>
                {`${uiText('Comes over')}: ${plan.comesOver.length} · ${uiText('Changes')}: ${plan.changes.length} · ${uiText('Stays behind')}: ${plan.staysBehind.length}`}
              </Text>
              <Action
                label={uiText('Use imported plan')}
                onPress={() => onSelectImportPlan(plan)}
              />
            </View>
          )}
        </View>
      )}
    </View>
  )
}
