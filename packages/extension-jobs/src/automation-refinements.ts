import {
  automationDryRunFields,
  previewWakeupOccurrences,
  type Automation,
  type AutomationDryRunFields,
  type JobRun,
  type Task,
} from '@dovo/protocol'
import { elapsed, liveRun, runLabel, runSteps, stepLabels, type RunStep } from './run-progress'
import type { FleetAutomation } from './fleet'

export type RunStatusFilter = 'all' | 'failed' | 'waiting' | 'running' | 'completed'

export type JobsTriggerFilter =
  | 'all'
  | 'manual'
  | 'schedule'
  | 'once'
  | 'webhook'
  | 'github'
  | 'mcp-event'
export type JobsEnabledFilter = 'all' | 'enabled' | 'paused'

export type JobsFilterPrefs = {
  search: string
  attentionOnly: boolean
  computerId: string
  triggerKind: JobsTriggerFilter
  enabledFilter: JobsEnabledFilter
}

export const DEFAULT_JOBS_FILTER_PREFS: JobsFilterPrefs = {
  search: '',
  attentionOnly: false,
  computerId: 'all',
  triggerKind: 'all',
  enabledFilter: 'all',
}

export const JOBS_FILTERS_STORAGE_KEY = 'dovo.jobs.filters.v1'

export function readJobsFilterPrefs(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): JobsFilterPrefs {
  if (!storage) return { ...DEFAULT_JOBS_FILTER_PREFS }
  try {
    const raw = storage.getItem(JOBS_FILTERS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_JOBS_FILTER_PREFS }
    const parsed = JSON.parse(raw) as Partial<JobsFilterPrefs>
    const triggerKinds: JobsTriggerFilter[] = [
      'all',
      'manual',
      'schedule',
      'once',
      'webhook',
      'github',
      'mcp-event',
    ]
    const enabledFilters: JobsEnabledFilter[] = ['all', 'enabled', 'paused']
    return {
      search: typeof parsed.search === 'string' ? parsed.search : '',
      attentionOnly: parsed.attentionOnly === true,
      computerId:
        typeof parsed.computerId === 'string' && parsed.computerId ? parsed.computerId : 'all',
      triggerKind:
        typeof parsed.triggerKind === 'string' &&
        triggerKinds.includes(parsed.triggerKind as JobsTriggerFilter)
          ? (parsed.triggerKind as JobsTriggerFilter)
          : 'all',
      enabledFilter:
        typeof parsed.enabledFilter === 'string' &&
        enabledFilters.includes(parsed.enabledFilter as JobsEnabledFilter)
          ? (parsed.enabledFilter as JobsEnabledFilter)
          : 'all',
    }
  } catch {
    return { ...DEFAULT_JOBS_FILTER_PREFS }
  }
}

