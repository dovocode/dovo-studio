import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { ToolResultImages } from './tool-result-images'
import { useMobilePreferences } from '../../../runtime/preferences/app-preferences'
import { useConversationSelector } from '../state/provider'
import { usePreviewActive } from '../../preview/use-preview-active'
import { mcpAppReferences, artifactReferences, type McpAppReference } from '@dovo/protocol'
import { lazy, memo, Suspense, useState } from 'react'
const McpAppView = lazy(() =>
  import('../../../ui/content/mcp-app').then((module) => ({ default: module.McpAppView })),
)
const ArtifactCard = lazy(() =>
  import('../../../ui/content/artifacts').then((module) => ({ default: module.ArtifactCard })),
)
import { ActivityIndicator, Pressable, View } from 'react-native'
import { toolPresentation } from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import { Text } from '../../../ui/content/text'
import { Icon, type IconName } from '../../../ui/controls/icon'
import { ThreadMarkdown } from './thread-markdown'
import { useTheme } from '../../../ui/theme'
import { CodeText, CodeWell, DiffText } from '../../../ui/content/code-well'
import { logWindow, logWindowLines } from '../../../ui/content/log-window'
import { activityIdentity, pendingActivity, type TaskToolEvent } from '../state/tool-events'
const activityIcon = (kind: ReturnType<typeof toolPresentation>['kind']): IconName =>
  kind === 'computer'
    ? 'device'
    : kind === 'command'
      ? 'terminal'
      : kind === 'web'
        ? 'web'
        : kind === 'search'
          ? 'search'
          : kind === 'file'
            ? 'folder'
            : kind === 'reasoning'
              ? 'chat'
              : 'mcp'
const activityStatus = (status: string) =>
  ['failed', 'error'].includes(status)
    ? 'Failed'
    : status === 'cancelled'
      ? 'Cancelled'
      : status === 'interrupted'
        ? 'Interrupted'
        : ''
function MobileMcpApp({ reference }: { reference: McpAppReference }) {
  const conversationVisible = useConversationSelector((value) => value.visible)
  const foreground = usePreviewActive()
  return <McpAppView reference={reference} visible={conversationVisible && foreground} />
}
/** Shows the end of a log. A long running command stays readable while it adds output. */
function ToolLog({ text }: { text: string }) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const [lines, setLines] = useState(logWindowLines)
  const view = logWindow(text, lines)
  return (
    <CodeWell on="canvas">
      {view.earlier && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setLines((value) => value + logWindowLines)}
          style={{ minHeight: designTokens.touchTarget, justifyContent: 'center' }}
        >
          <Text style={{ color: colors.accent, fontSize: 13 }}>{uiText('Load earlier lines')}</Text>
        </Pressable>
      )}
      <CodeText color={colors.muted}>{view.text}</CodeText>
    </CodeWell>
  )
}
export const ToolActivityRow = memo(function ToolActivityRow({
  event,
  compact = false,
}: {
  event: TaskToolEvent
  compact?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const [open, setOpen] = useState(false)
  const { showToolDetails } = useMobilePreferences()
  const detail = toolPresentation(event.payload, event.summary, event.inputPayload)
  const expandable =
    showToolDetails ||
    (detail.kind === 'command' && !!detail.input) ||
    !!detail.diff ||
    (detail.kind === 'file' && !!detail.input)
  const running = pendingActivity(event.status)
  const outcome = activityStatus(event.status)
  const status = outcome && uiText(outcome)
  return (
    <View
      style={{
        gap: 2,
      }}
    >
      <Pressable
        disabled={!expandable}
        accessibilityRole={expandable ? 'button' : 'text'}
        accessibilityState={{
          expanded: expandable ? open : undefined,
        }}
        accessibilityLabel={`${running ? uiText('Running · ') : ''}${detail.title}${status ? ` · ${status}` : ''}`}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginHorizontal: -8,
          paddingHorizontal: 8,
          borderRadius: designTokens.radius.control,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        <Icon name={activityIcon(detail.kind)} size={16} color={colors.muted} />
        <View style={{ flex: 1 }}>
          <Text
            numberOfLines={compact ? 1 : 2}
            style={[
              styles.muted,
              {
                fontSize: 13,
                lineHeight: 18,
              },
            ]}
          >
            {running && detail.kind === 'command' && detail.title === detail.input
              ? uiText('Running ')
              : ''}
            {detail.title}
          </Text>
          {!!detail.detail && (
            <Text numberOfLines={1} style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
              {detail.detail}
            </Text>
          )}
        </View>
        {running ? (
          <ActivityIndicator size="small" color={colors.muted} />
        ) : (
          !!status && (
            <Text style={outcome === 'Failed' ? styles.error : styles.muted}>{status}</Text>
          )
        )}
        {expandable && <Icon name={open ? 'down' : 'next'} size={14} color={colors.muted} />}
      </Pressable>
      <ToolResultImages event={event} />
      {mcpAppReferences(event.payload).map((reference) => (
        <Suspense
          key={reference.id}
          fallback={
            <Text>
              <InterfaceText>{'Loading app…'}</InterfaceText>
            </Text>
          }
        >
          <MobileMcpApp reference={reference} />
        </Suspense>
      ))}
      {artifactReferences(event.payload).map((reference) => (
        <Suspense
          key={`${reference.id}:${reference.revision}`}
          fallback={
            <Text>
              <InterfaceText>{'Loading artifact…'}</InterfaceText>
            </Text>
          }
        >
          <ArtifactCard reference={reference} />
        </Suspense>
      ))}
      {open && expandable && (
        <View style={{ paddingLeft: 24, paddingBottom: 10, gap: 8 }}>
          {!!detail.input &&
            (showToolDetails || detail.kind === 'command' || detail.kind === 'file') && (
              <CodeWell on="canvas">
                <CodeText>{detail.input}</CodeText>
              </CodeWell>
            )}
          {!!detail.diff && (
            <CodeWell on="canvas">
              <DiffText>{detail.diff}</DiffText>
            </CodeWell>
          )}
          {showToolDetails &&
            !!detail.output &&
            (detail.kind === 'reasoning' ? (
              <ThreadMarkdown text={detail.output} variant="chat" streaming={running} />
            ) : (
              <ToolLog text={detail.output} />
            ))}
          {showToolDetails && !detail.output && (
            <Text style={styles.muted}>
              {running ? uiText('In progress…') : status || uiText('No output recorded')}
            </Text>
          )}
        </View>
      )}
    </View>
  )
})
export const ReasoningActivity = memo(function ReasoningActivity({
  events,
}: {
  events: TaskToolEvent[]
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const summaries = events.flatMap((event) => {
    const detail = toolPresentation(event.payload, event.summary, event.inputPayload)
    return detail.kind === 'reasoning' && detail.output.trim()
      ? [
          {
            id: activityIdentity(event),
            text: detail.output,
            streaming: pendingActivity(event.status),
          },
        ]
      : []
  })
  if (!summaries.length) return null
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="chat" size={16} color={colors.muted} />
        <Text style={styles.caption}>{uiText('Reasoning summary')}</Text>
      </View>
      <View style={{ paddingLeft: 24, paddingBottom: 8, gap: 8 }}>
        {summaries.map(({ id, text, streaming }) => (
          <ThreadMarkdown key={id} text={text} variant="chat" streaming={streaming} />
        ))}
      </View>
    </View>
  )
})
