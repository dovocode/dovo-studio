import AsyncStorage from '@react-native-async-storage/async-storage'
import { runtimeIconName } from '../../../runtime/connection/runtime-icon-name'
import type { IconName } from '../../../ui/controls/icon'
import { ReviewActivity } from './review-activity'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react'
import * as ImagePicker from 'expo-image-picker'
import { File } from 'expo-file-system'
import { optimizeAttachmentImage } from '../../../tasks/composer/optimize-attachment-image'
import { Image, Linking, ScrollView, View } from 'react-native'
import {
  createPullReviewDraftStorage,
  pullReviewDraftScope,
  prReviewIllustration,
  usePullCodeReview,
  usePullReviewSource,
} from '@dovo/studio-core/pull-code-review'
import {
  defaultTaskHarness,
  acpHarnessChoiceId,
  acpInstallationHarness,
  acpInstallationLabel,
  runtimeComputerName,
  providerSchema,
  supportsPullReview,
  MAX_PULL_REVIEWERS,
  MAX_ATTACHMENT_BYTES,
  resolveTitleHarness,
  titleSettingsForHarness,
  pullCodeReviewReportSchema,
  pullCodeReviewBody,
  pullFilePatch,
  pullReviewCoverageLabels,
  pullReviewReferences,
  pullReviewDepthSchema,
  pullReviewDepths,
  pullReviewCheckLabels,
  pullReviewerStatusLabels,
  randomUUID,
  type Agent,
  type PullDetail,
  type PullCodeReview,
  type PullReviewStack,
} from '@dovo/protocol'
import { DiffView } from '../../../tasks/preview/diff-view'
import * as runtimeProvider from '../../../runtime/connection/provider'
import { RuntimeScope } from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/context'
import { sameArrayBy, useSelectedRuntime } from '../../../runtime/connection/selector'
import { ModelSettings } from '../../../agents/model-settings'
import { harnessNames } from '../../../tasks/creation/harness-choices'
import { Action } from '../../../ui/controls/action'
import { Choice } from '../../../ui/controls/choice'
import { Field } from '../../../ui/controls/field'
import { Text } from '../../../ui/content/text'
import { Sheet } from '../../../ui/layout/sheet'
import { useTheme } from '../../../ui/theme'

const selectLocalMobileCodeReview = (runtime: Runtime) => ({
  runtimeId: runtime.snapshot?.runtimeId,
  agents: runtime.snapshot?.workspace.agents,
  acpInstallations: runtime.snapshot?.acpInstallations,
  profile: runtime.profile,
  call: runtime.call,
  online: runtime.connected,
})

const selectRemoteMobileCodeReview = (runtime: Runtime) => ({
  repositories: runtime.snapshot?.workspace.repositories,
  profile: runtime.profile,
  read: runtime.read,
  connected: runtime.connected,
})

type MobileReviewComputerSlice = {
  profile: Runtime['profile']
  computers: Array<{ id: string; name: string; icon: IconName; connected: boolean }>
}

const selectMobileReviewComputers = (runtime: Runtime): MobileReviewComputerSlice => ({
  profile: runtime.profile,
  computers: (runtime.overviews ?? []).map((computer) => ({
    id: computer.profile.id,
    name: runtimeComputerName(computer),
    icon: runtimeIconName(computer.snapshot?.runtimeIcon),
    connected: computer.connected,
  })),
})

const sameMobileReviewComputer = (
  a: MobileReviewComputerSlice['computers'][number],
  b: MobileReviewComputerSlice['computers'][number],
) => a.id === b.id && a.name === b.name && a.icon === b.icon && a.connected === b.connected

const sameMobileReviewComputers = (a: MobileReviewComputerSlice, b: MobileReviewComputerSlice) =>
  a.profile === b.profile && sameArrayBy(a.computers, b.computers, sameMobileReviewComputer)

const reviewDraftStorage = createPullReviewDraftStorage(AsyncStorage)