export function writeJobsFilterPrefs(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  prefs: JobsFilterPrefs,
): void {
  if (!storage) return
  try {
    storage.setItem(JOBS_FILTERS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore quota or private-mode errors.
  }
}

export function automationTriggerKinds(flow: Automation): string[] {
  const kinds = new Set<string>()
  for (const node of flow.nodes) {
    if (node.data.kind === 'trigger' && node.data.trigger) {
      kinds.add(node.data.trigger)
    }
  }
  return [...kinds]
}

export function hasAutomaticTriggers(flow: Automation): boolean {
  return flow.nodes.some((node) => node.data.kind === 'trigger' && node.data.trigger !== 'manual')
}

export function filterFleetAutomations(
  rows: readonly FleetAutomation[],
  prefs: JobsFilterPrefs,
  needsAttention: (row: FleetAutomation) => boolean,
): FleetAutomation[] {
  const query = prefs.search.trim().toLowerCase()
  return rows.filter((row) => {
    if (prefs.attentionOnly && !needsAttention(row)) return false
    if (prefs.computerId !== 'all' && row.runtime.profile.id !== prefs.computerId) return false
    if (prefs.triggerKind !== 'all') {
      const kinds = automationTriggerKinds(row.flow)
      if (!kinds.includes(prefs.triggerKind)) return false
    }
    if (prefs.enabledFilter !== 'all') {
      const automatic = hasAutomaticTriggers(row.flow)
      const isPaused = automatic && !row.flow.enabled
      if (prefs.enabledFilter === 'paused' && !isPaused) return false
      if (prefs.enabledFilter === 'enabled' && !row.flow.enabled) return false
    }
    if (!query) return true
    return [row.flow.name, row.runtimeName, ...row.projects, row.status, row.botJob ?? ''].some(
      (value) => value.toLowerCase().includes(query),
    )
  })
}

export function runTriggerDescription(run: JobRun): string {
  if (run.mcpEvent) return `MCP: ${run.mcpEvent.server}/${run.mcpEvent.name}`
  if (run.scheduledFor) return `Scheduled (${run.scheduleTimezone ?? 'UTC'})`
  if (run.subject?.kind === 'url') return run.subject.url
  if (run.subject?.kind === 'thread') return `Thread ${run.subject.threadId}`
  return 'Manual / trigger'
}

export function filterAutomationRuns(
  runs: readonly JobRun[],
  statusFilter: RunStatusFilter,
  query: string,
): JobRun[] {
  const q = query.trim().toLowerCase()
  return runs.filter((run) => {
    if (statusFilter !== 'all') {
      if (statusFilter === 'failed' && run.status !== 'failed' && run.status !== 'cancelled')
        return false
      if (statusFilter === 'waiting' && run.status !== 'waiting') return false
      if (statusFilter === 'running' && run.status !== 'running') return false
      if (statusFilter === 'completed' && run.status !== 'completed') return false
    }
    if (!q) return true
    const searchable = [
      run.id,
      run.status,
      runLabel(run),
      runTriggerDescription(run),
      run.error ?? '',
      run.mcpEvent?.server ?? '',
      run.mcpEvent?.name ?? '',
      run.subject?.kind === 'url' ? run.subject.url : '',
    ]
      .join(' ')
      .toLowerCase()
    return searchable.includes(q)
  })
}

export function runDurationMs(run: JobRun, now: number): number | null {
  const start = Date.parse(run.createdAt)
  if (!Number.isFinite(start)) return null
  const endRaw = run.finishedAt ?? (liveRun(run) ? undefined : run.updatedAt)
  const end = endRaw ? Date.parse(endRaw) : now
  if (!Number.isFinite(end)) return null
  return Math.max(0, end - start)
}

export function stepDurationMs(step: RunStep, now: number): number | null {
  const startStr = step.queuedAt ? step.workStartedAt : step.startedAt
  if (!startStr) return null
  if (!step.finishedAt && step.status !== 'running' && step.status !== 'waiting') return null
  const start = Date.parse(startStr)
  if (!Number.isFinite(start)) return null
  const end = step.finishedAt ? Date.parse(step.finishedAt) : now
  if (!Number.isFinite(end)) return null
  return Math.max(0, end - start)
}

export function medianRunDurationMs(runs: readonly JobRun[], now: number): number | null {
  const finished = runs
    .filter((run) => !liveRun(run) && run.status === 'completed')
    .map((run) => runDurationMs(run, now))
    .filter((ms): ms is number => ms !== null && ms > 0)
    .sort((a, b) => a - b)
  if (finished.length < 3) return null
  const mid = Math.floor(finished.length / 2)
  return finished.length % 2 === 0
    ? Math.round((finished[mid - 1]! + finished[mid]!) / 2)
    : finished[mid]!
}

export function isSlowRunOutlier(run: JobRun, medianMs: number | null, now: number): boolean {
  if (medianMs === null || medianMs <= 0) return false
  const ms = runDurationMs(run, now)
  if (ms === null || ms < 10_000) return false
  return ms >= medianMs * 2
}

export function formatDurationDelta(deltaMs: number): string {
  const sign = deltaMs >= 0 ? '+' : '-'
  const absSec = Math.round(Math.abs(deltaMs) / 1000)
  if (absSec < 60) return `${sign}${absSec}s`
  const mins = Math.floor(absSec / 60)
  const secs = absSec % 60
  return secs ? `${sign}${mins}m ${secs}s` : `${sign}${mins}m`
}

export type RunComparisonRow = {
  nodeId: string
  label: string
  currentStatus: RunStep['status'] | 'missing'
  baselineStatus: RunStep['status'] | 'missing'
  currentMs: number | null
  baselineMs: number | null
  deltaMs: number | null
  regressed: boolean
}

export function compareAutomationRuns(
  current: JobRun,
  baseline: JobRun,
  flow: Automation,
  now: number,
): {
  totalDeltaMs: number | null
  rows: RunComparisonRow[]
} {
  const currentSteps = runSteps(current, flow)
  const baselineSteps = runSteps(baseline, flow)
  const baselineById = new Map(baselineSteps.map((step) => [step.nodeId, step]))
  const seen = new Set<string>()
  const rows: RunComparisonRow[] = []

  for (const step of currentSteps) {
    seen.add(step.nodeId)
    const prev = baselineById.get(step.nodeId)
    const currentMs = stepDurationMs(step, now)
    const baselineMs = prev ? stepDurationMs(prev, now) : null
    rows.push({
      nodeId: step.nodeId,
      label: step.label,
      currentStatus: step.status,
      baselineStatus: prev?.status ?? 'missing',
      currentMs,
      baselineMs,
      deltaMs: currentMs !== null && baselineMs !== null ? currentMs - baselineMs : null,
      regressed:
        (step.status === 'failed' || step.status === 'cancelled') && prev?.status === 'completed',
    })
  }
  for (const prev of baselineSteps) {
    if (seen.has(prev.nodeId)) continue
    rows.push({
      nodeId: prev.nodeId,
      label: prev.label,
      currentStatus: 'missing',
      baselineStatus: prev.status,
      currentMs: null,
      baselineMs: stepDurationMs(prev, now),
      deltaMs: null,
      regressed: false,
    })
  }
  const curTotal = runDurationMs(current, now)
  const baseTotal = runDurationMs(baseline, now)
  return {
    totalDeltaMs: curTotal !== null && baseTotal !== null ? curTotal - baseTotal : null,
    rows,
  }
}

export function formatRunSummaryMarkdown(
  flow: Automation,
  run: JobRun,
  steps: readonly RunStep[],
  tasks: readonly Task[],
  now: number,
): string {
  const duration = elapsed(
    run.createdAt,
    run.finishedAt ?? (liveRun(run) ? undefined : run.updatedAt),
    now,
  )
  const lines: string[] = [
    `## Automation run: ${flow.name}`,
    '',
    `- **Status**: ${runLabel(run)}`,
    `- **Started**: ${run.createdAt}`,
    `- **Trigger**: ${runTriggerDescription(run)}`,
  ]
  if (duration) lines.push(`- **Duration**: ${duration}`)
  if ((run.attempt ?? 1) > 1) lines.push(`- **Attempt**: ${run.attempt}`)
  if (run.error) lines.push(`- **Error**: ${run.error}`)
  lines.push('', '### Steps', '')
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!
    const stepDur =
      step.finishedAt || step.status === 'running' || step.status === 'waiting'
        ? elapsed(step.queuedAt ? step.workStartedAt : step.startedAt, step.finishedAt, now)
        : null
    const task = tasks.find((t) => t.id === step.taskId)
    const parts = [`${i + 1}. **${step.label}**: ${stepLabels[step.status]}`]
    if (stepDur) parts.push(`(${stepDur})`)
    if (task) parts.push(`[${task.title}]`)
    if (step.error) parts.push(`Error: ${step.error}`)
    lines.push(parts.join(' '))
  }
  return lines.join('\n') + '\n'
}

