import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect } from 'react'
import { PipelineStepProgress } from './pipeline-step-progress'
import { useForegroundInterval } from '../../../runtime/state/app-active'
import { useApplicationState } from '../../../runtime/state/application-state'
import { Pressable, View } from 'react-native'
import {
  pipelineGraphColumns,
  pipelineFailureImpact,
  type ForgePipelineDetail,
  pipelineDuration,
  pipelineSignal,
  type ForgePipeline,
  type ForgePipelineJob,
} from '@dovo/protocol'
import { Action } from '../../../ui/controls/action'
import { Icon } from '../../../ui/controls/icon'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { formatDateTime } from '../../../ui/content/format-date'
import { useNavigation } from '../../../shell/navigation'
function usePipelineNow(active: boolean) {
  const { focused } = useNavigation()
  const [now, setNow] = useApplicationState(Date.now)
  useForegroundInterval(() => setNow(Date.now()), active && focused ? 1000 : null)
  return now
}
function tintHex(color: string | undefined, alphaHex: string, fallback: string | undefined) {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? `${color}${alphaHex}` : fallback
}
export function WorkSignal({
  status,
  emphasis = false,
  pill = false,
}: {
  status: string
  emphasis?: boolean
  pill?: boolean
}) {
  const { colors, styles } = useTheme()

  const signal = pipelineSignal(status)
  const color = {
    success: colors.success,
    danger: colors.error,
    warning: colors.warning,
    info: colors.accent,
    neutral: colors.muted,
  }[signal.tone]
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 1,
        ...(pill
          ? {
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: 999,
              backgroundColor: tintHex(color, '1F', colors.elevated),
            }
          : null),
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Text
        style={[
          styles.muted,
          {
            color,
            fontSize: pill ? 12 : 12.5,
            lineHeight: pill ? 15 : 16,
            fontWeight: emphasis || pill ? '600' : '500',
            flexShrink: 1,
          },
        ]}
      >
        {signal.label}
      </Text>
    </View>
  )
}
function date(value?: string) {
  if (!value) return undefined
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : formatDateTime(parsed)
}
function Metadata({ label, value }: { label: string; value?: string }) {
  const { styles } = useTheme()

  return value ? (
    <View
      style={{
        flexDirection: 'row',
        gap: 10,
        paddingVertical: 3,
      }}
    >
      <Text
        style={[
          styles.muted,
          {
            width: 76,
            fontSize: 12.5,
            lineHeight: 18,
          },
        ]}
      >
        {label}
      </Text>
      <Text
        selectable
        style={[
          styles.text,
          {
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            lineHeight: 18,
          },
        ]}
      >
        {value}
      </Text>
    </View>
  ) : null
}
function Errors({ errors }: { errors?: string[] }) {
  const { styles } = useTheme()

  return errors?.length ? (
    <View
      style={{
        gap: 6,
      }}
    >
      {errors.map((error, index) => (
        <Text key={index} selectable style={styles.error}>
          {error}
        </Text>
      ))}
    </View>
  ) : null
}
export function PipelineRunInfo({ run }: { run: ForgePipeline }) {
  const uiText = useInterfaceText()

  const { styles, colors, highContrast, typography } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const now = usePipelineNow(pipelineSignal(run.status).phase === 'active' && !!run.startedAt)
  const duration = pipelineDuration(run, now)
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: 14,
        borderWidth: hairline,
        borderColor: colors.border,
        padding: 14,
        gap: 8,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <WorkSignal status={run.status} emphasis pill />
        <Text
          style={[styles.muted, { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] }]}
        >
          <InterfaceText
            values={{
              value0: run.number || run.id,
              value1: run.attempt ? uiText(' · Attempt {value0}', { value0: run.attempt }) : '',
            }}
          >
            {'Run {value0}{value1}'}
          </InterfaceText>
        </Text>
      </View>
      <View style={{ gap: 2 }}>
        {run.workflow && (
          <Text style={[styles.muted, { fontSize: 12, lineHeight: 16, fontWeight: '500' }]}>
            {run.workflow}
          </Text>
        )}
        <Text
          selectable
          style={[
            styles.title,
            {
              fontSize: 17,
              lineHeight: 22,
              fontWeight: '600',
              letterSpacing: -0.2,
            },
          ]}
        >
          {run.title}
        </Text>
      </View>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: 10,
          rowGap: 4,
          paddingTop: 2,
        }}
      >
        {!!run.ref && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
            <Icon name="changes" size={12} color={colors.muted} />
            <Text
              selectable
              style={[styles.muted, { fontSize: 12.5, lineHeight: 17, flexShrink: 1 }]}
            >
              {run.ref}
            </Text>
          </View>
        )}
        {!!run.sha && (
          <Text
            selectable
            style={[
              styles.muted,
              {
                fontSize: 12,
                lineHeight: 17,
                fontFamily: typography?.monospaceFontFamily,
              },
            ]}
          >
            {run.sha.slice(0, 8)}
          </Text>
        )}
        {duration && (
          <Text
            style={[
              styles.muted,
              { fontSize: 12.5, lineHeight: 17, fontVariant: ['tabular-nums'] },
            ]}
          >
            {duration}
          </Text>
        )}
        {run.actor && (
          <Text style={[styles.muted, { fontSize: 12.5, lineHeight: 17 }]}>
            <InterfaceText values={{ value0: run.actor }}>{'Triggered by {value0}'}</InterfaceText>
          </Text>
        )}
      </View>
      <Errors errors={run.errors} />
    </View>
  )
}
export function PipelineRunDetails({ run }: { run: ForgePipeline }) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [expanded, setExpanded] = useApplicationState(false)
  return (
    <View
      style={{
        borderTopWidth: hairline,
        borderTopColor: colors.border,
        paddingTop: 4,
        gap: 4,
      }}
    >
      <Pressable
        testID="Pipeline run details"
        accessibilityRole="button"
        accessibilityLabel={uiText('Pipeline run details')}
        accessibilityState={{
          expanded,
        }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => [
          styles.row,
          {
            minHeight: 40,
            flexWrap: 'nowrap',
            opacity: pressed ? 0.55 : 1,
          },
        ]}
      >
        <Text
          style={[
            styles.muted,
            {
              flex: 1,
              fontSize: 13.5,
              fontWeight: '600',
            },
          ]}
        >
          <InterfaceText>{'Run details'}</InterfaceText>
        </Text>
        <Icon name={expanded ? 'down' : 'next'} size={13} color={colors.muted} />
      </Pressable>
      {expanded && (
        <View
          style={{
            gap: 2,
            paddingBottom: 8,
          }}
        >
          {!!run.commitMessage && (
            <Text
              selectable
              style={[
                styles.muted,
                {
                  fontSize: 13.5,
                  lineHeight: 19,
                  marginBottom: 8,
                },
              ]}
            >
              {run.commitMessage}
            </Text>
          )}
          <Metadata label={uiText('Run')} value={run.number ?? run.id} />
          <Metadata label={uiText('Workflow')} value={run.workflow ?? run.definition} />
          <Metadata label={uiText('Trigger')} value={run.event} />
          <Metadata label={uiText('Branch')} value={run.ref} />
          <Metadata label={uiText('Commit')} value={run.sha} />
          <Metadata label={uiText('Actor')} value={run.actor} />
          <Metadata label={uiText('Created')} value={date(run.createdAt)} />
          <Metadata label={uiText('Started')} value={date(run.startedAt)} />
          <Metadata label={uiText('Finished')} value={date(run.completedAt)} />
          <Metadata label={uiText('Updated')} value={date(run.updatedAt)} />
        </View>
      )}
    </View>
  )
}
function PipelineJob({
  job,
  onOpen,
  now,
  selected = false,
}: {
  selected?: boolean
  job: ForgePipelineJob
  onOpen: (url: string) => void
  now: number
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const failed = pipelineSignal(job.status).tone === 'danger' || !!job.errors?.length
  const [expanded, setExpanded] = useApplicationState(failed)
  useEffect(() => {
    if (failed || selected) setExpanded(true)
  }, [failed, selected])
  const duration = pipelineDuration(job, now)
  return (
    <View
      style={{
        borderWidth: selected || failed ? 1 : hairline,
        borderColor: selected ? colors.accent : failed ? colors.error : colors.border,
        backgroundColor: colors.surface,
        borderRadius: 12,
        overflow: 'hidden',
      }}
    >
      <Pressable
        testID={`Job ${job.name}`}
        accessibilityRole="button"
        accessibilityLabel={uiText('Job {value0}', { value0: job.name })}
        accessibilityState={{
          expanded,
        }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => ({
          minHeight: 48,
          padding: 12,
          gap: 6,
          opacity: pressed ? 0.68 : 1,
        })}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Text
            style={[
              styles.text,
              {
                flex: 1,
                minWidth: 0,
                fontSize: 14,
                lineHeight: 19,
                fontWeight: '600',
              },
            ]}
          >
            {job.name}
          </Text>
          {duration && (
            <Text
              style={[
                styles.muted,
                { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
              ]}
            >
              {duration}
            </Text>
          )}
          <Icon name={expanded ? 'down' : 'next'} size={12} color={colors.muted} />
        </View>
        <WorkSignal status={job.status} />
        <PipelineStepProgress job={job} />
      </Pressable>
      {expanded && (
        <View
          style={{
            gap: 10,
            padding: 12,
            borderTopWidth: hairline,
            borderTopColor: colors.border,
          }}
        >
          <Errors errors={job.errors} />
          {job.steps?.length ? (
            <View
              style={{
                gap: 9,
              }}
            >
              {job.steps.map((step) => {
                const stepTone = pipelineSignal(step.status).tone
                const stepRailColor = {
                  success: colors.success,
                  danger: colors.error,
                  warning: colors.warning,
                  info: colors.accent,
                  neutral: colors.border,
                }[stepTone]
                const stepDuration = pipelineDuration(step, now)
                return (
                  <View
                    key={step.id}
                    style={{
                      gap: 3,
                      paddingLeft: 10,
                      borderLeftWidth: 2,
                      borderLeftColor: stepRailColor,
                    }}
                  >
                    <Text
                      style={[
                        styles.text,
                        {
                          fontSize: 13.5,
                          lineHeight: 18,
                        },
                      ]}
                    >
                      {step.number !== undefined ? `${step.number}. ` : ''}
                      {step.name}
                    </Text>
                    <View style={[styles.row, { gap: 6 }]}>
                      <WorkSignal status={step.status} />
                      {!!stepDuration && (
                        <Text
                          style={[
                            styles.muted,
                            { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
                          ]}
                        >
                          · {stepDuration}
                        </Text>
                      )}
                    </View>
                    <Errors errors={step.errors} />
                    {step.url && (
                      <View style={{ alignItems: 'flex-start' }}>
                        <Action
                          secondary
                          compact
                          label={uiText('Open {value0} logs', { value0: step.name })}
                          onPress={() => onOpen(step.url!)}
                        />
                      </View>
                    )}
                  </View>
                )
              })}
            </View>
          ) : (
            <Text style={[styles.muted, { fontSize: 12.5, lineHeight: 17 }]}>
              <InterfaceText>
                {'The provider did not supply step details for this job.'}
              </InterfaceText>
            </Text>
          )}
          <View
            style={{
              alignItems: 'flex-start',
              borderTopWidth: hairline,
              borderTopColor: colors.border,
              paddingTop: 4,
            }}
          >
            <Action
              secondary
              compact
              label={uiText('Open {value0} logs', { value0: job.name })}
              onPress={() => onOpen(job.url)}
            />
          </View>
          <View>
            <Metadata label={uiText('Runner')} value={job.runner} />
            <Metadata label={uiText('Started')} value={date(job.startedAt)} />
            <Metadata label={uiText('Finished')} value={date(job.completedAt)} />
          </View>
        </View>
      )}
    </View>
  )
}
export function PipelineJobs({
  graph,
  graphNotice,
  jobs,
  hasMore,
  onOpen,
  ready = true,
}: {
  ready?: boolean
  graph?: ForgePipelineDetail['graph']
  graphNotice?: string
  jobs: ForgePipelineJob[]
  hasMore: boolean
  onOpen: (url: string) => void
}) {
  const uiText = useInterfaceText()

  const { styles, colors, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [selected, setSelected] = useApplicationState<string | null>(null)
  const columns = pipelineGraphColumns(graph, jobs)
  const impact = pipelineFailureImpact(graph, jobs)

  const now = usePipelineNow(
    jobs.some(
      (job) =>
        (!!job.startedAt && pipelineSignal(job.status).phase === 'active') ||
        job.steps?.some(
          (step) => !!step.startedAt && pipelineSignal(step.status).phase === 'active',
        ),
    ),
  )
  const failedJobs = jobs.filter(
    (job) => pipelineSignal(job.status).tone === 'danger' || job.errors?.length,
  )
  const failedIds = new Set(failedJobs.map((job) => job.id))

  return (
    <View
      style={{
        gap: 10,
      }}
    >
      {!!failedJobs.length && (
        <View style={{ gap: 8 }}>
          <Text
            accessibilityRole="header"
            style={[styles.muted, { fontSize: 12, lineHeight: 16, fontWeight: '600' }]}
          >
            {uiText('Failed jobs')}
          </Text>
          {failedJobs.map((job) => (
            <PipelineJob
              key={job.id}
              job={job}
              selected={selected === job.id}
              onOpen={onOpen}
              now={now}
            />
          ))}
        </View>
      )}
      {!!columns.length && (
        <View accessibilityLabel={uiText('Pipeline graph')} style={{ gap: 8 }}>
          <Text style={[styles.muted, { fontSize: 12, lineHeight: 16, fontWeight: '600' }]}>
            <InterfaceText>{'Workflow'}</InterfaceText>
          </Text>
          {graphNotice && (
            <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>{graphNotice}</Text>
          )}
          {!graph && (
            <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
              <InterfaceText>{'Jobs · dependencies not provided'}</InterfaceText>
            </Text>
          )}
          <View style={{ gap: 12, paddingVertical: 2 }}>
            {columns.map((column, index) => (
              <View key={index} style={{ gap: 8 }}>
                {columns.length > 1 && (
                  <Text
                    style={[
                      styles.muted,
                      { fontSize: 10.5, lineHeight: 14, fontWeight: '600', letterSpacing: 0.8 },
                    ]}
                  >
                    <InterfaceText values={{ value0: index + 1 }}>{'STAGE {value0}'}</InterfaceText>
                  </Text>
                )}
                {column.map((node) => {
                  const nodeJobs = node.jobIds
                    .map((id) => jobs.find((job) => job.id === id))
                    .filter((job): job is ForgePipelineJob => !!job)
                  const singleJob =
                    nodeJobs.length === 1 && nodeJobs[0]!.name === node.name
                      ? nodeJobs[0]
                      : undefined
                  const isFailed = impact.failed.has(node.id)
                  const isAffected = impact.affected.has(node.id)
                  if (singleJob) {
                    const isSelected = selected === singleJob.id
                    const duration = pipelineDuration(singleJob, now)
                    return (
                      <Pressable
                        key={node.id}
                        accessibilityRole="button"
                        accessibilityLabel={uiText('View job {value0}', {
                          value0: singleJob.name,
                        })}
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => setSelected(singleJob.id)}
                        style={({ pressed }) => ({
                          padding: 12,
                          gap: 6,
                          borderRadius: 12,
                          backgroundColor: isSelected ? colors.selection : colors.surface,
                          borderWidth: isSelected ? 1 : hairline,
                          borderColor: isSelected
                            ? colors.accent
                            : isFailed
                              ? colors.error
                              : isAffected
                                ? colors.warning
                                : colors.border,
                          borderLeftWidth: isAffected ? 3 : isSelected ? 1 : hairline,
                          borderLeftColor: isFailed
                            ? colors.error
                            : isAffected
                              ? colors.warning
                              : isSelected
                                ? colors.accent
                                : colors.border,
                          opacity: pressed ? 0.72 : 1,
                        })}
                      >
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.text,
                              {
                                flex: 1,
                                minWidth: 0,
                                fontSize: 14,
                                lineHeight: 19,
                                fontWeight: '600',
                              },
                            ]}
                          >
                            {node.name}
                          </Text>
                          {duration && (
                            <Text
                              style={[
                                styles.muted,
                                { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
                              ]}
                            >
                              {duration}
                            </Text>
                          )}
                          <Icon name="next" size={12} color={colors.muted} />
                        </View>
                        <View
                          style={{
                            flexDirection: 'row',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            columnGap: 8,
                            rowGap: 2,
                          }}
                        >
                          <WorkSignal status={singleJob.status} />
                          {isAffected && (
                            <Text
                              style={{
                                fontSize: 12,
                                lineHeight: 16,
                                color: isFailed ? colors.error : colors.warning,
                              }}
                            >
                              {isFailed
                                ? uiText('Failed stage')
                                : uiText('Depends on failed stage')}
                            </Text>
                          )}
                          {!!node.needs.length && (
                            <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                              <InterfaceText values={{ value0: node.needs.join(', ') }}>
                                {'After {value0}'}
                              </InterfaceText>
                            </Text>
                          )}
                        </View>
                        <PipelineStepProgress job={singleJob} />
                      </Pressable>
                    )
                  }
                  return (
                    <View
                      key={node.id}
                      style={{
                        backgroundColor: colors.surface,
                        borderRadius: 12,
                        borderWidth: hairline,
                        borderColor: isFailed
                          ? colors.error
                          : isAffected
                            ? colors.warning
                            : colors.border,
                        borderLeftWidth: isAffected ? 3 : hairline,
                        borderLeftColor: isFailed
                          ? colors.error
                          : isAffected
                            ? colors.warning
                            : colors.border,
                        overflow: 'hidden',
                      }}
                    >
                      <View
                        style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8, gap: 3 }}
                      >
                        <Text
                          style={[styles.text, { fontSize: 14, lineHeight: 19, fontWeight: '600' }]}
                        >
                          {node.name}
                        </Text>
                        {isAffected && (
                          <Text
                            style={{
                              fontSize: 12,
                              lineHeight: 16,
                              color: isFailed ? colors.error : colors.warning,
                            }}
                          >
                            {isFailed ? uiText('Failed stage') : uiText('Depends on failed stage')}
                          </Text>
                        )}
                        {!!node.needs.length && (
                          <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                            <InterfaceText values={{ value0: node.needs.join(', ') }}>
                              {'After {value0}'}
                            </InterfaceText>
                          </Text>
                        )}
                      </View>
                      {nodeJobs.map((job) => (
                        <View key={job.id}>
                          <View style={{ height: hairline, backgroundColor: colors.border }} />
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={uiText('View job {value0}', { value0: job.name })}
                            accessibilityState={{ selected: selected === job.id }}
                            onPress={() => setSelected(job.id)}
                            style={({ pressed }) => ({
                              paddingHorizontal: 12,
                              paddingVertical: 10,
                              gap: 6,
                              minHeight: 44,
                              backgroundColor:
                                selected === job.id ? colors.selection : 'transparent',
                              opacity: pressed ? 0.72 : 1,
                            })}
                          >
                            {job.name !== node.name && (
                              <Text
                                style={[
                                  styles.text,
                                  { fontSize: 13.5, lineHeight: 18, fontWeight: '500' },
                                ]}
                              >
                                {job.name}
                              </Text>
                            )}
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                              }}
                            >
                              <WorkSignal status={job.status} />
                              <Text
                                style={[
                                  styles.muted,
                                  { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
                                ]}
                              >
                                {pipelineDuration(job, now)}
                              </Text>
                            </View>
                            <PipelineStepProgress job={job} />
                          </Pressable>
                        </View>
                      ))}
                      {!nodeJobs.length && (
                        <View
                          style={{
                            borderTopWidth: hairline,
                            borderTopColor: colors.border,
                            paddingHorizontal: 12,
                            paddingVertical: 8,
                          }}
                        >
                          <Text style={[styles.muted, { fontSize: 12.5, lineHeight: 17 }]}>
                            <InterfaceText>{'Not reported'}</InterfaceText>
                          </Text>
                        </View>
                      )}
                    </View>
                  )
                })}
              </View>
            ))}
          </View>
        </View>
      )}
      {!columns.length && graphNotice && <Text style={styles.muted}>{graphNotice}</Text>}
      <Text
        accessibilityRole="header"
        style={[
          styles.muted,
          {
            fontSize: 12,
            lineHeight: 16,
            fontWeight: '600',
            paddingTop: 4,
          },
        ]}
      >
        <InterfaceText
          values={{
            value0: ready ? ` · ${jobs.length}` : '',
            value1: hasMore ? uiText(' loaded') : '',
            value2: failedJobs.length
              ? uiText(' · {value0} failed', { value0: failedJobs.length })
              : '',
          }}
        >
          {'Jobs{value0}{value1}{value2}'}
        </InterfaceText>
      </Text>
      {ready && !jobs.length && (
        <Text style={styles.muted}>
          <InterfaceText>{'No jobs have been returned for this run.'}</InterfaceText>
        </Text>
      )}
      {jobs
        .filter((job) => !failedIds.has(job.id))
        .map((job) => (
          <PipelineJob
            key={job.id}
            job={job}
            selected={selected === job.id}
            onOpen={onOpen}
            now={now}
          />
        ))}
    </View>
  )
}
