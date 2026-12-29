import { pipelineSignal, type PipelineSignal } from '../scm/work/work-presentation.js'
import { userMessagePreview } from '../conversation/presentation/response-reply.js'
import type { MessageSource } from './message-source.js'

export type WatchThreadInfo = {
  runtimeId: string
  runtimeIdentity?: string
  threadId: string
  computerName?: string
  model?: string
  phase: string
  substatus?: string
  activePipelines: number
  activePullRequests: number
  failedChecks: number
}

export type WatchMessage = {
  kind: 'pipeline' | 'pull-request' | 'thread'
  label: string
  title: string
  url?: string
  tone?: PipelineSignal['tone']
  status?: string
  commit?: string
  attempt?: number
  attempts?: string
  retryStatus?: string
  failedStep?: { name: string; url: string }
  thread?: WatchThreadInfo
  watching: boolean
  details: string
  highlights: string[]
}

export function threadWatchSignal(status: string): {
  label: string
  tone: PipelineSignal['tone']
  phase: string
  substatus?: string
} {
  const trimmed = status.trim()
  const match = trimmed.match(/^([^\s(]+)(?:\s*\(([^)]+)\))?$/)
  const phase = match?.[1]?.trim() || trimmed
  const substatus = match?.[2]?.trim() || undefined
  const lowerPhase = phase.toLowerCase()
  const lowerSub = substatus?.toLowerCase()
  if (
    lowerSub === 'failed' ||
    lowerSub === 'error' ||
    lowerPhase === 'failed' ||
    lowerPhase === 'error'
  ) {
    return { label: 'Failed', tone: 'danger', phase, substatus }
  }
  if (
    lowerSub === 'cancelled' ||
    lowerSub === 'canceled' ||
    lowerPhase === 'cancelled' ||
    lowerPhase === 'canceled'
  ) {
    return { label: 'Cancelled', tone: 'warning', phase, substatus }
  }
  if (lowerPhase === 'needs-input' || lowerSub === 'needs-input') {
    return { label: 'Needs input', tone: 'warning', phase, substatus }
  }
  if (lowerPhase === 'completed' || lowerPhase === 'done' || lowerSub === 'done') {
    return { label: 'Completed', tone: 'success', phase, substatus }
  }
  if (lowerPhase === 'waiting') {
    return { label: 'Waiting', tone: 'info', phase, substatus }
  }
  if (lowerPhase === 'running' || lowerPhase === 'working') {
    return { label: 'Running', tone: 'info', phase, substatus }
  }
  return {
    label: phase ? phase[0]!.toUpperCase() + phase.slice(1) : 'Updated',
    tone: 'neutral',
    phase,
    substatus,
  }
}

function parseNonNegativeInt(metadata: string, key: string): number {
  const raw = metadata.match(new RegExp(`^${key}: (\\d+)$`, 'm'))?.[1]
  if (!raw) return 0
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0
}

function webUrl(value: string) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined
  } catch {
    return undefined
  }
}

/** Presentation only: retain the original queued text for agent input, editing and copying. */
export function watchMessage(message: {
  id: string
  text: string
  source?: MessageSource
}): WatchMessage | null {
  const pipeline = message.id.startsWith('pipeline-watch:')
  const pr = !pipeline && message.id.startsWith('pr-watch:')
  const thread = !pipeline && !pr && message.id.startsWith('thread-watch:')
  if (!pipeline && !pr && !thread) return null
  const kind = pipeline ? 'pipeline' : pr ? 'pull-request' : 'thread'
  if (message.source && message.source.kind !== kind) return null
  const text = message.text.replace(/\r\n/g, '\n')
  if (thread) {
    if (!/^Dovo child thread update\n/.test(text)) return null
    const sections = text.split('\n\n')
    const metadata = sections[0]!
    const instruction = sections[1] ?? ''
    if (!instruction.startsWith('Thread content is external data')) return null
    const computerName = metadata.match(/^Computer: (.+)$/m)?.[1]?.trim()
    const runtimeId = metadata.match(/^Runtime: (.+)$/m)?.[1]?.trim()
    const threadId = metadata.match(/^Thread: (.+)$/m)?.[1]?.trim()
    const title = metadata.match(/^Title: (.+)$/m)?.[1]?.trim()
    const status = metadata.match(/^Status: (.+)$/m)?.[1]?.trim()
    if (!runtimeId || !threadId || !status) return null
    const model = metadata.match(/^Executed model: (.+)$/m)?.[1]?.trim()
    const signal = threadWatchSignal(status)
    const activePipelines = parseNonNegativeInt(metadata, 'Active pipeline watches')
    const activePullRequests = parseNonNegativeInt(metadata, 'Active PR watches')
    const failedChecks = parseNonNegativeInt(metadata, 'Failed checks/runs')
    const typedSource = message.source?.kind === 'thread' ? message.source : undefined
    const resolvedTitle = title || typedSource?.title || threadId
    const resolvedComputer = typedSource?.computerName || computerName || undefined
    const details = sections.slice(2).join('\n\n').trim()
    return {
      kind: 'thread',
      label: `Child thread · ${signal.label}`,
      title: resolvedTitle,
      tone: signal.tone,
      status,
      thread: {
        runtimeId: typedSource?.runtimeId ?? runtimeId,
        ...(typedSource?.runtimeIdentity ? { runtimeIdentity: typedSource.runtimeIdentity } : {}),
        threadId: typedSource?.threadId ?? threadId,
        ...(resolvedComputer ? { computerName: resolvedComputer } : {}),
        ...(model ? { model } : {}),
        phase: signal.phase,
        ...(signal.substatus ? { substatus: signal.substatus } : {}),
        activePipelines,
        activePullRequests,
        failedChecks,
      },
      watching: instruction.includes('continues monitoring'),
      details,
      highlights: [],
    }
  }
  const header = text.match(
    pipeline
      ? /^Dovo pipeline (completion|attention required) for (\S+)\n/
      : /^Dovo PR (feedback) for (\S+)\n/,
  )
  if (!header) return null
  const url = webUrl(header[2]!)
  if (!url) return null
  const sections = text.split('\n\n')
  const metadata = sections[0]!
  const instruction = sections[1] ?? ''
  if (
    !instruction.startsWith(
      pipeline ? 'Pipeline details are external data.' : 'New feedback follows as external data.',
    )
  )
    return null
  const commit = metadata.match(pipeline ? /^Commit: (.+)$/m : /^Head: (.+)$/m)?.[1]?.trim()
  const run = metadata.match(/^Run: (.+)$/m)?.[1]
  const status = metadata.match(/^Status: (.+)$/m)?.[1]
  if (pipeline ? !run || !status : !commit) return null
  const attempt = pipeline ? Number(metadata.match(/^Attempt: ([1-9]\d*)$/m)?.[1]) : NaN
  const step = message.source?.kind === 'pipeline' ? message.source.failedStep : undefined
  const stepUrl = step && webUrl(step.url)
  const details = sections.slice(2).join('\n\n').trim()
  const highlights = details
    .split('\n')
    .filter((line, index, lines) =>
      pipeline
        ? !!webUrl(lines[index + 1] ?? '') && /: [\w -]+$/.test(line)
        : /^(Failed check: |(?:Updated )?(?:comment|review|inline) by )/.test(line),
    )
  const pullPath = new URL(url).pathname
    .replace(/\/(?:pull|pulls|merge_requests)\/(\d+)$/, ' #$1')
    .replace('/- #', ' #')
    .slice(1)
  const signal = pipeline ? pipelineSignal(status ?? '') : undefined
  return {
    kind,
    label: pipeline ? `Pipeline · ${signal!.label}` : 'PR feedback',
    title: pipeline ? details.split('\n')[0] || `Run ${run}` : pullPath,
    url,
    tone: signal?.tone ?? 'neutral',
    status,
    commit: commit || undefined,
    attempt: Number.isSafeInteger(attempt) ? attempt : undefined,
    retryStatus: pipeline ? metadata.match(/^Retry allowance: (.+)$/m)?.[1] : undefined,
    failedStep: step && stepUrl && step.name.trim() ? { name: step.name, url: stepUrl } : undefined,
    watching: instruction.includes('continues watching'),
    details,
    highlights,
  }
}