export type JsonValidationResult =
  | { valid: true; formatted: string }
  | { valid: false; error: string }

export function validateJsonText(raw: string, allowEmpty = true): JsonValidationResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return allowEmpty
      ? { valid: true, formatted: '' }
      : { valid: false, error: 'JSON cannot be empty.' }
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return { valid: true, formatted: JSON.stringify(parsed, null, 2) }
  } catch (cause) {
    return {
      valid: false,
      error: cause instanceof Error ? cause.message : 'Invalid JSON syntax.',
    }
  }
}

export function seedDryRunFieldsFromRun(flow: Automation, run: JobRun): AutomationDryRunFields {
  const base = automationDryRunFields(flow)
  const payloadObj: Record<string, unknown> = {}
  if (run.mcpEvent) {
    payloadObj.mcpEvent = run.mcpEvent
  }
  if (run.subject) {
    payloadObj.subject = run.subject
  }
  return {
    ...base,
    ...(run.scheduledFor ? { scheduledFor: run.scheduledFor } : {}),
    ...(Object.keys(payloadObj).length > 0 ? { payload: JSON.stringify(payloadObj, null, 2) } : {}),
  }
}

export function previewAutomationSchedule(
  schedule: string,
  timezone: string,
  count = 3,
): { runs: string[]; error: string } {
  const trimmed = schedule.trim()
  if (!trimmed) return { runs: [], error: '' }
  try {
    const runs = previewWakeupOccurrences(trimmed, timezone.trim() || 'UTC', count)
    return { runs, error: '' }
  } catch (cause) {
    return {
      runs: [],
      error: cause instanceof Error ? cause.message : String(cause),
    }
  }
}

export function localSystemTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

const FALLBACK_TIMEZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Amsterdam',
  'Europe/Berlin',
  'Europe/Paris',
  'Europe/Zurich',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
] as const

export function supportedIanaTimezones(): string[] {
  try {
    const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }
    if (typeof intl.supportedValuesOf === 'function') {
      const list = intl.supportedValuesOf('timeZone')
      if (list.length > 0) return list
    }
  } catch {
    // Fall back to curated IANA list.
  }
  return [...FALLBACK_TIMEZONES]
}
