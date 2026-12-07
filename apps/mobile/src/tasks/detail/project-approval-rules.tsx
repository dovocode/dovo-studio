import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { Effect } from 'effect'
import { View } from 'react-native'
import { responses, workspacePatchResultSchema } from '@dovo/protocol'
import { useRuntime } from '../../runtime/connection/provider'
import { Action } from '../../ui/controls/action'
import { useAction } from '../../ui/controls/use-action'
import { Sheet } from '../../ui/layout/sheet'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

export function ProjectApprovalRules({
  repositoryId,
  onClose,
}: {
  repositoryId: string
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const { snapshot, connected, callEffect } = useRuntime()
  const { styles } = useTheme()
  const { act, busy, error } = useAction()
  const project = snapshot?.workspace.repositories.find((item) => item.id === repositoryId)
  const webRulesSupported = snapshot?.allowWebRequests !== undefined
  const approvedCommands = project?.approvedCommands ?? []
  const savedRulesCount = approvedCommands.length + (project?.approvedWebRequests ? 1 : 0)
  return (
    <Sheet title={uiText('Project approval rules')} busy={busy} onClose={onClose}>
      <Text style={styles.muted}>
        <InterfaceText
          values={{
            value0: !webRulesSupported
              ? uiText('Update Dovo on this computer to use web approval rules.')
              : snapshot?.allowWebRequests
                ? uiText(
                    'Web requests are always allowed on this computer. Change that in computer preferences before changing the project rule.',
                  )
                : uiText('Web browsing and search {value0} in {value1}.', {
                    value0: project?.approvedWebRequests
                      ? 'are always allowed'
                      : 'ask for approval',
                    value1: project?.name ?? 'this project',
                  }),
          }}
        >
          {'{value0} Shell commands and file changes keep their existing approval rules.'}
        </InterfaceText>
      </Text>
      <Action
        label={
          project?.approvedWebRequests
            ? uiText('Ask before web requests')
            : uiText('Always allow web requests')
        }
        disabled={
          !connected || busy || !project || !webRulesSupported || snapshot?.allowWebRequests
        }
        onPress={() =>
          act(() =>
            callEffect(
              '/api/workspace',
              {
                collection: 'repositories',
                id: repositoryId,
                changes: {
                  approvedWebRequests: {
                    before: project?.approvedWebRequests ?? null,
                    after: !project?.approvedWebRequests,
                  },
                },
              },
              workspacePatchResultSchema,
              'PATCH',
            ).pipe(Effect.tap(() => Effect.sync(onClose))),
          )
        }
      />
      {snapshot?.trustLedgerSupported && project && savedRulesCount > 0 && (
        <View style={[styles.card, { gap: 8 }]}>
          <Text style={[styles.muted, { fontWeight: '600' }]}>
            {uiText('Saved project rules ({value0})', { value0: String(savedRulesCount) })}
          </Text>
          {approvedCommands.map((pattern) => (
            <View
              key={`cmd:${pattern}`}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text numberOfLines={1} style={[styles.text, { flex: 1, fontSize: 13 }]}>
                {pattern}
              </Text>
              <Action
                secondary
                label={uiText('Revoke')}
                disabled={busy || !connected}
                onPress={() =>
                  act(() =>
                    callEffect(
                      '/api/repositories/trust-ledger/revoke',
                      { repositoryId: project.id, kind: 'command', pattern },
                      responses.ok,
                    ),
                  )
                }
              />
            </View>
          ))}
          {!!project.approvedWebRequests && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text numberOfLines={1} style={[styles.text, { flex: 1, fontSize: 13 }]}>
                {uiText('All web requests')}
              </Text>
              <Action
                secondary
                label={uiText('Revoke')}
                disabled={busy || !connected}
                onPress={() =>
                  act(() =>
                    callEffect(
                      '/api/repositories/trust-ledger/revoke',
                      { repositoryId: project.id, kind: 'web', pattern: 'All web requests' },
                      responses.ok,
                    ),
                  )
                }
              />
            </View>
          )}
        </View>
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </Sheet>
  )
}