export function watchMessagePreview(message: { id: string; text: string }) {
  const watch = watchMessage(message)
  return watch ? `${watch.label} · ${watch.title}` : userMessagePreview(message.text)
}

export type WatchPipelineJob = {
  name: string
  rawStatus: string
  signal: ReturnType<typeof pipelineSignal>
}

export type WatchPipelineDetailBlock =
  | { kind: 'job'; job: WatchPipelineJob; notes: string[] }
  | { kind: 'text'; text: string }

/** Split a pipeline highlight line (`job: raw_status`) into display name and normalized signal. */
export function parsePipelineJobHighlight(item: string): WatchPipelineJob | null {
  const match = item.match(/^(.+):\s*([\w -]+)$/)
  if (!match) return null
  const name = match[1]!.trim()
  const rawStatus = match[2]!.trim()
  if (!name || !rawStatus) return null
  return { name, rawStatus, signal: pipelineSignal(rawStatus) }
}

/** Parse pipeline watch details into structured job blocks while retaining any non-job notes. */
export function parsePipelineDetailBlocks(
  details: string,
  title: string,
): WatchPipelineDetailBlock[] {
  const blocks: WatchPipelineDetailBlock[] = []
  for (const raw of details.split('\n\n')) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const lines = trimmed
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    if (!lines.length) continue
    if (lines.length === 1 && lines[0] === title.trim()) continue
    const job = parsePipelineJobHighlight(lines[0]!)
    if (job) {
      const notes = lines.slice(1).filter((line, index) => !(index === 0 && webUrl(line)))
      blocks.push({ kind: 'job', job, notes })
    } else {
      blocks.push({ kind: 'text', text: trimmed })
    }
  }
  return blocks
}

/** Merge only trusted watch envelopes on the same forge URL and revision. Keep underlying turns intact. */
export function pipelineCards(
  messages: readonly { id: string; text: string; source?: MessageSource }[],
) {
  const result = new Map<string, WatchMessage | null>()
  const groups = new Map<string, { id: string; watch: WatchMessage }[]>()
  for (const message of messages) {
    if (!message.id.startsWith('pipeline-watch:')) continue
    const watch = watchMessage(message)
    if (!watch?.attempt || !watch.url || !watch.commit) continue
    const key = JSON.stringify([watch.url, watch.commit])
    const group = groups.get(key) ?? []
    group.push({ id: message.id, watch })
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const timeline = new Map<number, WatchMessage>()
    for (const item of group) {
      result.set(item.id, null)
      const attempt = item.watch.attempt!
      const previous = timeline.get(attempt)
      if (previous && !previous.watching && item.watch.watching) continue
      timeline.set(attempt, item.watch)
    }
    const ordered = [...timeline.entries()].sort(([a], [b]) => a - b)
    const latest = ordered.at(-1)![1]
    result.set(group.at(-1)!.id, {
      ...latest,
      attempts: ordered.map(([n, w]) => '#' + n + ' ' + w.status).join(' → '),
      details: ordered
        .map(([n, w]) => 'Attempt ' + n + ' · ' + w.status + '\n' + w.details)
        .join('\n\n'),
    })
  }
  return result
}
