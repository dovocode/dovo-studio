import { useState } from 'react'
import { Schema } from 'effect'
import { View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { workspaceMigrationPlanSchema, type WorkspaceMigrationPlan } from '@dovo/protocol'
import { useRuntime } from '../../runtime/connection/provider'
import { Action } from '../../ui/controls/action'
import { Field } from '../../ui/controls/field'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

const scanResponseSchema = Schema.Struct({
  plan: workspaceMigrationPlanSchema,
})

const commitResponseSchema = Schema.Struct({
  plan: workspaceMigrationPlanSchema,
  alreadyImported: Schema.Boolean,
  repositoryId: Schema.optional(Schema.String),
  repositoryName: Schema.optional(Schema.String),
  botId: Schema.optional(Schema.String),
  pausedRoutinesCreated: Schema.Number,
  scriptsUntrustedUntilReviewed: Schema.Boolean,
})

export function MobileWorkspaceMigrationWizard({
  directoryPath,
  onDirectoryPathChange,
  onBrowse,
}: {
  directoryPath: string
  onDirectoryPathChange: (value: string) => void
  onBrowse: () => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { connected, call } = useRuntime()
  const [plan, setPlan] = useState<WorkspaceMigrationPlan | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [summary, setSummary] = useState('')

  const runScan = async () => {
    if (!directoryPath.trim()) {
      setError(uiText('Choose a local workspace folder to scan first.'))
      return
    }
    setBusy(true)
    setError('')
    setSummary('')
    try {
      const res = await call(
        '/api/migration/scan',
        { directoryPath: directoryPath.trim() },
        scanResponseSchema,
      )
      setPlan(res.plan)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setPlan(null)
    } finally {
      setBusy(false)
    }
  }

  const runCommit = async () => {
    if (!plan) return
    setBusy(true)
    setError('')
    try {
      const res = await call(
        '/api/migration/commit',
        { directoryPath: plan.sourcePath, source: plan.source },
        commitResponseSchema,
      )
      setSummary(
        res.alreadyImported
          ? uiText('Workspace already imported.')
          : uiText('Workspace imported. Routines start paused and repo scripts stay untrusted.'),
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.muted}>
        {uiText(
          'Scan an Orca or Conductor folder on this computer. Secrets stay behind, routines import paused, and converted setup scripts require your approval.',
        )}
      </Text>
      <Field
        label={uiText('Workspace folder on runtime host')}
        value={directoryPath}
        editable={!busy}
        autoCorrect={false}
        onChangeText={(value) => {
          onDirectoryPathChange(value)
          setPlan(null)
        }}
        placeholder="~/Code/my-orca-workspace"
      />
      <Action
        label={uiText('Browse runtime folders…')}
        secondary
        disabled={!connected || busy}
        onPress={onBrowse}
      />
      <Action
        label={busy ? uiText('Working…') : uiText('Scan workspace')}
        secondary={Boolean(plan)}
        disabled={!connected || busy}
        onPress={() => void runScan()}
      />
      {plan && (
        <View style={[styles.card, { gap: 6 }]}>
          <Text style={styles.text}>
            {uiText('Comes over')}: {plan.comesOver.length}
          </Text>
          {plan.comesOver.map((item, idx) => (
            <Text key={`co-${idx}`} style={styles.muted}>
              • {item}
            </Text>
          ))}
          <Text style={styles.text}>
            {uiText('Converted')}: {plan.converted.length}
          </Text>
          {plan.converted.map((item, idx) => (
            <Text key={`cv-${idx}`} style={styles.muted}>
              • {item}
            </Text>
          ))}
          <Text style={styles.text}>
            {uiText('Stays behind')}: {plan.staysBehind.length}
          </Text>
          {plan.staysBehind.map((item, idx) => (
            <Text key={`sb-${idx}`} style={styles.muted}>
              • {item.path}: {item.reason}
            </Text>
          ))}
          <Action
            label={busy ? uiText('Working…') : uiText('Import workspace')}
            disabled={!connected || busy}
            onPress={() => void runCommit()}
          />
        </View>
      )}
      {!!summary && <Text style={styles.text}>{summary}</Text>}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
