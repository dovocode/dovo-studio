import { rankLauncherRow, matchLauncherText } from './launcher-ranker'
import { isRuntimePinned, orderRuntimeOverviews, usePinnedRuntimeOverrides } from './runtime-pins'
import {
  readSharedBrowserLibrary,
  readSharedBrowserTabs,
} from '@dovo/studio-core/shared-browser-tabs'
import { useEffect, useRef, useState } from 'react'
import { useStudioHost, type StudioCommand, type StudioNavigation } from '@dovo/studio-core'
import { useWorkspaceLiveRef } from './workspace-selector'
import {
  approvalActions,
  automationDryRunDefaults,
  type Automation,
  launcherWorkLinks,
  isSnoozed,
  parseLauncherQuery,
  taskPullLinks,
  taskPullStatusFor,
  createRuntimeClient,
  isPrivateBrowserProfile,
  taskSearchSchema,
  STUDIO_TERMINAL_SCOPE,
  type LauncherEntry,
  type LauncherQuery,
  type LauncherStudio,
  type RuntimeOverview,
} from '@dovo/protocol'

// Avoid parsing cron expressions on each keypress. A changed flow gets a new identity.
const upcoming = new WeakMap<Automation, { checkedAt: number; time: number }>()
function nextRun(flow: Automation, now: number) {
  if (!flow.enabled) return
  const saved = upcoming.get(flow)
  if (saved && saved.checkedAt <= now && now - saved.checkedAt < 60000 && saved.time > now)
    return saved.time
  const trigger = flow.nodes.find((node) => node.data.kind === 'trigger')?.data.trigger
  if (trigger !== 'once' && trigger !== 'schedule') return
  const time = Date.parse(automationDryRunDefaults(flow, now).scheduledFor ?? '')
  if (time > now) {
    upcoming.set(flow, { checkedAt: now, time })
    return time
  }
}
type Action = LauncherEntry & { run: () => void }
export function catalogRows(
  query: LauncherQuery,
  runtimes: RuntimeOverview[],
  commands: StudioCommand[],
  open: (runtimeId: string, target: StudioNavigation) => void,
) {
  const rows: { row: Action; score: number }[] = []
  const now = Date.now()
  const parsed = parseLauncherQuery(query.text)
  const needle = parsed.text.toLowerCase().trim()
  const hasFilters = parsed.chips.length > 0
  const related = query.mode === 'related'
  const agents = query.mode === 'agents'
  const tokens = needle ? needle.split(/\s+/) : []
  const matchesFilter = (row: Action, computerName?: string) => {
    if (parsed.computer && !(computerName ?? '').toLowerCase().includes(parsed.computer)) {
      return false
    }
    if (parsed.mode === 'commands' && row.category !== 'Studio') return false
    if (parsed.mode === 'thread' && row.category !== 'Thread') return false
    if (parsed.prNumber !== undefined) {
      const prNeedle = `#${parsed.prNumber}`
      const inTitleOrDetail =
        row.title.includes(prNeedle) ||
        row.detail.includes(prNeedle) ||
        (row.reason ?? '').includes(prNeedle)
      if (!inTitleOrDetail) return false
    }
    if (parsed.status === 'needs-me' && row.tone !== 'attention') return false
    if (parsed.status === 'failed' && row.tone !== 'danger') return false
    if (parsed.status === 'running' && row.tone !== 'active') return false
    return true
  }
  function add(row: Action, ...hidden: (string | undefined)[]) {
    if (!related && !matchesFilter(row, row.computerName)) return
    if (!needle || related) {
      rows.push({ row, score: (row.priority ?? 0) + (hasFilters ? 20 : 0) })
      return
    }
    const candidate = { ...row, kind: '' }
    const result = rankLauncherRow(candidate, needle, { fuzzy: true })
    if (result) {
      rows.push({ row, score: result.score })
      return
    }
    if (!hidden.some(Boolean)) return
    let score = 0
    for (const token of tokens) {
      const visible =
        tokens.length > 1
          ? rankLauncherRow({ ...candidate, priority: 0 }, token, { fuzzy: true })
          : undefined
      const best = Math.max(
        visible?.score ?? 0,
        ...hidden.map((value) =>
          value ? (matchLauncherText(value, token, true)?.score ?? 0) * 0.35 : 0,
        ),
      )
      if (!best) return
      score += best
    }
    rows.push({ row, score: score / tokens.length + (row.priority ?? 0) })
  }
  const orderedRuntimes = orderRuntimeOverviews(runtimes)
  for (const { profile, snapshot, unauthorized, connected } of orderedRuntimes) {
    if (!snapshot || unauthorized) continue
    const runtimeId = profile.id
    if (related && runtimeId !== query.text) continue
    const label = profile.name + (connected ? '' : ' · offline')
    const openProject = (repositoryId: string) =>
      open(runtimeId, { viewId: 'tasks', projectKey: JSON.stringify([runtimeId, repositoryId]) })
    const repos = new Map(snapshot.workspace.repositories.map((repo) => [repo.id, repo.name]))
    const approvalsByTask = new Map<string, (typeof snapshot.approvals)[number][]>()
    for (const approval of snapshot.approvals) {
      const list = approvalsByTask.get(approval.taskId)
      if (list) list.push(approval)
      else approvalsByTask.set(approval.taskId, [approval])
    }
    const questionsByTask = new Map<string, number>()
    for (const question of snapshot.questions) {
      questionsByTask.set(question.taskId, (questionsByTask.get(question.taskId) ?? 0) + 1)
    }
    const needs = new Set([...approvalsByTask.keys(), ...questionsByTask.keys()])
    for (const task of snapshot.workspace.tasks) {
      if (task.archived || task.archivedAt || task.replica) continue
      const suggestion = !agents && !related && !needle && !hasFilters
      if (suggestion && isSnoozed(task, now)) continue
      const failedPull =
        task.pullStatus || task.pullStatuses?.length
          ? taskPullLinks(task).find((pull) => {
              const state = taskPullStatusFor(task, pull.url)
              return state?.state.toLowerCase() === 'open' && state.checks === 'failed'
            })
          : undefined
      const reason = needs.has(task.id)
        ? 'Waiting for you'
        : failedPull
          ? 'PR #' + failedPull.number + ' · Checks failed'
          : task.status === 'failed'
            ? 'Failed'
            : task.queuePaused
              ? 'Queue paused'
              : task.status === 'running'
                ? 'Running'
                : task.raceId && task.status === 'review'
                  ? 'Compare agent results'
                  : task.waitingForFeedback
                    ? 'Ready for feedback'
                    : undefined
      const statusMeta: {
        status: string
        tone: NonNullable<LauncherEntry['tone']>
      } = needs.has(task.id)
        ? { status: 'Needs input', tone: 'attention' }
        : failedPull || task.status === 'failed'
          ? { status: 'Failed', tone: 'danger' }
          : task.queuePaused
            ? { status: 'Paused', tone: 'attention' }
            : task.status === 'running'
              ? { status: 'Working', tone: 'active' }
              : !connected
                ? { status: 'Offline', tone: 'neutral' }
                : (task.raceId && task.status === 'review') ||
                    task.waitingForFeedback ||
                    task.status === 'review' ||
                    task.status === 'done'
                  ? { status: 'Done', tone: 'success' }
                  : task.status === 'cancelled'
                    ? { status: 'Stopped', tone: 'neutral' }
                    : task.status === 'draft'
                      ? { status: 'Draft', tone: 'neutral' }
                      : { status: 'Settled', tone: 'neutral' }
      if (suggestion && !reason) continue
      const title = task.title || 'Untitled thread'
      const projectName = repos.get(task.repositoryId)
      const branch = task.checkoutBranch || undefined
      const updatedAt = task.updatedAt || task.createdAt || undefined
      const changedFiles = task.files.length
      const taskApprovals = approvalsByTask.get(task.id) ?? []
      const firstApproval = taskApprovals[0]
      const pendingQuestions = questionsByTask.get(task.id) ?? 0
      const queueCount = task.queue?.length ?? 0
      const canStop = task.status === 'running' && Boolean(task.activeRunId)
      const detail = [label, projectName, task.agentName, reason ?? task.status]
        .filter(Boolean)
        .join(' · ')
      const run = () => open(runtimeId, { viewId: 'tasks', entityId: task.id })
      const id = JSON.stringify([runtimeId, task.id])
      const priority = needs.has(task.id)
        ? 3
        : task.status === 'failed' || failedPull
          ? 2
          : reason
            ? 1
            : 0
      if (!related)
        add(
          {
            id,
            title,
            detail,
            category: 'Thread',
            runtimeId,
            taskId: task.id,
            ...(task.activeRunId ? { runId: task.activeRunId } : {}),
            ...(reason ? { reason } : {}),
            status: statusMeta.status,
            tone: statusMeta.tone,
            ...(projectName ? { projectName } : {}),
            ...(branch ? { branch } : {}),
            computerName: profile.name,
            ...(task.agentName ? { agentName: task.agentName } : {}),
            ...(updatedAt ? { updatedAt } : {}),
            ...(changedFiles > 0 ? { changedFiles } : {}),
            ...(!connected ? { offline: true } : {}),
            ...(queueCount > 0 ? { queueCount } : {}),
            ...(task.queuePaused ? { queuePaused: true } : {}),
            ...(canStop ? { canStop: true } : {}),
            ...(firstApproval
              ? {
                  approvalId: firstApproval.id,
                  approvalTitle: firstApproval.title,
                  approvalCanApprove: approvalActions(firstApproval).some(
                    (action) => action.decision === 'approve',
                  ),
                }
              : {}),
            ...(pendingQuestions > 0 ? { pendingQuestions } : {}),
            priority,
            run,
          },
          task.checkoutBranch,
        )
      if (agents || (!needle && !hasFilters && !related)) continue
      for (const link of launcherWorkLinks(task)) {
        add({
          id: JSON.stringify([runtimeId, task.id, link.category, link.key]),
          title: link.title,
          detail: [related ? undefined : label, repos.get(task.repositoryId), title, task.status]
            .filter(Boolean)
            .join(' · '),
          category: link.category,
          run,
          taskId: task.id,
          runtimeId,
          priority: related ? Date.parse(task.updatedAt ?? task.createdAt) || 0 : 0,
        })
      }
      if (related) continue
      for (const file of task.files)
        add({
          id: id + 'file:' + file.path,
          title: file.path,
          detail,
          category: 'Changed file',
          run,
        })
    }
    if (related || agents) continue
    const latest = new Map<string, (typeof snapshot.runs)[number]>()
    for (const run of snapshot.runs) {
      const previous = latest.get(run.automationId)
      if (!previous || run.createdAt > previous.createdAt) latest.set(run.automationId, run)
    }
    for (const flow of snapshot.workspace.automations) {
      const last = latest.get(flow.id)
      const failed =
        last?.status === 'failed' &&
        Date.parse(last.finishedAt ?? last.updatedAt ?? last.createdAt) >= now - 86400000
      const next = nextRun(flow, now)
      const reason = failed
        ? 'Latest run failed'
        : next && next - now <= 3600000
          ? 'Scheduled for ' + new Date(next).toLocaleTimeString()
          : undefined
      if (!needle && (!connected || !reason)) continue
      add({
        id: JSON.stringify(['automation', runtimeId, flow.id, failed ? last.id : (next ?? '')]),
        category: 'Automation',
        runtimeId,
        title: flow.name,
        detail: [label, reason].filter(Boolean).join(' · '),
        ...(reason ? { reason } : {}),
        status: failed ? 'Failed' : next ? 'Waiting' : 'Settled',
        tone: failed ? 'danger' : next ? 'active' : 'neutral',
        computerName: profile.name,
        ...(!connected ? { offline: true } : {}),
        priority: failed ? 2 : 0,
        run: () => open(runtimeId, { viewId: 'jobs', entityId: failed ? last.id : flow.id }),
      })
    }
    if (!needle) {
      if (connected)
        for (const terminal of snapshot.terminals) {
          if (
            !terminal.exited ||
            !terminal.exitCode ||
            terminal.dormant ||
            terminal.settledAt ||
            isSnoozed(terminal, now)
          )
            continue
          const standalone = terminal.taskId === STUDIO_TERMINAL_SCOPE
          if (
            !standalone &&
            !snapshot.workspace.tasks.some(
              (t) =>
                t.id === terminal.taskId &&
                !t.archived &&
                !t.archivedAt &&
                !t.replica &&
                !isSnoozed(t, now),
            )
          )
            continue
          const reason = 'Exited with code ' + terminal.exitCode
          add({
            id: JSON.stringify(['terminal', runtimeId, terminal.id]),
            category: 'Terminal',
            runtimeId,
            title: terminal.customTitle || terminal.title || 'Terminal',
            detail: label + ' · ' + reason,
            reason,
            status: 'Failed',
            tone: 'danger',
            computerName: profile.name,
            priority: 1,
            run: () =>
              open(
                runtimeId,
                standalone
                  ? { viewId: 'terminals', entityId: terminal.id }
                  : { viewId: 'tasks', entityId: terminal.taskId },
              ),
          })
        }
      continue
    }
    const pinnedComputer = isRuntimePinned(profile)
    add({
      id: 'computer:' + runtimeId,
      title: profile.name,
      category: 'Computer',
      detail: pinnedComputer ? 'Pinned · Switch computer' : 'Switch computer',
      ...(pinnedComputer ? { priority: 1 } : {}),
      run: () => open(runtimeId, { viewId: 'tasks' }),
    })
    for (const repo of snapshot.workspace.repositories) {
      if (!repo.archived)
        add(
          {
            id: JSON.stringify(['repo', runtimeId, repo.id]),
            title: repo.name,
            category: 'Project',
            detail: label + ' · ' + repo.path,
            run: () => openProject(repo.id),
          },
          repo.branch,
        )
    }
    for (const link of snapshot.workspace.jiraIssueLinks ?? []) {
      const project = repos.get(link.repositoryId)
      if (!project) continue
      add({
        id: JSON.stringify(['jira', runtimeId, link.sourceId, link.issueId]),
        title: 'Jira ' + link.issueId,
        category: 'Project link',
        detail: [label, project, 'Open project'].join(' · '),
        run: () => openProject(link.repositoryId),
      })
    }
    for (const terminal of snapshot.terminals) {
      const title = terminal.customTitle || terminal.title || 'Terminal'
      const standalone = terminal.taskId === STUDIO_TERMINAL_SCOPE
      add({
        id: JSON.stringify(['terminal', runtimeId, terminal.id]),
        title,
        category: 'Terminal',
        detail: label,
        run: () =>
          open(
            runtimeId,
            standalone
              ? { viewId: 'terminals', entityId: terminal.id }
              : { viewId: 'tasks', entityId: terminal.taskId },
          ),
      })
    }
  }
  if (!agents && !related && needle)
    for (const command of commands) {
      if (
        ['studio.desktop-palette', 'studio.quick-ai', 'studio.task-launcher'].includes(command.id)
      )
        continue
      add(
        {
          id: 'studio:' + command.id,
          title: command.title,
          detail: command.subtitle || command.category || 'Studio',
          category: 'Studio',
          run: command.run,
        },
        command.category,
        ...(command.aliases ?? []),
      )
    }
  return rows
    .sort((a, b) => b.score - a.score)
    .slice(0, needle || hasFilters || agents ? 100 : 12)
    .map(({ row }) => row)
}

