import { useTaskEvidence, evidenceLines } from '@dovo/studio-core/task-evidence'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useImperativeHandle, type Ref } from 'react'
import type { HeaderAction } from '../../ui/layout/screen-header'
import { Sheet } from '../../ui/layout/sheet'
import { Pressable, View } from 'react-native'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'

function selectTaskEvidenceRuntime(runtime: Runtime) {
  return {
    connection: runtime.connection,
    connected: runtime.connected,
    taskEvidenceSupported: runtime.snapshot?.taskEvidenceSupported === true,
  }
}

export function TaskEvidence({
  taskId,
  version,
  ref,
}: {
  taskId: string
  version: string
  ref?: Ref<HeaderAction>
}) {
  const { connection, connected, taskEvidenceSupported } = useSelectedRuntime(
    runtimeProvider,
    selectTaskEvidenceRuntime,
  )
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const enabled = connected && taskEvidenceSupported
  const history = useTaskEvidence(connection, taskId, version, enabled, false)
  const { data, error, expanded, setExpanded, unresolved } = history
  const label =
    uiText('Checks and actions') +
    (unresolved ? ' · ' + unresolved + ' ' + uiText('need review') : '')
  useImperativeHandle(
    enabled ? ref : undefined,
    (): HeaderAction => ({
      label,
      icon: 'checklist',
      group: 'Navigate',
      overflow: true,
      onPress: () => setExpanded(true),
    }),
    [label, setExpanded],
  )
  if (!enabled || !expanded) return null
  return (
    <Sheet title={label} onClose={() => setExpanded(false)}>
      <View style={{ gap: 12 }}>
        <Pressable
          accessibilityRole="button"
          onPress={history.reload}
          style={{ paddingVertical: 12 }}
        >
          <Text>{uiText('Refresh')}</Text>
        </Pressable>
        {error && <Text accessibilityRole="alert">{uiText(error)}</Text>}
        {!data && !error && <Text>{uiText('Loading…')}</Text>}
        {data && (
          <>
            {!data.priorFailures.length &&
              !data.receipts.length &&
              !data.events.length &&
              !data.checks.length &&
              !data.connectors.length && <Text>{uiText('No checks or actions recorded.')}</Text>}
            {data.receipts.map((r) => {
              const reviewed = data.reviewed.includes(r.actionId)
              return (
                <View key={r.actionId}>
                  <Text>
                    {r.server} · {r.tool} · {r.updatedAt} ·{' '}
                    {r.status === 'outcome_unknown' ? uiText('Outcome unknown') : r.status}
                  </Text>
                  {r.status === 'outcome_unknown' && (
                    <>
                      <Text>{uiText('Check the external service before trying again.')}</Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={history.saving}
                        style={{ paddingVertical: 12 }}
                        onPress={() => void history.review(r.actionId, !reviewed)}
                      >
                        <Text>{reviewed ? uiText('Undo review') : uiText('Mark reviewed')}</Text>
                      </Pressable>
                    </>
                  )}
                </View>
              )
            })}
            {evidenceLines(data).map((line, i) => (
              <Text key={i} style={styles.muted}>
                {line}
              </Text>
            ))}
            {data.hasMore && (
              <Pressable
                accessibilityRole="button"
                onPress={history.loadMore}
                style={{ paddingVertical: 12 }}
              >
                <Text>{uiText('Load more')}</Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    </Sheet>
  )
}