function LocalMobilePullCodeReview({
  repositoryId,
  detail,
  sourceReady = true,
  initiallyOpen = false,
  initiallyConfigure = false,
  rowReviewRun,
  onAsk,
  onRefresh,
  onOpenStackReview,
}: {
  repositoryId: string
  sourceReady?: boolean
  initiallyOpen?: boolean
  initiallyConfigure?: boolean
  rowReviewRun?: () => boolean
  detail: PullDetail
  onAsk: (finding: PullCodeReview['findings'][number]) => void
  onRefresh?: () => void
  onOpenStackReview?: (member: PullReviewStack['members'][number], runtimeId: string) => void
}) {
  const uiText = useInterfaceText()
  const {
    runtimeId: snapshotRuntimeId,
    agents: snapshotAgents,
    acpInstallations,
    profile,
    call,
    online,
  } = useSelectedRuntime(runtimeProvider, selectLocalMobileCodeReview)
  const connected = online && sourceReady
  const { colors, styles } = useTheme()
  const transport = useCallback(
    (path: string, input: unknown) => call(path, input, pullCodeReviewReportSchema),
    [call],
  )
  const target = {
    repositoryId,
    number: detail.pull.number,
    connectionId: detail.pull.connectionId,
    expectedDestination: detail.destination ?? detail.pull.destination ?? '',
  }
  const review = usePullCodeReview({
    target,
    scope: JSON.stringify([snapshotRuntimeId, profile?.id]),
    draftScope: pullReviewDraftScope(profile?.connection ?? null),
    draftStorage: reviewDraftStorage,
    request: transport,
    connected: connected && !!target.expectedDestination,
  })
  const [open, setOpen] = useState(initiallyOpen)
  const [agent, setAgent] = useState<Agent | null>(null)
  const [additional, setAdditional] = useState<Agent[]>()
  const [imageError, setImageError] = useState('')
  const [imageBusy, setImageBusy] = useState(false)
  const reviewers = [agent, ...(additional ?? [])]
  const setReviewer = (index: number, value: Agent) => {
    if (index === 0) setAgent(value)
    else
      setAdditional((items) => (items ?? []).map((item, at) => (at === index - 1 ? value : item)))
  }
  const [settings, setSettings] = useState(initiallyConfigure)
  const [fullStack, setFullStack] = useState(false)
  const [preview, setPreview] = useState<PullCodeReview>()
  const [patch, setPatch] = useState<string>()
  const [findingPatch, setFindingPatch] = useState<{
    finding: PullCodeReview['findings'][number]
    commit: string
    patch?: string
  }>()
  const reportScroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const scrollOffset = useRef(0)
  const restoreOffset = useRef<number | null>(null)
  const [linkError, setLinkError] = useState('')
  const [evidence, setEvidence] = useState<string>()
  const [contextPath, setContextPath] = useState<string>()
  const [checkOutput, setCheckOutput] = useState<string>()
  const [showChecks, setShowChecks] = useState(false)
  const [showReviewDetails, setShowReviewDetails] = useState(false)
  const agents = snapshotAgents ?? []
  useEffect(() => {
    if (agent || !review.report?.selection) return
    const selection = review.report.selection
    const saved = resolveTitleHarness(selection, agents)
    if (saved) setAgent({ ...saved, model: selection.model, reasoning: selection.reasoning })
  }, [review.report?.selection, agent, agents])
  useEffect(() => {
    if (additional !== undefined || !review.report) return
    setAdditional(
      (review.report.reviewers ?? []).flatMap((selection) => {
        const saved = resolveTitleHarness(selection, agents)
        return saved ? [{ ...saved, model: selection.model, reasoning: selection.reasoning }] : []
      }),
    )
  }, [additional, review.report, agents])
  const current = review.review
  const completed = current?.status === 'completed'
  const draft = review.draft
  const draftStatus = review.savedLocally
    ? uiText('Draft saved on this device')
    : review.dirty
      ? uiText('Unsaved changes')
      : uiText('Saved on computer')
  const stale =
    !!current &&
    (current.headSha !== detail.pull.headSha || current.baseSha !== detail.pull.baseSha)
  const running =
    review.report?.reviews.some((pass) => pass.status === 'running') ||
    review.report?.stacks?.some((stack) => stack.status === 'running')
  const blocked = !connected || !target.expectedDestination || review.busy || running
  const editable =
    !!current &&
    current.status === 'completed' &&
    !current.publication &&
    !review.busy &&
    !review.publishing
  const selectedPatch = findingPatch
    ? { path: findingPatch.finding.path, patch: findingPatch.patch }
    : current?.coverage.find((file) => file.path === patch)
  const patchPath = selectedPatch?.path
  const failedChecks = current?.checks?.filter((check) => check.status === 'failed').length ?? 0
  const contextFile = current?.analysis?.contextFiles.find(
    (file) => file.ref + file.path === contextPath,
  )
  const supplied = current?.coverage.filter((file) => file.state === 'supplied').length ?? 0
  const coverage = current && (
    <Text style={[styles.muted, { fontSize: 12 }]}>
      {uiText('{value0} of {value1} file patches supplied in this pass.', {
        value0: supplied,
        value1: current.coverage.length + current.missingFiles,
      })}
    </Text>
  )
  const ready =
    !!review.report &&
    !imageBusy &&
    reviewers.every(
      (reviewer) => reviewer?.model && supportsPullReview(reviewer.provider, review.depth),
    )
  const start = (remaining = false) => {
    if (agent && ready) {
      setSettings(false)
      void review.start(
        titleSettingsForHarness(agent),
        detail.pull.headSha,
        detail.pull.baseSha,
        remaining,
        {
          depth: review.depth,
          runChecks: review.depth !== 'quick' && review.runChecks,
          reviewers: (additional ?? []).map(titleSettingsForHarness),
          images: review.images,
          fullStack: !remaining && fullStack,
        },
      )
    } else setSettings(true)
  }
  const savedReviewer =
    review.report?.selection && resolveTitleHarness(review.report.selection, agents)
  useEffect(() => {
    if (!open || !rowReviewRun) return
    if (!connected || detail.refreshError || review.error || current || running) {
      rowReviewRun()
    } else if (review.report && !detail.stale) {
      if (
        !savedReviewer ||
        !review.report.selection?.model ||
        !supportsPullReview(savedReviewer.provider, review.depth)
      ) {
        if (rowReviewRun()) setSettings(true)
      } else if (!blocked && ready && rowReviewRun()) {
        start()
      }
    }
  })
  return (
    <>
      <View style={[styles.card, { gap: 10 }]}>
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          {!current && (
            <Image
              source={{ uri: prReviewIllustration }}
              accessibilityIgnoresInvertColors
              style={{ width: 84, height: 60, borderRadius: 8 }}
            />
          )}
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Agent review')}</Text>
            <Text style={[styles.muted, { fontSize: 12 }]}>
              {current
                ? uiText('{value0} · {value1} findings{value2}', {
                    value0: current.status,
                    value1: current.findings.length,
                    value2: stale ? uiText(' · older revision') : '',
                  })
                : uiText('A second look before you review.')}
            </Text>
          </View>
        </View>
        <Action
          label={
            running
              ? uiText('View review run')
              : current
                ? uiText('Open agent review')
                : !blocked && ready
                  ? uiText('Run agent review')
                  : uiText('Set up agent review')
          }
          onPress={() => {
            setSettings(!running && !current && (!!blocked || !ready))
            restoreOffset.current = current ? scrollOffset.current : 0
            setOpen(true)
            if (!current && !blocked && ready) start()
          }}
        />
        <Action
          secondary
          label={uiText('Configure this run')}
          disabled={!!blocked}
          onPress={() => {
            setSettings(true)
            restoreOffset.current = 0
            setOpen(true)
          }}
        />
      </View>
      {!open && current?.status === 'running' && <ReviewActivity review={current} />}
      {open && (
        <Sheet
          busy={review.publishing}
          scrollViewProps={{
            ref: reportScroll,
            scrollEventThrottle: 16,
            onScroll: (event) => {
              if (!findingPatch) scrollOffset.current = event.nativeEvent.contentOffset.y
            },
            onContentSizeChange: () => {
              if (restoreOffset.current === null) return
              reportScroll.current?.scrollTo({
                y: findingPatch ? 0 : restoreOffset.current,
                animated: false,
              })
              if (!findingPatch) restoreOffset.current = null
            },
          }}
          footer={
            preview !== undefined && current ? (
              <View style={{ gap: 8 }}>
                <Action
                  wide
                  label={review.publishing ? uiText('Publishing…') : uiText('Publish review')}
                  disabled={
                    !connected ||
                    stale ||
                    review.dirty ||
                    review.publishing ||
                    !!current.publication ||
                    current.id !== preview.id ||
                    current.version !== preview.version
                  }
                  onPress={() => {
                    void review
                      .command('publish', {
                        reviewId: preview.id,
                        version: preview.version,
                        requestId: randomUUID(),
                        body: pullCodeReviewBody(preview),
                      })
                      .then((result) => {
                        if (result) setPreview(undefined)
                      })
                  }}
                />
                <Action
                  secondary
                  label={uiText('Back to draft')}
                  disabled={review.publishing}
                  onPress={() => setPreview(undefined)}
                />
              </View>
            ) : patchPath || contextFile ? (
              <Action
                secondary
                label={uiText('Back to findings')}
                onPress={() => {
                  setPatch(undefined)
                  setFindingPatch(undefined)
                  setContextPath(undefined)
                }}
              />
            ) : current?.status === 'completed' && !current.publication && draft ? (
              <View style={{ gap: 8 }}>
                <Text style={styles.muted}>
                  {uiText('{value0} findings in draft · {value1}', {
                    value0: draft.selected.length,
                    value1: draftStatus,
                  })}
                </Text>
                <Action
                  wide
                  label={review.busy ? uiText('Saving draft…') : uiText('Preview review')}
                  disabled={!connected || stale || review.busy || !draft.body.trim()}
                  onPress={() => {
                    void review.preparePreview().then((body) => {
                      if (body !== undefined) setPreview(body)
                    })
                  }}
                />
              </View>
            ) : undefined
          }
          title={
            preview !== undefined
              ? uiText('Publish your review')
              : (contextFile?.path ?? patchPath ?? uiText('Agent review'))
          }
          onClose={() => {
            rowReviewRun?.()
            setOpen(false)
            setPreview(undefined)
            setPatch(undefined)
            setFindingPatch(undefined)
            restoreOffset.current = null
            setContextPath(undefined)
          }}
        >
          {review.report?.stacks?.slice(0, 1).map((stack) => (
            <View
              key={stack.id}
              style={[styles.card, { gap: 10 }]}
              accessibilityLabel={uiText('Stack review')}
            >
              <Text style={styles.text}>
                {uiText('Stack review')} · {uiText(pullReviewerStatusLabels[stack.status])} ·{' '}
                {stack.members.filter((member) => member.status === 'completed').length}/
                {stack.members.length}
              </Text>
              {stack.status === 'running' && (
                <Action
                  secondary
                  label={uiText('Stop stack review')}
                  disabled={!connected || review.busy}
                  onPress={() =>
                    void review.command('stop', { reviewId: stack.id, stackId: stack.id })
                  }
                />
              )}
              {stack.members.map((member) => (
                <View key={member.target.number} style={{ gap: 6 }}>
                  <Text style={styles.text}>
                    #{member.target.number} · {member.title}
                  </Text>
                  <Text style={styles.muted}>
                    {uiText(
                      member.status === 'queued'
                        ? pullReviewerStatusLabels.pending
                        : pullReviewerStatusLabels[member.status],
                    )}
                  </Text>
                  {member.reviewId && (
                    <>
                      <Text style={styles.muted}>
                        {uiText('Patch supplied: {value0}/{value1} · {value2} findings', {
                          value0: member.suppliedFiles ?? 0,
                          value1: member.totalFiles ?? 0,
                          value2: member.findings ?? 0,
                        })}
                      </Text>
                      {onOpenStackReview && (
                        <Action
                          secondary
                          label={uiText('Open review for PR #{value0}', {
                            value0: member.target.number,
                          })}
                          onPress={() => {
                            setOpen(false)
                            onOpenStackReview(member, profile?.id ?? '')
                          }}
                        />
                      )}
                    </>
                  )}
                  {member.error && (
                    <Text accessibilityRole="alert" style={styles.error}>
                      {member.error}
                    </Text>
                  )}
                </View>
              ))}
            </View>
          ))}
          {review.error && (
            <View style={{ gap: 8 }}>
              <Text accessibilityRole="alert" style={styles.error}>
                {review.error}
              </Text>
              <Action
                secondary
                label={uiText('Refresh report')}
                onPress={() => {
                  onRefresh?.()
                  void review.refresh()
                }}
              />
              {review.dirty && (
                <Action
                  secondary
                  label={uiText('Retry saving draft')}
                  onPress={() => {
                    void review.save()
                  }}
                />
              )}
            </View>
          )}
          {!target.expectedDestination && (
            <Text accessibilityRole="alert" style={styles.error}>
              {uiText('Refresh this PR to verify its account before starting a review.')}
            </Text>
          )}
          {linkError && (
            <Text accessibilityRole="alert" style={styles.error}>
              {linkError}
            </Text>
          )}
          {review.notice && (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {review.notice}
            </Text>
          )}
          {review.draftConflict && (
            <View style={{ gap: 8 }}>
              <Text style={styles.muted}>
                {uiText('Another client saved a newer draft. Your edits are kept.')}
              </Text>
              <Text selectable style={styles.text}>
                {current?.draft.body}
              </Text>
              <Action
                secondary
                label={uiText('Save my draft over this version')}
                onPress={review.replaceSavedDraft}
              />
              <Action
                secondary
                label={uiText('Use the saved draft')}
                onPress={review.reloadDraft}
              />
            </View>
          )}
          {preview !== undefined && current ? (
            <View style={{ gap: 12 }}>
              <Text style={styles.text}>{preview.account}</Text>
              {(current.id !== preview.id || current.version !== preview.version) && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {uiText('The draft changed. Return to the draft and preview it again.')}
                </Text>
              )}
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {preview.url} · {preview.headSha.slice(0, 7)} ·{' '}
                {preview.draft.event === 'request-changes'
                  ? uiText('Request changes')
                  : uiText('Comment')}
              </Text>
              <Text style={styles.muted}>
                {uiText('This is the exact Markdown that will be posted under your account.')}
              </Text>
              <Text style={styles.muted}>
                {uiText(
                  'The final HTML comment lets Dovo find this review if the connection drops.',
                )}
              </Text>
              <Text selectable style={[styles.text, { fontSize: 13, lineHeight: 20 }]}>
                {pullCodeReviewBody(preview)}
              </Text>
              {pullReviewReferences(pullCodeReviewBody(preview)).length > 0 && (
                <Text style={styles.muted}>
                  {uiText('Mentions and references: {value0}', {
                    value0: pullReviewReferences(pullCodeReviewBody(preview)).join(', '),
                  })}
                </Text>
              )}
            </View>
          ) : contextFile ? (
            <View style={{ gap: 12 }}>
              <Text style={styles.muted}>
                {uiText('Snapshot at {value0}', { value0: contextFile.ref.slice(0, 7) })}
              </Text>
              <Text selectable style={styles.text}>
                {contextFile.text}
              </Text>
            </View>
          ) : patchPath ? (
            <View style={{ gap: 12 }}>
              <Text style={styles.muted}>
                {uiText('Captured patch at {value0}', {
                  value0: (findingPatch?.commit ?? current?.headSha)?.slice(0, 7),
                })}
                {findingPatch?.finding.anchored &&
                  ` · ${findingPatch.finding.line} · ${findingPatch.finding.side}`}
              </Text>
              {selectedPatch?.patch ? (
                <View style={{ height: 420 }}>
                  <DiffView
                    path={selectedPatch.path}
                    focusedLine={
                      findingPatch?.finding.anchored ? findingPatch.finding.line : undefined
                    }
                    focusedSide={findingPatch?.finding.side}
                    patch={pullFilePatch({ patch: selectedPatch.patch, status: 'modified' })}
                  />
                </View>
              ) : (
                <Text style={styles.muted}>{uiText('This patch was not supplied.')}</Text>
              )}
            </View>
          ) : (
            <View style={{ gap: 14 }}>
              {completed && (
                <>
                  <View style={{ gap: 6 }}>
                    <Text
                      accessibilityRole="header"
                      style={[styles.text, { fontSize: 20, fontWeight: '600' }]}
                    >
                      {current.findings.length === 1
                        ? uiText('1 finding')
                        : uiText('{value0} findings', { value0: current.findings.length })}
                    </Text>
                    {!!current.summary && <Text style={styles.text}>{current.summary}</Text>}
                    <Text style={styles.muted}>
                      {uiText('Commit {value0}', { value0: current.headSha.slice(0, 7) })}
                    </Text>
                    {coverage}
                  </View>
                  <Choice
                    compact
                    hideLabel
                    label={uiText('More review actions')}
                    selectedLabel={uiText('More review actions')}
                    value=""
                    items={[
                      {
                        id: 'run',
                        name: stale ? uiText('Review latest revision') : uiText('Review again'),
                        disabled: !!blocked || !ready,
                      },
                      {
                        id: 'configure',
                        name: settings
                          ? uiText('Hide review settings')
                          : uiText('Configure this run'),
                      },
                    ]}
                    onChange={(action) => {
                      if (action === 'run') start()
                      if (action === 'configure') setSettings((open) => !open)
                    }}
                  />
                </>
              )}
              {(!completed || settings) && (
                <View style={{ gap: 14 }}>
                  {!completed && (
                    <>
                      <Text style={styles.muted}>
                        {uiText(
                          'Find concrete bugs in this PR. Read the findings, check the evidence, and choose what to share.',
                        )}
                      </Text>
                      <Action
                        secondary
                        label={
                          agent
                            ? uiText('Reviewer · {value0}', {
                                value0: agent.model || harnessNames[agent.provider],
                              })
                            : uiText('Choose reviewer')
                        }
                        onPress={() => setSettings((open) => !open)}
                      />
                    </>
                  )}
                  {(settings || !reviewers.every((reviewer) => reviewer?.model)) && (
                    <View style={{ gap: 10 }}>
                      {review.report && (
                        <Text style={styles.muted}>
                          {review.report.oneRunSettingsSupported
                            ? uiText(
                                'These settings apply to this run. Saved defaults stay unchanged.',
                              )
                            : uiText(
                                'This runtime saves reviewer settings as defaults when you start a run.',
                              )}
                        </Text>
                      )}
                      {reviewers.map((reviewer, index) => (
                        <View key={index} style={[styles.card, { gap: 10 }]}>
                          <Text style={styles.muted}>
                            {uiText('Reviewer {value0}', { value0: index + 1 })}
                          </Text>
                          <Choice
                            label={uiText('Reviewer provider')}
                            value={
                              reviewer?.id.startsWith('saved:')
                                ? reviewer.id
                                : reviewer?.provider === 'acp' && reviewer.acpInstallationId
                                  ? acpHarnessChoiceId(reviewer.acpInstallationId)
                                  : (reviewer?.provider ?? '')
                            }
                            items={[
                              { id: '', name: uiText('Choose a provider') },
                              ...providerSchema.literals
                                .filter((provider) => provider !== 'acp')
                                .map((provider) => ({
                                  id: provider,
                                  name:
                                    harnessNames[provider] +
                                    (!supportsPullReview(provider, review.depth)
                                      ? ` · ${uiText('Unavailable for this review depth')}`
                                      : ''),
                                  disabled: !supportsPullReview(provider, review.depth),
                                })),
                              ...(acpInstallations ?? []).map((installation) => ({
                                id: acpHarnessChoiceId(installation.id),
                                name: acpInstallationLabel(installation),
                              })),
                              ...agents
                                .filter((item) => supportsPullReview(item.provider, review.depth))
                                .map((item) => ({ id: `saved:${item.id}`, name: item.name })),
                            ]}
                            onChange={(value) => {
                              const installation = acpInstallations?.find(
                                (item) => acpHarnessChoiceId(item.id) === value,
                              )
                              if (installation) {
                                setReviewer(index, {
                                  ...acpInstallationHarness(installation, 'read-only'),
                                  id: 'pr-review',
                                  name: installation.name,
                                })
                                return
                              }
                              const saved = agents.find((item) => `saved:${item.id}` === value)
                              if (saved) setReviewer(index, { ...saved, id: `saved:${saved.id}` })
                              else {
                                const provider = providerSchema.literals.find(
                                  (item) => item === value,
                                )
                                if (provider)
                                  setReviewer(index, {
                                    ...defaultTaskHarness(provider),
                                    id: 'pr-review',
                                    name: harnessNames[provider],
                                  })
                              }
                            }}
                          />
                          {reviewer && (
                            <ModelSettings
                              agent={reviewer}
                              onChange={(value) => setReviewer(index, value)}
                              serviceTier={false}
                              disabled={!!blocked}
                            />
                          )}
                          {index > 0 && (
                            <Action
                              secondary
                              destructive
                              label={uiText('Remove')}
                              disabled={!!blocked}
                              onPress={() =>
                                setAdditional((items) => items?.filter((_, at) => at !== index - 1))
                              }
                            />
                          )}
                        </View>
                      ))}
                    </View>
                  )}
                  <Action
                    secondary
                    label={uiText('Add reviewer')}
                    disabled={!!blocked || reviewers.length >= MAX_PULL_REVIEWERS}
                    onPress={() =>
                      setAdditional((items) => [
                        ...(items ?? []),
                        { ...defaultTaskHarness('claude'), id: 'pr-review', name: 'Claude' },
                      ])
                    }
                  />
                  <View style={{ gap: 8 }}>
                    <Action
                      secondary
                      label={imageBusy ? uiText('Loading images…') : uiText('Add images')}
                      disabled={!!blocked || imageBusy || review.images.length >= 3}
                      onPress={() => {
                        setImageBusy(true)
                        setImageError('')
                        void (async () => {
                          const picked = await ImagePicker.launchImageLibraryAsync({
                            mediaTypes: ['images'],
                            allowsMultipleSelection: true,
                            selectionLimit: 3 - review.images.length,
                            quality: 1,
                          })
                          if (picked.canceled) return
                          const images = []
                          for (const asset of picked.assets) {
                            const original = {
                              uri: asset.uri,
                              name: asset.fileName ?? 'screenshot.jpg',
                              mimeType: asset.mimeType,
                            }
                            const prepared = await optimizeAttachmentImage(original)
                            const file = new File(prepared.uri)
                            try {
                              if (file.size > MAX_ATTACHMENT_BYTES)
                                throw new Error('Use images up to 5 MB each.')
                              images.push({
                                name: prepared.name,
                                data: await file.base64(),
                                mime: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].find(
                                  (
                                    mime,
                                  ): mime is
                                    | 'image/png'
                                    | 'image/jpeg'
                                    | 'image/webp'
                                    | 'image/gif' => mime === prepared.mimeType,
                                ),
                              })
                            } finally {
                              if (prepared.uri !== original.uri && file.exists) file.delete()
                            }
                          }
                          review.addImages(images)
                        })()
                          .catch((error) =>
                            setImageError(error instanceof Error ? error.message : String(error)),
                          )
                          .finally(() => setImageBusy(false))
                      }}
                    />
                    <Text style={styles.muted}>
                      {uiText(
                        'Optional screenshots or designs. Each reviewer must support image input. Up to three images.',
                      )}
                    </Text>
                    {review.images.map((image, index) => (
                      <View key={index} style={{ gap: 4 }}>
                        <Image
                          source={{ uri: `data:${image.mime ?? 'image/png'};base64,${image.data}` }}
                          accessibilityLabel={image.name}
                          accessibilityIgnoresInvertColors
                          style={{ width: 72, height: 72, borderRadius: 6 }}
                          resizeMode="contain"
                        />
                        <Text style={styles.text}>{image.name}</Text>
                        <Action
                          secondary
                          destructive
                          label={uiText('Remove')}
                          disabled={!!blocked}
                          onPress={() =>
                            review.setImages(review.images.filter((_, at) => at !== index))
                          }
                        />
                      </View>
                    ))}
                    {imageError && (
                      <Text accessibilityRole="alert" style={styles.error}>
                        {imageError}
                      </Text>
                    )}
                  </View>
                  {(review.busy ||
                    (rowReviewRun && connected && !review.report && !review.error)) && (
                    <ReviewActivity reviewers={reviewers.length} />
                  )}
                  {!agent?.model && (
                    <Text style={styles.muted}>{uiText('Choose a reviewer model to start.')}</Text>
                  )}
                  <Choice
                    label={uiText('Review depth')}
                    value={review.depth}
                    disabled={!!blocked}
                    items={pullReviewDepthSchema.literals.map((depth) => ({
                      id: depth,
                      name: uiText(pullReviewDepths[depth].label),
                    }))}
                    onChange={(value) => {
                      const depth = pullReviewDepthSchema.literals.find((item) => item === value)
                      if (depth) {
                        review.setDepth(depth)
                        if (depth === 'quick') review.setRunChecks(false)
                      }
                    }}
                  />
                  {detail.stack && (
                    <Choice
                      label={uiText('Review scope')}
                      value={fullStack ? 'stack' : 'pull'}
                      disabled={!!blocked}
                      items={[
                        { id: 'pull', name: uiText('This PR') },
                        {
                          id: 'stack',
                          name: uiText('Full stack · {value0} PRs', { value0: detail.stack.size }),
                          disabled: !detail.stack.complete,
                        },
                      ]}
                      onChange={(value) => setFullStack(value === 'stack')}
                    />
                  )}
                  {fullStack && (
                    <Text style={styles.muted}>
                      {uiText(
                        'Review each PR in dependency order. Findings and drafts stay with their source PR.',
                      )}
                    </Text>
                  )}
                  <Text style={styles.muted}>
                    {uiText(pullReviewDepths[review.depth].description)}
                  </Text>
                  <Choice
                    label={uiText('Run project checks')}
                    value={review.depth !== 'quick' && review.runChecks ? 'yes' : 'no'}
                    disabled={!!blocked || review.depth === 'quick'}
                    items={[
                      { id: 'no', name: uiText('No') },
                      { id: 'yes', name: uiText('Yes') },
                    ]}
                    onChange={(value) => review.setRunChecks(value === 'yes')}
                  />
                  {review.runChecks && (
                    <Text style={styles.muted}>
                      {uiText(
                        'Installs dependencies and runs project scripts. Use only for code you trust. This runs on your computer without a security sandbox.',
                      )}
                    </Text>
                  )}
                </View>
              )}
              {(!completed || settings) && (
                <Action
                  secondary={!!current && !stale}
                  label={
                    stale
                      ? uiText('Review latest revision')
                      : current
                        ? uiText('Review again')
                        : uiText('Start agent review')
                  }
                  disabled={!!blocked || !ready}
                  onPress={() => start()}
                />
              )}
              {current && (
                <>
                  {stale && (
                    <Text accessibilityRole="alert" style={styles.muted}>
                      {uiText(
                        'This PR has new changes. Your report and draft are kept. Review the latest revision before publishing.',
                      )}
                    </Text>
                  )}
                  {!completed && (
                    <>
                      <Text style={styles.text}>
                        {current.summary ||
                          current.error ||
                          uiText('Review {value0}.', { value0: current.status })}
                      </Text>
                      <Text style={styles.muted}>
                        {uiText('Review depth')} ·{' '}
                        {uiText(pullReviewDepths[current.depth ?? 'standard'].label)}
                      </Text>
                    </>
                  )}
                  {!!current.checks?.length && (
                    <View style={{ gap: 8 }}>
                      <View style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}>
                        <Action
                          secondary
                          label={
                            failedChecks
                              ? uiText('View failed project checks')
                              : uiText('Project check results')
                          }
                          onPress={() => setShowChecks((open) => !open)}
                          disabled={current.status === 'running'}
                        />
                        <Text style={styles.muted}>
                          {current.checks.filter((check) => check.status === 'passed').length}/
                          {current.checks.length}
                        </Text>
                        {current.checks.some((check) => check.status === 'failed') && (
                          <Text style={styles.error}>{uiText(pullReviewCheckLabels.failed)}</Text>
                        )}
                      </View>
                      {(showChecks || current.status === 'running') && (
                        <View style={{ gap: 8 }}>
                          <Text style={styles.muted}>
                            {uiText(
                              'Commands ran on this computer at commit {value0}. Results are separate from model findings.',
                              { value0: current.headSha.slice(0, 7) },
                            )}
                          </Text>
                          {current.checks
                            .map((check, index) => ({ check, index }))
                            .sort(
                              (a, b) =>
                                Number(b.check.status === 'failed') -
                                Number(a.check.status === 'failed'),
                            )
                            .map(({ check, index }) => (
                              <View key={index} style={[styles.card, { gap: 6 }]}>
                                <Text selectable style={styles.text}>
                                  {check.command || check.name} ·{' '}
                                  {uiText(pullReviewCheckLabels[check.status])}
                                </Text>
                                {!!check.output && (
                                  <Action
                                    secondary
                                    label={
                                      checkOutput === current.id + index
                                        ? uiText('Hide output')
                                        : uiText('Show output')
                                    }
                                    onPress={() =>
                                      setCheckOutput(
                                        checkOutput === current.id + index
                                          ? undefined
                                          : current.id + index,
                                      )
                                    }
                                  />
                                )}
                                {checkOutput === current.id + index && (
                                  <Text selectable style={[styles.muted, { fontSize: 12 }]}>
                                    {check.output}
                                  </Text>
                                )}
                                {check.exitCode !== undefined && (
                                  <Text style={styles.muted}>
                                    {uiText('Exit code: {value0}', { value0: check.exitCode })}
                                  </Text>
                                )}
                              </View>
                            ))}
                        </View>
                      )}
                    </View>
                  )}
                  {current.status === 'running' && (
                    <View style={{ gap: 8 }}>
                      <ReviewActivity review={current} />
                      <Action
                        secondary
                        label={uiText('Cancel review')}
                        onPress={() => {
                          void review.command('stop', { reviewId: current.id })
                        }}
                      />
                    </View>
                  )}
                  {!completed && coverage}
                  {current.findings.map((finding) => {
                    const dismissed = draft?.dismissed.includes(finding.id)
                    const added = draft?.selected.includes(finding.id)
                    return (
                      <View
                        key={finding.id}
                        style={{
                          gap: 8,
                          paddingVertical: 12,
                          borderTopWidth: 1,
                          borderTopColor: colors.border,
                          opacity: dismissed ? 0.6 : 1,
                        }}
                      >
                        <Text
                          accessibilityRole="header"
                          style={[styles.text, { fontSize: 16, fontWeight: '600' }]}
                        >
                          {finding.title}
                        </Text>
                        <Text
                          style={[
                            styles.muted,
                            {
                              fontSize: 12,
                              textTransform: 'capitalize',
                              color: finding.severity === 'high' ? colors.error : colors.muted,
                            },
                          ]}
                        >
                          {finding.severity}
                        </Text>
                        <Action
                          secondary
                          label={`${finding.path}${finding.anchored ? `:${finding.line} · ${finding.side}` : uiText(' · location not verified')}`}
                          onPress={() => {
                            restoreOffset.current = scrollOffset.current
                            setFindingPatch({
                              finding,
                              commit: current.headSha,
                              patch: current.coverage.find((file) => file.path === finding.path)
                                ?.patch,
                            })
                          }}
                        />
                        {finding.reviewerIds?.length ? (
                          <Text style={styles.muted}>
                            {uiText('Found by {value0}', {
                              value0: finding.reviewerIds
                                .map(
                                  (id) =>
                                    current.reviewerResults?.find((reviewer) => reviewer.id === id)
                                      ?.selection.model ?? id,
                                )
                                .join(', '),
                            })}
                          </Text>
                        ) : null}
                        <Text style={styles.text}>{finding.trigger}</Text>
                        <Text style={styles.text}>{finding.impact}</Text>
                        <Text style={styles.muted}>{finding.suggestion}</Text>
                        {finding.evidence && (
                          <>
                            <Action
                              secondary
                              label={
                                evidence === finding.id
                                  ? uiText('Hide evidence')
                                  : uiText('Show evidence and finding check')
                              }
                              onPress={() =>
                                setEvidence(evidence === finding.id ? undefined : finding.id)
                              }
                            />
                            {evidence === finding.id && (
                              <View style={{ gap: 8 }}>
                                <Text selectable style={styles.text}>
                                  {finding.evidence}
                                </Text>
                                <Text style={styles.muted}>{finding.verification}</Text>
                                <Text style={styles.muted}>
                                  {uiText(
                                    'Model confidence: {value0}/10. This is not proof of correctness.',
                                    { value0: finding.confidence },
                                  )}
                                </Text>
                              </View>
                            )}
                          </>
                        )}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                          <Action
                            variant="outline"
                            destructive={added}
                            label={added ? uiText('Remove from draft') : uiText('Add to draft')}
                            disabled={!editable || (!!dismissed && !added)}
                            onPress={() => review.add(finding)}
                          />
                          <Action
                            secondary
                            label={
                              dismissed ? uiText('Restore finding') : uiText('Dismiss finding')
                            }
                            disabled={!editable}
                            onPress={() => {
                              if (!dismissed && added) review.add(finding)
                              review.edit({
                                dismissed: dismissed
                                  ? draft!.dismissed.filter((id) => id !== finding.id)
                                  : [...draft!.dismissed, finding.id],
                              })
                            }}
                          />
                        </View>
                        <Action
                          secondary
                          label={uiText('Check in repository')}
                          disabled={stale}
                          onPress={() => {
                            setOpen(false)
                            onAsk(finding)
                          }}
                        />
                      </View>
                    )
                  })}
                  <Choice
                    label={uiText('File coverage and captured patches')}
                    value={patch ?? ''}
                    items={[
                      { id: '', name: uiText('Inspect coverage') },
                      ...current.coverage.map((file) => ({
                        id: file.path,
                        name: `${file.path} · ${uiText(pullReviewCoverageLabels[file.state])}`,
                      })),
                    ]}
                    onChange={(path) => setPatch(path || undefined)}
                  />
                  {current.missingFiles > 0 && (
                    <Text style={styles.muted}>
                      {uiText('{value0} files were not returned by the forge.', {
                        value0: current.missingFiles,
                      })}
                    </Text>
                  )}
                  {!stale &&
                    current.status === 'completed' &&
                    current.coverage.some(
                      (file) => file.state === 'budget' || file.state === 'failed',
                    ) && (
                      <Action
                        secondary
                        label={uiText('Review remaining files')}
                        disabled={!!blocked || !ready}
                        onPress={() => start(true)}
                      />
                    )}
                  {completed && (
                    <Action
                      secondary
                      label={uiText('Review details')}
                      onPress={() => setShowReviewDetails((open) => !open)}
                    />
                  )}
                  {(!completed || showReviewDetails) && (
                    <View style={{ gap: 8 }}>
                      <Choice
                        label={uiText('Review history')}
                        value={current.id}
                        items={
                          review.report?.reviews.map((pass) => ({
                            id: pass.id,
                            name: `${pass.headSha.slice(0, 7)} · ${pass.status} · ${new Date(pass.createdAt).toLocaleString()}`,
                          })) ?? []
                        }
                        onChange={review.select}
                      />
                      {current.reviewerResults?.map((reviewer) => (
                        <Text key={reviewer.id} style={styles.muted}>
                          {reviewer.selection.harness?.provider ?? reviewer.selection.agentId} ·{' '}
                          {reviewer.selection.model} ·{' '}
                          {uiText(pullReviewerStatusLabels[reviewer.status])} ·{' '}
                          {uiText('{value0}/{value1} batches', {
                            value0: reviewer.completedBatches,
                            value1: reviewer.batches,
                          })}
                          {reviewer.error ? ` · ${reviewer.error}` : ''}
                        </Text>
                      ))}
                      {current.images?.map((image) => (
                        <Text key={image.id} style={styles.muted}>
                          {image.name} · {image.mime}
                        </Text>
                      ))}
                      <Text style={[styles.muted, { fontSize: 12 }]}>
                        {current.selection.model} · {current.baseSha.slice(0, 7)} →{' '}
                        {current.headSha.slice(0, 7)}
                      </Text>
                    </View>
                  )}
                  {current.status === 'completed' && !current.findings.length && (
                    <Text style={styles.muted}>
                      {uiText(
                        'No supported bug findings in this pass. Inspect coverage before deciding.',
                      )}
                    </Text>
                  )}
                  {current.notVerified.map((limit, index) => (
                    <Text key={index} style={[styles.muted, { fontSize: 12 }]}>
                      {limit}
                    </Text>
                  ))}
                  {current.analysis && (
                    <View style={{ gap: 8 }}>
                      <Text style={styles.muted}>
                        {uiText(
                          '{value0} of {value1} batches completed · {value2} snapshot files · {value3} findings filtered',
                          {
                            value0: current.analysis.completedBatches,
                            value1: current.analysis.batches,
                            value2: current.analysis.contextFiles.length,
                            value3: current.analysis.rejectedFindings,
                          },
                        )}
                      </Text>
                      {!!current.analysis.contextFiles.length && (
                        <Choice
                          label={uiText('Snapshot context')}
                          value={contextPath ?? ''}
                          items={[
                            { id: '', name: uiText('Inspect captured context') },
                            ...current.analysis.contextFiles.map((file) => ({
                              id: file.ref + file.path,
                              name: `${file.path} · ${file.ref.slice(0, 7)}`,
                            })),
                          ]}
                          onChange={(path) => setContextPath(path || undefined)}
                        />
                      )}
                    </View>
                  )}
                  {draft && current.status === 'completed' && (
                    <View
                      style={{
                        gap: 12,
                        borderTopWidth: 1,
                        borderColor: colors.border,
                        paddingTop: 16,
                      }}
                    >
                      <Field
                        label={uiText('Your review draft')}
                        multiline
                        maxLength={50000}
                        value={draft.body}
                        editable={editable}
                        onChangeText={(body) => review.edit({ body })}
                      />
                      {!draft.body.trim() &&
                        review.report?.reviews
                          .filter(
                            (pass) =>
                              pass.createdAt < current.createdAt &&
                              !pass.publication &&
                              pass.draft.body.trim(),
                          )
                          .slice(0, 1)
                          .map((pass) => (
                            <Action
                              key={pass.id}
                              secondary
                              label={uiText('Copy draft from the earlier pass')}
                              onPress={() => review.copyDraft(pass)}
                            />
                          ))}
                      <Text
                        accessibilityLiveRegion="polite"
                        style={[styles.muted, { fontSize: 12 }]}
                      >
                        {draftStatus}
                      </Text>
                      <Choice
                        label={uiText('Review decision')}
                        value={draft.event}
                        disabled={!editable}
                        items={[
                          { id: 'comment', name: uiText('Comment') },
                          { id: 'request-changes', name: uiText('Request changes') },
                        ].filter(
                          (item) =>
                            !detail.capabilities ||
                            detail.capabilities.reviewDecisions.some((event) => event === item.id),
                        )}
                        onChange={(event) => {
                          if (event === 'comment' || event === 'request-changes')
                            review.edit({ event })
                        }}
                      />
                      {current.publication && (
                        <>
                          <Text style={styles.muted}>
                            {current.publication.status === 'published'
                              ? current.publication.pendingReviewDecision
                                ? uiText(
                                    'Review text posted. The review decision is not confirmed.',
                                  )
                                : uiText('Review published.')
                              : uiText(
                                  'Publication outcome unknown. No second review will be posted.',
                                )}
                          </Text>
                          {current.publication.notice && (
                            <Text style={styles.muted}>{current.publication.notice}</Text>
                          )}
                          {current.publication.error && (
                            <Text style={styles.error}>{current.publication.error}</Text>
                          )}
                          {current.publication.url && (
                            <Action
                              secondary
                              label={uiText('Open review')}
                              onPress={() => {
                                void Linking.openURL(current.publication!.url!).catch(
                                  (error: unknown) => setLinkError(String(error)),
                                )
                              }}
                            />
                          )}
                          {current.publication.status !== 'published' && (
                            <Action
                              secondary
                              label={uiText('Check publication')}
                              onPress={() => {
                                void review.command('publish', {
                                  reviewId: current.id,
                                  version: current.version,
                                  requestId: current.publication!.requestId,
                                  body: current.publication!.body,
                                })
                              }}
                            />
                          )}
                        </>
                      )}
                    </View>
                  )}
                </>
              )}
            </View>
          )}
        </Sheet>
      )}
    </>
  )
}