export function useLauncherCatalog(studio: LauncherStudio | undefined, commands: StudioCommand[]) {
  const { navigate, openThread, openBrowserLink } = useStudioHost()
  const pinOverrides = usePinnedRuntimeOverrides()
  const [query, setQuery] = useState<LauncherQuery>()
  const workspaceRef = useWorkspaceLiveRef()
  const active = useRef(new Map<string, () => void>())
  useEffect(() => studio?.onQuery(setQuery), [studio])
  useEffect(() => studio?.onRun((id) => active.current.get(id)?.()), [studio])
  const lastResult = useRef('')
  const deliver = (current: LauncherQuery, rows: Action[]) => {
    if (!studio) return
    active.current.clear()
    const entries = rows.map(({ run, ...row }) => {
      active.current.set(row.id, run)
      return row
    })
    const serialized = JSON.stringify([current.key, entries])
    if (lastResult.current === serialized) return
    lastResult.current = serialized
    void studio.publish(current.key, entries).catch(console.error)
  }
  const lastInput = useRef<{
    key: string
    commands: StudioCommand[]
    activeRuntimeId: string | null
    activeSnapshot: unknown
    activeWorkspace: unknown
    snapshots: unknown[]
    pinOverrides: unknown
  } | null>(null)
  const latest = useRef(() => {})
  latest.current = () => {
    if (!studio || !query || query.mode === 'hide') {
      active.current.clear()
      lastInput.current = null
      return
    }
    const { runtimes, switchRuntime, activeRuntimeId, snapshot, workspace } = workspaceRef.current
    const prev = lastInput.current
    if (
      prev &&
      prev.key === query.key &&
      prev.commands === commands &&
      prev.activeRuntimeId === activeRuntimeId &&
      prev.activeSnapshot === snapshot &&
      prev.activeWorkspace === workspace &&
      prev.pinOverrides === pinOverrides &&
      prev.snapshots.length === runtimes.length &&
      prev.snapshots.every((snap, i) => snap === runtimes[i]?.snapshot)
    ) {
      return
    }
    lastInput.current = {
      key: query.key,
      commands,
      activeRuntimeId,
      activeSnapshot: snapshot,
      activeWorkspace: workspace,
      pinOverrides,
      snapshots: runtimes.map((r) => r.snapshot),
    }
    const rows = catalogRows(
      query,
      runtimes.map((entry) =>
        entry.profile.id === activeRuntimeId && snapshot
          ? { ...entry, snapshot: { ...snapshot, workspace } }
          : entry,
      ),
      commands,
      (runtimeId, target) => {
        if (target.viewId === 'tasks' && target.entityId && openThread) {
          void openThread({
            runtimeId,
            threadId: target.entityId,
            title:
              rows.find((row) => row.taskId === target.entityId && row.runtimeId === runtimeId)
                ?.title ?? 'Thread',
          })
        } else if (activeRuntimeId === runtimeId) navigate(target)
        else
          void switchRuntime(runtimeId)
            .then(() => navigate(target))
            .catch(console.error)
      },
    )
    if (query.mode === 'search' && query.text.trim() && openBrowserLink) {
      const library = readSharedBrowserLibrary()
      const seen = new Set<string>()
      for (const [category, list] of [
        ['Browser tab', readSharedBrowserTabs('main', { migrateLibrary: false }).state?.tabs ?? []],
        ['Bookmark', library.bookmarks],
        ['History', library.visits],
      ] as const) {
        if (seen.size >= 20) break
        for (const tab of list) {
          if (
            tab.kind !== 'web' ||
            isPrivateBrowserProfile(tab.profileId) ||
            seen.has(tab.url) ||
            !/^https?:\/\//i.test(tab.url)
          )
            continue
          if (!(tab.title + ' ' + tab.url).toLowerCase().includes(query.text.trim().toLowerCase()))
            continue
          const url = URL.parse(tab.url)
          if (!url || url.username || url.password) continue
          seen.add(tab.url)
          rows.push({
            id: JSON.stringify([category, tab.id, tab.url]),
            category,
            title: tab.title || url.hostname,
            detail: url.hostname,
            run: () => void openBrowserLink(tab.url).catch(console.error),
          })
          if (seen.size === 20) break
        }
      }
    }
    deliver(query, rows)
  }
  useEffect(() => {
    if (!query || query.mode !== 'messages') {
      latest.current()
      if (!query || query.mode === 'hide' || query.mode === 'related') return
      const timer = setInterval(() => latest.current(), 1200)
      return () => clearInterval(timer)
    }
    const controller = new AbortController()
    const { signal } = controller
    const available = workspaceRef.current.runtimes.filter((r) => r.connected && !r.unauthorized)
    const buckets: Action[][] = available.map(() => [])
    const flushProgressive = () => {
      if (signal.aborted) return
      deliver(query, buckets.flat())
    }
    async function read(overview: RuntimeOverview, index: number) {
      const { profile, snapshot } = overview
      try {
        const result = await createRuntimeClient(profile.connection).request(
          '/api/tasks/search',
          { query: query!.text },
          taskSearchSchema,
          { signal },
        )
        const hits: Action[] = []
        for (const hit of result.hits.slice(0, 20)) {
          const title =
            snapshot?.workspace.tasks.find((t) => t.id === hit.taskId)?.title ?? 'Thread'
          hits.push({
            title,
            category: 'Message',
            detail: profile.name + ' · ' + hit.snippet,
            id: JSON.stringify(['message', profile.id, hit.taskId, hit.messageId]),
            run: () =>
              void openThread?.({
                runtimeId: profile.id,
                threadId: hit.taskId,
                messageId: hit.messageId,
                title,
              }),
          })
        }
        buckets[index] = hits
      } catch {
        if (!signal.aborted) {
          buckets[index] = [
            {
              id: 'offline:' + profile.id,
              title: profile.name,
              category: 'Unavailable',
              detail: 'Could not search this computer',
              run: () => navigate({ viewId: 'runtime' }),
            },
          ]
        }
      }
      flushProgressive()
    }
    if (available.length === 0) {
      deliver(query, [])
    } else {
      void Promise.all(available.map((overview, index) => read(overview, index)))
    }
    return () => controller.abort()
  }, [query, pinOverrides])
}
