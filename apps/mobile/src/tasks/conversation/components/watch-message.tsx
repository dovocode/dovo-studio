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
import { Icon } from '../../../ui/controls/icon'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { openAppLink } from '../../../ui/content/open-link'
import { useLinkOrigin } from '../../../ui/content/link-origin'

function formatSubstatus(value: string) {
  return value ? value[0]!.toUpperCase() + value.slice(1) : value
}

export const WatchMessageCard = memo(function WatchMessageCard({
  update,
  taskId,
  renderTitle,
}: {
  update: WatchMessage
  taskId: string
  renderTitle?: (content: ReactNode) => ReactNode
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast, typography } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [expanded, setExpanded] = useState(false)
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
      Alert.alert(uiText('Could not open link'), String(cause)),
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
  const insetBg = colors.elevated ?? colors.background ?? colors.surface
  const headerTone = toneColor(tone)
  return (
    <View
      accessibilityLabel={update.label}
      style={{
        borderRadius: 14,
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
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 2,
              borderRadius: 999,
              borderWidth: hairline,
              borderColor: update.watching ? colors.accent : colors.border,
              backgroundColor: update.watching ? (colors.selection ?? insetBg) : insetBg,
              flexShrink: 0,
            }}
          >
            <Text
              style={[
                styles.muted,
                {
                  fontSize: 11,
                  fontWeight: '500',
                  color: update.watching ? colors.accent : colors.muted,
                },
              ]}
            >
              {update.watching ? uiText('Watching') : uiText('Watch ended')}
            </Text>
          </View>
        </View>
        {update.url ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={uiText('Open {value0}', { value0: update.title })}
            onPress={() => open(update.url!)}
            style={({ pressed }) => ({
              minHeight: 36,
              flexDirection: 'row',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 8,
              borderRadius: 8,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Text
              numberOfLines={2}
              style={[
                styles.text,
                {
                  flex: 1,
                  fontSize: 14,
                  lineHeight: 19,
                  fontWeight: '600',
                  color: colors.text ?? colors.accent,
                },
              ]}
            >
              {update.title}
            </Text>
            <Text
              style={[
                styles.muted,
                { fontSize: 13, lineHeight: 19, color: colors.muted, flexShrink: 0 },
              ]}
            >
              ↗
            </Text>
          </Pressable>
        ) : renderTitle ? (
          renderTitle(
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text
                numberOfLines={2}
                style={[
                  styles.text,
                  {
                    flex: 1,
                    fontSize: 14,
                    lineHeight: 19,
                    fontWeight: '600',
                    color: colors.text ?? colors.accent,
                  },
                ]}
              >
                {update.title}
              </Text>
              <Text
                style={[
                  styles.muted,
                  { fontSize: 13, lineHeight: 19, color: colors.muted, flexShrink: 0 },
                ]}
              >
                ↗
              </Text>
            </View>,
          )
        ) : (
          <Text
            numberOfLines={2}
            style={[
              styles.text,
              {
                fontSize: 14,
                lineHeight: 19,
                fontWeight: '600',
                color: colors.text ?? colors.accent,
              },
            ]}
          >
            {update.title}
          </Text>
        )}
        {thread &&
          (thread.computerName ||
            showSubstatus ||
            thread.model ||
            thread.failedChecks > 0 ||
            thread.activePipelines > 0 ||
            thread.activePullRequests > 0) && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              {thread.computerName && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 6,
                    backgroundColor: insetBg,
                    borderWidth: hairline,
                    borderColor: colors.border,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.text,
                      { fontSize: 12, fontWeight: '500', color: colors.text ?? colors.muted },
                    ]}
                  >
                    {thread.computerName}
                  </Text>
                </View>
              )}
              {showSubstatus && thread.substatus && (
                <View
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 3,
                    borderRadius: 6,
                    backgroundColor: insetBg,
                    borderWidth: hairline,
                    borderColor: colors.border,
                  }}
                >
                  <Text style={[styles.muted, { fontSize: 11 }]}>
                    {formatSubstatus(thread.substatus)}
                  </Text>
                </View>
              )}
              {thread.model && (
                <View
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 3,
                    borderRadius: 6,
                    backgroundColor: insetBg,
                    borderWidth: hairline,
                    borderColor: colors.border,
                  }}
                >
                  <Text
                    style={[
                      styles.muted,
                      { fontSize: 11, fontFamily: typography?.monospaceFontFamily },
                    ]}
                  >
                    {thread.model}
                  </Text>
                </View>
              )}
              {thread.failedChecks > 0 && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 6,
                    backgroundColor: insetBg,
                    borderWidth: hairline,
                    borderColor: colors.error,
                  }}
                >
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: colors.error,
                    }}
                  />
                  <Text
                    style={[styles.muted, { fontSize: 11, fontWeight: '600', color: colors.error }]}
                  >
                    {thread.failedChecks === 1
                      ? uiText('{value0} failed check', { value0: thread.failedChecks })
                      : uiText('{value0} failed checks', { value0: thread.failedChecks })}
                  </Text>
                </View>
              )}
              {thread.activePipelines > 0 && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 6,
                    backgroundColor: colors.selection ?? insetBg,
                    borderWidth: hairline,
                    borderColor: colors.accent,
                  }}
                >
                  <Text
                    style={[
                      styles.muted,
                      { fontSize: 11, fontWeight: '500', color: colors.accent },
                    ]}
                  >
                    {thread.activePipelines === 1
                      ? uiText('{value0} pipeline watch', { value0: thread.activePipelines })
                      : uiText('{value0} pipeline watches', { value0: thread.activePipelines })}
                  </Text>
                </View>
              )}
              {thread.activePullRequests > 0 && (
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 6,
                    backgroundColor: colors.selection ?? insetBg,
                    borderWidth: hairline,
                    borderColor: colors.accent,
                  }}
                >
                  <Text
                    style={[
                      styles.muted,
                      { fontSize: 11, fontWeight: '500', color: colors.accent },
                    ]}
                  >
                    {thread.activePullRequests === 1
                      ? uiText('{value0} PR watch', { value0: thread.activePullRequests })
                      : uiText('{value0} PR watches', { value0: thread.activePullRequests })}
                  </Text>
                </View>
              )}
            </View>
          )}
        {(update.commit || update.attempt) && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {update.commit && (
              <View
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 6,
                  backgroundColor: insetBg,
                  borderWidth: hairline,
                  borderColor: colors.border,
                }}
              >
                <Text
                  style={[
                    styles.muted,
                    {
                      fontSize: 11,
                      fontFamily: typography?.monospaceFontFamily,
                      fontVariant: ['tabular-nums'],
                    },
                  ]}
                >
                  {update.kind === 'pipeline'
                    ? uiText('Commit {value0}', { value0: update.commit.slice(0, 8) })
                    : update.commit.slice(0, 8)}
                </Text>
              </View>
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
              minHeight: 40,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 10,
              borderWidth: hairline,
              borderColor: colors.error,
              backgroundColor: pressed ? colors.selection : insetBg,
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
            <Text style={[styles.muted, { fontSize: 12, color: colors.error, flexShrink: 0 }]}>
              ↗
            </Text>
          </Pressable>
        )}
        {showJobList ? (
          <View
            style={{
              borderRadius: 10,
              borderWidth: hairline,
              borderColor: colors.border,
              backgroundColor: insetBg,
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
              borderRadius: 10,
              borderWidth: hairline,
              borderColor: colors.border,
              backgroundColor: insetBg,
              paddingHorizontal: 10,
              paddingVertical: 7,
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
              minHeight: 40,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
              borderRadius: 8,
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
                        borderRadius: 10,
                        borderWidth: hairline,
                        borderColor: colors.border,
                        backgroundColor: insetBg,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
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
                              fontSize: 11,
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
