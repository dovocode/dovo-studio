import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeComputerName } from '@dovo/protocol'
import { useAutomationRun } from '@dovo/studio-core'
import { useApplicationState } from '../runtime/state/application-state'
import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import * as runtimeProvider from '../runtime/connection/provider'
import { connectionStatusText } from '../runtime/connection/runtime-support'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { RuntimeRoute } from '../shell/runtime-route'
import { backToCollection } from '../shell/source-route'
import { Action } from '../ui/controls/action'
import { HeaderBackButton, ScreenHeader } from '../ui/layout/screen-header'
import { Text } from '../ui/content/text'
import { useSettingsTheme as useTheme, SettingsPage } from '../screens/settings-theme'
import { AutomationCard } from './automation-card'
import { AutomationEditor } from './automation-editor'
import { RunProgress } from './run-progress'
export function AutomationRouteScreen() {
  const uiText = useInterfaceText()

  const { runtimeId, automationId, runId } = useLocalSearchParams<{
    runtimeId: string
    automationId: string
    runId?: string
  }>()
  return (
    <RuntimeRoute runtimeId={runtimeId} title={uiText('Automation')} backTo="/settings/automations">
      <AutomationDetail
        key={`${runtimeId}:${automationId}:${runId ?? ''}`}
        automationId={automationId}
        runId={runId || undefined}
      />
    </RuntimeRoute>
  )
}
function RequestedRun({ automationId, runId }: { automationId: string; runId: string }) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()
  const { hasSnapshot, summary, profile, connected, read, automationRunLookupSupported } =
    useSelectedRuntime(runtimeProvider, (runtime) => ({
      hasSnapshot: !!runtime.snapshot,
      summary: runtime.snapshot?.runs.find(
        (item) => item.id === runId && item.automationId === automationId,
      ),
      profile: runtime.profile,
      connected: runtime.connected,
      read: runtime.read,
      automationRunLookupSupported: runtime.snapshot?.automationRunLookupSupported,
    }))
  const { run, error, loading, retry } = useAutomationRun({
    automationId,
    runId,
    summary,
    connection: profile?.connection,
    connected,
    supported: automationRunLookupSupported,
    request: read,
  })
  return (
    <View testID="Requested automation run" style={{ gap: 8 }}>
      <Text style={{ fontWeight: '600' }}>
        <InterfaceText>{'Requested run'}</InterfaceText>
      </Text>
      {run ? (
        <RunProgress key={run.id} run={run} />
      ) : (
        <Text style={styles.muted}>
          {error ??
            (loading || !hasSnapshot
              ? uiText('Loading the requested run…')
              : automationRunLookupSupported && !connected
                ? uiText('Reconnect to load the requested run.')
                : uiText('This run is not in the recent run history on this computer.'))}
        </Text>
      )}
      {error && connected && <Action label={uiText('Retry')} onPress={retry} />}
    </View>
  )
}
function AutomationDetail({ automationId, runId }: { automationId: string; runId?: string }) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const { flow, computerName, connected, error } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      connected: runtime.connected,
      error: runtime.error,
      flow: runtime.snapshot?.workspace.automations.find((item) => item.id === automationId),
      computerName: runtimeComputerName({ profile: runtime.profile, snapshot: runtime.snapshot }),
    }),
  )
  const [editing, setEditing] = useApplicationState(false)
  return (
    <SettingsPage>
      <ScreenHeader
        title={
          flow?.name ??
          (runId
            ? uiText('Automation run')
            : connected
              ? uiText('Automation unavailable')
              : uiText('Automation'))
        }
        subtitle={computerName}
        scrollUnder={!!flow}
        leading={
          <HeaderBackButton
            label={uiText('Back to automations')}
            onPress={() => backToCollection('/settings/automations')}
          />
        }
      />
      {flow ? (
        <ScrollView
          testID="Automation detail"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            {
              paddingTop: 0,
            },
          ]}
        >
          {runId && <RequestedRun automationId={automationId} runId={runId} />}
          <AutomationCard
            flow={flow}
            onEdit={() => setEditing(true)}
            onDeleted={() => backToCollection('/settings/automations')}
          />
        </ScrollView>
      ) : (
        <View style={[styles.content, { gap: 16 }]}>
          {runId && <RequestedRun automationId={automationId} runId={runId} />}
          <Text style={styles.muted}>
            {connected
              ? uiText(
                  'This automation may have been removed. Return to Automations to choose another.',
                )
              : connectionStatusText({ connected, error }, uiText, uiText('Computer offline'))}
          </Text>
        </View>
      )}
      {flow && editing && <AutomationEditor flow={flow} onClose={() => setEditing(false)} />}
    </SettingsPage>
  )
}
