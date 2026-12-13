import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, useRef, useEffect } from 'react'
import { View } from 'react-native'
import { Schema } from 'effect'
import {
  runAuditSchema,
  automationReplaySchema,
  automationReplayLines,
  type AutomationReplay,
} from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { useRuntime } from '../runtime/connection/provider'
import { SettingsAction as Action } from '../screens/settings-controls'
import { useAction } from '../ui/controls/use-action'
import { Text } from '../ui/content/text'
import { copyText } from '../ui/content/clipboard'
import { useTheme } from '../ui/theme'

export function RunAudit({ runId, replayEnabled }: { runId: string; replayEnabled?: boolean }) {
  const uiText = useInterfaceText()

  const { callEffect, profile, connected } = useRuntime()
  const { styles } = useTheme()
  const { act, error, busy } = useAction()
  const [audit, setAudit] = useState<Schema.Schema.Type<typeof runAuditSchema>>()
  const [replay, setReplay] = useState<AutomationReplay>()
  const [offset, setOffset] = useState(0)
  const generation = useRef(0)
  useEffect(() => {
    generation.current++
    setAudit(undefined)
    setReplay(undefined)
  }, [runId, profile?.id])
  useEffect(
    () => () => {
      generation.current++
    },
    [],
  )
  const load = (next: number, output = false) =>
    act(async () => {
      const version = ++generation.current
      const result = await runClientEffect(
        callEffect('/api/jobs/audit', { id: runId, offset: next, output }, runAuditSchema),
      )
      if (version === generation.current) {
        setAudit(result)
        setOffset(next)
      }
    })
  const simulate = (save: boolean) =>
    act(async () => {
      const version = ++generation.current
      if (!save) setReplay(undefined)
      const report = await runClientEffect(
        callEffect(
          '/api/jobs/replay',
          { id: runId, ...(save ? { saveScenario: true } : {}) },
          automationReplaySchema,
        ),
      )
      if (version === generation.current) setReplay(report)
    })
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.muted}>
        <InterfaceText>
          {
            "Run audit includes this run's workers. Output loads only when requested. Cost is an estimate, not a subscription bill."
          }
        </InterfaceText>
      </Text>
      <Action
        label={uiText('Load run audit')}
        secondary
        disabled={!connected || busy}
        onPress={() => load(0)}
      />
      {replayEnabled && (
        <Action
          label={uiText('Replay recorded inputs')}
          secondary
          disabled={!connected || busy}
          onPress={() => simulate(false)}
        />
      )}
      {replayEnabled && replay?.scenarioAvailable && !replay.scenarioSaved && (
        <Action
          secondary
          disabled={!connected || busy}
          label={uiText('Save redacted inputs as a Dry run scenario')}
          onPress={() => simulate(true)}
        />
      )}
      {replayEnabled && replay && (
        <Text selectable style={styles.muted}>
          {automationReplayLines(replay).join('\n')}
        </Text>
      )}
      {error ? <Text style={styles.muted}>{error}</Text> : null}
      {audit && (
        <>
          <Text style={styles.muted}>
            <InterfaceText
              values={{
                value0: audit.tokens,
                value1: audit.threads.some((thread) =>
                  thread.turns.some((turn) => turn.estimatedCostUsd === undefined),
                )
                  ? `${uiText('Cost unknown')} · $${audit.estimatedCostUsd.toFixed(4)} ${uiText('priced usage')}`
                  : `$${audit.estimatedCostUsd.toFixed(4)} ${uiText('estimated')}`,
                value2: audit.usageIncomplete ? uiText(' · Some usage is unavailable') : '',
              }}
            >
              {'{value0} reported tokens · {value1}{value2}'}
            </InterfaceText>
          </Text>
          <Action
            label={uiText('Load output for this page')}
            secondary
            disabled={!connected || busy}
            onPress={() => load(offset, true)}
          />
          <Action
            label={uiText('Copy audit page')}
            secondary
            disabled={busy}
            onPress={() => act(() => copyText(JSON.stringify(audit, null, 2)))}
          />
          <Text selectable style={styles.muted}>
            {JSON.stringify(audit, null, 2)}
          </Text>
          {audit.nextOffset !== undefined && (
            <Action
              label={uiText('Next audit page')}
              secondary
              disabled={!connected || busy}
              onPress={() => {
                if (audit.nextOffset !== undefined) load(audit.nextOffset)
              }}
            />
          )}
        </>
      )}
    </View>
  )
}
