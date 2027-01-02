import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { memo, useState, type ReactNode } from 'react'
import { Alert, Pressable, View } from 'react-native'
import {
  parsePipelineDetailBlocks,
  parsePipelineJobHighlight,
  pipelineSignal,
  type PipelineSignal,
  type WatchMessage,
} from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import { Icon } from '../../../ui/controls/icon'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { openAppLink } from '../../../ui/content/open-link'
import { useLinkOrigin } from '../../../ui/content/link-origin'
import { userErrorMessage } from '../../../runtime/diagnostics/error-message'

function formatSubstatus(value: string) {
  return value ? value[0]!.toUpperCase() + value.slice(1) : value
}

/** One quiet fact about the watched item. Only a failure carries color. */
function WatchChip({
  label,
  color,
  mono = false,
}: {
  label: string
  color?: string
  mono?: boolean
}) {
  const { colors, styles, highContrast, typography } = useTheme()
  return (
    <View
      style={{
        maxWidth: '100%',
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
        borderWidth: highContrast ? 1 : 0,
        borderColor: color ?? colors.border,
        backgroundColor: colors.background,
      }}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.muted,
          {
            fontSize: 12,
            lineHeight: 16,
            fontWeight: color ? '600' : '500',
            color: color ?? colors.muted,
            ...(mono ? { fontFamily: typography?.monospaceFontFamily } : {}),
          },
        ]}
      >
        {label}
      </Text>
    </View>
  )
}

