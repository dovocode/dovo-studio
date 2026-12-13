import { useTaskEvidence, evidenceLines } from '@dovo/studio-core/task-evidence'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View, ScrollView } from 'react-native'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { useRuntime } from '../../runtime/connection/provider'

export function TaskEvidence({ taskId, version }: { taskId: string; version: string }) {
  const { connection, connected, snapshot } = useRuntime()
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const enabled = connected && !!snapshot?.taskEvidenceSupported
  const history = useTaskEvidence(connection, taskId, version, enabled, false)
  const { data, error, expanded } = history
  if (!enabled) return null
  return (
    <View style={{ paddingHorizontal: 16 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => history.setExpanded(!expanded)}
        style={{ paddingVertical: 12 }}
      >
        <Text>
          {uiText('Checks and actions')}
          {data?.unresolved ? ' · ' + data.unresolved + ' ' + uiText('need review') : ''}
        </Text>
      </Pressable>
      {expanded && (
        <ScrollView nestedScrollEnabled style={{ maxHeight: 280 }}>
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
        </ScrollView>
      )}
    </View>
  )
}
