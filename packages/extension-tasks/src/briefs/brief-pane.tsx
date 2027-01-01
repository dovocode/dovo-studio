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
  DropdownMenu,
  EmptyState,
  IconButton,
  Input,
  MenuContent,
  MenuItem,
  MessageResponse,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  cn,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Tabs, TabsList, TabsTab } from '@dovo/studio-ui/tabs'
import { Copy, Download, Ellipsis, Eye, Plus, RefreshCw, ScrollText, X } from 'lucide-react'
import {
  filterBriefDetailByQuery,
  formatBriefDecisionCitation,
} from '../workspace-surfaces-refinements'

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

export function formatBriefMarkdown(detail: BriefDetail): string {
  const lines: string[] = [`# ${detail.brief.title}`, '']
  if (detail.brief.summary) {
    lines.push(detail.brief.summary, '')
  }
  if (detail.decisions.length > 0) {
    lines.push('## Decisions', '')
    for (const decision of detail.decisions) {
      lines.push(`### #${decision.decisionKey}: ${decision.title} (${decision.status})`, '')
      lines.push(decision.ruling, '')
      if (decision.body) lines.push(decision.body, '')
    }
  }
  if (detail.pages.length > 0) {
    lines.push('## Pages', '')
    for (const page of detail.pages) {
      lines.push(`### ${page.title}`, '', page.body, '')
    }
  }
  if (detail.workItems.length > 0) {
    lines.push('## Work items', '')
    for (const item of detail.workItems) {
      const done = item.status === 'done' ? 'x' : ' '
      lines.push(`- [${done}] **${item.title}** (${item.status})`)
      if (item.description) lines.push(`  ${item.description}`)
    }
    lines.push('')
  }
  if (detail.prototypes.length > 0) {
    lines.push('## Prototypes', '')
    for (const proto of detail.prototypes) {
      lines.push(`- ${proto.title} v${proto.version} (${proto.status}, ${proto.fileCount} files)`)
    }
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

function downloadBriefMarkdown(detail: BriefDetail) {
  const slug =
    detail.brief.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'brief'
  const blob = new Blob([formatBriefMarkdown(detail)], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${slug}.md`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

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

const WORK_STATUS_TONES: Record<BriefWorkStatus, string> = {
  ready: 'text-ink-secondary',
  claimed: 'text-status-info',
  in_progress: 'text-status-info',
  in_review: 'text-status-warning',
  done: 'text-status-success',
  blocked: 'text-status-danger',
}

const DECISION_STATUS: Record<BriefDecision['status'], { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'text-ink-tertiary' },
  'local-accepted': { label: 'Local', tone: 'text-status-info' },
  'git-accepted': { label: 'In Git', tone: 'text-status-success' },
  superseded: { label: 'Superseded', tone: 'text-status-warning' },
}

const PROTOTYPE_TONES: Record<BriefDetail['prototypes'][number]['status'], string> = {
  draft: 'text-ink-tertiary',
  approved: 'text-status-success',
  superseded: 'text-status-warning',
}

type BriefForm = 'decision' | 'page' | 'work'

const NO_OPEN_FORMS: Record<BriefForm, boolean> = { decision: false, page: false, work: false }

const hasText = (draft: Record<string, string>) =>
  Object.values(draft).some((value) => value.trim() !== '')

type RowAction = { label: string; disabled?: boolean; run: () => void }

/** The next step of a row stays visible. Its other actions share one menu. */
function RowActions({ subject, actions }: { subject: string; actions: readonly RowAction[] }) {
  const uiText = useInterfaceText()
  const [primary, ...more] = actions
  if (!primary) return null
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2.5 text-xs"
        disabled={primary.disabled}
        onClick={primary.run}
      >
        {primary.label}
      </Button>
      {more.length > 0 && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="size-7 text-ink-secondary hover:text-ink-primary"
              aria-label={uiText('More actions for {title}', { title: subject })}
            >
              <Ellipsis aria-hidden="true" className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
          <MenuContent align="end">
            {more.map((action) => (
              <MenuItem key={action.label} disabled={action.disabled} onSelect={action.run}>
                {action.label}
              </MenuItem>
            ))}
          </MenuContent>
        </DropdownMenu.Root>
      )}
    </div>
  )
}

/** One line until someone adds an item. Hiding the form keeps its text. */
function AddForm({
  label,
  title = label,
  hideLabel,
  open,
  onOpenChange,
  children,
}: {
  label: string
  title?: string
  hideLabel?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  const uiText = useInterfaceText()
  if (!open)
    return (
      <div className="py-1.5">
        <Button
          size="sm"
          variant="ghost"
          className="-ml-1.5 h-7 gap-1.5 px-1.5 text-xs text-ink-secondary hover:text-ink-primary"
          onClick={() => onOpenChange(true)}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          {label}
        </Button>
      </div>
    )
  return (
    <section aria-label={title} className="flex flex-col gap-2 py-2.5">
      <div className="flex items-center justify-between gap-2 text-xs font-medium">
        <span>{title}</span>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
          onClick={() => onOpenChange(false)}
        >
          {hideLabel ?? uiText('Hide')}
        </Button>
      </div>
      {children}
    </section>
  )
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
  const [previewPages, setPreviewPages] = useState(true)
  const [previewPageDraft, setPreviewPageDraft] = useState(false)
  const [commentTarget, setCommentTarget] = useState<{
    kind: 'decision' | 'page' | 'prototype'
    id: string
    anchor?: string
  } | null>(null)
  const [commentBody, setCommentBody] = useState('')

  // Work item draft form (offline-recoverable per Brief)
  const workDraftKey = `work:${selectedId || 'none'}`
  const [workTitle, setWorkTitle] = useState('')
  const [workDescription, setWorkDescription] = useState('')
  const [workDecisionKeys, setWorkDecisionKeys] = useState('')

  const [openForms, setOpenForms] = useState(NO_OPEN_FORMS)
  const setFormOpen = (form: BriefForm, open: boolean) =>
    setOpenForms((forms) => ({ ...forms, [form]: open }))

  // Prototype viewer state
  const [activePrototypeId, setActivePrototypeId] = useState<string | null>(null)
  const [prototypeFiles, setPrototypeFiles] = useState<BriefPrototypeFile[]>([])
  const [prototypeFileQuery, setPrototypeFileQuery] = useState('')
  const [selectedPrototypeFilePath, setSelectedPrototypeFilePath] = useState<string | null>(null)

  // Cross-section Brief search & work status filter
  const [briefSearch, setBriefSearch] = useState('')
  const [workStatusFilter, setWorkStatusFilter] = useState<'all' | BriefWorkStatus>('all')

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
    const work = readDraft(workDraftKey, { title: '', description: '', keys: '' })
    setWorkTitle(work.title)
    setWorkDescription(work.description)
    setWorkDecisionKeys(work.keys)
    setSupersedingKey(null)
    setOpenForms({ decision: hasText(dec), page: hasText(pg), work: hasText(work) })
  }, [decisionDraftKey, pageDraftKey, workDraftKey])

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
  useEffect(() => {
    saveDraft(workDraftKey, {
      title: workTitle,
      description: workDescription,
      keys: workDecisionKeys,
    })
  }, [workDraftKey, workTitle, workDescription, workDecisionKeys])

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
  const filteredPrototypeFiles = useMemo(() => {
    const q = prototypeFileQuery.trim().toLowerCase()
    if (!q) return prototypeFiles
    return prototypeFiles.filter((file) => file.path.toLowerCase().includes(q))
  }, [prototypeFiles, prototypeFileQuery])
  const inspectedPrototypeFile = useMemo(() => {
    if (!selectedPrototypeFilePath) return undefined
    return prototypeFiles.find((file) => file.path === selectedPrototypeFilePath)
  }, [prototypeFiles, selectedPrototypeFilePath])
  const filteredBrief = useMemo(
    () =>
      detail
        ? filterBriefDetailByQuery(detail, briefSearch, workStatusFilter)
        : { decisions: [], pages: [], workItems: [] },
    [detail, briefSearch, workStatusFilter],
  )
  const downloadPrototypeBundle = () => {
    if (!activePrototype || !prototypeFiles.length) return
    const payload = JSON.stringify(
      {
        title: activePrototype.title,
        version: activePrototype.version,
        entryPath: activePrototype.entryPath,
        files: prototypeFiles,
      },
      null,
      2,
    )
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    const slug =
      activePrototype.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'prototype'
    link.download = `${slug}-v${activePrototype.version}.bundle.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice(`Downloaded ${prototypeFiles.length} prototype files.`)
  }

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
      setFormOpen('decision', false)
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
      setFormOpen('page', false)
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
      clearDraft(workDraftKey)
      setWorkTitle('')
      setWorkDescription('')
      setWorkDecisionKeys('')
      setFormOpen('work', false)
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

  const handleCommitPage = (page: BriefDetail['pages'][number]) =>
    runAction(async () => {
      if (!detail) return
      const res = await request(
        '/api/briefs/page/commit',
        { briefId: detail.brief.id, pageId: page.id, mode: 'branch' },
        briefCommitResponseSchema,
      )
      await loadDetail(detail.brief.id)
      setNotice(`Committed ${res.filePath} to ${res.branch}.`)
    })

  const handlePrototypeStatus = (prototype: BriefDetail['prototypes'][number], status: string) =>
    runAction(async () => {
      if (!detail) return
      await request(
        '/api/briefs/prototype/status',
        {
          briefId: detail.brief.id,
          prototypeId: prototype.id,
          status,
          expectedRevision: prototype.revision,
        },
        briefPrototypeResponseSchema,
      )
      await loadDetail(detail.brief.id)
    })

  const handleRevokeGrant = (grant: { id: string; label: string }) =>
    runAction(async () => {
      if (!detail) return
      await request(
        '/api/briefs/grant/revoke',
        { briefId: detail.brief.id, grantId: grant.id },
        mutableStruct({ grant: briefExternalGrantSchema }),
      )
      await loadDetail(detail.brief.id)
      setNotice(`Revoked external grant "${grant.label}".`)
    })

  /** A decision moves from draft to accepted to Git, so its next step comes first. */
  const decisionActions = (decision: BriefDecision): RowAction[] => {
    const comment = {
      label: uiText('Comment'),
      run: () => setCommentTarget({ kind: 'decision', id: decision.decisionKey }),
    }
    const copyCitation = {
      label: 'Copy citation',
      run: () => {
        if (!detail) return
        void copyTextToClipboard(formatBriefDecisionCitation(detail.brief.title, decision))
          .then(() => setNotice(`Copied citation for decision #${decision.decisionKey}.`))
          .catch(() => {})
      },
    }
    if (decision.status === 'superseded') return [copyCitation, comment]
    const local = decision.source !== 'git'
    const accept = {
      label: 'Accept locally',
      disabled: busy,
      run: () => void handleAcceptLocal(decision),
    }
    const commit = {
      label: 'Commit to branch',
      disabled: busy,
      run: () => void handleCommitDecision(decision, 'branch'),
    }
    const supersede = {
      label: 'Supersede',
      run: () => {
        setSupersedingKey(decision.decisionKey)
        setFormOpen('decision', true)
      },
    }
    const canCommit = local && !!detail?.brief.repositoryId
    return [
      ...(local && decision.status === 'draft' ? [accept] : []),
      ...(canCommit && decision.status !== 'git-accepted' ? [commit] : []),
      supersede,
      ...(canCommit && decision.status === 'git-accepted' ? [commit] : []),
      copyCitation,
      comment,
    ]
  }

  const workActions = (item: BriefDetail['workItems'][number]): RowAction[] => [
    {
      label: 'Run with agent',
      disabled: busy,
      run: () => void handleRunWorkWithAgent(item.id),
    },
    ...(['in_review', 'done', 'ready', 'blocked'] as const)
      .filter((next) => next !== item.status && canTransitionBriefWorkStatus(item.status, next))
      .map((next) => ({
        label: `Mark ${WORK_STATUS_LABELS[next]}`,
        disabled: busy,
        run: () => void handleTransitionWork(item.id, next, item.revision),
      })),
    ...(detail?.brief.repositoryId
      ? [
          {
            label: 'Create forge issue',
            disabled: busy,
            run: () => void handleCreateForgeIssue(item.id),
          },
        ]
      : []),
    {
      label: 'Create Linear issue',
      disabled: busy,
      run: () => void handleCreateForgeIssue(item.id, 'linear'),
    },
  ]

  const sections: { id: BriefSection; label: string; count?: number }[] = detail
    ? [
        { id: 'decisions', label: 'Decisions', count: detail.decisions.length },
        { id: 'pages', label: 'Pages', count: detail.pages.length },
        { id: 'work', label: 'Work', count: detail.workItems.length },
        { id: 'prototypes', label: 'Prototypes', count: detail.prototypes.length },
        { id: 'access', label: 'MCP & Share' },
      ]
    : []

  const sectionOrder: BriefSection[] = ['decisions', 'pages', 'work', 'prototypes', 'access']

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface-l1 text-ink-primary"
      data-testid="brief-pane"
      onKeyDown={(event) => {
        if (!detail || !event.altKey || event.ctrlKey || event.metaKey) return
        const idx = Number(event.key) - 1
        if (idx >= 0 && idx < sectionOrder.length) {
          event.preventDefault()
          setSection(sectionOrder[idx]!)
        }
      }}
    >
      <header className="flex h-10 shrink-0 items-center gap-1 px-3">
        <ScrollText aria-hidden="true" className="mr-1 size-3.5 shrink-0 text-ink-tertiary" />
        {summaries.length > 0 ? (
          <Select value={selectedId} onValueChange={setSelectedId}>
            <SelectTrigger
              aria-label="Select Brief"
              className="h-7 min-w-0 max-w-56 px-2 text-xs font-medium"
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
          className="h-7 gap-1 px-2 text-xs text-ink-secondary hover:text-ink-primary"
          aria-expanded={creatingBrief}
          onClick={() => setCreatingBrief((prev) => !prev)}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          New
        </Button>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {detail && (
            <IconButton
              label="Export Brief as Markdown"
              className="size-7 text-ink-secondary hover:text-ink-primary"
              onClick={() => {
                downloadBriefMarkdown(detail)
                setNotice(`Exported "${detail.brief.title}" as Markdown.`)
              }}
            >
              <Download aria-hidden="true" className="size-3.5" />
            </IconButton>
          )}
          {detail && (
            <IconButton
              label="Sync Brief from Git"
              className="size-7 text-ink-secondary hover:text-ink-primary"
              disabled={busy || !connected}
              onClick={() =>
                void runAction(async () => {
                  await loadDetail(detail.brief.id, true)
                  setNotice('Synced settled Brief records from Git.')
                })
              }
            >
              <RefreshCw
                aria-hidden="true"
                className={cn('size-3.5', loading && 'motion-safe:animate-spin')}
              />
            </IconButton>
          )}
          {onClose && (
            <IconButton
              label="Close Brief"
              className="size-7 text-ink-secondary hover:text-ink-primary"
              onClick={onClose}
            >
              <X aria-hidden="true" className="size-3.5" />
            </IconButton>
          )}
        </div>
      </header>

      {detail && (
        <Tabs
          value={section}
          onValueChange={(value) => {
            const next = sections.find(({ id }) => id === value)
            if (next) setSection(next.id)
          }}
        >
          <TabsList
            aria-label="Brief sections"
            className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border-hairline px-2 [scrollbar-width:none]"
          >
            {sections.map(({ id, label, count }, index) => (
              <TabsTab
                key={id}
                value={id}
                data-active={section === id || undefined}
                aria-keyshortcuts={`Alt+${index + 1}`}
                aria-label={count === undefined ? label : `${label} (${count})`}
                className="studio-pane-tab inline-flex h-7.5 shrink-0 items-center gap-1.5 px-2 text-xs text-ink-secondary transition-colors data-[active]:text-ink-primary"
              >
                {label}
                {count !== undefined && (
                  <span className="text-micro tabular-nums text-ink-tertiary">{count}</span>
                )}
              </TabsTab>
            ))}
          </TabsList>
        </Tabs>
      )}

      {detail && (
        <div className="border-b border-border-hairline px-3 py-1.5">
          <Input
            type="search"
            aria-label="Search Brief"
            placeholder="Filter decisions, pages, and work items…"
            className="h-7 text-xs"
            value={briefSearch}
            onChange={(event) => setBriefSearch(event.target.value)}
          />
        </div>
      )}

      {!connected && (
        <p
          role="status"
          className="border-b border-border-hairline px-3 py-1.5 text-xs text-status-warning"
        >
          Offline. Local drafts are preserved in this browser until the runtime reconnects.
        </p>
      )}

      {creatingBrief && (
        <section
          aria-label="New Brief"
          className="flex flex-col gap-2 border-b border-border-hairline px-3 py-2.5"
        >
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
        </section>
      )}

      {error && (
        <p
          role="alert"
          className="border-b border-border-hairline px-3 py-1.5 text-xs text-status-danger"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="border-b border-border-hairline px-3 py-1.5 text-xs text-ink-secondary"
        >
          {notice}
        </p>
      )}

      {!detail ? (
        <EmptyState
          title="No Brief yet"
          description="Promote an answered question or plan from chat, or create a Brief to keep decisions, specs, prototypes, and work items across threads."
          action={
            <Button size="sm" onClick={() => setCreatingBrief(true)}>
              <Plus aria-hidden="true" className="size-3.5" />
              Create Brief
            </Button>
          }
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 text-xs">
          <div className="space-y-1 border-b border-border-hairline py-2.5 empty:hidden">
            {detail.brief.summary && <p className="text-ink-secondary">{detail.brief.summary}</p>}
            {detail.syncState?.lastSha && (
              <p className="font-mono text-micro tabular-nums text-ink-tertiary">
                {detail.syncState.ref} @ {detail.syncState.lastSha.slice(0, 8)}
              </p>
            )}
            {detail.syncState?.lastError && (
              <p className="text-status-warning">Sync warning: {detail.syncState.lastError}</p>
            )}
            {section !== 'decisions' && detail.staleThreads.length > 0 && (
              <p className="tabular-nums text-status-warning">
                {detail.staleThreads.length} stale thread
                {detail.staleThreads.length === 1 ? '' : 's'}
              </p>
            )}
          </div>

          {section === 'decisions' && (
            <div className="flex flex-col divide-y divide-border-hairline">
              {detail.staleThreads.length > 0 && (
                <section aria-label="Threads holding superseded decisions" className="py-2.5">
                  <h3 className="font-medium text-status-warning">
                    Threads holding superseded decisions{' '}
                    <span className="tabular-nums">{detail.staleThreads.length}</span>
                  </h3>
                  <ul>
                    {detail.staleThreads.map((stale) => (
                      <li
                        key={stale.taskId}
                        className="flex min-h-8 items-center justify-between gap-2"
                      >
                        <span className="min-w-0 truncate text-ink-secondary">
                          <span className="text-ink-primary">{stale.taskTitle}</span> ·{' '}
                          {stale.isRunning ? 'running' : 'idle'} · superseded{' '}
                          {stale.decisionKeys.map((k) => `#${k}`).join(', ')}
                        </span>
                        {stale.supersededByKeys[0] && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            disabled={busy}
                            onClick={() =>
                              void handleNotifyThread(
                                stale.supersededByKeys[0]!,
                                stale.taskId,
                                !stale.isRunning,
                              )
                            }
                          >
                            Send update
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <AddForm
                label={uiText('Add decision')}
                title={supersedingKey ? `Supersede decision #${supersedingKey}` : undefined}
                hideLabel={supersedingKey ? 'Cancel supersede' : undefined}
                open={openForms.decision}
                onOpenChange={(open) => {
                  setFormOpen('decision', open)
                  if (!open) setSupersedingKey(null)
                }}
              >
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
                    variant="ghost"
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
              </AddForm>
              {filteredBrief.decisions.map((decision) => {
                const status = DECISION_STATUS[decision.status]
                return (
                  <article
                    key={`${decision.source ?? 'local'}:${decision.decisionKey}`}
                    className="flex items-start gap-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <h3 className="break-words font-medium text-ink-primary">{decision.title}</h3>
                      <p className="flex flex-wrap gap-x-2 text-micro tabular-nums text-ink-tertiary">
                        <span className="font-mono">#{decision.decisionKey}</span>
                        <span className={status.tone}>
                          {decision.supersededBy
                            ? `Superseded by #${decision.supersededBy}`
                            : status.label}
                        </span>
                        {decision.promotedCommitSha && (
                          <span className="font-mono">
                            {decision.promotedCommitSha.slice(0, 8)}
                          </span>
                        )}
                      </p>
                      <p className="break-words text-ink-primary">{decision.ruling}</p>
                      {decision.body && (
                        <p className="whitespace-pre-wrap break-words text-ink-secondary">
                          {decision.body}
                        </p>
                      )}
                    </div>
                    <RowActions subject={decision.title} actions={decisionActions(decision)} />
                  </article>
                )
              })}
            </div>
          )}

          {section === 'pages' && (
            <div className="flex flex-col divide-y divide-border-hairline">
              <div className="flex items-center justify-between gap-2 py-1">
                <AddForm
                  label={uiText('Add page')}
                  open={openForms.page}
                  onOpenChange={(open) => setFormOpen('page', open)}
                >
                  <Input
                    aria-label="Page title"
                    placeholder="Spec page title"
                    value={pageTitle}
                    onChange={(event) => setPageTitle(event.target.value)}
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-micro text-ink-tertiary">
                      {previewPageDraft ? 'Markdown preview' : 'Markdown source'}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 gap-1 px-2 text-micro"
                      aria-pressed={previewPageDraft}
                      onClick={() => setPreviewPageDraft((prev) => !prev)}
                    >
                      <Eye aria-hidden="true" className="size-3" />
                      {previewPageDraft ? 'Edit source' : 'Preview'}
                    </Button>
                  </div>
                  {previewPageDraft ? (
                    <div className="min-h-24 rounded border border-border-hairline p-2.5">
                      {pageBody.trim() ? (
                        <MessageResponse>{pageBody}</MessageResponse>
                      ) : (
                        <p className="text-ink-tertiary">Nothing to preview yet.</p>
                      )}
                    </div>
                  ) : (
                    <Textarea
                      aria-label="Page body"
                      rows={5}
                      placeholder="Markdown spec… (drafts auto-save locally)"
                      value={pageBody}
                      onChange={(event) => setPageBody(event.target.value)}
                    />
                  )}
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      disabled={busy || !connected || !pageTitle.trim()}
                      onClick={() => void handleSavePage()}
                    >
                      Save page
                    </Button>
                  </div>
                </AddForm>
                {!openForms.page && detail.pages.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                    aria-pressed={previewPages}
                    onClick={() => setPreviewPages((prev) => !prev)}
                  >
                    <Eye aria-hidden="true" className="size-3.5" />
                    {previewPages ? 'View raw Markdown' : 'Render Markdown'}
                  </Button>
                )}
              </div>
              {filteredBrief.pages.map((page) => {
                const pageComments = detail.comments.filter(
                  (c) =>
                    c.targetKind === 'page' && (c.targetId === page.id || c.targetId === page.slug),
                )
                return (
                  <article
                    key={`${page.source ?? 'local'}:${page.slug}`}
                    className="space-y-2 py-2.5"
                  >
                    <div className="flex items-start gap-3">
                      <h3 className="min-w-0 flex-1 break-words font-medium">
                        {page.title}{' '}
                        <span
                          className={cn(
                            'text-micro font-normal',
                            page.source === 'git' ? 'text-status-success' : 'text-ink-tertiary',
                          )}
                        >
                          {page.source === 'git' ? 'In Git' : 'Draft'}
                        </span>
                      </h3>
                      <RowActions
                        subject={page.title}
                        actions={[
                          ...(page.source !== 'git' && detail.brief.repositoryId
                            ? [
                                {
                                  label: 'Commit to repo',
                                  disabled: busy,
                                  run: () => void handleCommitPage(page),
                                },
                              ]
                            : []),
                          {
                            label: `Discuss (${pageComments.length})`,
                            run: () => setCommentTarget({ kind: 'page', id: page.id }),
                          },
                        ]}
                      />
                    </div>
                    {previewPages ? (
                      <div className="text-ink-secondary">
                        <MessageResponse>{page.body}</MessageResponse>
                      </div>
                    ) : (
                      <pre className="whitespace-pre-wrap break-words font-mono text-ink-secondary">
                        {page.body}
                      </pre>
                    )}
                    {pageComments.length > 0 && (
                      <ul className="space-y-1 text-ink-secondary">
                        {pageComments.map((c) => (
                          <li key={c.id}>
                            <span className="font-medium text-ink-primary">{c.author}</span>{' '}
                            {c.body}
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
            <div className="flex flex-col divide-y divide-border-hairline">
              <AddForm
                label={uiText('Add work item')}
                title={uiText('New work item')}
                open={openForms.work}
                onOpenChange={(open) => setFormOpen('work', open)}
              >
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
                    {uiText('Add work item')}
                  </Button>
                </div>
              </AddForm>
              {detail.workItems.length > 0 && (
                <div
                  role="group"
                  aria-label="Filter work items by status"
                  className="flex flex-wrap items-center gap-1 py-2"
                >
                  {(
                    [
                      ['all', 'All'],
                      ['ready', 'Ready'],
                      ['in_progress', 'In progress'],
                      ['in_review', 'In review'],
                      ['blocked', 'Blocked'],
                      ['done', 'Done'],
                    ] as const
                  ).map(([statusKey, label]) => (
                    <button
                      key={statusKey}
                      type="button"
                      aria-pressed={workStatusFilter === statusKey}
                      onClick={() => setWorkStatusFilter(statusKey)}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-micro',
                        workStatusFilter === statusKey
                          ? 'border-primary/50 bg-primary/10 font-medium text-ink-primary'
                          : 'border-border-hairline text-ink-tertiary hover:text-ink-primary',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {filteredBrief.workItems.map((item) => (
                <article key={item.id} className="flex items-start gap-3 py-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="break-words font-medium">{item.title}</h3>
                    <p className="flex flex-wrap gap-x-2 text-micro text-ink-tertiary">
                      <span className={WORK_STATUS_TONES[item.status]}>
                        {WORK_STATUS_LABELS[item.status]}
                      </span>
                      {item.staleDecisionKeys.length > 0 && (
                        <span className="text-status-warning">
                          Stale decisions: {item.staleDecisionKeys.map((k) => `#${k}`).join(', ')}
                        </span>
                      )}
                      {item.forgeLinks.map((link) => (
                        <a
                          key={link.id}
                          href={link.url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-4 hover:text-ink-primary"
                        >
                          {link.provider}: {link.issueKey ?? link.issueId}
                        </a>
                      ))}
                    </p>
                    {item.description && (
                      <p className="whitespace-pre-wrap break-words text-ink-secondary">
                        {item.description}
                      </p>
                    )}
                  </div>
                  <RowActions subject={item.title} actions={workActions(item)} />
                </article>
              ))}
            </div>
          )}

          {section === 'prototypes' &&
            (detail.prototypes.length === 0 ? (
              <p className="py-2.5 text-ink-secondary">
                No immutable prototype versions saved yet. Use <strong>Save to Brief</strong> on any
                HTML or SVG thread Artifact to keep approved versions permanently.
              </p>
            ) : (
              <div className="space-y-2.5 py-2.5">
                <div role="group" aria-label="Prototype versions" className="flex flex-wrap gap-1">
                  {detail.prototypes.map((proto) => {
                    const current = activePrototype?.id === proto.id
                    return (
                      <button
                        key={proto.id}
                        type="button"
                        aria-pressed={current}
                        data-active={current || undefined}
                        className="studio-pane-tab inline-flex h-7.5 items-center gap-1.5 px-2 text-ink-secondary transition-colors focus-visible:outline-2 focus-visible:outline-ring data-[active]:text-ink-primary"
                        onClick={() => void loadPrototypeFiles(detail.brief.id, proto.id)}
                      >
                        {proto.title} v{proto.version}
                        <span className={cn('text-micro', PROTOTYPE_TONES[proto.status])}>
                          {proto.status}
                        </span>
                      </button>
                    )
                  })}
                </div>
                {activePrototype && (
                  <>
                    <div className="flex items-center gap-3">
                      <p className="min-w-0 flex-1 text-ink-secondary">
                        <span className="font-medium text-ink-primary">
                          {activePrototype.title}
                        </span>{' '}
                        <span className="tabular-nums">
                          v{activePrototype.version} · {activePrototype.fileCount}{' '}
                          {activePrototype.fileCount === 1 ? 'file' : 'files'}
                        </span>
                      </p>
                      <RowActions
                        subject={activePrototype.title}
                        actions={(['approved', 'superseded', 'draft'] as const)
                          .filter((status) => status !== activePrototype.status)
                          .map((status) => ({
                            label: `Mark ${status}`,
                            disabled: busy,
                            run: () => void handlePrototypeStatus(activePrototype, status),
                          }))}
                      />
                    </div>
                    {activeEntryFile && (
                      <iframe
                        title={`${activePrototype.title} v${activePrototype.version}`}
                        sandbox="allow-scripts"
                        srcDoc={artifactPreviewHtml(activeEntryFile.content)}
                        className="h-[340px] w-full rounded border border-border-hairline bg-white"
                      />
                    )}
                    {prototypeFiles.length > 0 && (
                      <div className="space-y-2 rounded border border-border-hairline p-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Input
                            type="search"
                            aria-label="Filter prototype files"
                            placeholder="Filter prototype files…"
                            className="h-7 min-w-32 flex-1 text-xs"
                            value={prototypeFileQuery}
                            onChange={(event) => setPrototypeFileQuery(event.target.value)}
                          />
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={downloadPrototypeBundle}
                          >
                            <Download aria-hidden="true" className="mr-1 size-3" />
                            Download bundle
                          </Button>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {filteredPrototypeFiles.map((file) => {
                            const active = selectedPrototypeFilePath === file.path
                            return (
                              <button
                                key={file.path}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  setSelectedPrototypeFilePath(active ? null : file.path)
                                }
                                className={cn(
                                  'rounded border px-2 py-0.5 font-mono text-micro',
                                  active
                                    ? 'border-primary/50 bg-primary/10 text-ink-primary'
                                    : 'border-border-hairline text-ink-secondary hover:text-ink-primary',
                                )}
                              >
                                {file.path}
                              </button>
                            )
                          })}
                        </div>
                        {inspectedPrototypeFile && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-micro font-medium text-ink-primary">
                                {inspectedPrototypeFile.path}
                              </span>
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => {
                                  void copyTextToClipboard(inspectedPrototypeFile.content)
                                    .then(() => setNotice(`Copied ${inspectedPrototypeFile.path}.`))
                                    .catch(() => {})
                                }}
                              >
                                <Copy aria-hidden="true" className="mr-1 size-3" />
                                Copy file
                              </Button>
                            </div>
                            <pre className="max-h-56 overflow-auto rounded bg-surface-inset p-2 font-mono text-micro whitespace-pre-wrap break-words">
                              {inspectedPrototypeFile.content}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            ))}

          {section === 'access' && (
            <div className="flex flex-col divide-y divide-border-hairline">
              <div className="space-y-2 py-2.5">
                <h3 className="font-medium">External local MCP grants</h3>
                <p className="text-ink-secondary">
                  Give Cursor, Claude Desktop, or terminal CLIs scoped access to this Brief only via{' '}
                  <code>dovo-server brief-mcp</code> or <code>dovo-brief-mcp</code>. Grants never
                  expose paired device tokens or shell execution.
                </p>
                <div className="flex gap-2">
                  <Input
                    aria-label="External grant label"
                    className="min-w-0 flex-1"
                    value={grantLabel}
                    onChange={(event) => setGrantLabel(event.target.value)}
                    placeholder="e.g. Cursor, Claude Desktop"
                  />
                  <Button size="sm" disabled={busy} onClick={() => void handleCreateGrant()}>
                    Create grant
                  </Button>
                </div>
              </div>
              {createdGrantToken && (
                <GrantSecrets
                  token={createdGrantToken}
                  runtimeAddress={runtimeAddress}
                  briefId={detail.brief.id}
                />
              )}
              {(detail.grants ?? []).map((grant) => (
                <div key={grant.id} className="flex min-h-10 items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate">{grant.label}</span>
                  <span
                    className={cn(
                      'text-micro',
                      grant.revokedAt ? 'text-ink-tertiary' : 'text-status-success',
                    )}
                  >
                    {grant.revokedAt ? 'Revoked' : 'Active'}
                  </span>
                  {!grant.revokedAt && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                      disabled={busy}
                      onClick={() => void handleRevokeGrant(grant)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}

          {commentTarget && (
            <section
              aria-label={`Add comment on ${commentTarget.kind}`}
              className="flex flex-col gap-2 border-t border-border-hairline py-2.5"
            >
              <div className="flex items-center justify-between font-medium">
                <span>Add comment on {commentTarget.kind}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                  onClick={() => setCommentTarget(null)}
                >
                  {uiText('Cancel')}
                </Button>
              </div>
              <Textarea
                aria-label="Comment body"
                autoFocus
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
            </section>
          )}
        </div>
      )}
    </div>
  )
}

function GrantSecrets({
  token,
  runtimeAddress,
  briefId,
}: {
  token: string
  runtimeAddress: string | null
  briefId: string
}) {
  const uiText = useInterfaceText()
  const { serverCommand, standaloneCommand } = buildBriefMcpCommands({
    runtimeAddress,
    token,
    briefId,
  })
  const copyButton = (label: string, text: string) => (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 gap-1 px-2 text-xs text-ink-secondary hover:text-ink-primary"
      onClick={() => void copyTextToClipboard(text)}
    >
      <Copy aria-hidden="true" className="size-3" />
      {label}
    </Button>
  )
  return (
    <>
      <div className="py-2">
        <div className="flex items-center justify-between font-medium">
          <span>Copy token now (shown once)</span>
          {copyButton(uiText('Copy'), token)}
        </div>
        <div className="break-all font-mono text-micro">{token}</div>
      </div>
      <div className="py-2">
        <div className="flex items-center justify-between font-medium">
          <span>Connect command</span>
          {copyButton('Copy command', serverCommand)}
        </div>
        <div className="break-all font-mono text-micro">{serverCommand}</div>
        <div className="mt-1 text-micro text-ink-tertiary">
          Or standalone binary: <code className="break-all">{standaloneCommand}</code>
        </div>
      </div>
    </>
  )
}
