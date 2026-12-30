import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { router } from 'expo-router'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  briefCommentResponseSchema,
  briefDecisionSaveResponseSchema,
  briefDetailSchema,
  briefListResponseSchema,
  briefPrototypeResponseSchema,
  briefWorkItemResponseSchema,
  canTransitionBriefWorkStatus,
  randomUUID,
  type BriefCommentTargetKind,
  type BriefDecision,
  type BriefDetail,
  type BriefSummary,
  type BriefWorkStatus,
} from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { taskHref } from '../shell/task-route'
import { Action } from '../ui/controls/action'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { EmptyState } from '../ui/content/empty-state'
import { Text } from '../ui/content/text'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useTheme } from '../ui/theme'

type MobileBriefTab = 'decisions' | 'pages' | 'work' | 'prototypes'

export default function BriefsScreen() {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { activeId, snapshot, connected, read } = useRuntime()
  const supported = snapshot?.briefsSupported === true

  const [briefs, setBriefs] = useState<BriefSummary[]>([])
  const [selectedId, setSelectedId] = useState<string>('')
  const [loadedDetail, setDetail] = useState<BriefDetail | null>(null)
  const detail = loadedDetail?.brief.id === selectedId ? loadedDetail : null
  const selection = useRef(selectedId)
  const detailRequest = useRef(0)
  const [tab, setTab] = useState<MobileBriefTab>('decisions')
  const [listing, setListing] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const loading = listing || loadingDetail
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [commentTarget, setCommentTarget] = useState('')
  const runAgentRequestIds = useRef<Map<string, string>>(new Map())

  const loadList = useCallback(async () => {
    if (!connected || !supported) return
    setListing(true)
    try {
      const res = await read('/api/briefs/list', {}, briefListResponseSchema)
      setBriefs(res.briefs)
      setSelectedId((prev) =>
        prev && res.briefs.some((entry) => entry.brief.id === prev)
          ? prev
          : (res.briefs[0]?.brief.id ?? ''),
      )
      setError(undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : uiText('Could not load Briefs.'))
    } finally {
      setListing(false)
    }
  }, [connected, supported, read, uiText])

  const loadDetail = useCallback(
    async (id: string, syncGit = false) => {
      if (selection.current !== id) return
      const request = ++detailRequest.current
      if (!supported || !id) {
        setDetail(null)
        return
      }
      if (!connected) return
      setLoadingDetail(true)
      try {
        const res = await read('/api/briefs/get', { id, syncGit }, briefDetailSchema)
        if (request !== detailRequest.current) return
        setDetail(res)
        setError(undefined)
      } catch (cause) {
        if (request !== detailRequest.current) return
        setError(cause instanceof Error ? cause.message : uiText('Could not load Brief.'))
      } finally {
        if (request === detailRequest.current) setLoadingDetail(false)
      }
    },
    [connected, supported, read, uiText],
  )

  useEffect(() => {
    void loadList()
  }, [loadList])

  useEffect(() => {
    selection.current = selectedId
    setLoadingDetail(false)
    void loadDetail(selectedId)
    return () => {
      detailRequest.current++
      selection.current = ''
    }
  }, [selectedId, loadDetail])

  const saveDecisionStatus = async (
    decision: BriefDecision,
    nextStatus: 'draft' | 'local-accepted',
  ) => {
    if (!detail) return
    setBusy(true)
    try {
      await read(
        '/api/briefs/decision/save',
        {
          briefId: detail.brief.id,
          id: decision.id,
          expectedRevision: decision.revision,
          title: decision.title,
          ruling: decision.ruling,
          body: decision.body,
          status: nextStatus,
        },
        briefDecisionSaveResponseSchema,
      )
      await loadDetail(detail.brief.id)
      await loadList()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : uiText('Could not accept decision.'))
    } finally {
      setBusy(false)
    }
  }

  const runWorkWithAgent = async (workItemId: string) => {
    if (!detail || !connected) return
    const key = `${detail.brief.id}:${workItemId}`
    const requestId = runAgentRequestIds.current.get(key) ?? randomUUID()
    runAgentRequestIds.current.set(key, requestId)
    setBusy(true)
    try {
      const res = await read(
        '/api/briefs/work/run-agent',
        { briefId: detail.brief.id, workItemId, requestId, execution: 'worktree' },
        briefWorkItemResponseSchema,
      )
      runAgentRequestIds.current.delete(key)
      await loadDetail(detail.brief.id)
      if (res.taskId && activeId) router.push(taskHref(activeId, res.taskId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : uiText('Could not update work item.'))
    } finally {
      setBusy(false)
    }
  }

  const commentEditor = (targetKind: BriefCommentTargetKind, targetId: string) => {
    const key = JSON.stringify([activeId, selectedId, targetKind, targetId])
    if (commentTarget !== key)
      return <Action secondary label={uiText('Comment')} onPress={() => setCommentTarget(key)} />

    const body = drafts[key] ?? ''
    const send = async () => {
      if (!detail || !connected || !body.trim() || busy) return
      setBusy(true)
      try {
        await read(
          '/api/briefs/comment/save',
          { briefId: detail.brief.id, targetKind, targetId, body: body.trim() },
          briefCommentResponseSchema,
        )
        setDrafts((current) => (current[key] === body ? { ...current, [key]: '' } : current))
        await loadDetail(detail.brief.id)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    }
    return (
      <>
        <Field
          label={uiText('Comment')}
          value={body}
          onChangeText={(text) => setDrafts((current) => ({ ...current, [key]: text }))}
          maxLength={16000}
          multiline
        />
        <Action
          secondary
          label={uiText('Send')}
          disabled={busy || !connected || !body.trim()}
          onPress={() => void send()}
        />
        <Action secondary label={uiText('Cancel')} onPress={() => setCommentTarget('')} />
      </>
    )
  }

  const transitionWork = async (
    workItemId: string,
    status: BriefWorkStatus,
    expectedRevision: number,
  ) => {
    if (!detail) return
    setBusy(true)
    try {
      await read(
        '/api/briefs/work/transition',
        { briefId: detail.brief.id, workItemId, status, expectedRevision },
        briefWorkItemResponseSchema,
      )
      await loadDetail(detail.brief.id)
      await loadList()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : uiText('Could not update work item.'))
    } finally {
      setBusy(false)
    }
  }

  const approvePrototype = async (prototypeId: string, expectedRevision: number) => {
    if (!detail) return
    setBusy(true)
    try {
      await read(
        '/api/briefs/prototype/status',
        { briefId: detail.brief.id, prototypeId, status: 'approved', expectedRevision },
        briefPrototypeResponseSchema,
      )
      await loadDetail(detail.brief.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : uiText('Could not approve prototype.'))
    } finally {
      setBusy(false)
    }
  }

  if (!supported) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title={uiText('Briefs')} />
        <EmptyState
          icon="artifact"
          title={uiText('Briefs require an updated computer')}
          description={uiText(
            'Update the connected Dovo runtime to view and approve Brief decisions, specs, work items, and prototypes.',
          )}
        />
      </View>
    )
  }

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={detail ? detail.brief.title : uiText('Briefs')}
        buttons={
          detail
            ? [
                {
                  label: uiText('Sync Git'),
                  icon: 'refresh',
                  disabled: busy || loading || !connected,
                  onPress: () => void loadDetail(detail.brief.id, true),
                },
              ]
            : undefined
        }
      />

      {error ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        </View>
      ) : null}

      {listing && !briefs.length ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.text} />
        </View>
      ) : briefs.length === 0 ? (
        <EmptyState
          icon="artifact"
          title={uiText('No Briefs yet')}
          description={uiText(
            'Promote an answered question, plan, or artifact from a thread to create a project Brief.',
          )}
        />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Choice
            label={uiText('Brief')}
            value={selectedId}
            items={briefs.map((entry) => ({
              id: entry.brief.id,
              name: uiText('{title} ({count} accepted)', {
                title: entry.brief.title,
                count: entry.counts.acceptedDecisions,
              }),
            }))}
            onChange={(value) => {
              if (value === selectedId) return
              detailRequest.current++
              selection.current = value
              setDetail(null)
              setError(undefined)
              setSelectedId(value)
            }}
          />

          {loadingDetail && !detail && <ActivityIndicator color={colors.text} />}
          {detail ? (
            <>
              {detail.brief.summary ? (
                <Text style={{ color: colors.muted }}>{detail.brief.summary}</Text>
              ) : null}

              <Choice
                label={uiText('Section')}
                value={tab}
                items={[
                  {
                    id: 'decisions',
                    name: uiText('Decisions ({count})', { count: detail.decisions.length }),
                  },
                  { id: 'pages', name: uiText('Pages ({count})', { count: detail.pages.length }) },
                  {
                    id: 'work',
                    name: uiText('Work ({count})', { count: detail.workItems.length }),
                  },
                  {
                    id: 'prototypes',
                    name: uiText('Prototypes ({count})', { count: detail.prototypes.length }),
                  },
                ]}
                onChange={(value) => setTab(value as MobileBriefTab)}
              />

              {tab === 'decisions' &&
                detail.decisions.map((decision) => (
                  <View
                    key={`${decision.source ?? 'local'}:${decision.decisionKey}`}
                    style={styles.card}
                  >
                    <Text style={{ fontWeight: '600' }}>
                      {`#${decision.decisionKey} · ${decision.title} (${decision.status})`}
                    </Text>
                    <Text>{decision.ruling}</Text>
                    {commentEditor('decision', decision.decisionKey)}
                    {decision.supersededBy ? (
                      <Text style={{ color: colors.muted }}>
                        {uiText('Superseded by #{id}', { id: decision.supersededBy })}
                      </Text>
                    ) : null}
                    {decision.status === 'draft' && decision.source !== 'git' ? (
                      <Action
                        label={uiText('Accept locally')}
                        disabled={busy}
                        onPress={() => void saveDecisionStatus(decision, 'local-accepted')}
                      />
                    ) : decision.status === 'local-accepted' && decision.source !== 'git' ? (
                      <Action
                        secondary
                        label={uiText('Reset')}
                        disabled={busy}
                        onPress={() => void saveDecisionStatus(decision, 'draft')}
                      />
                    ) : null}
                  </View>
                ))}

              {tab === 'pages' &&
                detail.pages.map((page) => (
                  <View key={`${page.source ?? 'local'}:${page.slug}`} style={styles.card}>
                    <Text style={{ fontWeight: '600' }}>{page.title}</Text>
                    <Text style={{ color: colors.muted }}>{page.body}</Text>
                    {commentEditor('page', page.id)}
                  </View>
                ))}

              {tab === 'work' &&
                detail.workItems.map((item) => (
                  <View key={item.id} style={styles.card}>
                    <Text
                      style={{ fontWeight: '600' }}
                    >{`${item.title} · ${item.status.replace('_', ' ')}`}</Text>
                    {item.staleDecisionKeys.length > 0 ? (
                      <Text style={{ color: colors.error }}>
                        {uiText('Stale decisions: {ids}', {
                          ids: item.staleDecisionKeys.map((k) => `#${k}`).join(', '),
                        })}
                      </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Action
                        label={uiText('Run')}
                        disabled={busy || !connected}
                        onPress={() => void runWorkWithAgent(item.id)}
                      />
                      {(['in_review', 'done', 'ready'] as const)
                        .filter(
                          (next) =>
                            next !== item.status && canTransitionBriefWorkStatus(item.status, next),
                        )
                        .map((next) => (
                          <Action
                            key={next}
                            variant="outline"
                            label={uiText('Mark {status}', { status: next.replace('_', ' ') })}
                            disabled={busy}
                            onPress={() => void transitionWork(item.id, next, item.revision)}
                          />
                        ))}
                    </View>
                  </View>
                ))}

              {tab === 'prototypes' &&
                detail.prototypes.map((proto) => (
                  <View key={proto.id} style={styles.card}>
                    <Text style={{ fontWeight: '600' }}>
                      {`${proto.title} · v${proto.version} (${proto.status})`}
                    </Text>
                    <Text style={{ color: colors.muted }}>
                      {uiText('{files} files · {kb} KB', {
                        files: proto.fileCount,
                        kb: Math.round(proto.byteSize / 1024),
                      })}
                    </Text>
                    {commentEditor('prototype', proto.id)}
                    {proto.status !== 'approved' ? (
                      <Action
                        label={uiText('Approve version')}
                        disabled={busy}
                        onPress={() => void approvePrototype(proto.id, proto.revision)}
                      />
                    ) : null}
                  </View>
                ))}

              <View style={styles.card}>
                <Text style={{ fontWeight: '600' }}>
                  {`${uiText('Comment')} (${detail.comments.length})`}
                </Text>
                {detail.comments.map((comment) => (
                  <View key={comment.id} style={{ gap: 2 }}>
                    <Text>{comment.body}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>
                      {new Date(comment.createdAt).toLocaleString()}
                    </Text>
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </ScrollView>
      )}
    </View>
  )
}