export const WatchMessageCard = memo(function WatchMessageCard({
  update,
  taskId,
  renderTitle,
  compact = false,
}: {
  update: WatchMessage
  taskId: string
  renderTitle?: (content: ReactNode) => ReactNode
  compact?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast, typography } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const inset = {
    borderRadius: designTokens.radius.control,
    borderWidth: highContrast ? 1 : 0,
    borderColor: colors.border,
    backgroundColor: colors.background,
    paddingHorizontal: 10,
    paddingVertical: 8,
  }
  const [expanded, setExpanded] = useState(false)
  const [chipOpen, setChipOpen] = useState(false)
  const origin = useLinkOrigin(taskId)
  const tone: PipelineSignal['tone'] =
    update.tone ?? (update.status ? pipelineSignal(update.status).tone : 'neutral')
  const thread = update.kind === 'thread' ? update.thread : undefined
  const showSubstatus =
    thread?.substatus && thread.substatus.toLowerCase() !== thread.phase.toLowerCase()
  const toneColor = (value: PipelineSignal['tone']) =>
    value === 'danger'
      ? colors.error
      : value === 'warning'
        ? (colors.warning ?? colors.error)
        : value === 'success'
          ? (colors.success ?? colors.accent)
          : value === 'info'
            ? colors.accent
            : colors.muted
  const open = (url: string) => {
    void openAppLink(url, false, origin).catch((cause: unknown) =>
      Alert.alert(uiText('Could not open link'), userErrorMessage(cause, uiText)),
    )
  }
  const failedStep = update.failedStep
  const visibleHighlights = update.highlights.slice(0, 4)
  const parsedJobs =
    update.kind === 'pipeline'
      ? visibleHighlights.map((item) => parsePipelineJobHighlight(item))
      : []
  const showJobList =
    update.kind === 'pipeline' && parsedJobs.length > 0 && parsedJobs.every(Boolean)
  const detailBlocks =
    expanded && update.details && update.kind === 'pipeline'
      ? parsePipelineDetailBlocks(update.details, update.title)
      : []
  const headerTone = toneColor(tone)
  if (compact && !chipOpen) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('{value0} · {value1}', {
          value0: update.label,
          value1: update.title,
        })}
        onPress={() => setChipOpen(true)}
        style={({ pressed }) => ({
          minHeight: designTokens.touchTarget,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: designTokens.radius.control,
          borderWidth: hairline,
          borderColor: colors.border,
          backgroundColor: pressed ? colors.selection : colors.surface,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        })}
      >
        <View
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: headerTone,
            flexShrink: 0,
          }}
        />
        <Text
          numberOfLines={1}
          style={[
            styles.muted,
            {
              fontSize: 12,
              fontWeight: '600',
              color: tone === 'danger' || tone === 'warning' ? headerTone : colors.muted,
              flexShrink: 0,
            },
          ]}
        >
          {update.label}
        </Text>
        <Text numberOfLines={1} style={[styles.text, { flex: 1, fontSize: 13 }]}>
          {update.title}
        </Text>
        <Icon name="next" size={14} color={colors.muted} />
      </Pressable>
    )
  }
  const title = (
    <Text
      numberOfLines={2}
      style={[styles.text, { flexShrink: 1, fontSize: 14, lineHeight: 20, fontWeight: '600' }]}
    >
      {update.title}
    </Text>
  )
  const linkedTitle = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1, minWidth: 0 }}>{title}</View>
      <Icon name="external" size={14} color={colors.muted} />
    </View>
  )
  return (
    <View
      accessibilityLabel={update.label}
      style={{
        borderRadius: designTokens.radius.card,
        borderWidth: highContrast ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      <View style={{ paddingHorizontal: 14, paddingTop: 11, paddingBottom: 10, gap: 8 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <View
            style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}
          >
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: headerTone,
                flexShrink: 0,
              }}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.muted,
                {
                  fontSize: 12,
                  fontWeight: '600',
                  color: tone === 'danger' || tone === 'warning' ? headerTone : colors.muted,
                },
              ]}
            >
              {update.label}
            </Text>
          </View>
          <Text style={[styles.muted, { flexShrink: 0, fontSize: 12, lineHeight: 16 }]}>
            {update.watching ? uiText('Watching') : uiText('Watch ended')}
          </Text>
        </View>
        {update.url ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={uiText('Open {value0}', { value0: update.title })}
            onPress={() => open(update.url!)}
            style={({ pressed }) => ({
              minHeight: designTokens.touchTarget,
              justifyContent: 'center',
              borderRadius: designTokens.radius.control,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            {linkedTitle}
          </Pressable>
        ) : renderTitle ? (
          renderTitle(linkedTitle)
        ) : (
          title
        )}
        {thread &&
          (thread.computerName ||
            showSubstatus ||
            thread.model ||
            thread.failedChecks > 0 ||
            thread.activePipelines > 0 ||
            thread.activePullRequests > 0) && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              {thread.computerName && <WatchChip label={thread.computerName} />}
              {showSubstatus && thread.substatus && (
                <WatchChip label={formatSubstatus(thread.substatus)} />
              )}
              {thread.model && <WatchChip label={thread.model} mono />}
              {thread.failedChecks > 0 && (
                <WatchChip
                  color={colors.error}
                  label={
                    thread.failedChecks === 1
                      ? uiText('{value0} failed check', { value0: thread.failedChecks })
                      : uiText('{value0} failed checks', { value0: thread.failedChecks })
                  }
                />
              )}
              {thread.activePipelines > 0 && (
                <WatchChip
                  label={
                    thread.activePipelines === 1
                      ? uiText('{value0} pipeline watch', { value0: thread.activePipelines })
                      : uiText('{value0} pipeline watches', { value0: thread.activePipelines })
                  }
                />
              )}
              {thread.activePullRequests > 0 && (
                <WatchChip
                  label={
                    thread.activePullRequests === 1
                      ? uiText('{value0} PR watch', { value0: thread.activePullRequests })
                      : uiText('{value0} PR watches', { value0: thread.activePullRequests })
                  }
                />
              )}
            </View>
          )}
        {update.attempts && <Text style={styles.muted}>{update.attempts}</Text>}
        {update.retryStatus && <Text style={styles.muted}>{update.retryStatus}</Text>}
        {(update.commit || update.attempt) && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {update.commit && (
              <WatchChip
                mono
                label={
                  update.kind === 'pipeline'
                    ? uiText('Commit {value0}', { value0: update.commit.slice(0, 8) })
                    : update.commit.slice(0, 8)
                }
              />
            )}
            {update.attempt && (
              <Text style={[styles.muted, { fontSize: 12, fontVariant: ['tabular-nums'] }]}>
                {uiText('Attempt {value0}', { value0: update.attempt })}
              </Text>
            )}
          </View>
        )}
        {failedStep && (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={uiText('Open failed step: {value0}', { value0: failedStep.name })}
            onPress={() => open(failedStep.url)}
            style={({ pressed }) => ({
              ...inset,
              minHeight: designTokens.touchTarget,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: pressed ? colors.selection : colors.background,
            })}
          >
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: colors.error,
                flexShrink: 0,
              }}
            />
            <Text
              numberOfLines={2}
              style={[
                styles.text,
                { flex: 1, fontSize: 13, fontWeight: '600', color: colors.error },
              ]}
            >
              {uiText('Open failed step: {value0}', { value0: failedStep.name })}
            </Text>
            <Icon name="external" size={14} color={colors.error} />
          </Pressable>
        )}
        {showJobList ? (
          <View
            style={{
              ...inset,
              paddingHorizontal: 0,
              paddingVertical: 0,
              overflow: 'hidden',
            }}
          >
            {parsedJobs.map((job, index) => {
              if (!job) return null
              const color = toneColor(job.signal.tone)
              return (
                <View
                  key={`${job.name}-${index}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderTopWidth: index > 0 ? hairline : 0,
                    borderTopColor: colors.border,
                  }}
                >
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: color,
                      flexShrink: 0,
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={[styles.text, { flex: 1, fontSize: 13, fontWeight: '500' }]}
                  >
                    {job.name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.muted,
                      {
                        fontSize: 12,
                        fontWeight: '600',
                        color,
                        flexShrink: 0,
                      },
                    ]}
                  >
                    {job.signal.label}
                  </Text>
                </View>
              )
            })}
          </View>
        ) : visibleHighlights.length > 0 ? (
          <View
            style={{
              ...inset,
              gap: 5,
            }}
          >
            {visibleHighlights.map((item, index) => (
              <Text key={index} style={[styles.text, { fontSize: 13, lineHeight: 17 }]}>
                {item}
              </Text>
            ))}
          </View>
        ) : null}
        {update.highlights.length > 4 && (
          <Text style={[styles.muted, { fontSize: 12 }]}>
            <InterfaceText values={{ value0: update.highlights.length - 4 }}>
              {'+{value0} more'}
            </InterfaceText>
          </Text>
        )}
      </View>
      {!!update.details && (
        <View style={{ borderTopWidth: hairline, borderTopColor: colors.border }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            style={({ pressed }) => ({
              minHeight: designTokens.touchTarget,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Text style={[styles.muted, { fontSize: 12, fontWeight: '500' }]}>
              {expanded
                ? uiText('Hide details')
                : uiText('View {value0}', {
                    value0:
                      update.kind === 'pipeline'
                        ? 'job results'
                        : update.kind === 'thread'
                          ? 'child details'
                          : 'feedback',
                  })}
            </Text>
            <Icon name={expanded ? 'down' : 'next'} size={14} color={colors.muted} />
          </Pressable>
          {expanded && (
            <View
              style={{
                paddingHorizontal: 14,
                paddingBottom: 12,
                gap: 8,
              }}
            >
              {update.kind === 'pipeline' && detailBlocks.length > 0 ? (
                detailBlocks.map((block, index) =>
                  block.kind === 'job' ? (
                    <View
                      key={index}
                      style={{
                        ...inset,
                        gap: 4,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                        <View
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: toneColor(block.job.signal.tone),
                            flexShrink: 0,
                          }}
                        />
                        <Text
                          numberOfLines={1}
                          style={[styles.text, { flex: 1, fontSize: 12, fontWeight: '600' }]}
                        >
                          {block.job.name}
                        </Text>
                        <Text
                          style={[
                            styles.muted,
                            {
                              fontSize: 12,
                              fontWeight: '600',
                              color: toneColor(block.job.signal.tone),
                            },
                          ]}
                        >
                          {block.job.signal.label}
                        </Text>
                      </View>
                      {block.notes.map((note, noteIndex) => (
                        <Text
                          key={noteIndex}
                          selectable
                          style={[
                            styles.muted,
                            {
                              fontSize: 12,
                              lineHeight: 17,
                              color: colors.text ?? colors.muted,
                              fontFamily: typography?.monospaceFontFamily,
                            },
                          ]}
                        >
                          {note}
                        </Text>
                      ))}
                    </View>
                  ) : (
                    <Text key={index} selectable style={[styles.text, { fontSize: 13 }]}>
                      {block.text}
                    </Text>
                  ),
                )
              ) : (
                <Text selectable style={[styles.text, { fontSize: 13, lineHeight: 18 }]}>
                  {update.details}
                </Text>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  )
})
