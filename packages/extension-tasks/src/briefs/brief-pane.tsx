import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  artifactPreviewHtml,
  briefCommentResponseSchema,
  briefCommitResponseSchema,
  briefDecisionNotifyResponseSchema,
  briefDecisionSaveResponseSchema,
  briefDecisionSupersedeResponseSchema,
  briefDetailSchema,
  briefExternalGrantSchema,
  briefGrantCreateResponseSchema,
  briefListResponseSchema,
  briefPageSaveResponseSchema,
  briefPrototypeFilesResponseSchema,
  briefPrototypeResponseSchema,
  briefSaveResponseSchema,
  briefWorkItemResponseSchema,
  canTransitionBriefWorkStatus,
  mutableStruct,
  type BriefDecision,
  type BriefDetail,
  type BriefPrototypeFile,
  type BriefSummary,
  type BriefWorkStatus,
  randomUUID,
} from '@dovo/protocol'
import {
  sameWorkspaceFields,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

const cn = (...values: Array<string | false | null | undefined>) => values.filter(Boolean).join(' ')

function Badge({
  variant = 'default',
  className,
  children,
}: {
  variant?: 'default' | 'secondary' | 'outline'
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
        variant === 'default' && 'bg-primary text-primary-foreground',
        variant === 'secondary' && 'bg-secondary text-secondary-foreground',
        variant === 'outline' && 'border border-border text-foreground',
        className,
      )}
    >
      {children}
    </span>
  )
}

function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border p-6 text-center">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {description && <p className="max-w-md text-xs text-muted-foreground">{description}</p>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  )
}
import {
  AlertTriangle,
  Check,
  Copy,
  FileText,
  GitBranch,
  KeyRound,
  Layers,
  ListChecks,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Send,
  X,
} from 'lucide-react'

const DRAFT_STORAGE_PREFIX = 'dovo.brief-draft.v1:'

function readDraft<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${key}`)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function saveDraft(key: string, value: unknown) {
  try {
    localStorage.setItem(`${DRAFT_STORAGE_PREFIX}${key}`, JSON.stringify(value))
  } catch {
    // Storage may be disabled or full.
  }
}

function clearDraft(key: string) {
  try {
    localStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${key}`)
  } catch {
    // Ignore storage errors.
  }
}

const selectBriefTransport = (value: WorkspaceContextValue) => ({
  request: value.request,
  connected: value.connected,
  activeRuntimeId: value.activeRuntimeId,
  runtimeAddress: value.connection?.address ?? null,
})

export function buildBriefMcpCommands({
  runtimeAddress,
  token,
  briefId,
}: {
  runtimeAddress?: string | null
  token?: string | null
  briefId?: string
}) {
  const url = runtimeAddress?.trim() || 'http://127.0.0.1:41464'
  const tokenArg = token?.trim() || '<brief-token>'
  const briefFlag = briefId ? ` --brief ${briefId}` : ''
  return {
    serverCommand: `dovo-server brief-mcp --url ${url} --token ${tokenArg}${briefFlag}`,
    standaloneCommand: `dovo-brief-mcp --url ${url} --token ${tokenArg}${briefFlag}`,
  }
}

type BriefSection = 'decisions' | 'pages' | 'work' | 'prototypes' | 'access'

const WORK_STATUS_LABELS: Record<BriefWorkStatus, string> = {
  ready: 'Ready',
  claimed: 'Claimed',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  blocked: 'Blocked',
}

