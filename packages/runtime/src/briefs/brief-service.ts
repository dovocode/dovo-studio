import { randomUUID } from 'node:crypto'
import {
  BRIEF_CONTEXT_MAX_BYTES,
  BRIEF_UPDATE_MAX_BYTES,
  formatDecisionMarkdown,
  formatPageMarkdown,
  nextDecisionKey,
  slugifyBriefSegment,
  taskIsWorking,
  validateDecisionGraph,
  type AgentBriefCommand,
  type Brief,
  type BriefDecision,
  type BriefDetail,
  type BriefDiagnostic,
  type BriefGitSyncState,
  type BriefPage,
  type BriefPrototype,
  type BriefPrototypeFile,
  type BriefPublishedSnapshot,
  type BriefStaleThread,
  type BriefSummary,
  type BriefWorkItem,
  type Repository,
  type TaskSummary,
} from '@dovo/protocol'
import { HttpError, errorMessage } from '../errors.js'
import type { Artifacts } from '../artifacts/artifacts.js'
import type { BriefStore } from '../storage/briefs.js'
import { BriefGitReader, normalizeBriefRepoPath } from './git-reader.js'

export interface BriefTaskHooks {
  listTasks(): readonly TaskSummary[]
  listRepositories(): readonly Repository[]
  getTask(taskId: string): TaskSummary | undefined
  bindTaskToBrief(taskId: string, briefId: string): void
  enqueueUpdate(input: {
    taskId: string
    messageId: string
    text: string
    wakeIdle: boolean
  }): Promise<boolean>
  spawnWorkItemThread(input: {
    brief: Brief
    workItem: BriefWorkItem
    prompt: string
    execution: 'main' | 'worktree'
  }): Promise<{ taskId: string }>
}

export interface BriefForgeHooks {
  createIssue(input: {
    repositoryId: string
    provider?: 'github' | 'gitlab' | 'azure' | 'jira' | 'linear'
    title: string
    body: string
    issueType?: string
    linearTeamId?: string
  }): Promise<{
    provider: string
    issueId: string
    issueKey?: string
    title?: string
    url: string
    state?: string
  }>
}

function decisionRevisionKey(decision: BriefDecision): string {
  return decision.promotedCommitSha
    ? `git:${decision.promotedCommitSha.slice(0, 12)}`
    : `local:${decision.revision}`
}

function truncateUtf8(input: string, maxBytes: number): string {
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input
  const suffix = '\n…(truncated; call brief tool for full details)'
  const budget = Math.max(64, maxBytes - Buffer.byteLength(suffix, 'utf8'))
  let lo = 0
  let hi = input.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (Buffer.byteLength(input.slice(0, mid), 'utf8') <= budget) lo = mid
    else hi = mid - 1
  }
  return `${input.slice(0, lo)}${suffix}`
}

function mediaTypeForPath(filePath: string, fallbackFormat?: string): string {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  if (lower.endsWith('.css')) return 'text/css'
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript'
  if (lower.endsWith('.json')) return 'application/json'
  if (lower.endsWith('.md')) return 'text/markdown'
  if (fallbackFormat === 'html') return 'text/html'
  if (fallbackFormat === 'svg') return 'image/svg+xml'
  return 'text/plain'
}

export class BriefService {
  constructor(
    readonly store: BriefStore,
    readonly gitReader: BriefGitReader,
    private readonly hooks: BriefTaskHooks,
    private readonly artifacts?: Pick<Artifacts, 'read'>,
    private readonly forge?: BriefForgeHooks,
  ) {}

  private repositoryFor(brief: Brief): Repository | undefined {
    if (!brief.repositoryId) return undefined
    return this.hooks.listRepositories().find((repo) => repo.id === brief.repositoryId)
  }

  private gitRefFor(brief: Brief, repo?: Repository): string {
    return brief.designatedRef?.trim() || repo?.branch?.trim() || 'HEAD'
  }

