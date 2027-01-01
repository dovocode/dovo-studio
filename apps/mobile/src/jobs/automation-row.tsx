import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  automationBotJobSummary,
  type Automation,
  type RuntimeReachability,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { Pressable, StyleSheet, View } from 'react-native'
import { Text } from '../ui/content/text'
import { Icon } from '../ui/controls/icon'
import { useTheme } from '../ui/theme'
import { triggerSummary } from './linear-flow'
import type { automationRowState } from './automation-summary'
import { Chip } from '../ui/controls/chip'
import { canQuickRunAutomation } from '../screens/mobile-refinements'

export function AutomationRow({
  flow,
  snapshot,
  onOpen,
  onOpenRun,
  onQuickRun,
  runningQuickAction = false,
  state,
  disabled = false,
  runtimeName,
  reachability = 'online',
}: {
  flow: Automation
  snapshot: RuntimeSnapshot
  onOpen: () => void
  onOpenRun: (runId: string) => void
  onQuickRun?: () => void
  runningQuickAction?: boolean
  state: ReturnType<typeof automationRowState>
  disabled?: boolean
  runtimeName?: string
  reachability?: RuntimeReachability
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const botJob = automationBotJobSummary(flow, snapshot.workspace.tasks)

  const { latest, latestAttempt, lastSuccess, summary, needsAttention } = state
  const trigger = flow.nodes.find((node) => node.data.kind === 'trigger')
  const paused = trigger?.data.trigger !== 'manual' && !flow.enabled
  const policy = paused ? uiText('Triggers paused') : triggerSummary(flow)
  const status =
    latest?.status === 'failed' && !latest.interrupted && !summary?.needsInput
      ? uiText('Last run failed')
      : uiText(summary?.status ?? 'Not run yet')
  const sourceStatus =
    reachability === 'offline'
      ? uiText('Offline')
      : reachability === 'connecting'
        ? uiText('Connecting…')
        : ''
  const color =
    summary?.needsInput || latest?.status === 'waiting'
      ? colors.accent
      : latest?.status === 'failed'
        ? colors.error
        : colors.muted
  const steps = flow.nodes.filter((node) => node.data.kind !== 'trigger').length
  const progress = summary
    ? [summary.current?.label, summary.progress].filter(Boolean).join(' · ')
    : `${steps} ${steps === 1 ? 'step' : 'steps'}`
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
      }}
    >
      <Pressable
        testID={`Automation row ${flow.id}`}
        accessibilityRole="button"
        accessibilityLabel={`${flow.name}. ${botJob ? `${botJob}. ` : ''}${runtimeName ? `${runtimeName}${sourceStatus ? `, ${sourceStatus}` : ''}. ` : ''}${status}. ${policy}. ${progress}`}
        accessibilityHint={uiText('Open automation runs and controls.')}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onOpen}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: 9,
          minHeight: 52,
          flex: 1,
          minWidth: 0,
          borderRadius: 8,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        <Icon name="jobs" size={16} color={color} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'baseline',
              columnGap: 8,
              rowGap: 2,
            }}
          >
            <Text
              numberOfLines={1}
              style={[styles.text, { flex: 1, minWidth: 0, fontSize: 15, fontWeight: '500' }]}
            >
              {flow.name}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.muted, { color, fontSize: 12, fontWeight: '500', flexShrink: 0 }]}
            >
              {status}
            </Text>
          </View>
          {botJob && (
            <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
              {botJob}
            </Text>
          )}
          <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
            {[policy, progress, runtimeName, sourceStatus].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {!needsAttention && <Icon name="next" size={12} color={colors.muted} />}
      </Pressable>
      {trigger?.data.trigger === 'schedule' && latestAttempt && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {(
            [
              ['Latest attempt', latestAttempt],
              ['Last success', lastSuccess],
            ] as const
          ).map(
            ([label, run]) =>
              run && (
                <Chip
                  key={label}
                  disabled={disabled}
                  label={
                    uiText(label) +
                    ' · ' +
                    new Date(
                      label === 'Last success' ? (run.updatedAt ?? run.createdAt) : run.createdAt,
                    ).toLocaleString(undefined, {
                      timeZone: trigger.data.timezone || 'UTC',
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZoneName: 'short',
                    })
                  }
                  onPress={() => onOpenRun(run.id)}
                />
              ),
          )}
        </View>
      )}
      {needsAttention && latest && (
        <View style={{ marginLeft: 12 }}>
          <Chip
            label={uiText('View run')}
            disabled={disabled}
            onPress={() => onOpenRun(latest.id)}
          />
        </View>
      )}
      {onQuickRun && !needsAttention && (
        <View style={{ marginLeft: 8 }}>
          <Chip
            label={runningQuickAction ? uiText('Starting…') : uiText('Run')}
            accessibilityLabel={uiText('Run {value0}', { value0: flow.name })}
            disabled={
              runningQuickAction ||
              !canQuickRunAutomation({
                reachability,
                isRunning: latest?.status === 'running',
                disabled,
              })
            }
            onPress={onQuickRun}
          />
        </View>
      )}
    </View>
  )
}
