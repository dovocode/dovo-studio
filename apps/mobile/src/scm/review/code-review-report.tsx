import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  extractFailedCheckQuery,
  formatPastFixPrompt,
  formatTacticCapsuleLabel,
  matchPastFixTactics,
  summarizeReviewReadiness,
} from '@dovo/studio-core/review-readiness'
import { useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { Platform, Pressable, StyleSheet, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { randomUUID } from 'expo-crypto'
import {
  compareCodeReviews,
  supportsAccess,
  approvalIsCurrent,
  knowledgeSearchHitSchema,
  mutableArray,
  mutableStruct,
  tacticCapsuleSchema,
  type KnowledgeSearchHit,
  type TacticCapsule,
  type Task,
  type CodeFinding,
  type VerificationCommand,
} from '@dovo/protocol'
import { useRuntime } from '../../runtime/connection/provider'
import { useTheme } from '../../ui/theme'
import { Text } from '../../ui/content/text'
import { copyText } from '../../ui/content/clipboard'
import { Action } from '../../ui/controls/action'
import { ActionMenu, type MenuAction, type MenuAnchor } from '../../ui/controls/action-menu'
import { Chip, chipRow } from '../../ui/controls/chip'
import { Choice } from '../../ui/controls/choice'
import { Icon } from '../../ui/controls/icon'
import { IconButton } from '../../ui/controls/icon-button'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { FindingSummary, SeverityDot } from './code-review-card'
import type { TaskReviewController } from './use-task-review'
export type ReviewTab = 'diff' | 'findings' | 'verification'

const pastKnowledgeResponseSchema = mutableStruct({
  hits: mutableArray(knowledgeSearchHitSchema),
})

const pastTacticsResponseSchema = mutableStruct({
  capsules: mutableArray(tacticCapsuleSchema),
})

type PastFixState = {
  loading: boolean
  error: string
  hits: KnowledgeSearchHit[]
  capsules: TacticCapsule[]
}
/** The less common actions of one row. iOS shows the system menu. Other platforms anchor one. */
function OverflowMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const { colors } = useTheme()
  const trigger = useRef<ComponentRef<typeof View>>(null)
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  return (
    <View ref={trigger} collapsable={false}>
      <IconButton
        icon="more"
        label={label}
        color={colors.muted}
        menuActions={actions}
        onPress={() =>
          trigger.current?.measureInWindow((x, y, width, height) =>
            setAnchor({ x, y, width, height }),
          )
        }
      />
      <ActionMenu label={label} anchor={anchor} actions={actions} onClose={() => setAnchor(null)} />
    </View>
  )
}

export function CodeReviewReport({
  task,
  review,
  tab,
  onTab,
  onOpen,
  onSince,
  editing = false,
  scope = 'working',
  onScope,
  focusedFinding,
  checksHeader,
}: {
  scope?: 'working' | 'branch'
  onScope?: (scope: 'working' | 'branch') => void
  focusedFinding?: CodeFinding
  checksHeader?: ReactNode
  task: Task
  review: TaskReviewController
  tab: ReviewTab
  onTab: (tab: ReviewTab) => void
  onOpen: (finding: CodeFinding) => void
  onSince: (id: string) => void
  editing?: boolean
}) {
  const uiText = useInterfaceText()

  const { snapshot, connected, call } = useRuntime(),
    { styles, colors, highContrast } = useTheme()
  const hairline = highContrast ? 1 : StyleSheet.hairlineWidth
  const [agentId, setAgentId] = useState(''),
    [selectedId, setSelectedId] = useState(''),
    [expandedCommand, setExpandedCommand] = useState(''),
    [optionsOpen, setOptionsOpen] = useState(false),
    [expandedFinding, setExpandedFinding] = useState(''),
    [pastFixes, setPastFixes] = useState<Record<string, PastFixState>>({}),
    [copiedFixKey, setCopiedFixKey] = useState('')
  if (!snapshot?.codeReviewsEnabled) return null
  const canRecallFixes =
    snapshot.knowledgeBrainSupported === true || snapshot.tacticCommonsSupported === true
  const taskRepo = snapshot.workspace?.repositories?.find((repo) => repo.id === task.repositoryId)
  const canSearchKnowledge =
    snapshot.knowledgeBrainSupported === true && Boolean(taskRepo && !taskRepo.kind)
  const readiness = summarizeReviewReadiness({
    report: review.report,
    taskStatus: task.status,
    fileCount: task.files.length,
    reviewsSupported: snapshot.codeReviewsEnabled === true,
    proofSupported: snapshot.signedProofLedgerSupported === true,
    uiText,
  })
  const searchPastFixes = async (command: VerificationCommand) => {
    if (!connected || !canRecallFixes) return
    const query = extractFailedCheckQuery(command)
    setPastFixes((prev) => ({
      ...prev,
      [command.id]: { loading: true, error: '', hits: [], capsules: [] },
    }))
    try {
      const [knowledge, tactics] = await Promise.all([
        canSearchKnowledge && query
          ? call(
              '/api/knowledge-brain/search',
              { repositoryId: task.repositoryId, query, limit: 3 },
              pastKnowledgeResponseSchema,
            ).catch(() => ({ hits: [] as KnowledgeSearchHit[] }))
          : Promise.resolve({ hits: [] as KnowledgeSearchHit[] }),
        snapshot.tacticCommonsSupported === true && query
          ? call('/api/tactic-commons', undefined, pastTacticsResponseSchema, 'GET').catch(() => ({
              capsules: [] as TacticCapsule[],
            }))
          : Promise.resolve({ capsules: [] as TacticCapsule[] }),
      ])
      setPastFixes((prev) => ({
        ...prev,
        [command.id]: {
          loading: false,
          error: '',
          hits: knowledge.hits,
          capsules: matchPastFixTactics(tactics.capsules, query, 3),
        },
      }))
    } catch (cause: unknown) {
      setPastFixes((prev) => ({
        ...prev,
        [command.id]: {
          loading: false,
          error: cause instanceof Error ? cause.message : String(cause),
          hits: [],
          capsules: [],
        },
      }))
    }
  }
  const copyFixPrompt = async (key: string, text: string) => {
    await copyText(text)
    setCopiedFixKey(key)
  }
  const reports = review.report?.reviews ?? [],
    latest = reports[0],
    selected = reports.find((report) => report.id === selectedId) ?? latest
  const previous = selected
    ? reports.slice(reports.indexOf(selected) + 1).find((report) => report.status === 'completed')
    : undefined
  const comparison =
    selected?.status === 'completed' ? compareCodeReviews(selected, previous) : null
  const open =
    selected?.findings.filter(
      (finding) => finding.status === 'open' || finding.status === 'addressed',
    ) ?? []
  const reportSummary = review.report?.summary
  const recordedFailuresCount = reportSummary?.recordedFailuresCount ?? 0
  const activeRulesCount = reportSummary?.activeRulesCount ?? 0
  const totalFindingsCount = open.length + recordedFailuresCount
  const checksCount = review.report?.commands.length ?? 0
  const disabled =
    !connected ||
    review.busy ||
    editing ||
    task.status === 'running' ||
    latest?.status === 'running'
  const startReview = () => {
    onTab('findings')
    void review.run('start', {
      requestId: randomUUID(),
      agentId: agentId || undefined,
      scope,
    })
  }
  const startBlocked = disabled || (scope === 'working' && !task.files.length)
  const optionsLabel = optionsOpen ? uiText('Hide review options') : uiText('Review options')
  const sinceLabel = selected === latest ? uiText('Since last review') : uiText('Since this review')
  const reviewMenu: MenuAction[] = [
    {
      title: optionsLabel,
      label: optionsLabel,
      icon: 'tune',
      disabled: false,
      onPress: () => setOptionsOpen(!optionsOpen),
    },
    ...(selected
      ? [
          {
            title: sinceLabel,
            label: sinceLabel,
            icon: 'history' as const,
            disabled: editing || review.busy,
            onPress: () => onSince(selected.id),
          },
        ]
      : []),
    ...(selected?.status === 'completed'
      ? [
          approvalIsCurrent(selected)
            ? {
                title: uiText('Approved · Undo'),
                label: uiText('Approved · Undo'),
                icon: 'restore' as const,
                disabled: review.busy || !connected || editing,
                onPress: () =>
                  void review.run('approve', { reviewId: selected.id, approved: false }),
              }
            : {
                title: uiText('Approve changes'),
                label: uiText('Approve changes'),
                icon: 'checkCircle' as const,
                disabled:
                  review.busy ||
                  !connected ||
                  editing ||
                  !!open.length ||
                  !(selected === latest && review.report?.current),
                onPress: () =>
                  void review.run('approve', { reviewId: selected.id, approved: true }),
              },
        ]
      : []),
  ]
  const controls = (
    <View
      style={{
        gap: 6,
        paddingHorizontal: 12,
        paddingTop: 4,
        paddingBottom: tab === 'diff' ? 2 : 4,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: colors.surface,
          borderRadius: 10,
          borderWidth: hairline,
          borderColor: colors.border,
          padding: 2,
          gap: 2,
        }}
      >
        {(['diff', 'findings', 'verification'] as const).map((value) => {
          const active = tab === value
          const label =
            value === 'diff'
              ? uiText('Diff')
              : value === 'findings'
                ? totalFindingsCount > 0
                  ? uiText('Findings ({value0})', { value0: totalFindingsCount })
                  : uiText('Findings')
                : checksCount > 0
                  ? uiText('Checks ({value0})', { value0: checksCount })
                  : uiText('Checks')
          return (
            <Pressable
              key={value}
              testID={label}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected: active, disabled: editing }}
              disabled={editing}
              unstable_pressDelay={0}
              hitSlop={{ top: 6, bottom: 6 }}
              android_ripple={Platform.OS === 'android' ? { color: colors.selection } : undefined}
              onPress={() => onTab(value)}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 30,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 8,
                backgroundColor: active
                  ? colors.background
                  : pressed
                    ? colors.selection
                    : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
                opacity: editing ? 0.45 : 1,
              })}
            >
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 13,
                  fontWeight: active ? '600' : '500',
                  color: active ? colors.text : colors.muted,
                }}
              >
                {label}
              </Text>
            </Pressable>
          )
        })}
      </View>
      {tab !== 'diff' && (
        <>
          <View
            style={[
              chipRow,
              { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6 },
            ]}
          >
            {onScope && (
              <Chip
                icon="filters"
                label={scope === 'branch' ? uiText('Branch + local edits') : uiText('Local edits')}
                selected={scope === 'branch'}
                disabled={editing || review.busy}
                onPress={() => onScope(scope === 'working' ? 'branch' : 'working')}
              />
            )}
            {latest?.status === 'running' ? (
              <Chip
                tone="danger"
                label={uiText('Stop review')}
                disabled={review.busy || !connected}
                onPress={() => void review.run('stop', { reviewId: latest.id })}
              />
            ) : (
              <Chip
                tone="accent"
                label={latest ? uiText('Re-review') : uiText('Run review')}
                disabled={startBlocked}
                onPress={startReview}
              />
            )}
            <View style={{ marginLeft: 'auto' }}>
              <OverflowMenu label={uiText('More review actions')} actions={reviewMenu} />
            </View>
          </View>
          {optionsOpen && (
            <Choice
              label={uiText('Reviewer configuration')}
              value={agentId}
              disabled={disabled}
              items={[
                { id: '', name: uiText('Thread model · fresh session') },
                ...(snapshot?.workspace.agents
                  .filter((agent) => supportsAccess(agent.provider, 'read-only'))
                  .map((agent) => ({
                    id: agent.id,
                    name: `${agent.name} · ${agent.model || agent.provider}`,
                  })) ?? []),
              ]}
              onChange={setAgentId}
            />
          )}
          {selected?.status === 'completed' &&
            (approvalIsCurrent(selected) ? (
              <Text accessibilityRole="summary" style={styles.muted}>
                <InterfaceText
                  values={{ value0: new Date(selected.approval!.approvedAt).toLocaleString() }}
                >
                  {'Approved {value0} · This reviewed revision.'}
                </InterfaceText>
              </Text>
            ) : selected.approval ? (
              <Text accessibilityRole="alert" style={styles.muted}>
                <InterfaceText>
                  {
                    'Approved revision moved or was superseded. Review approval is no longer current.'
                  }
                </InterfaceText>
              </Text>
            ) : open.length ? (
              <Text style={styles.muted}>
                <InterfaceText>
                  {'Resolve or dismiss open findings to approve changes.'}
                </InterfaceText>
              </Text>
            ) : null)}
        </>
      )}
      {!!review.error && (
        <>
          <Text accessibilityRole="alert" style={styles.error}>
            {review.error}
          </Text>
          <Action
            secondary
            label={uiText('Retry review report')}
            onPress={() => void review.refresh()}
          />
        </>
      )}
      {tab !== 'diff' && selected === latest && latest && !review.report?.current && (
        <Text style={styles.muted}>
          <InterfaceText>
            {
              'Changes have moved since this review. Run a fresh pass before relying on its findings.'
            }
          </InterfaceText>
        </Text>
      )}
      {tab !== 'diff' && selected && selected !== latest && (
        <Text style={styles.muted}>
          <InterfaceText>
            {'Earlier review · File links open the current checkout; line numbers may have moved.'}
          </InterfaceText>
        </Text>
      )}
    </View>
  )
  const content = (
    <View style={{ gap: 12, paddingHorizontal: 16, paddingBottom: 16 }}>
      {reports.length > 1 && (
        <Choice
          label={uiText('Review round')}
          value={selected?.id ?? ''}
          items={reports.map((report, index) => ({
            id: report.id,
            name: `${index === 0 ? 'Latest' : `Previous ${index}`} · ${new Date(report.createdAt).toLocaleString()} · ${report.status}`,
          }))}
          onChange={setSelectedId}
        />
      )}
      {!selected && (
        <Text style={styles.muted}>
          <InterfaceText>
            {'Start a fresh read-only review of the diff and its surrounding callers.'}
          </InterfaceText>
        </Text>
      )}
      {selected && (
        <View style={{ gap: 6 }}>
          <Text style={styles.text}>
            {selected.reviewer} · {selected.model || uiText('Default model')} · {selected.status}
          </Text>
          {!!selected.summary && <Text style={styles.text}>{selected.summary}</Text>}
          {!!selected.error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {selected.error}
            </Text>
          )}
          {selected.status === 'running' && (
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'The reviewer is inspecting the checkout. Results appear here without waking the author.'
                }
              </InterfaceText>
            </Text>
          )}
        </View>
      )}
      {tab === 'findings' && (
        <>
          {recordedFailuresCount > 0 && (
            <View style={[styles.card, { gap: 4 }]}>
              <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                {uiText('Recorded failures ({value0})', { value0: recordedFailuresCount })}
              </Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {uiText('Captured browser and command failures attached to this thread.')}
              </Text>
            </View>
          )}
          {selected?.status === 'completed' && !selected.findings.length && (
            <Text style={styles.text}>
              <InterfaceText>
                {'No concrete problems reported. Check the Checks tab for remaining uncertainty.'}
              </InterfaceText>
            </Text>
          )}
          {comparison && previous && (
            <Text style={styles.muted}>
              <InterfaceText
                values={{
                  value0: comparison.newFindings.length,
                  value1: comparison.persisting.length,
                  value2: comparison.noLongerReported.length,
                }}
              >
                {'{value0} new · {value1} still reported · {value2} no longer reported.'}
              </InterfaceText>
            </Text>
          )}
          {!!open.length && (
            <Action
              label={uiText('Ask author to fix all')}
              disabled={disabled}
              onPress={() =>
                void review.run('fix', {
                  reviewId: selected!.id,
                  findingIds: open.map((finding) => finding.id),
                  messageId: randomUUID(),
                })
              }
            />
          )}
          {!!selected?.findings.length && (
            <View>
              {selected.findings.map((finding, index) => {
                const expanded = expandedFinding === finding.id
                const closed = finding.status === 'resolved' || finding.status === 'dismissed'
                const place = `${finding.path}:${finding.line}`
                const note =
                  finding.status === 'addressed'
                    ? uiText('Fix requested · needs re-review')
                    : finding.status === 'resolved'
                      ? uiText('Resolved manually')
                      : finding.status === 'dismissed'
                        ? uiText('Dismissed')
                        : undefined
                const setStatus = (status: 'open' | 'resolved' | 'dismissed') =>
                  void review.run('finding', {
                    reviewId: selected.id,
                    findingId: finding.id,
                    status,
                  })
                const askFix: MenuAction = {
                  title: uiText('Ask author to fix'),
                  label: uiText('Ask author to fix'),
                  icon: 'chat',
                  disabled: disabled || closed,
                  onPress: () =>
                    void review.run('fix', {
                      reviewId: selected.id,
                      findingIds: [finding.id],
                      messageId: randomUUID(),
                    }),
                }
                const inspectFix: MenuAction = {
                  title: uiText('Inspect fix delta'),
                  label: uiText('Inspect fix delta'),
                  icon: 'history',
                  disabled: editing || review.busy,
                  onPress: () => onSince(selected.id),
                }
                const resolveLabel =
                  finding.status === 'resolved' ? uiText('Reopen') : uiText('Resolve manually')
                const resolve: MenuAction = {
                  title: resolveLabel,
                  label: resolveLabel,
                  icon: finding.status === 'resolved' ? 'reopen' : 'checkCircle',
                  disabled: !connected || review.busy,
                  onPress: () => setStatus(finding.status === 'resolved' ? 'open' : 'resolved'),
                }
                const dismissLabel =
                  finding.status === 'dismissed' ? uiText('Restore') : uiText('Dismiss')
                const dismiss: MenuAction = {
                  title: dismissLabel,
                  label: dismissLabel,
                  icon: finding.status === 'dismissed' ? 'restore' : 'close',
                  disabled: !connected || review.busy,
                  onPress: () => setStatus(finding.status === 'dismissed' ? 'open' : 'dismissed'),
                }
                // The expanded row offers the next step for its state. The menu keeps them all.
                const next =
                  finding.status === 'resolved'
                    ? resolve
                    : finding.status === 'dismissed'
                      ? dismiss
                      : finding.status === 'addressed'
                        ? inspectFix
                        : askFix
                return (
                  <View
                    key={finding.id}
                    style={{
                      borderTopWidth: index ? hairline : 0,
                      borderTopColor: colors.border,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={finding.title}
                        accessibilityValue={{
                          text: [finding.severity, place, note].filter(Boolean).join(' · '),
                        }}
                        accessibilityHint={
                          expanded ? uiText('Hide evidence') : uiText('Evidence & suggested fix')
                        }
                        accessibilityState={{ expanded }}
                        onPress={() => setExpandedFinding(expanded ? '' : finding.id)}
                        style={({ pressed }) => ({
                          flex: 1,
                          minWidth: 0,
                          minHeight: designTokens.touchTarget,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 10,
                          paddingVertical: 10,
                          borderRadius: 8,
                          opacity: closed ? 0.6 : 1,
                          backgroundColor: pressed ? colors.selection : 'transparent',
                        })}
                      >
                        <SeverityDot severity={finding.severity} />
                        <FindingSummary finding={finding} note={note} />
                      </Pressable>
                      <OverflowMenu
                        label={uiText('Actions for {value0}', { value0: finding.title })}
                        actions={[
                          {
                            title: uiText('Open diff'),
                            label: uiText('Open {value0}', { value0: place }),
                            icon: 'code',
                            disabled: false,
                            onPress: () => onOpen(finding),
                          },
                          askFix,
                          ...(finding.status === 'addressed' ? [inspectFix] : []),
                          resolve,
                          dismiss,
                        ]}
                      />
                    </View>
                    {expanded && (
                      <View style={{ gap: 6, paddingLeft: 26, paddingBottom: 12 }}>
                        <Text style={styles.text}>
                          <InterfaceText values={{ value0: finding.trigger }}>
                            {'Trigger: {value0}'}
                          </InterfaceText>
                        </Text>
                        <Text style={styles.text}>
                          <InterfaceText values={{ value0: finding.impact }}>
                            {'Impact: {value0}'}
                          </InterfaceText>
                        </Text>
                        <Text style={styles.text}>
                          <InterfaceText values={{ value0: finding.suggestion }}>
                            {'Suggested fix: {value0}'}
                          </InterfaceText>
                        </Text>
                        {!!finding.resolution && (
                          <Text style={styles.muted}>{finding.resolution}</Text>
                        )}
                        <View style={[styles.row, { flexWrap: 'wrap' }]}>
                          <Action
                            secondary={next !== askFix}
                            label={next.title}
                            disabled={next.disabled}
                            onPress={next.onPress}
                          />
                        </View>
                      </View>
                    )}
                  </View>
                )
              })}
            </View>
          )}
          {comparison?.noLongerReported.map((finding) => {
            const fix = selected?.verifiedFixes?.find((item) => item.findingId === finding.id)
            return (
              <View
                key={finding.id}
                style={{
                  gap: 6,
                  paddingTop: 10,
                  borderTopWidth: hairline,
                  borderTopColor: colors.border,
                }}
              >
                <Text style={styles.text}>
                  {fix ? uiText('Fix verified by reviewer') : uiText('No longer reported')} ·{' '}
                  {finding.path}:{finding.line}: {finding.title}
                </Text>
                <Text style={styles.muted}>
                  {fix?.evidence ??
                    uiText(
                      'Absent from this pass; inspect the change before marking the original finding resolved.',
                    )}
                </Text>
                {fix && (
                  <Text style={styles.muted}>
                    {fix.command} ·{' '}
                    {review.report?.current && selected === latest
                      ? uiText('passed on reviewed revision')
                      : uiText('older evidence · rerun checks')}
                  </Text>
                )}
                <Action
                  secondary
                  label={uiText('Mark original resolved')}
                  disabled={review.busy || !connected}
                  onPress={() =>
                    void review.run('finding', {
                      reviewId: previous!.id,
                      findingId: finding.id,
                      status: 'resolved',
                      resolution: 'Resolved after inspecting the follow-up review',
                    })
                  }
                />
              </View>
            )
          })}
        </>
      )}
      {tab === 'verification' && (
        <>
          <View
            style={[
              styles.card,
              { gap: 6 },
              readiness.tone === 'danger'
                ? styles.toneError
                : readiness.tone === 'ready'
                  ? styles.toneSuccess
                  : readiness.tone === 'warning'
                    ? styles.toneWarning
                    : null,
            ]}
          >
            <Text
              style={[
                styles.sectionTitle,
                {
                  color:
                    readiness.tone === 'danger'
                      ? colors.error
                      : readiness.tone === 'ready'
                        ? colors.success
                        : colors.text,
                },
              ]}
            >
              {readiness.headline}
            </Text>
            <Text style={styles.muted}>{readiness.detail}</Text>
            {readiness.nextAction === 'fix-findings' && selected && open.length > 0 && (
              <Action
                label={uiText('Ask author to fix all')}
                disabled={disabled}
                onPress={() =>
                  void review.run('fix', {
                    reviewId: selected.id,
                    findingIds: open.map((finding) => finding.id),
                    messageId: randomUUID(),
                  })
                }
              />
            )}
            {readiness.nextAction === 'view-findings' && (
              <Action secondary label={uiText('View findings')} onPress={() => onTab('findings')} />
            )}
            {readiness.nextAction === 'run-review' && (
              <Action
                label={latest ? uiText('Re-review') : uiText('Run review')}
                disabled={startBlocked}
                onPress={startReview}
              />
            )}
            {readiness.nextAction === 'approve' && selected && (
              <Action
                label={uiText('Approve')}
                disabled={review.busy || !connected}
                onPress={() =>
                  void review.run('approve', { reviewId: selected.id, approved: true })
                }
              />
            )}
          </View>
          {checksHeader}
          {activeRulesCount > 0 && (
            <Text style={[styles.muted, { fontSize: 12 }]}>
              {uiText('{value0} active rules apply to this computer.', {
                value0: activeRulesCount,
              })}
            </Text>
          )}
          {!!selected?.notVerified.length && (
            <View style={[styles.card, { gap: 6 }]}>
              <Text style={styles.sectionTitle}>
                <InterfaceText>{'Not verified by the reviewer'}</InterfaceText>
              </Text>
              {selected.notVerified.map((item, index) => (
                <Text key={index} style={styles.text}>
                  • {item}
                </Text>
              ))}
            </View>
          )}
          {!!review.report?.commands.length && (
            <View>
              {review.report.commands.map((command, index) => {
                const recall = pastFixes[command.id]
                const expanded = expandedCommand === command.id
                const ink =
                  command.status === 'failed'
                    ? colors.error
                    : command.status === 'passed'
                      ? colors.success
                      : colors.muted
                const status =
                  (command.status === 'unknown' ? uiText('Exit status unknown') : command.status) +
                  (command.exitCode !== undefined
                    ? uiText(' · exit {value0}', { value0: command.exitCode })
                    : '')
                const snapshot =
                  command.revision && command.revision === selected?.baseline
                    ? command.source === 'reviewer'
                      ? review.report?.current && selected === latest
                        ? uiText('Current reviewed snapshot · read-only session')
                        : uiText('Older reviewed snapshot · rerun checks')
                      : uiText('Turn producing reviewed snapshot (check timing unknown)')
                    : command.revision
                      ? uiText('Earlier revision')
                      : uiText('Revision not recorded')
                const line = { fontSize: 13, lineHeight: 18 } as const
                return (
                  <View
                    key={command.id}
                    style={{
                      borderTopWidth: index ? hairline : 0,
                      borderTopColor: colors.border,
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={command.command}
                      accessibilityValue={{ text: status }}
                      accessibilityHint={expanded ? uiText('Hide output') : uiText('Show output')}
                      accessibilityState={{ expanded }}
                      onPress={() => setExpandedCommand(expanded ? '' : command.id)}
                      style={({ pressed }) => ({
                        minHeight: designTokens.touchTarget,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        paddingVertical: 10,
                        borderRadius: 8,
                        backgroundColor: pressed ? colors.selection : 'transparent',
                      })}
                    >
                      <View style={{ width: 16, alignItems: 'center' }}>
                        <View
                          style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: ink }}
                        />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={expanded ? undefined : 2} style={styles.text}>
                          {command.command}
                        </Text>
                        <Text style={{ ...line, color: colors.muted }}>
                          <Text style={{ ...line, color: ink }}>{status}</Text>
                          {` · ${command.source} · ${new Date(command.time).toLocaleString()} · ${snapshot}`}
                        </Text>
                      </View>
                      <Icon name={expanded ? 'down' : 'next'} size={14} color={colors.muted} />
                    </Pressable>
                    {expanded && (
                      <View style={{ gap: 8, paddingLeft: 26, paddingBottom: 12 }}>
                        <Text selectable style={styles.muted}>
                          {command.output || uiText('No output recorded.')}
                        </Text>
                        {command.status === 'failed' && canRecallFixes && (
                          <View style={[styles.row, { flexWrap: 'wrap' }]}>
                            <Action
                              secondary
                              disabled={!connected || recall?.loading}
                              label={
                                recall?.loading ? uiText('Searching…') : uiText('Search past fixes')
                              }
                              onPress={() => void searchPastFixes(command)}
                            />
                          </View>
                        )}
                        {recall && !recall.loading && (
                          <View
                            style={{
                              borderTopWidth: hairline,
                              borderColor: colors.border,
                              paddingTop: 8,
                              gap: 6,
                            }}
                          >
                            {!!recall.error && (
                              <Text style={{ color: colors.error, fontSize: 12 }}>
                                {recall.error}
                              </Text>
                            )}
                            {!recall.error &&
                              recall.capsules.length === 0 &&
                              recall.hits.length === 0 && (
                                <Text style={[styles.muted, { fontSize: 12 }]}>
                                  {uiText('No matching past fixes found yet.')}
                                </Text>
                              )}
                            {recall.capsules.map((capsule) => {
                              const key = `tactic:${command.id}:${capsule.id}`
                              return (
                                <View key={capsule.id} style={{ gap: 4 }}>
                                  <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                                    {formatTacticCapsuleLabel(capsule)}
                                  </Text>
                                  <Text numberOfLines={3} style={[styles.muted, { fontSize: 12 }]}>
                                    {capsule.astRewrite}
                                  </Text>
                                  <Action
                                    secondary
                                    label={
                                      copiedFixKey === key
                                        ? uiText('Copied')
                                        : uiText('Copy fix prompt')
                                    }
                                    onPress={() =>
                                      void copyFixPrompt(
                                        key,
                                        formatPastFixPrompt(command, { kind: 'tactic', capsule }),
                                      )
                                    }
                                  />
                                </View>
                              )
                            })}
                            {recall.hits.map((hit, idx) => {
                              const key = `kb:${command.id}:${hit.documentId}:${idx}`
                              return (
                                <View key={key} style={{ gap: 4 }}>
                                  <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                                    {hit.title}
                                  </Text>
                                  <Text numberOfLines={3} style={[styles.muted, { fontSize: 12 }]}>
                                    {hit.snippet}
                                  </Text>
                                  <Action
                                    secondary
                                    label={
                                      copiedFixKey === key
                                        ? uiText('Copied')
                                        : uiText('Copy fix prompt')
                                    }
                                    onPress={() =>
                                      void copyFixPrompt(
                                        key,
                                        formatPastFixPrompt(command, { kind: 'knowledge', hit }),
                                      )
                                    }
                                  />
                                </View>
                              )
                            })}
                          </View>
                        )}
                      </View>
                    )}
                  </View>
                )
              })}
            </View>
          )}
          {review.report?.evidenceLimited && (
            <Text style={styles.muted}>
              <InterfaceText>{'Only the most recent command evidence is shown.'}</InterfaceText>
            </Text>
          )}
        </>
      )}
    </View>
  )
  return tab === 'diff' ? (
    <View>
      {controls}
      {focusedFinding && (
        <View style={[styles.card, { marginHorizontal: 16, marginBottom: 8, gap: 6 }]}>
          <Text style={styles.sectionTitle}>{focusedFinding.title}</Text>
          <Text style={styles.muted}>
            {focusedFinding.path}:{focusedFinding.line} ·{' '}
            {review.report?.current
              ? uiText('Reviewed revision')
              : uiText('Older review · line may have moved')}
          </Text>
          <Action secondary label={uiText('Finding details')} onPress={() => onTab('findings')} />
        </View>
      )}
    </View>
  ) : (
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
      {controls}
      {content}
    </ScrollView>
  )
}
