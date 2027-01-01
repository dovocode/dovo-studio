import { HStack, Image, Label, Link, Spacer, Text, VStack } from '@expo/ui/swift-ui'
import {
  activityBackgroundTint,
  background,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
  padding,
} from '@expo/ui/swift-ui/modifiers'
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets'
import type { LiveTaskProps } from '@dovo/protocol'

export default createLiveActivity(
  'DovoTask',
  (props: LiveTaskProps, environment?: LiveActivityEnvironment) => {
    'widget'
    const palette = {
      background: '#131518',
      surface: '#1a1c20',
      text: '#e7eaec',
      muted: '#b5b8bc',
      accent: '#76bee9',
      onAccent: '#06090f',
      success: '#71d29d',
      warning: '#e2b254',
      error: '#ff98a5',
    }
    const working = props.status === 'Working'
    const waiting = props.status === 'Needs input'
    const done = props.status === 'Done'
    const statusColor = waiting
      ? palette.warning
      : working
        ? palette.accent
        : done
          ? palette.success
          : palette.error
    const symbol = waiting
      ? 'hand.raised.fill'
      : working
        ? 'terminal.fill'
        : done
          ? 'checkmark.circle.fill'
          : 'exclamationmark.triangle.fill'
    const reduced = environment?.isLuminanceReduced
    const stale = environment?.isStale
    const pill = (color = palette.surface) => (reduced ? [] : [background(color), cornerRadius(18)])
    const caption = [font({ size: 11 }), foregroundStyle(palette.muted), lineLimit(1)]
    const badge = [...caption, padding({ horizontal: 6, vertical: 3 }), ...pill()]
    const statusStyle = [
      font({ size: 12, weight: 'semibold' }),
      foregroundStyle(statusColor),
      lineLimit(1),
    ]
    const icon = <Image systemName={symbol} modifiers={[foregroundStyle(statusColor)]} />
    const timer =
      working && props.startedAt > 0 && !stale ? (
        <Text
          date={new Date(props.startedAt)}
          dateStyle="timer"
          modifiers={[
            ...statusStyle,
            monospacedDigit(),
            frame({ maxWidth: 54, alignment: 'trailing' }),
          ]}
        />
      ) : null
    const active = props.activeThreads ?? 1
    const extra = active > 1 ? <Text modifiers={caption}>{`+${active - 1}`}</Text> : null
    const freshness = stale ? <Text modifiers={caption}>Stale</Text> : timer
    const metadata = [props.project, props.device].filter(Boolean).join(' · ')
    const activity =
      (waiting && props.prompt) || props.activity || (working ? 'Agent is working' : '')
    const query = `runtimeId=${encodeURIComponent(props.runtimeId ?? '')}&taskId=${encodeURIComponent(props.taskId ?? '')}`
    const approvals = (small: boolean) => {
      if (!waiting || !props.approvalId) return null
      const params = `${query}&targetId=${encodeURIComponent(props.approvalId)}`
      const action = [
        font({ size: small ? 11 : 13, weight: 'semibold' }),
        lineLimit(1),
        padding({ horizontal: small ? 9 : 15, vertical: small ? 4 : 7 }),
      ]
      return (
        <HStack spacing={8}>
          <Link destination={`dovo://live-action/allow?${params}`}>
            <Text
              modifiers={[
                ...action,
                foregroundStyle(reduced ? palette.success : palette.onAccent),
                ...pill(palette.success),
              ]}
            >
              {small ? 'Allow' : 'Allow once'}
            </Text>
          </Link>
          <Link destination={`dovo://live-action/deny?${params}`}>
            <Text modifiers={[...action, foregroundStyle(palette.error), ...pill()]}>Deny</Text>
          </Link>
        </HStack>
      )
    }
    const body = (
      <VStack alignment="leading" spacing={4}>
        <Text
          modifiers={[
            font({ weight: 'semibold', size: 15 }),
            foregroundStyle(palette.text),
            lineLimit(2),
          ]}
        >
          {props.title}
        </Text>
        {!!activity && (
          <Text
            modifiers={[
              font({ size: 13 }),
              foregroundStyle(waiting ? palette.text : palette.muted),
              lineLimit(1),
            ]}
          >
            {activity}
          </Text>
        )}
        <HStack spacing={6}>
          <Text modifiers={caption}>{metadata}</Text>
          {(props.queued ?? 0) > 0 && (
            <Label title={`${props.queued} queued`} systemImage="tray.full" modifiers={badge} />
          )}
          <Spacer />
          {working && !!props.taskId && (
            <Link
              destination={`dovo://live-action/stop?${query}&targetId=${encodeURIComponent(props.taskId)}${props.runId ? `&runId=${encodeURIComponent(props.runId)}` : ''}`}
            >
              <Label
                title="Stop"
                systemImage="stop.fill"
                modifiers={[
                  font({ size: 12, weight: 'semibold' }),
                  foregroundStyle(palette.warning),
                  padding({ horizontal: 10, vertical: 6 }),
                  ...pill(),
                ]}
              />
            </Link>
          )}
          {waiting && !props.approvalId && !!props.taskId && (
            <Link destination={`dovo://task?${query}`}>
              <Label
                title="Answer"
                systemImage="bubble.left.and.text.bubble.right.fill"
                modifiers={[
                  font({ size: 12, weight: 'semibold' }),
                  foregroundStyle(reduced ? palette.accent : palette.onAccent),
                  padding({ horizontal: 10, vertical: 6 }),
                  ...pill(palette.accent),
                ]}
              />
            </Link>
          )}
        </HStack>
        {approvals(false)}
      </VStack>
    )
    return {
      banner: (
        <VStack
          alignment="leading"
          spacing={5}
          modifiers={[
            padding({ horizontal: 14, vertical: 10 }),
            activityBackgroundTint(palette.background),
          ]}
        >
          <HStack spacing={6}>
            <Image
              systemName={symbol}
              modifiers={[foregroundStyle(statusColor), padding({ all: 5 }), ...pill()]}
            />
            <Text modifiers={statusStyle}>{props.status}</Text>
            {active > 1 && <Text modifiers={badge}>{`${active} active`}</Text>}
            <Spacer />
            {freshness}
          </HStack>
          {body}
        </VStack>
      ),
      bannerSmall: (
        <VStack
          alignment="leading"
          spacing={4}
          modifiers={[
            padding({ horizontal: 12, vertical: 10 }),
            activityBackgroundTint(palette.background),
          ]}
        >
          <HStack spacing={3} modifiers={[font({ size: 11 })]}>
            {icon}
            <Text modifiers={statusStyle}>{props.status}</Text>
            <Spacer />
            {freshness ?? extra}
          </HStack>
          <Text
            modifiers={[
              font({ size: 14, weight: 'semibold' }),
              foregroundStyle(palette.text),
              lineLimit(1),
            ]}
          >
            {props.title}
          </Text>
          {approvals(true) ?? <Text modifiers={caption}>{activity || metadata}</Text>}
        </VStack>
      ),
      compactLeading: icon,
      compactTrailing: timer ?? (
        <Text modifiers={statusStyle}>
          {waiting ? 'Input' : working ? String(active) : props.status}
        </Text>
      ),
      minimal: icon,
      expandedLeading: (
        <HStack spacing={5} modifiers={[padding({ horizontal: 4 }), font({ size: 13 })]}>
          {icon}
          <Text modifiers={statusStyle}>{props.status}</Text>
        </HStack>
      ),
      expandedTrailing:
        freshness ??
        (active > 1 ? <Text modifiers={badge}>{`${active} active`}</Text> : <Spacer />),
      expandedCenter: <Text modifiers={caption}>{props.project || props.device}</Text>,
      expandedBottom: body,
    }
  },
)
