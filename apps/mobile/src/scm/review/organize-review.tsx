import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { View } from 'react-native'
import {
  acpHarnessChoiceId,
  acpInstallationHarness,
  acpInstallationLabel,
  defaultTaskHarness,
  providerSchema,
  supportsUtilities,
  titleSettingsForHarness,
  type Agent,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../../runtime/connection/selector'
import { ModelSettings } from '../../agents/model-settings'
import { harnessNames } from '../../tasks/creation/harness-choices'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Text } from '../../ui/content/text'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { MobileReviewGuide } from './review-guide'
import type { useFileReview } from './use-file-review'

export function MobileOrganizeReview({
  review,
  disabled = false,
  onOrganized,
  onOpenFile,
}: {
  review: ReturnType<typeof useFileReview>
  disabled?: boolean
  onOrganized: () => void
  onOpenFile: (path: string) => void
}) {
  const uiText = useInterfaceText()

  const {
    connected,
    agents: snapshotAgents,
    installations: snapshotInstallations,
  } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      connected: runtime.connected,
      agents: runtime.snapshot?.workspace.agents,
      installations: runtime.snapshot?.acpInstallations,
    }),
    sameRuntimeSlice,
  )
  const { styles } = useTheme()
  const [open, setOpen] = useState(false)
  const [agent, setAgent] = useState<Agent | null>(null)
  const agents = snapshotAgents ?? []
  const installations = snapshotInstallations ?? []
  const blocked =
    disabled || !review.ready || !connected || review.organizing || !review.progress?.files.length
  return (
    <View style={{ gap: 6 }}>
      <Action
        secondary
        label={
          review.organizing
            ? uiText('Organizing review…')
            : review.featureGroups
              ? uiText('Organize review · Features active')
              : uiText('Organize review')
        }
        disabled={disabled || !connected}
        onPress={() => setOpen(true)}
      />
      {!open && !!review.organizeError && <Text style={styles.error}>{review.organizeError}</Text>}
      {review.progress?.guide && (
        <MobileReviewGuide
          guide={review.progress.guide}
          busy={review.busy}
          disabled={disabled || !review.ready}
          onMove={review.moveGuide}
          onOpenFile={onOpenFile}
        />
      )}
      {!!review.error && <Text style={styles.error}>{review.error}</Text>}
      {open && (
        <Sheet title={uiText('Organize review')} onClose={() => setOpen(false)}>
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Group changes by feature and explain linked impact. The model reads the diff in a separate ephemeral session. Verify its suggestions as you review.'
              }
            </InterfaceText>
          </Text>
          <Choice
            label={uiText('Review organizer harness')}
            value={
              !agent
                ? 'titles'
                : agent.id.startsWith('saved:')
                  ? agent.id
                  : agent.acpInstallationId
                    ? acpHarnessChoiceId(agent.acpInstallationId)
                    : agent.provider
            }
            disabled={disabled || review.organizing}
            items={[
              { id: 'titles', name: uiText('Title harness & model (default)') },
              ...providerSchema.literals
                .filter((provider) => supportsUtilities(provider) && provider !== 'acp')
                .map((provider) => ({ id: provider, name: harnessNames[provider] })),
              ...installations.map((item) => ({
                id: acpHarnessChoiceId(item.id),
                name: acpInstallationLabel(item),
              })),
              ...agents
                .filter((agent) => supportsUtilities(agent.provider))
                .map((agent) => ({ id: `saved:${agent.id}`, name: agent.name })),
            ]}
            onChange={(value) => {
              if (value === 'titles') {
                setAgent(null)
                return
              }
              const saved = agents.find((item) => `saved:${item.id}` === value)
              if (saved) {
                setAgent({ ...saved, id: `saved:${saved.id}`, permission: 'read-only' })
                return
              }
              const installation = installations.find(
                (item) => acpHarnessChoiceId(item.id) === value,
              )
              if (installation) {
                setAgent({
                  ...acpInstallationHarness(installation, 'read-only'),
                  id: 'review-organizer',
                  name: installation.name,
                })
                return
              }
              const provider = providerSchema.literals.find((item) => item === value)
              if (provider)
                setAgent({
                  ...defaultTaskHarness(provider),
                  id: 'review-organizer',
                  name: harnessNames[provider],
                })
            }}
          />
          {agent ? (
            <ModelSettings
              key={agent.id + ':' + agent.provider}
              agent={agent}
              onChange={setAgent}
              disabled={disabled || review.organizing}
              serviceTier={false}
            />
          ) : (
            <Text style={styles.muted}>
              <InterfaceText>
                {'Uses the title harness and model configured on the connected computer.'}
              </InterfaceText>
            </Text>
          )}
          <Action
            label={
              review.organizing
                ? uiText('Organizing…')
                : review.featureGroups
                  ? uiText('Regroup by feature')
                  : uiText('Organize by feature')
            }
            disabled={blocked}
            onPress={() => {
              void review
                .organize(agent ? titleSettingsForHarness(agent) : undefined)
                .then((success) => {
                  if (success) {
                    onOrganized()
                    setOpen(false)
                  }
                })
            }}
          />
          {!!review.progress?.revision && (
            <Action
              label={uiText('Generate guided review')}
              disabled={blocked}
              onPress={() => {
                void review
                  .organize(agent ? titleSettingsForHarness(agent) : undefined, true)
                  .then((success) => {
                    if (success) {
                      onOrganized()
                      setOpen(false)
                    }
                  })
              }}
            />
          )}
          {review.featureGroups && (
            <Action
              secondary
              label={uiText('Reset to folders')}
              disabled={disabled || review.organizing}
              onPress={() => {
                review.clearGroups()
                setOpen(false)
              }}
            />
          )}
          {!!review.organizeError && <Text style={styles.error}>{review.organizeError}</Text>}
        </Sheet>
      )}
    </View>
  )
}
