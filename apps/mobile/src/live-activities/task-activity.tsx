import { Image, Link, Text, VStack, HStack, Spacer } from '@expo/ui/swift-ui'
import {
  activityBackgroundTint,
  font,
  foregroundStyle,
  padding,
  lineLimit,
} from '@expo/ui/swift-ui/modifiers'
import { createLiveActivity } from 'expo-widgets'
import type { LiveTaskProps } from '@dovo/protocol'

export default createLiveActivity('DovoTask', (props: LiveTaskProps) => {
  'widget'
  // Babel ships this function to the widget as source text, so imports are not available here.
  // `design-tokens-guard.test.ts` keeps these values equal to the Dovo dark theme.
  const palette = {
    background: '#131518',
    text: '#e7eaec',
    muted: '#b5b8bc',
    success: '#71d29d',
    warning: '#e2b254',
    error: '#ff98a5',
  }
  const working = props.status === 'Working'
  const symbol =
    props.status === 'Needs input'
      ? 'bubble.left.and.exclamationmark.bubble.right'
      : working
        ? 'terminal'
        : props.status === 'Done'
          ? 'checkmark.circle'
          : 'exclamationmark.circle'
  const detail = (
    <VStack
      alignment="leading"
      spacing={5}
      modifiers={[
        padding({ all: 14 }),
        foregroundStyle(palette.text),
        // Without a tint the Lock Screen banner turns light in light mode and hides these colors.
        activityBackgroundTint(palette.background),
      ]}
    >
      <HStack>
        <Image systemName={symbol} />
        <Text modifiers={[font({ weight: 'semibold', size: 13 })]}>{props.status}</Text>
        {(props.activeThreads ?? 0) > 1 && (working || props.status === 'Needs input') && (
          <Text modifiers={[font({ size: 11 }), foregroundStyle(palette.muted)]}>
            {props.activeThreads} active threads
          </Text>
        )}
        <Spacer />
        {working && props.startedAt > 0 && (
          <Text
            date={new Date(props.startedAt)}
            dateStyle="timer"
            modifiers={[font({ size: 13 })]}
          />
        )}
      </HStack>
      <Text modifiers={[font({ weight: 'semibold', size: 15 }), lineLimit(2)]}>{props.title}</Text>
      <Text modifiers={[font({ size: 13 }), lineLimit(2)]}>
        {props.activity || (working ? 'Agent is working' : props.status)}
      </Text>
      {(props.queued ?? 0) > 0 && (
        <HStack spacing={4}>
          <Image systemName="tray.full" />
          <Text modifiers={[font({ size: 11 })]}>{props.queued} queued</Text>
        </HStack>
      )}
      <Text modifiers={[font({ size: 12 }), foregroundStyle(palette.muted), lineLimit(1)]}>
        {props.project ? `${props.project} · ${props.device}` : props.device}
      </Text>
      {props.status === 'Needs input' && props.approvalId && (
        <HStack spacing={10}>
          <Link
            destination={`dovo://live-action/allow?runtimeId=${encodeURIComponent(props.runtimeId ?? '')}&taskId=${encodeURIComponent(props.taskId ?? '')}&targetId=${encodeURIComponent(props.approvalId)}`}
          >
            <Text
              modifiers={[font({ weight: 'semibold', size: 12 }), foregroundStyle(palette.success)]}
            >
              Allow once
            </Text>
          </Link>
          <Link
            destination={`dovo://live-action/deny?runtimeId=${encodeURIComponent(props.runtimeId ?? '')}&taskId=${encodeURIComponent(props.taskId ?? '')}&targetId=${encodeURIComponent(props.approvalId)}`}
          >
            <Text
              modifiers={[font({ weight: 'semibold', size: 12 }), foregroundStyle(palette.error)]}
            >
              Deny
            </Text>
          </Link>
        </HStack>
      )}
      {working && props.taskId && (
        <HStack spacing={10}>
          <Link
            destination={`dovo://live-action/stop?runtimeId=${encodeURIComponent(props.runtimeId ?? '')}&taskId=${encodeURIComponent(props.taskId)}&targetId=${encodeURIComponent(props.taskId)}${props.runId ? `&runId=${encodeURIComponent(props.runId)}` : ''}`}
          >
            <Text
              modifiers={[font({ weight: 'semibold', size: 12 }), foregroundStyle(palette.warning)]}
            >
              Stop
            </Text>
          </Link>
        </HStack>
      )}
    </VStack>
  )
  return {
    banner: detail,
    compactLeading: <Image systemName={symbol} />,
    compactTrailing: (
      <Text modifiers={[font({ size: 12 })]}>
        {props.status === 'Needs input'
          ? 'Input'
          : working
            ? `${props.activeThreads ?? 1} active`
            : props.status}
      </Text>
    ),
    minimal: <Image systemName={symbol} />,
    expandedBottom: detail,
  }
})