  /**
   * Merges Git-indexed settled decisions with local SQLite decisions without two-way sync.
   * Git owns committed decisions; local rows with a matching promoted key deduplicate cleanly.
   */
  mergedDecisions(brief: Brief): {
    decisions: BriefDecision[]
    syncState?: BriefGitSyncState
    diagnostics: BriefDiagnostic[]
  } {
    const repo = this.repositoryFor(brief)
    const ref = this.gitRefFor(brief, repo)
    const syncState = repo ? this.store.getGitSyncState(repo.id, ref) : undefined
    const gitRecords = repo
      ? this.store.listGitIndex(repo.id, ref, 'decision', brief.decisionsPath)
      : []
    const localDecisions = this.store.listLocalDecisions(brief.id)

    const byKey = new Map<string, BriefDecision>()
    const gitSupersededBy = new Map<string, string>()

    for (const record of gitRecords) {
      const parsed = record.parsed as {
        id: string
        brief?: string
        title: string
        status: 'accepted' | 'superseded'
        owner?: string
        createdAt?: string
        updatedAt?: string
        supersedes?: string[]
        supersededBy?: string
        contentHash?: string
        ruling: string
        body: string
      }
      if (parsed.brief && parsed.brief !== brief.slug && parsed.brief !== brief.id) continue
      const supersedes = Array.isArray(parsed.supersedes) ? parsed.supersedes : []
      for (const oldKey of supersedes) gitSupersededBy.set(oldKey, parsed.id)
      const nowFallback = record.indexedAt
      byKey.set(parsed.id, {
        id: `git:${repo!.id}:${parsed.id}`,
        briefId: brief.id,
        decisionKey: parsed.id,
        title: parsed.title,
        ruling: parsed.ruling,
        body: parsed.body,
        status: parsed.status === 'superseded' ? 'superseded' : 'git-accepted',
        ...(parsed.owner ? { owner: parsed.owner } : {}),
        supersedes,
        ...(parsed.supersededBy ? { supersededBy: parsed.supersededBy } : {}),
        promotedCommitSha: record.commitSha,
        promotedPath: record.filePath,
        ...(parsed.contentHash ? { contentHash: parsed.contentHash } : {}),
        source: 'git',
        revision: 1,
        createdAt: parsed.createdAt ?? nowFallback,
        updatedAt: parsed.updatedAt ?? parsed.createdAt ?? nowFallback,
      })
    }

    // Apply implicit supersedes links from newer Git decisions.
    for (const [oldKey, newerKey] of gitSupersededBy) {
      const existing = byKey.get(oldKey)
      if (existing && existing.status !== 'superseded') {
        byKey.set(oldKey, { ...existing, status: 'superseded', supersededBy: newerKey })
      }
    }

    for (const local of localDecisions) {
      const gitMatch = byKey.get(local.decisionKey)
      if (gitMatch) {
        // Git owns settled records; preserve local provenance metadata without duplicating the row.
        byKey.set(local.decisionKey, {
          ...gitMatch,
          ...(local.sourceTaskId ? { sourceTaskId: local.sourceTaskId } : {}),
          ...(local.sourceMessageId ? { sourceMessageId: local.sourceMessageId } : {}),
          ...(local.sourceQuestionId ? { sourceQuestionId: local.sourceQuestionId } : {}),
        })
        continue
      }
      const newerFromGit = gitSupersededBy.get(local.decisionKey)
      byKey.set(
        local.decisionKey,
        newerFromGit ? { ...local, status: 'superseded', supersededBy: newerFromGit } : local,
      )
    }

    const decisions = [...byKey.values()].sort((a, b) => a.decisionKey.localeCompare(b.decisionKey))
    const diagnostics = [...(syncState?.diagnostics ?? []), ...validateDecisionGraph(decisions)]
    return { decisions, syncState, diagnostics }
  }

