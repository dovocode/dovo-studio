import { pipelineSignal } from '../scm/work/work-presentation.js'
import type { MessageSource } from './message-source.js'

export type WatchMessage = {
  kind: 'pipeline' | 'pull-request'
  label: string
  title: string
  url: string
  status?: string
  commit?: string
  attempt?: number
  failedStep?: { name: string; url: string }
  watching: boolean
  details: string
  highlights: string[]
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
  if (!pipeline && !message.id.startsWith('pr-watch:')) return null
  const kind = pipeline ? 'pipeline' : 'pull-request'
  if (message.source && message.source.kind !== kind) return null
  const text = message.text.replace(/\r\n/g, '\n')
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
  return {
    kind,
    label: pipeline ? `Pipeline · ${pipelineSignal(status ?? '').label}` : 'PR feedback',
    title: pipeline ? details.split('\n')[0] || `Run ${run}` : pullPath,
    url,
    status,
    commit: commit || undefined,
    attempt: Number.isSafeInteger(attempt) ? attempt : undefined,
    failedStep: step && stepUrl && step.name.trim() ? { name: step.name, url: stepUrl } : undefined,
    watching: instruction.includes('continues watching'),
    details,
    highlights,
  }
}

export function watchMessagePreview(message: { id: string; text: string }) {
  const watch = watchMessage(message)
  return watch ? `${watch.label} · ${watch.title}` : message.text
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