export function BriefPane({
  briefId: initialBriefId,
  repositoryId,
  taskId,
  onSelectThread,
  onClose,
}: {
  briefId?: string
  repositoryId?: string
  taskId?: string
  onSelectThread?: (taskId: string) => void
  onClose?: () => void
}) {
  const uiText = useInterfaceText()

  const { request, connected, runtimeAddress } = useWorkspaceSelector(
    selectBriefTransport,
    sameWorkspaceFields,
  )
  const [summaries, setSummaries] = useState<BriefSummary[]>([])
  const [selectedId, setSelectedId] = useState<string>(initialBriefId ?? '')
  const [detail, setDetail] = useState<BriefDetail | null>(() =>
    initialBriefId ? readDraft<BriefDetail | null>(`detail-cache:${initialBriefId}`, null) : null,
  )
  const [section, setSection] = useState<BriefSection>('decisions')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string>()
  const [error, setError] = useState<string>()

  // Create Brief form (offline-recoverable)
  const [creatingBrief, setCreatingBrief] = useState(false)
  const [newBriefTitle, setNewBriefTitle] = useState(() => readDraft('new-brief-title', ''))
  const [newBriefSummary, setNewBriefSummary] = useState(() => readDraft('new-brief-summary', ''))

  // Decision draft form (offline-recoverable per Brief)
  const decisionDraftKey = `decision:${selectedId || 'none'}`
  const [decisionTitle, setDecisionTitle] = useState('')
  const [decisionRuling, setDecisionRuling] = useState('')
  const [decisionBody, setDecisionBody] = useState('')
  const [supersedingKey, setSupersedingKey] = useState<string | null>(null)

  // Page draft form (offline-recoverable per Brief)
  const pageDraftKey = `page:${selectedId || 'none'}`
  const [pageTitle, setPageTitle] = useState('')
  const [pageBody, setPageBody] = useState('')
  const [commentTarget, setCommentTarget] = useState<{
    kind: 'decision' | 'page' | 'prototype'
    id: string
    anchor?: string
  } | null>(null)
  const [commentBody, setCommentBody] = useState('')

  // Work item form
  const [workTitle, setWorkTitle] = useState('')
  const [workDescription, setWorkDescription] = useState('')
  const [workDecisionKeys, setWorkDecisionKeys] = useState('')

  // Prototype viewer state
  const [activePrototypeId, setActivePrototypeId] = useState<string | null>(null)
  const [prototypeFiles, setPrototypeFiles] = useState<BriefPrototypeFile[]>([])

  // External MCP grant state
  const [grantLabel, setGrantLabel] = useState('External agent')
  const [createdGrantToken, setCreatedGrantToken] = useState<string | null>(null)

  useEffect(() => {
    if (initialBriefId) setSelectedId(initialBriefId)
  }, [initialBriefId])

  // Restore localStorage drafts whenever selected Brief changes.
  useEffect(() => {
    const dec = readDraft(decisionDraftKey, { title: '', ruling: '', body: '' })
    setDecisionTitle(dec.title)
    setDecisionRuling(dec.ruling)
    setDecisionBody(dec.body)
    const pg = readDraft(pageDraftKey, { title: '', body: '' })
    setPageTitle(pg.title)
    setPageBody(pg.body)
  }, [decisionDraftKey, pageDraftKey])

  useEffect(() => {
    saveDraft('new-brief-title', newBriefTitle)
  }, [newBriefTitle])
  useEffect(() => {
    saveDraft('new-brief-summary', newBriefSummary)
  }, [newBriefSummary])
  useEffect(() => {
    saveDraft(decisionDraftKey, {
      title: decisionTitle,
      ruling: decisionRuling,
      body: decisionBody,
    })
  }, [decisionDraftKey, decisionTitle, decisionRuling, decisionBody])
  useEffect(() => {
    saveDraft(pageDraftKey, { title: pageTitle, body: pageBody })
  }, [pageDraftKey, pageTitle, pageBody])

  const loadList = useCallback(async () => {
    if (!connected) return
    const res = await request(
      '/api/briefs/list',
      repositoryId ? { repositoryId } : {},
      briefListResponseSchema,
    )
    setSummaries(res.briefs)
    setSelectedId((prev) => {
      if (prev && res.briefs.some((item) => item.brief.id === prev)) return prev
      if (initialBriefId && res.briefs.some((item) => item.brief.id === initialBriefId))
        return initialBriefId
      return res.briefs[0]?.brief.id ?? ''
    })
  }, [connected, repositoryId, initialBriefId, request])

  const loadDetail = useCallback(
    async (id: string, syncGit = false) => {
      if (!id) {
        setDetail(null)
        return
      }
      if (!connected) {
        const cached = readDraft<BriefDetail | null>(`detail-cache:${id}`, null)
        if (cached) setDetail(cached)
        return
      }
      setLoading(true)
      try {
        const res = await request('/api/briefs/get', { id, syncGit }, briefDetailSchema)
        setDetail(res)
        saveDraft(`detail-cache:${id}`, res)
        setError(undefined)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not load Brief.')
      } finally {
        setLoading(false)
      }
    },
    [connected, request],
  )

  useEffect(() => {
    void loadList().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Could not load Briefs.')
    })
  }, [loadList])

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId)
    else setDetail(null)
  }, [selectedId, loadDetail])

  const loadPrototypeFiles = useCallback(
    async (briefId: string, prototypeId: string) => {
      const res = await request(
        '/api/briefs/prototype/files',
        { briefId, prototypeId },
        briefPrototypeFilesResponseSchema,
      )
      setActivePrototypeId(prototypeId)
      setPrototypeFiles(res.files)
    },
    [request],
  )

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await fn()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed.')
    } finally {
      setBusy(false)
    }
  }

  const activePrototype = useMemo(
    () => detail?.prototypes.find((p) => p.id === activePrototypeId) ?? detail?.prototypes[0],
    [detail, activePrototypeId],
  )

  useEffect(() => {
    if (
      section === 'prototypes' &&
      detail &&
      activePrototype &&
      activePrototype.id !== activePrototypeId
    ) {
      void loadPrototypeFiles(detail.brief.id, activePrototype.id).catch(() => undefined)
    }
  }, [section, detail, activePrototype, activePrototypeId, loadPrototypeFiles])

  const activeEntryFile = useMemo(() => {
    if (!activePrototype || !prototypeFiles.length) return undefined
    return prototypeFiles.find((f) => f.path === activePrototype.entryPath) ?? prototypeFiles[0]
  }, [activePrototype, prototypeFiles])

  const handleCreateBrief = () =>
    runAction(async () => {
      const res = await request(
        '/api/briefs/save',
        {
          repositoryId: repositoryId ?? null,
          title: newBriefTitle.trim(),
          summary: newBriefSummary.trim(),
          ...(taskId ? { bindTaskId: taskId } : {}),
        },
        briefSaveResponseSchema,
      )
      clearDraft('new-brief-title')
      clearDraft('new-brief-summary')
      setNewBriefTitle('')
      setNewBriefSummary('')
      setCreatingBrief(false)
      setSelectedId(res.brief.id)
      await loadList()
      await loadDetail(res.brief.id)
      setNotice(`Created Brief "${res.brief.title}".`)
    })

  const handleSaveDecision = (status: 'draft' | 'local-accepted') =>
    runAction(async () => {
      if (!detail) return
      if (supersedingKey) {
        const res = await request(
          '/api/briefs/decision/supersede',
          {
            briefId: detail.brief.id,
            supersededDecisionKey: supersedingKey,
            title: decisionTitle.trim(),
            ruling: decisionRuling.trim() || decisionTitle.trim(),
            body: decisionBody.trim(),
            status,
            notifyRunningThreads: true,
          },
          briefDecisionSupersedeResponseSchema,
        )
        setSupersedingKey(null)
        setNotice(
          `Decision #${res.decision.decisionKey} supersedes #${supersedingKey}. Notified ${res.notifiedTaskIds.length} running thread(s); ${res.staleTaskIds.length} thread(s) marked stale.`,
        )
      } else {
        const res = await request(
          '/api/briefs/decision/save',
          {
            briefId: detail.brief.id,
            title: decisionTitle.trim(),
            ruling: decisionRuling.trim() || decisionTitle.trim(),
            body: decisionBody.trim(),
            status,
            sourceTaskId: taskId,
          },
          briefDecisionSaveResponseSchema,
        )
        setNotice(`Saved decision #${res.decision.decisionKey} (${res.decision.status}).`)
      }
      clearDraft(decisionDraftKey)
      setDecisionTitle('')
      setDecisionRuling('')
      setDecisionBody('')
      await loadDetail(detail.brief.id)
      await loadList()
    })

  const handleAcceptLocal = (decision: BriefDecision) =>
    runAction(async () => {
      if (!detail) return
      await request(
        '/api/briefs/decision/save',
        {
          briefId: detail.brief.id,
          id: decision.id,
          expectedRevision: decision.revision,
          title: decision.title,
          ruling: decision.ruling,
          body: decision.body,
          status: 'local-accepted',
        },
        briefDecisionSaveResponseSchema,
      )
      await loadDetail(detail.brief.id)
      await loadList()
      setNotice(`Accepted decision #${decision.decisionKey} locally.`)
    })

  const handleCommitDecision = (decision: BriefDecision, mode: 'branch' | 'direct') =>
    runAction(async () => {
      if (!detail) return
      const res = await request(
        '/api/briefs/decision/commit',
        {
          briefId: detail.brief.id,
          decisionId: decision.id,
          mode,
        },
        briefCommitResponseSchema,
      )
      await loadDetail(detail.brief.id)
      await loadList()
      setNotice(`Committed ${res.filePath} to ${res.branch} (${res.commitSha.slice(0, 8)}).`)
    })

  const handleNotifyThread = (decisionKey: string, targetTaskId: string, wakeIdle: boolean) =>
    runAction(async () => {
      if (!detail) return
      const res = await request(
        '/api/briefs/decision/notify',
        {
          briefId: detail.brief.id,
          decisionKey,
          taskIds: [targetTaskId],
          wakeIdle,
        },
        briefDecisionNotifyResponseSchema,
      )
      await loadDetail(detail.brief.id)
      setNotice(
        res.notifiedTaskIds.length
          ? `Sent Brief update #${decisionKey} to thread.`
          : 'Thread already received this decision update.',
      )
    })

  const handleSavePage = () =>
    runAction(async () => {
      if (!detail) return
      const res = await request(
        '/api/briefs/page/save',
        {
          briefId: detail.brief.id,
          title: pageTitle.trim(),
          body: pageBody,
        },
        briefPageSaveResponseSchema,
      )
      clearDraft(pageDraftKey)
      setPageTitle('')
      setPageBody('')
      await loadDetail(detail.brief.id)
      setNotice(`Saved page "${res.page.title}".`)
    })

  const handleAddComment = () =>
    runAction(async () => {
      if (!detail || !commentTarget || !commentBody.trim()) return
      await request(
        '/api/briefs/comment/save',
        {
          briefId: detail.brief.id,
          targetKind: commentTarget.kind,
          targetId: commentTarget.id,
          anchorKey: commentTarget.anchor,
          body: commentBody.trim(),
        },
        briefCommentResponseSchema,
      )
      setCommentBody('')
      setCommentTarget(null)
      await loadDetail(detail.brief.id)
    })

  const handleCreateWorkItem = () =>
    runAction(async () => {
      if (!detail || !workTitle.trim()) return
      const keys = workDecisionKeys
        .split(/[,\s]+/)
        .map((k) => k.trim())
        .filter(Boolean)
      await request(
        '/api/briefs/work/save',
        {
          briefId: detail.brief.id,
          title: workTitle.trim(),
          description: workDescription.trim(),
          decisionKeys: keys,
        },
        briefWorkItemResponseSchema,
      )
      setWorkTitle('')
      setWorkDescription('')
      setWorkDecisionKeys('')
      await loadDetail(detail.brief.id)
      await loadList()
    })

  const handleTransitionWork = (
    workItemId: string,
    status: BriefWorkStatus,
    expectedRevision: number,
  ) =>
    runAction(async () => {
      if (!detail) return
      await request(
        '/api/briefs/work/transition',
        {
          briefId: detail.brief.id,
          workItemId,
          status,
          expectedRevision,
        },
        briefWorkItemResponseSchema,
      )
      await loadDetail(detail.brief.id)
      await loadList()
    })

  const pendingRunAgentRequestsRef = useRef<Map<string, string>>(new Map())

  const handleRunWorkWithAgent = (workItemId: string) =>
    runAction(async () => {
      if (!detail) return
      const key = `${detail.brief.id}:${workItemId}`
      const requestId = pendingRunAgentRequestsRef.current.get(key) ?? randomUUID()
      pendingRunAgentRequestsRef.current.set(key, requestId)
      const res = await request(
        '/api/briefs/work/run-agent',
        {
          briefId: detail.brief.id,
          workItemId,
          requestId,
          execution: 'worktree',
        },
        briefWorkItemResponseSchema,
      )
      pendingRunAgentRequestsRef.current.delete(key)
      await loadDetail(detail.brief.id)
      if (res.taskId) {
        setNotice(`Started agent thread ${res.taskId.slice(0, 8)} in a new worktree.`)
        onSelectThread?.(res.taskId)
      }
    })

  const handleCreateForgeIssue = (workItemId: string, provider?: 'linear') =>
    runAction(async () => {
      if (!detail) return
      await request(
        '/api/briefs/work/link-forge',
        {
          briefId: detail.brief.id,
          workItemId,
          mode: 'create',
          ...(provider ? { provider } : {}),
          requestId: randomUUID(),
        },
        briefWorkItemResponseSchema,
      )
      await loadDetail(detail.brief.id)
      setNotice('Created and linked external issue.')
    })

  const handleCreateGrant = () =>
    runAction(async () => {
      if (!detail) return
      const res = await request(
        '/api/briefs/grant/create',
        { briefId: detail.brief.id, label: grantLabel.trim() || 'External agent' },
        briefGrantCreateResponseSchema,
      )
      setCreatedGrantToken(res.token)
      await loadDetail(detail.brief.id)
    })

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface-l1 text-ink-primary"
      data-testid="brief-pane"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border-hairline px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <ScrollText className="size-4 shrink-0 text-ink-secondary" />
          {summaries.length > 0 ? (
            <Select value={selectedId} onValueChange={setSelectedId}>
              <SelectTrigger
                aria-label="Select Brief"
                className="h-7 max-w-[220px] px-2 text-xs font-medium"
              >
                <SelectValue placeholder="Select Brief" />
              </SelectTrigger>
              <SelectContent>
                {summaries.map((item) => (
                  <SelectItem key={item.brief.id} value={item.brief.id}>
                    {item.brief.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="text-xs font-semibold">Brief</span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => setCreatingBrief((prev) => !prev)}
          >
            <Plus className="size-3.5" />
            New
          </Button>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {detail && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Sync Brief from Git"
              title="Sync Brief from Git"
              className="size-7 p-0"
              disabled={busy || !connected}
              onClick={() =>
                void runAction(async () => {
                  await loadDetail(detail.brief.id, true)
                  setNotice('Synced settled Brief records from Git.')
                })
              }
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            </Button>
          )}
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Close Brief"
              title="Close Brief"
              className="size-7 p-0"
              onClick={onClose}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      </header>

      {!connected && (
        <div className="border-b border-border-hairline bg-status-warning/10 px-3 py-1.5 text-micro text-status-warning">
          Offline — local drafts are preserved in this browser until the runtime reconnects.
        </div>
      )}

      {creatingBrief && (
        <div className="flex flex-col gap-2 border-b border-border-hairline bg-surface-l2/60 p-3">
          <Input
            aria-label="Brief title"
            placeholder="Brief title (e.g. Offline Sync, Auth Refactor)"
            value={newBriefTitle}
            onChange={(event) => setNewBriefTitle(event.target.value)}
          />
          <Textarea
            aria-label="Brief summary"
            rows={2}
            placeholder="Short summary of goals and boundaries…"
            value={newBriefSummary}
            onChange={(event) => setNewBriefSummary(event.target.value)}
          />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => setCreatingBrief(false)}>
              {uiText('Cancel')}
            </Button>
            <Button
              size="sm"
              disabled={busy || !connected || !newBriefTitle.trim()}
              onClick={() => void handleCreateBrief()}
            >
              Create Brief
            </Button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="border-b border-border-hairline bg-surface-l2 px-3 py-1.5 text-xs text-ink-secondary"
        >
          {notice}
        </div>
      )}

      {!detail ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            title="No Brief yet"
            description="Promote an answered question or plan from chat, or create a Brief to keep decisions, specs, prototypes, and work items across threads."
            action={
              <Button size="sm" onClick={() => setCreatingBrief(true)}>
                <Plus className="mr-1.5 size-3.5" />
                Create Brief
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <div className="flex shrink-0 flex-col gap-1 border-b border-border-hairline bg-surface-l2/30 px-3 py-2">
            {detail.brief.summary && (
              <p className="text-xs text-ink-secondary">{detail.brief.summary}</p>
            )}
            <div className="flex flex-wrap items-center gap-2 text-micro text-ink-tertiary">
              {detail.syncState?.lastSha && (
                <span className="inline-flex items-center gap-1">
                  <GitBranch className="size-3" />
                  {detail.syncState.ref} @ {detail.syncState.lastSha.slice(0, 8)}
                </span>
              )}
              {detail.syncState?.lastError && (
                <span className="inline-flex items-center gap-1 text-status-warning">
                  <AlertTriangle className="size-3" />
                  Sync warning: {detail.syncState.lastError}
                </span>
              )}
              {detail.staleThreads.length > 0 && (
                <Badge variant="outline" className="text-micro text-status-warning">
                  {detail.staleThreads.length} stale thread
                  {detail.staleThreads.length === 1 ? '' : 's'}
                </Badge>
              )}
            </div>
            <div className="mt-1 flex flex-wrap gap-1" role="tablist" aria-label="Brief sections">
              {(
                [
                  ['decisions', `Decisions (${detail.decisions.length})`, ScrollText],
                  ['pages', `Pages (${detail.pages.length})`, FileText],
                  ['work', `Work (${detail.workItems.length})`, ListChecks],
                  ['prototypes', `Prototypes (${detail.prototypes.length})`, Layers],
                  ['access', 'MCP & Share', KeyRound],
                ] as const
              ).map(([id, label, Icon]) => (
                <Button
                  key={id}
                  role="tab"
                  aria-selected={section === id}
                  size="sm"
                  variant={section === id ? 'secondary' : 'ghost'}
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => setSection(id)}
                >
                  <Icon className="size-3" />
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {section === 'decisions' && (
              <div className="flex flex-col gap-3">
                {detail.staleThreads.length > 0 && (
                  <div className="rounded-md border border-status-warning/40 bg-status-warning/10 p-2.5 text-xs">
                    <div className="font-medium text-status-warning">
                      Threads holding superseded decisions
                    </div>
                    <ul className="mt-1.5 flex flex-col gap-1.5">
                      {detail.staleThreads.map((stale) => (
                        <li key={stale.taskId} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {stale.taskTitle} ({stale.isRunning ? 'running' : 'idle'}) — superseded{' '}
                            {stale.decisionKeys.map((k) => `#${k}`).join(', ')}
                          </span>
                          {stale.supersededByKeys[0] && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-micro"
                              disabled={busy}
                              onClick={() =>
                                void handleNotifyThread(
                                  stale.supersededByKeys[0]!,
                                  stale.taskId,
                                  !stale.isRunning,
                                )
                              }
                            >
                              <Send className="mr-1 size-3" />
                              Send update
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-col gap-2 rounded-md border border-border-hairline bg-surface-l2/40 p-2.5">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>
                      {supersedingKey ? `Supersede decision #${supersedingKey}` : 'Add decision'}
                    </span>
                    {supersedingKey && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 text-micro"
                        onClick={() => setSupersedingKey(null)}
                      >
                        Cancel supersede
                      </Button>
                    )}
                  </div>
                  <Input
                    aria-label="Decision title"
                    placeholder="Decision title"
                    value={decisionTitle}
                    onChange={(event) => setDecisionTitle(event.target.value)}
                  />
                  <Textarea
                    aria-label="Decision ruling"
                    rows={2}
                    placeholder="Concise ruling injected into threads…"
                    value={decisionRuling}
                    onChange={(event) => setDecisionRuling(event.target.value)}
                  />
                  <Textarea
                    aria-label="Decision context"
                    rows={2}
                    placeholder="Tradeoffs & reasoning (optional)…"
                    value={decisionBody}
                    onChange={(event) => setDecisionBody(event.target.value)}
                  />
                  <div className="flex justify-end gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !connected || !decisionTitle.trim()}
                      onClick={() => void handleSaveDecision('draft')}
                    >
                      Save draft
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy || !connected || !decisionTitle.trim()}
                      onClick={() => void handleSaveDecision('local-accepted')}
                    >
                      {supersedingKey ? 'Supersede & accept' : 'Accept locally'}
                    </Button>
                  </div>
                </div>

                {detail.decisions.map((decision) => (
                  <article
                    key={`${decision.source ?? 'local'}:${decision.decisionKey}`}
                    className="flex flex-col gap-1.5 rounded-md border border-border-hairline bg-surface-l2/30 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline">#{decision.decisionKey}</Badge>
                        <Badge
                          variant={
                            decision.status === 'git-accepted'
                              ? 'default'
                              : decision.status === 'superseded'
                                ? 'secondary'
                                : 'outline'
                          }
                        >
                          {decision.status === 'git-accepted'
                            ? 'In Git'
                            : decision.status === 'local-accepted'
                              ? 'Local'
                              : decision.status === 'superseded'
                                ? 'Superseded'
                                : 'Draft'}
                        </Badge>
                        <span className="font-semibold text-ink-primary">{decision.title}</span>
                      </div>
                      {decision.promotedCommitSha && (
                        <span className="font-mono text-micro text-ink-tertiary">
                          {decision.promotedCommitSha.slice(0, 8)}
                        </span>
                      )}
                    </div>
                    <p className="text-ink-primary">{decision.ruling}</p>
                    {decision.body && (
                      <p className="whitespace-pre-wrap text-ink-secondary">{decision.body}</p>
                    )}
                    {decision.supersededBy && (
                      <p className="text-micro text-status-warning">
                        Superseded by #{decision.supersededBy}
                      </p>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {decision.status === 'draft' && decision.source !== 'git' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-micro"
                          disabled={busy}
                          onClick={() => void handleAcceptLocal(decision)}
                        >
                          <Check className="mr-1 size-3" />
                          Accept locally
                        </Button>
                      )}
                      {decision.source !== 'git' &&
                        decision.status !== 'superseded' &&
                        detail.brief.repositoryId && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-micro"
                            disabled={busy}
                            onClick={() => void handleCommitDecision(decision, 'branch')}
                          >
                            <GitBranch className="mr-1 size-3" />
                            Commit to branch
                          </Button>
                        )}
                      {decision.status !== 'superseded' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-micro"
                          onClick={() => setSupersedingKey(decision.decisionKey)}
                        >
                          Supersede
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-micro"
                        onClick={() =>
                          setCommentTarget({ kind: 'decision', id: decision.decisionKey })
                        }
                      >
                        <MessageSquare className="mr-1 size-3" />
                        Comment
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {section === 'pages' && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2 rounded-md border border-border-hairline bg-surface-l2/40 p-2.5">
                  <Input
                    aria-label="Page title"
                    placeholder="Spec page title"
                    value={pageTitle}
                    onChange={(event) => setPageTitle(event.target.value)}
                  />
                  <Textarea
                    aria-label="Page body"
                    rows={5}
                    placeholder="Markdown spec… (drafts auto-save locally)"
                    value={pageBody}
                    onChange={(event) => setPageBody(event.target.value)}
                  />
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      disabled={busy || !connected || !pageTitle.trim()}
                      onClick={() => void handleSavePage()}
                    >
                      Save page
                    </Button>
                  </div>
                </div>
                {detail.pages.map((page) => {
                  const pageComments = detail.comments.filter(
                    (c) =>
                      c.targetKind === 'page' &&
                      (c.targetId === page.id || c.targetId === page.slug),
                  )
                  return (
                    <article
                      key={`${page.source ?? 'local'}:${page.slug}`}
                      className="flex flex-col gap-2 rounded-md border border-border-hairline bg-surface-l2/30 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold">{page.title}</span>
                          <Badge variant="outline">
                            {page.source === 'git' ? 'In Git' : 'Draft'}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-1">
                          {page.source !== 'git' && detail.brief.repositoryId && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-micro"
                              disabled={busy}
                              onClick={() =>
                                void runAction(async () => {
                                  const res = await request(
                                    '/api/briefs/page/commit',
                                    { briefId: detail.brief.id, pageId: page.id, mode: 'branch' },
                                    briefCommitResponseSchema,
                                  )
                                  await loadDetail(detail.brief.id)
                                  setNotice(`Committed ${res.filePath} to ${res.branch}.`)
                                })
                              }
                            >
                              <GitBranch className="mr-1 size-3" />
                              Commit to repo
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-micro"
                            onClick={() => setCommentTarget({ kind: 'page', id: page.id })}
                          >
                            <MessageSquare className="mr-1 size-3" />
                            Discuss ({pageComments.length})
                          </Button>
                        </div>
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-ink-secondary">
                        {page.body}
                      </pre>
                      {pageComments.length > 0 && (
                        <ul className="mt-1 flex flex-col gap-1 border-t border-border-hairline pt-2">
                          {pageComments.map((c) => (
                            <li key={c.id} className="text-micro text-ink-secondary">
                              <strong>{c.author}:</strong> {c.body}
                            </li>
                          ))}
                        </ul>
                      )}
                    </article>
                  )
                })}
              </div>
            )}

            {section === 'work' && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2 rounded-md border border-border-hairline bg-surface-l2/40 p-2.5">
                  <Input
                    aria-label="Work item title"
                    placeholder="New work item title"
                    value={workTitle}
                    onChange={(event) => setWorkTitle(event.target.value)}
                  />
                  <Textarea
                    aria-label="Work item description"
                    rows={2}
                    placeholder="Acceptance criteria & notes…"
                    value={workDescription}
                    onChange={(event) => setWorkDescription(event.target.value)}
                  />
                  <Input
                    aria-label="Referenced decision keys"
                    placeholder="Linked decision IDs (optional, e.g. 0001, 0002)"
                    value={workDecisionKeys}
                    onChange={(event) => setWorkDecisionKeys(event.target.value)}
                  />
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      disabled={busy || !connected || !workTitle.trim()}
                      onClick={() => void handleCreateWorkItem()}
                    >
                      Add work item
                    </Button>
                  </div>
                </div>
                {detail.workItems.map((item) => (
                  <article
                    key={item.id}
                    className="flex flex-col gap-2 rounded-md border border-border-hairline bg-surface-l2/30 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{item.title}</span>
                      <div className="flex items-center gap-1.5">
                        {item.staleDecisionKeys.length > 0 && (
                          <Badge variant="outline" className="text-micro text-status-warning">
                            Stale decisions: {item.staleDecisionKeys.map((k) => `#${k}`).join(', ')}
                          </Badge>
                        )}
                        <Badge variant="secondary">{WORK_STATUS_LABELS[item.status]}</Badge>
                      </div>
                    </div>
                    {item.description && (
                      <p className="whitespace-pre-wrap text-ink-secondary">{item.description}</p>
                    )}
                    {item.forgeLinks.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {item.forgeLinks.map((link) => (
                          <a
                            key={link.id}
                            href={link.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-border-hairline px-2 py-0.5 text-micro underline"
                          >
                            {link.provider}: {link.issueKey ?? link.issueId}
                          </a>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="default"
                        className="h-6 px-2 text-micro"
                        disabled={busy}
                        onClick={() => void handleRunWorkWithAgent(item.id)}
                      >
                        <Play className="mr-1 size-3" />
                        Run with agent
                      </Button>
                      {(['in_review', 'done', 'ready', 'blocked'] as const)
                        .filter(
                          (next) =>
                            next !== item.status && canTransitionBriefWorkStatus(item.status, next),
                        )
                        .map((next) => (
                          <Button
                            key={next}
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-micro"
                            disabled={busy}
                            onClick={() => void handleTransitionWork(item.id, next, item.revision)}
                          >
                            Mark {WORK_STATUS_LABELS[next]}
                          </Button>
                        ))}
                      {detail.brief.repositoryId && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-micro"
                          disabled={busy}
                          onClick={() => void handleCreateForgeIssue(item.id)}
                        >
                          Create forge issue
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-micro"
                        disabled={busy}
                        onClick={() => void handleCreateForgeIssue(item.id, 'linear')}
                      >
                        Create Linear issue
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {section === 'prototypes' && (
              <div className="flex flex-col gap-3">
                {detail.prototypes.length === 0 ? (
                  <p className="text-xs text-ink-secondary">
                    No immutable prototype versions saved yet. Use <strong>Save to Brief</strong> on
                    any HTML or SVG thread Artifact to keep approved versions permanently.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {detail.prototypes.map((proto) => (
                        <Button
                          key={proto.id}
                          size="sm"
                          variant={activePrototype?.id === proto.id ? 'secondary' : 'outline'}
                          className="h-7 gap-1.5 text-xs"
                          onClick={() => void loadPrototypeFiles(detail.brief.id, proto.id)}
                        >
                          {proto.title} v{proto.version}
                          <Badge variant="outline" className="text-micro">
                            {proto.status}
                          </Badge>
                        </Button>
                      ))}
                    </div>
                    {activePrototype && (
                      <div className="flex flex-col gap-2 rounded-md border border-border-hairline p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span>
                            <strong>{activePrototype.title}</strong> · v{activePrototype.version} (
                            {activePrototype.fileCount} file
                            {activePrototype.fileCount === 1 ? '' : 's'})
                          </span>
                          <div className="flex gap-1">
                            {(['draft', 'approved', 'superseded'] as const)
                              .filter((s) => s !== activePrototype.status)
                              .map((nextStatus) => (
                                <Button
                                  key={nextStatus}
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-micro"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAction(async () => {
                                      await request(
                                        '/api/briefs/prototype/status',
                                        {
                                          briefId: detail.brief.id,
                                          prototypeId: activePrototype.id,
                                          status: nextStatus,
                                          expectedRevision: activePrototype.revision,
                                        },
                                        briefPrototypeResponseSchema,
                                      )
                                      await loadDetail(detail.brief.id)
                                    })
                                  }
                                >
                                  Mark {nextStatus}
                                </Button>
                              ))}
                          </div>
                        </div>
                        {activeEntryFile && (
                          <iframe
                            title={`${activePrototype.title} v${activePrototype.version}`}
                            sandbox="allow-scripts"
                            srcDoc={artifactPreviewHtml(activeEntryFile.content)}
                            className="h-[340px] w-full rounded border border-border-hairline bg-white"
                          />
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {section === 'access' && (
              <div className="flex flex-col gap-3 text-xs">
                <div className="flex flex-col gap-2 rounded-md border border-border-hairline bg-surface-l2/40 p-3">
                  <div className="font-semibold">External local MCP grants</div>
                  <p className="text-ink-secondary">
                    Give Cursor, Claude Desktop, or terminal CLIs scoped access to this Brief only
                    via <code>dovo-server brief-mcp</code> or <code>dovo-brief-mcp</code>. Grants
                    never expose paired device tokens or shell execution.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      aria-label="External grant label"
                      value={grantLabel}
                      onChange={(event) => setGrantLabel(event.target.value)}
                      placeholder="e.g. Cursor, Claude Desktop"
                    />
                    <Button size="sm" disabled={busy} onClick={() => void handleCreateGrant()}>
                      Create grant
                    </Button>
                  </div>
                  {createdGrantToken &&
                    (() => {
                      const { serverCommand, standaloneCommand } = buildBriefMcpCommands({
                        runtimeAddress,
                        token: createdGrantToken,
                        briefId: detail.brief.id,
                      })
                      return (
                        <div className="space-y-2 rounded border border-border-hairline bg-surface-l1 p-2 font-mono text-micro">
                          <div>
                            <div className="mb-1 flex items-center justify-between font-sans text-xs font-medium">
                              <span>Copy token now (shown once)</span>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-micro"
                                onClick={() => void copyTextToClipboard(createdGrantToken)}
                              >
                                <Copy className="mr-1 size-3" />
                                {uiText('Copy')}
                              </Button>
                            </div>
                            <div className="break-all">{createdGrantToken}</div>
                          </div>
                          <div className="border-t border-border-hairline pt-2">
                            <div className="mb-1 flex items-center justify-between font-sans text-xs font-medium">
                              <span>Connect command</span>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-micro"
                                onClick={() => void copyTextToClipboard(serverCommand)}
                              >
                                <Copy className="mr-1 size-3" />
                                Copy command
                              </Button>
                            </div>
                            <div className="break-all">{serverCommand}</div>
                            <div className="mt-1 font-sans text-micro text-ink-tertiary">
                              Or standalone binary:{' '}
                              <code className="break-all">{standaloneCommand}</code>
                            </div>
                          </div>
                        </div>
                      )
                    })()}
                  {(detail.grants ?? []).map((grant) => (
                    <div
                      key={grant.id}
                      className="flex items-center justify-between rounded border border-border-hairline px-2.5 py-1.5"
                    >
                      <span>
                        {grant.label}{' '}
                        {grant.revokedAt ? (
                          <Badge variant="secondary">Revoked</Badge>
                        ) : (
                          <Badge variant="outline">Active</Badge>
                        )}
                      </span>
                      {!grant.revokedAt && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-micro"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              await request(
                                '/api/briefs/grant/revoke',
                                { briefId: detail.brief.id, grantId: grant.id },
                                mutableStruct({ grant: briefExternalGrantSchema }),
                              )
                              await loadDetail(detail.brief.id)
                              setNotice(`Revoked external grant "${grant.label}".`)
                            })
                          }
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {commentTarget && (
              <div className="mt-3 flex flex-col gap-2 rounded-md border border-border-hairline bg-surface-l2 p-2.5 text-xs">
                <div className="flex items-center justify-between font-medium">
                  <span>Add comment on {commentTarget.kind}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-micro"
                    onClick={() => setCommentTarget(null)}
                  >
                    {uiText('Cancel')}
                  </Button>
                </div>
                <Textarea
                  aria-label="Comment body"
                  rows={2}
                  value={commentBody}
                  onChange={(event) => setCommentBody(event.target.value)}
                  placeholder="Write a comment…"
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={busy || !commentBody.trim()}
                    onClick={() => void handleAddComment()}
                  >
                    Post comment
                  </Button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