type PanelProps = Parameters<typeof LocalMobilePullCodeReview>[0]
export function MobilePullCodeReview(props: PanelProps) {
  const uiText = useInterfaceText()
  const { profile, computers } = useSelectedRuntime(
    runtimeProvider,
    selectMobileReviewComputers,
    sameMobileReviewComputers,
  )
  const { styles } = useTheme()
  const [chosen, setChosen] = useState('')
  const runtimeId = chosen || profile?.id || ''
  return (
    <View style={{ gap: 10 }}>
      {computers.length > 1 && (
        <Choice
          label={uiText('Review on computer')}
          value={runtimeId}
          onChange={(id) => {
            props.rowReviewRun?.()
            setChosen(id)
          }}
          items={computers.map((computer) => ({
            id: computer.id,
            name: computer.name + (computer.connected ? '' : ` · ${uiText('Offline')}`),
            icon: computer.icon,
          }))}
        />
      )}
      {runtimeId === profile?.id || !runtimeId ? (
        <LocalMobilePullCodeReview
          key={runtimeId}
          {...props}
          initiallyOpen={!chosen && props.initiallyOpen}
          rowReviewRun={chosen ? undefined : props.rowReviewRun}
        />
      ) : !computers.some((computer) => computer.id === runtimeId) ? (
        <Text accessibilityRole="alert" style={styles.muted}>
          {uiText('This computer is no longer saved.')}
        </Text>
      ) : (
        <RuntimeScope runtimeId={runtimeId}>
          <RemoteMobilePullCodeReview
            key={runtimeId}
            {...props}
            initiallyOpen={false}
            rowReviewRun={undefined}
          />
        </RuntimeScope>
      )}
    </View>
  )
}
function RemoteMobilePullCodeReview(props: PanelProps) {
  const uiText = useInterfaceText()
  const { repositories, profile, read, connected } = useSelectedRuntime(
    runtimeProvider,
    selectRemoteMobileCodeReview,
  )
  const { styles } = useTheme()
  const source = usePullReviewSource({
    detail: props.detail,
    repositories: repositories ?? [],
    request: read,
    connected,
    scope: JSON.stringify([profile?.id, profile?.connection]),
  })
  return (
    <View style={{ gap: 10 }}>
      {source.candidates.length > 1 && (
        <Choice
          label={uiText('Project')}
          value={source.repositoryId}
          onChange={source.choose}
          items={[
            { id: '', name: uiText('Choose a project') },
            ...source.candidates.map((repository) => ({
              id: repository.id,
              name: repository.name + ' · ' + repository.path,
            })),
          ]}
        />
      )}
      {source.detail && source.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {source.error}
        </Text>
      )}
      {source.detail ? (
        <LocalMobilePullCodeReview
          {...props}
          repositoryId={source.repositoryId}
          detail={{
            ...source.detail,
            stack: props.detail.stack,
            pull: {
              ...source.detail.pull,
              headSha: props.detail.pull.headSha,
              baseSha: props.detail.pull.baseSha,
            },
          }}
          sourceReady={source.ready}
          onRefresh={source.refresh}
        />
      ) : (
        <View style={[styles.card, { gap: 8 }]}>
          <Text style={styles.muted}>
            {!connected
              ? uiText('Reconnect this computer to review.')
              : (source.error ??
                uiText(
                  source.repositoryId
                    ? 'Loading PR on this computer…'
                    : 'Choose a project on this computer.',
                ))}
          </Text>
          {source.error && <Action secondary label={uiText('Retry')} onPress={source.refresh} />}
        </View>
      )}
    </View>
  )
}