  mergedPages(brief: Brief): BriefPage[] {
    const repo = this.repositoryFor(brief)
    const ref = this.gitRefFor(brief, repo)
    const gitRecords = repo ? this.store.listGitIndex(repo.id, ref, 'page', brief.pagesPath) : []
    const localPages = this.store.listLocalPages(brief.id)
    const bySlug = new Map<string, BriefPage>()

    for (const record of gitRecords) {
      const parsed = record.parsed as {
        slug: string
        brief?: string
        title: string
        updatedAt?: string
        body: string
      }
      if (parsed.brief && parsed.brief !== brief.slug && parsed.brief !== brief.id) continue
      bySlug.set(parsed.slug, {
        id: `git:${repo!.id}:page:${parsed.slug}`,
        briefId: brief.id,
        slug: parsed.slug,
        title: parsed.title,
        body: parsed.body,
        promotedCommitSha: record.commitSha,
        promotedPath: record.filePath,
        source: 'git',
        revision: 1,
        createdAt: parsed.updatedAt ?? record.indexedAt,
        updatedAt: parsed.updatedAt ?? record.indexedAt,
      })
    }

    for (const local of localPages) {
      if (bySlug.has(local.slug) && local.promotedCommitSha) continue
      bySlug.set(local.slug, local)
    }

    return [...bySlug.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  computeStaleThreads(brief: Brief, decisions: readonly BriefDecision[]): BriefStaleThread[] {
    const superseded = new Map<string, string>()
    for (const d of decisions) {
      if (d.status === 'superseded') {
        superseded.set(d.decisionKey, d.supersededBy ?? '')
      }
      for (const oldKey of d.supersedes) {
        superseded.set(oldKey, d.decisionKey)
      }
    }
    if (!superseded.size) return []

    const receipts = this.store.listReceiptsForBrief(brief.id)
    const deliveredByTask = new Map<string, Set<string>>()
    for (const r of receipts) {
      const set = deliveredByTask.get(r.taskId) ?? new Set<string>()
      set.add(r.decisionKey)
      deliveredByTask.set(r.taskId, set)
    }

    const tasksById = new Map(this.hooks.listTasks().map((task) => [task.id, task]))
    const stale: BriefStaleThread[] = []
    for (const [taskId, receivedKeys] of deliveredByTask) {
      const task = tasksById.get(taskId)
      if (!task || task.archived || task.archivedAt) continue
      const staleOldKeys: string[] = []
      const replacementKeys = new Set<string>()
      for (const key of receivedKeys) {
        if (!superseded.has(key)) continue
        const replacement = superseded.get(key)
        if (replacement && receivedKeys.has(replacement)) continue
        staleOldKeys.push(key)
        if (replacement) replacementKeys.add(replacement)
      }
      if (!staleOldKeys.length) continue
      stale.push({
        taskId,
        taskTitle: task.title,
        taskStatus: task.status,
        isRunning: taskIsWorking(task),
        queuePaused: !!task.queuePaused,
        decisionKeys: staleOldKeys.sort(),
        supersededByKeys: [...replacementKeys].sort(),
      })
    }
    return stale
  }

  // ─── Sync From Designated Git Ref ──────────────────────────────────────────

  async syncFromGit(
    briefId: string,
    options: { fetchRemote?: boolean; notifyRunningThreads?: boolean } = {},
  ): Promise<{ detail: BriefDetail; notifiedTaskIds: string[] }> {
    const brief = this.store.requireBrief(briefId)
    const repo = this.repositoryFor(brief)
    if (!repo) {
      return { detail: this.getDetail(briefId), notifiedTaskIds: [] }
    }
    const ref = this.gitRefFor(brief, repo)
    const before = this.mergedDecisions(brief).decisions
    const beforeSuperseded = new Set(
      before.filter((d) => d.status === 'superseded').map((d) => d.decisionKey),
    )

    try {
      const snapshot = await this.gitReader.readSnapshot({
        repoDirectory: repo.path,
        ref: brief.designatedRef,
        decisionsPath: brief.decisionsPath,
        pagesPath: brief.pagesPath,
        fetchRemote: options.fetchRemote,
      })
      const entries = [
        ...snapshot.decisions.map(({ filePath, decision }) => ({
          filePath,
          kind: 'decision' as const,
          recordId: decision.id,
          parsed: decision as unknown as Record<string, unknown>,
        })),
        ...snapshot.pages.map(({ filePath, page }) => ({
          filePath,
          kind: 'page' as const,
          recordId: page.slug,
          parsed: page as unknown as Record<string, unknown>,
        })),
      ]
      this.store.replaceGitIndex(
        repo.id,
        snapshot.ref,
        snapshot.commitSha,
        entries,
        snapshot.diagnostics,
        [brief.decisionsPath, brief.pagesPath],
      )
    } catch (error) {
      // Offline / fetch failure safety: preserve last verified SHA and never treat decisions as deleted.
      this.store.recordGitSyncError(repo.id, ref, errorMessage(error))
      return { detail: this.getDetail(briefId), notifiedTaskIds: [] }
    }

    const detail = this.getDetail(briefId)
    const notifiedTaskIds: string[] = []
    if (options.notifyRunningThreads !== false) {
      for (const decision of detail.decisions) {
        if (decision.status === 'superseded' && !beforeSuperseded.has(decision.decisionKey)) {
          const replacement = decision.supersededBy
            ? detail.decisions.find((d) => d.decisionKey === decision.supersededBy)
            : undefined
          if (replacement) {
            const notified = await this.notifyAffectedThreads(brief, replacement, {
              wakeIdle: false,
            })
            notifiedTaskIds.push(...notified.notifiedTaskIds)
          }
        }
      }
    }
    return { detail, notifiedTaskIds: [...new Set(notifiedTaskIds)] }
  }

  // ─── Read APIs ─────────────────────────────────────────────────────────────

  listSummaries(
    options: { repositoryId?: string; includeArchived?: boolean } = {},
  ): BriefSummary[] {
    return this.store.listBriefs(options).map((brief) => {
      const { decisions, syncState } = this.mergedDecisions(brief)
      const pages = this.mergedPages(brief)
      const supersededKeys = new Set(
        decisions.filter((d) => d.status === 'superseded').map((d) => d.decisionKey),
      )
      const workItems = this.store.listWorkItems(brief.id, supersededKeys)
      const prototypes = this.store.listPrototypes(brief.id)
      const staleThreads = this.computeStaleThreads(brief, decisions)
      return {
        brief,
        counts: {
          decisions: decisions.length,
          acceptedDecisions: decisions.filter(
            (d) => d.status === 'local-accepted' || d.status === 'git-accepted',
          ).length,
          draftDecisions: decisions.filter((d) => d.status === 'draft').length,
          pages: pages.length,
          workItems: workItems.length,
          readyWork: workItems.filter((w) => w.status === 'ready').length,
          prototypes: prototypes.length,
          staleThreads: staleThreads.length,
        },
        ...(syncState ? { syncState } : {}),
      }
    })
  }

  getDetail(briefId: string): BriefDetail {
    const brief = this.store.requireBrief(briefId)
    const { decisions, syncState, diagnostics } = this.mergedDecisions(brief)
    const pages = this.mergedPages(brief)
    const supersededKeys = new Set(
      decisions.filter((d) => d.status === 'superseded').map((d) => d.decisionKey),
    )
    const workItems = this.store.listWorkItems(brief.id, supersededKeys)
    const prototypes = this.store.listPrototypes(brief.id)
    const comments = this.store.listComments(brief.id)
    const staleThreads = this.computeStaleThreads(brief, decisions)
    const grants = this.store.listGrants(brief.id)
    return {
      brief,
      decisions,
      pages,
      comments,
      workItems,
      prototypes,
      staleThreads,
      grants,
      ...(syncState ? { syncState } : {}),
      diagnostics,
    }
  }

  // ─── Write & Lifecycle APIs ────────────────────────────────────────────────

  saveBrief(input: {
    id?: string
    expectedRevision?: number
    repositoryId?: string | null
    title: string
    summary?: string
    slug?: string
    designatedRef?: string | null
    decisionsPath?: string
    pagesPath?: string
    bindTaskId?: string
  }): Brief {
    const brief = this.store.saveBrief(input)
    if (input.bindTaskId) {
      this.hooks.bindTaskToBrief(input.bindTaskId, brief.id)
    }
    return brief
  }

  saveDecision(input: {
    briefId: string
    id?: string
    expectedRevision?: number
    decisionKey?: string
    title: string
    ruling: string
    body?: string
    status?: 'draft' | 'local-accepted'
    owner?: string
    supersedes?: readonly string[]
    sourceTaskId?: string
    sourceMessageId?: string
    sourceQuestionId?: string
  }): BriefDecision {
    const brief = this.store.requireBrief(input.briefId)
    const existingKeys = this.mergedDecisions(brief).decisions.map((d) => d.decisionKey)
    return this.store.saveDecision(input, existingKeys)
  }

  async supersedeDecision(input: {
    briefId: string
    supersededDecisionKey: string
    title: string
    ruling: string
    body?: string
    status?: 'draft' | 'local-accepted'
    owner?: string
    notifyRunningThreads?: boolean
  }): Promise<{
    decision: BriefDecision
    notifiedTaskIds: string[]
    staleTaskIds: string[]
  }> {
    const brief = this.store.requireBrief(input.briefId)
    const merged = this.mergedDecisions(brief).decisions
    const target = merged.find((d) => d.decisionKey === input.supersededDecisionKey)
    if (!target) {
      throw new HttpError(404, `Decision "${input.supersededDecisionKey}" not found in this Brief.`)
    }
    const replacementKey = nextDecisionKey(merged.map((d) => d.decisionKey))
    const replacement = this.store.saveDecision(
      {
        briefId: brief.id,
        decisionKey: replacementKey,
        title: input.title,
        ruling: input.ruling,
        body: input.body,
        status: input.status ?? 'local-accepted',
        owner: input.owner,
        supersedes: [target.decisionKey],
      },
      merged.map((d) => d.decisionKey),
    )
    this.store.markDecisionSuperseded(brief.id, target.decisionKey, replacement.decisionKey)

    const afterMerged = this.mergedDecisions(brief).decisions
    const stale = this.computeStaleThreads(brief, afterMerged)
    let notifiedTaskIds: string[] = []
    if (input.notifyRunningThreads !== false && replacement.status !== 'draft') {
      const notified = await this.notifyAffectedThreads(brief, replacement, { wakeIdle: false })
      notifiedTaskIds = notified.notifiedTaskIds
    }
    return {
      decision: replacement,
      notifiedTaskIds,
      staleTaskIds: stale.map((entry) => entry.taskId),
    }
  }

  async commitDecisionToRepo(input: {
    briefId: string
    decisionId: string
    mode: 'branch' | 'direct'
    branchName?: string
    commitMessage?: string
  }) {
    const brief = this.store.requireBrief(input.briefId)
    const repo = this.repositoryFor(brief)
    if (!repo) {
      throw new HttpError(
        400,
        'Bind this Brief to a Git project before committing to a repository.',
      )
    }
    const decision = this.store.getDecision(input.decisionId)
    if (!decision || decision.briefId !== brief.id) {
      throw new HttpError(404, 'Local Brief decision not found.')
    }
    const slug = slugifyBriefSegment(decision.title)
    const filePath = normalizeBriefRepoPath(
      `${brief.decisionsPath}/${decision.decisionKey}-${slug}.md`,
    )
    const markdown = formatDecisionMarkdown({
      id: decision.decisionKey,
      brief: brief.slug,
      title: decision.title,
      status: decision.status === 'superseded' ? 'superseded' : 'accepted',
      owner: decision.owner,
      createdAt: decision.createdAt,
      updatedAt: decision.updatedAt,
      supersedes: decision.supersedes,
      supersededBy: decision.supersededBy,
      ruling: decision.ruling,
      body: decision.body,
    })
    const result = await this.gitReader.commitMarkdownFile({
      repoDirectory: repo.path,
      baseRef: brief.designatedRef,
      mode: input.mode,
      branchName: input.branchName ?? `brief/${brief.slug}-${decision.decisionKey}`,
      filePath,
      content: markdown,
      commitMessage:
        input.commitMessage ??
        `brief(${brief.slug}): accept decision ${decision.decisionKey}: ${decision.title}`,
    })
    this.store.markDecisionPromoted(decision.id, result.commitSha, result.filePath)
    if (input.mode === 'direct') {
      await this.syncFromGit(brief.id, { fetchRemote: false, notifyRunningThreads: false })
    }
    return result
  }

  async commitPageToRepo(input: {
    briefId: string
    pageId: string
    mode: 'branch' | 'direct'
    branchName?: string
    commitMessage?: string
  }) {
    const brief = this.store.requireBrief(input.briefId)
    const repo = this.repositoryFor(brief)
    if (!repo) {
      throw new HttpError(
        400,
        'Bind this Brief to a Git project before committing to a repository.',
      )
    }
    const page = this.store.getPage(input.pageId)
    if (!page || page.briefId !== brief.id) {
      throw new HttpError(404, 'Local Brief page not found.')
    }
    const filePath = normalizeBriefRepoPath(`${brief.pagesPath}/${page.slug}.md`)
    const markdown = formatPageMarkdown({
      slug: page.slug,
      brief: brief.slug,
      title: page.title,
      updatedAt: page.updatedAt,
      body: page.body,
    })
    const result = await this.gitReader.commitMarkdownFile({
      repoDirectory: repo.path,
      baseRef: brief.designatedRef,
      mode: input.mode,
      branchName: input.branchName ?? `brief/${brief.slug}-page-${page.slug}`,
      filePath,
      content: markdown,
      commitMessage: input.commitMessage ?? `brief(${brief.slug}): publish page "${page.title}"`,
    })
    this.store.markPagePromoted(page.id, result.commitSha, result.filePath)
    if (input.mode === 'direct') {
      await this.syncFromGit(brief.id, { fetchRemote: false, notifyRunningThreads: false })
    }
    return result
  }

  async notifyAffectedThreads(
    brief: Brief,
    replacement: BriefDecision,
    options: { taskIds?: readonly string[]; wakeIdle: boolean },
  ): Promise<{ notifiedTaskIds: string[]; skippedTaskIds: string[] }> {
    const revisionKey = decisionRevisionKey(replacement)
    const receipts = this.store.listReceiptsForBrief(brief.id)
    const affectedByReceipt = new Set<string>()
    for (const receipt of receipts) {
      if (replacement.supersedes.includes(receipt.decisionKey)) {
        affectedByReceipt.add(receipt.taskId)
      }
    }
    const candidateIds = options.taskIds?.length
      ? [...new Set(options.taskIds)]
      : [...affectedByReceipt]
    const notifiedTaskIds: string[] = []
    const skippedTaskIds: string[] = []
    const tasksById = new Map(this.hooks.listTasks().map((t) => [t.id, t]))

    for (const taskId of candidateIds) {
      const task = tasksById.get(taskId)
      if (!task || task.archived || task.archivedAt) {
        skippedTaskIds.push(taskId)
        continue
      }
      if (this.store.hasDeliveryReceipt(taskId, replacement.decisionKey, revisionKey, brief.id)) {
        skippedTaskIds.push(taskId)
        continue
      }
      const running = taskIsWorking(task)
      // Never auto-wake idle threads unless explicitly requested with wakeIdle: true.
      if (!running && !options.wakeIdle) {
        skippedTaskIds.push(taskId)
        continue
      }
      const messageId = `brief-supersede:${replacement.decisionKey}:${revisionKey}`
      const text = [
        `[Brief Update: ${brief.title}]`,
        `Decision ${replacement.decisionKey} (${replacement.title}) supersedes ${replacement.supersedes.join(', ') || 'an earlier ruling'}${replacement.promotedCommitSha ? ` (authoritative Git SHA ${replacement.promotedCommitSha.slice(0, 12)})` : ''}.`,
        `New ruling: ${replacement.ruling}`,
        `If your working branch contains an older decision copy on disk, follow this newer ruling.`,
      ].join('\n')

      const enqueued = await this.hooks.enqueueUpdate({
        taskId,
        messageId,
        text,
        wakeIdle: options.wakeIdle,
      })
      if (enqueued) {
        this.store.recordDeliveryReceipt({
          taskId,
          briefId: brief.id,
          decisionKey: replacement.decisionKey,
          revisionKey,
          deliveryKind: 'queue',
        })
        notifiedTaskIds.push(taskId)
      } else {
        skippedTaskIds.push(taskId)
      }
    }
    return { notifiedTaskIds, skippedTaskIds }
  }

  // ─── Bounded Per-Turn Prompt Context (Session Fingerprint Safe) ────────────

  /**
   * Builds bounded `<brief_context>` (turn 1) or `<brief_update>` (subsequent turns) to prepend
   * to the turn prompt WITHOUT mutating `agent.instructions` (preserving provider session reuse).
   */
  prepareTurnPromptContext(
    task: Pick<TaskSummary, 'id' | 'repositoryId' | 'briefId'> &
      Partial<Pick<TaskSummary, 'captain'>>,
    sessionEpoch?: string,
  ): {
    prefix: string
    receipts: Array<{
      briefId: string
      decisionKey: string
      revisionKey: string
      deliveryKind: 'context' | 'update'
    }>
  } {
    const boundBriefId = task.briefId ?? task.captain?.briefId
    const briefs = boundBriefId
      ? (() => {
          const bound = this.store.getBrief(boundBriefId)
          return bound && !bound.archivedAt ? [bound] : []
        })()
      : task.repositoryId
        ? this.store.listBriefs({ repositoryId: task.repositoryId })
        : []

    if (!briefs.length) return { prefix: '', receipts: [] }

    const existingReceipts = this.store.listReceiptsForTask(task.id, undefined, sessionEpoch)
    const isFirstDelivery = existingReceipts.length === 0
    const receivedPair = new Set(
      existingReceipts.map((r) => `${r.briefId}:${r.decisionKey}:${r.revisionKey}`),
    )
    const receivedKeys = new Set(existingReceipts.map((r) => `${r.briefId}:${r.decisionKey}`))

    const tag = isFirstDelivery ? 'brief_context' : 'brief_update'
    const maxBytes = isFirstDelivery ? BRIEF_CONTEXT_MAX_BYTES : BRIEF_UPDATE_MAX_BYTES
    const header = isFirstDelivery
      ? 'Authoritative project Brief decisions (if files on your branch are older than the noted SHA, follow these rulings; use the `brief` tool for full details or to propose new decisions):'
      : 'Updated Brief decisions since your previous turn (follow these newer rulings even if older copies exist on your branch):'
    const wrapperOpen = `<${tag}>\n${header}\n`
    const wrapperClose = `\n</${tag}>`
    const overheadBytes =
      Buffer.byteLength(wrapperOpen, 'utf8') + Buffer.byteLength(wrapperClose, 'utf8')
    const contentBudget = Math.max(0, maxBytes - overheadBytes)

    const lines: string[] = []
    let usedBytes = 0
    let budgetExhausted = false
    const toRecord: Array<{
      briefId: string
      decisionKey: string
      revisionKey: string
      deliveryKind: 'context' | 'update'
    }> = []

    for (const brief of briefs) {
      if (budgetExhausted) break
      const { decisions, syncState } = this.mergedDecisions(brief)
      const activeAccepted = decisions.filter(
        (d) => d.status === 'local-accepted' || d.status === 'git-accepted',
      )
      if (!activeAccepted.length) continue

      const pendingDecisions = activeAccepted.filter((decision) => {
        const revKey = decisionRevisionKey(decision)
        if (receivedPair.has(`${brief.id}:${decision.decisionKey}:${revKey}`)) return false
        if (isFirstDelivery) return true
        // On resumed turns, deliver newly accepted decisions or supersessions of decisions this thread received.
        return (
          !receivedKeys.has(`${brief.id}:${decision.decisionKey}`) ||
          decision.supersedes.some((oldKey) => receivedKeys.has(`${brief.id}:${oldKey}`))
        )
      })
      if (!pendingDecisions.length) continue

      const shaNote = syncState?.lastSha ? ` @ ${syncState.lastSha.slice(0, 12)}` : ''
      const briefHeading = `Brief: ${brief.title} (${brief.slug}${shaNote})`
      let briefHeadingAdded = false

      for (const decision of pendingDecisions) {
        const revKey = decisionRevisionKey(decision)
        const supersedesNote = decision.supersedes.length
          ? ` [supersedes ${decision.supersedes.join(', ')}]`
          : ''
        const shaTag = decision.promotedCommitSha
          ? ` (sha ${decision.promotedCommitSha.slice(0, 12)})`
          : ' (local)'
        const line = `- [${decision.decisionKey}] ${decision.title}${supersedesNote}${shaTag}: ${decision.ruling}`
        const chunkLines = briefHeadingAdded ? [line] : [briefHeading, line]
        const separatorBytes = lines.length > 0 ? 1 : 0
        const chunkText = chunkLines.join('\n')
        const chunkBytes = separatorBytes + Buffer.byteLength(chunkText, 'utf8')

        if (usedBytes + chunkBytes <= contentBudget) {
          lines.push(...chunkLines)
          usedBytes += chunkBytes
          briefHeadingAdded = true
          toRecord.push({
            briefId: brief.id,
            decisionKey: decision.decisionKey,
            revisionKey: revKey,
            deliveryKind: isFirstDelivery ? 'context' : 'update',
          })
        } else if (toRecord.length === 0 && contentBudget > 0) {
          // A single ruling exceeds the entire budget: include a bounded summary of ONLY this ruling.
          lines.push(truncateUtf8(chunkText, contentBudget))
          usedBytes = contentBudget
          briefHeadingAdded = true
          toRecord.push({
            briefId: brief.id,
            decisionKey: decision.decisionKey,
            revisionKey: revKey,
            deliveryKind: isFirstDelivery ? 'context' : 'update',
          })
          budgetExhausted = true
          break
        } else {
          // Leave remaining rulings undelivered so they are packed into a future turn instead of silently truncated.
          budgetExhausted = true
          break
        }
      }
    }

    if (!lines.length || !toRecord.length) return { prefix: '', receipts: [] }

    return {
      prefix: `${wrapperOpen}${lines.join('\n')}${wrapperClose}`,
      receipts: toRecord,
    }
  }

  commitTurnReceipts(
    taskId: string,
    receipts: readonly {
      briefId: string
      decisionKey: string
      revisionKey: string
      deliveryKind: 'context' | 'update'
    }[],
    sessionEpoch?: string,
  ) {
    for (const receipt of receipts) {
      this.store.recordDeliveryReceipt({ taskId, ...receipt, sessionEpoch })
    }
  }

  backfillSessionEpoch(taskId: string, fromEpoch: string, toEpoch: string) {
    this.store.backfillSessionEpoch(taskId, fromEpoch, toEpoch)
  }

  // ─── Work Items: Run With Agent & Forge Issue Linking ──────────────────────

  async runWorkItemWithAgent(input: {
    briefId: string
    workItemId: string
    requestId: string
    prompt?: string
    execution?: 'main' | 'worktree'
  }): Promise<{ workItem: BriefWorkItem; taskId: string }> {
    const scope = `work-run:${input.briefId}:${input.workItemId}`
    const cached = this.store.getActionReceipt<{ taskId: string }>(scope, input.requestId)
    if (cached) {
      const workItem = this.store.getWorkItem(input.workItemId)
      if (workItem) return { workItem, taskId: cached.taskId }
    }

    const brief = this.store.requireBrief(input.briefId)
    const workItem = this.store.getWorkItem(input.workItemId)
    if (!workItem || workItem.briefId !== brief.id) {
      throw new HttpError(404, 'Work item not found.')
    }
    const prompt =
      input.prompt?.trim() ||
      [
        `Work item from Brief "${brief.title}": ${workItem.title}`,
        workItem.description ? `\n${workItem.description}` : '',
        workItem.decisionKeys.length
          ? `\nReferenced decisions: ${workItem.decisionKeys.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')

    const { taskId } = await this.hooks.spawnWorkItemThread({
      brief,
      workItem,
      prompt,
      execution: input.execution ?? 'worktree',
    })

    this.store.recordWorkAttempt({
      workItemId: workItem.id,
      taskId,
      status: 'running',
      summary: 'Started agent thread',
    })
    if (workItem.status === 'ready' || workItem.status === 'claimed') {
      this.store.transitionWorkItem({
        briefId: brief.id,
        workItemId: workItem.id,
        status: 'in_progress',
        expectedRevision: workItem.revision,
        activeTaskId: taskId,
      })
    }
    this.store.saveActionReceipt(scope, input.requestId, { taskId })
    return { workItem: this.store.getWorkItem(workItem.id)!, taskId }
  }

  async linkOrCreateForgeIssue(input: {
    briefId: string
    workItemId: string
    mode: 'create' | 'link'
    provider?: 'github' | 'gitlab' | 'azure' | 'jira' | 'linear'
    requestId?: string
    title?: string
    body?: string
    issueType?: string
    linearTeamId?: string
    issueId?: string
    issueKey?: string
    url?: string
    state?: string
  }): Promise<BriefWorkItem> {
    const brief = this.store.requireBrief(input.briefId)
    const workItem = this.store.getWorkItem(input.workItemId)
    if (!workItem || workItem.briefId !== brief.id) {
      throw new HttpError(404, 'Work item not found.')
    }

    if (input.mode === 'link') {
      if (!input.url || !input.issueId || !input.provider) {
        throw new HttpError(400, 'Linking an existing issue requires provider, issueId, and url.')
      }
      this.store.addForgeLink({
        briefId: brief.id,
        workItemId: workItem.id,
        provider: input.provider,
        issueId: input.issueId,
        issueKey: input.issueKey,
        title: input.title ?? workItem.title,
        url: input.url,
        state: input.state,
      })
      return this.store.getWorkItem(workItem.id)!
    }

    if (!brief.repositoryId) {
      throw new HttpError(400, 'Bind this Brief to a project before creating an issue.')
    }
    if (!this.forge) {
      throw new HttpError(501, 'Forge issue creation is unavailable on this runtime.')
    }
    const requestId = input.requestId || randomUUID()
    const scope = `forge-issue:${brief.id}:${workItem.id}`
    const cached = this.store.getActionReceipt<{ linkId: string }>(scope, requestId)
    if (cached) return this.store.getWorkItem(workItem.id)!

    const created = await this.forge.createIssue({
      repositoryId: brief.repositoryId,
      provider: input.provider,
      title: input.title?.trim() || workItem.title,
      body:
        input.body?.trim() ||
        [workItem.description, `\n---\nCreated from Brief **${brief.title}** (${brief.slug})`]
          .filter(Boolean)
          .join('\n'),
      issueType: input.issueType,
      linearTeamId: input.linearTeamId,
    })

    const link = this.store.addForgeLink({
      briefId: brief.id,
      workItemId: workItem.id,
      provider: created.provider,
      issueId: created.issueId,
      issueKey: created.issueKey,
      title: created.title ?? workItem.title,
      url: created.url,
      state: created.state,
    })
    this.store.saveActionReceipt(scope, requestId, { linkId: link.id })
    return this.store.getWorkItem(workItem.id)!
  }

  // ─── Immutable Prototype Copies (Immune to Thread Deletion/Retention) ──────

  savePrototypeFromArtifact(input: {
    briefId: string
    taskId: string
    artifactId: string
    artifactRevision?: number
    title?: string
  }): BriefPrototype {
    this.store.requireBrief(input.briefId)
    if (!this.artifacts) {
      throw new HttpError(501, 'Artifact storage is unavailable on this runtime.')
    }
    const artifact = this.artifacts.read(input.taskId, input.artifactId, input.artifactRevision)
    const files: BriefPrototypeFile[] = artifact.files?.length
      ? artifact.files.map((file) => ({
          path: file.path,
          content: file.content,
          mediaType: mediaTypeForPath(file.path, artifact.format),
        }))
      : [
          {
            path:
              artifact.entrypoint ??
              (artifact.format === 'svg'
                ? 'index.svg'
                : artifact.format === 'html' || artifact.format === 'mdx'
                  ? 'index.html'
                  : 'index.txt'),
            content: artifact.content,
            mediaType: mediaTypeForPath(
              artifact.entrypoint ??
                (artifact.format === 'mdx' ? 'index.html' : `index.${artifact.format}`),
              artifact.format === 'mdx' ? 'html' : artifact.format,
            ),
          },
        ]
    const entryPath = artifact.entrypoint ?? files[0]!.path
    return this.store.savePrototypeVersion({
      briefId: input.briefId,
      title: input.title?.trim() || artifact.title,
      entryPath,
      files,
      sourceTaskId: artifact.taskId,
      sourceArtifactId: artifact.id,
      sourceRevision: artifact.revision,
    })
  }

  // ─── Encrypted Publication Snapshot Builder ────────────────────────────────

  buildPublishedSnapshot(briefId: string): BriefPublishedSnapshot {
    const detail = this.getDetail(briefId)
    return {
      brief: {
        id: detail.brief.id,
        slug: detail.brief.slug,
        title: detail.brief.title,
        summary: detail.brief.summary,
        updatedAt: detail.brief.updatedAt,
      },
      decisions: detail.decisions
        .filter((d) => d.status !== 'draft')
        .map((d) => ({
          decisionKey: d.decisionKey,
          title: d.title,
          ruling: d.ruling,
          body: d.body,
          status: d.status,
          ...(d.owner ? { owner: d.owner } : {}),
          supersedes: d.supersedes,
          ...(d.supersededBy ? { supersededBy: d.supersededBy } : {}),
          ...(d.promotedCommitSha ? { promotedCommitSha: d.promotedCommitSha } : {}),
          updatedAt: d.updatedAt,
        })),
      pages: detail.pages.map((p) => ({
        slug: p.slug,
        title: p.title,
        body: p.body,
        updatedAt: p.updatedAt,
      })),
      workItems: detail.workItems.map((w) => ({
        title: w.title,
        status: w.status,
        decisionKeys: w.decisionKeys,
      })),
      prototypes: detail.prototypes
        .filter((p) => p.status !== 'superseded')
        .slice(0, 10)
        .map((p) => ({
          title: p.title,
          version: p.version,
          status: p.status,
          entryPath: p.entryPath,
          files: this.store.getPrototypeFiles(p.id),
        })),
    }
  }

  // ─── Scoped Agent Command Execution (dovo_task & External MCP Bridge) ──────

  executeAgentCommand(
    command: AgentBriefCommand,
    context: {
      taskId?: string
      repositoryId?: string
      boundBriefId?: string
      readOnly: boolean
      actorLabel: string
    },
  ): unknown {
    const resolveBrief = (): Brief => {
      const targetId = command.briefId ?? context.boundBriefId
      if (targetId) {
        const brief = this.store.requireBrief(targetId)
        if (context.boundBriefId && context.boundBriefId !== brief.id && !context.taskId) {
          throw new HttpError(403, 'This external grant is scoped to a different Brief.')
        }
        if (
          context.repositoryId &&
          brief.repositoryId &&
          brief.repositoryId !== context.repositoryId
        ) {
          throw new HttpError(403, 'This Brief belongs to a different project.')
        }
        return brief
      }
      if (context.repositoryId) {
        const projectBriefs = this.store.listBriefs({ repositoryId: context.repositoryId })
        if (projectBriefs.length === 1) return projectBriefs[0]!
        if (projectBriefs.length > 1) {
          throw new HttpError(
            400,
            `Multiple Briefs exist for this project (${projectBriefs.map((b) => b.id).join(', ')}). Pass briefId explicitly.`,
          )
        }
      }
      throw new HttpError(404, 'No Brief is bound to this thread or project.')
    }

    switch (command.action) {
      case 'get_context': {
        const brief = resolveBrief()
        const detail = this.getDetail(brief.id)
        return {
          brief: detail.brief,
          syncState: detail.syncState,
          decisions: detail.decisions.map((d) => ({
            decisionKey: d.decisionKey,
            title: d.title,
            ruling: d.ruling,
            status: d.status,
            supersedes: d.supersedes,
            supersededBy: d.supersededBy,
            promotedCommitSha: d.promotedCommitSha,
          })),
          pages: detail.pages.map((p) => ({
            slug: p.slug,
            title: p.title,
            updatedAt: p.updatedAt,
          })),
          workItems: detail.workItems.map((w) => ({
            id: w.id,
            title: w.title,
            status: w.status,
            decisionKeys: w.decisionKeys,
            staleDecisionKeys: w.staleDecisionKeys,
            revision: w.revision,
          })),
          prototypes: detail.prototypes.map((p) => ({
            id: p.id,
            title: p.title,
            version: p.version,
            status: p.status,
          })),
        }
      }
      case 'changes_since': {
        const brief = resolveBrief()
        const detail = this.getDetail(brief.id)
        const since = command.since ? Date.parse(command.since) : 0
        return {
          briefId: brief.id,
          lastSha: detail.syncState?.lastSha,
          decisions: detail.decisions.filter((d) => Date.parse(d.updatedAt) >= since),
          pages: detail.pages.filter((p) => Date.parse(p.updatedAt) >= since),
          workItems: detail.workItems.filter((w) => Date.parse(w.updatedAt) >= since),
        }
      }
      case 'list_work': {
        const brief = resolveBrief()
        const detail = this.getDetail(brief.id)
        return { briefId: brief.id, workItems: detail.workItems }
      }
      case 'get_decision': {
        const brief = resolveBrief()
        if (!command.decisionKey) throw new HttpError(400, 'decisionKey is required.')
        const decision = this.mergedDecisions(brief).decisions.find(
          (d) => d.decisionKey === command.decisionKey,
        )
        if (!decision) throw new HttpError(404, `Decision "${command.decisionKey}" not found.`)
        return { decision }
      }
      case 'get_page': {
        const brief = resolveBrief()
        if (!command.pageSlug) throw new HttpError(400, 'pageSlug is required.')
        const page = this.mergedPages(brief).find((p) => p.slug === command.pageSlug)
        if (!page) throw new HttpError(404, `Brief page "${command.pageSlug}" not found.`)
        return { page }
      }
      case 'propose_decision': {
        if (context.readOnly) {
          throw new HttpError(403, 'Proposing a Brief decision requires write access.')
        }
        const brief = resolveBrief()
        if (!command.title?.trim() || !command.ruling?.trim()) {
          throw new HttpError(400, 'propose_decision requires title and ruling.')
        }
        // Agents can only propose draft decisions; humans approve or commit to Git.
        const decision = this.saveDecision({
          briefId: brief.id,
          title: command.title,
          ruling: command.ruling,
          body: command.body,
          status: 'draft',
          owner: context.actorLabel,
          supersedes: command.supersedes,
          sourceTaskId: context.taskId,
        })
        return { decision, note: 'Created as draft for human approval.' }
      }
      case 'claim_work': {
        if (context.readOnly) {
          throw new HttpError(403, 'Claiming a Brief work item requires write access.')
        }
        const brief = resolveBrief()
        if (!command.workItemId || command.expectedRevision === undefined) {
          throw new HttpError(400, 'claim_work requires workItemId and expectedRevision.')
        }
        const updated = this.store.transitionWorkItem({
          briefId: brief.id,
          workItemId: command.workItemId,
          status: 'claimed',
          expectedRevision: command.expectedRevision,
          assignee: context.actorLabel,
          activeTaskId: context.taskId ?? undefined,
        })
        if (context.taskId) {
          this.store.recordWorkAttempt({
            workItemId: updated.id,
            taskId: context.taskId,
            status: 'claimed',
            summary: command.summary ?? 'Claimed by agent',
          })
        }
        return { workItem: this.store.getWorkItem(updated.id)! }
      }
      case 'post_progress': {
        if (context.readOnly) {
          throw new HttpError(403, 'Posting Brief progress requires write access.')
        }
        const brief = resolveBrief()
        if (!command.workItemId || !command.summary?.trim()) {
          throw new HttpError(400, 'post_progress requires workItemId and summary.')
        }
        const item = this.store.getWorkItem(command.workItemId)
        if (!item || item.briefId !== brief.id) throw new HttpError(404, 'Work item not found.')
        if (command.status && command.status !== item.status) {
          this.store.transitionWorkItem({
            briefId: brief.id,
            workItemId: item.id,
            status: command.status,
            expectedRevision: command.expectedRevision ?? item.revision,
          })
        }
        if (context.taskId) {
          this.store.recordWorkAttempt({
            workItemId: item.id,
            taskId: context.taskId,
            status: command.status ?? item.status,
            summary: command.summary,
          })
        }
        return { workItem: this.store.getWorkItem(item.id)! }
      }
      case 'submit_result': {
        if (context.readOnly) {
          throw new HttpError(403, 'Submitting a Brief work result requires write access.')
        }
        const brief = resolveBrief()
        if (!command.workItemId || !command.summary?.trim()) {
          throw new HttpError(400, 'submit_result requires workItemId and summary.')
        }
        const item = this.store.getWorkItem(command.workItemId)
        if (!item || item.briefId !== brief.id) throw new HttpError(404, 'Work item not found.')
        const expected = command.expectedRevision ?? item.revision
        const updated = this.store.transitionWorkItem({
          briefId: brief.id,
          workItemId: item.id,
          status: 'in_review',
          expectedRevision: expected,
        })
        if (context.taskId) {
          this.store.recordWorkAttempt({
            workItemId: item.id,
            taskId: context.taskId,
            status: 'in_review',
            summary: command.summary,
          })
        }
        return { workItem: this.store.getWorkItem(updated.id)! }
      }
    }
  }
}
