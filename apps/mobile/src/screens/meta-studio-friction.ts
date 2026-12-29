import {
  redactBugCapsuleHeaders,
  type BugCapsule,
  type BugCapsuleConsoleEntry,
  type BugCapsuleNetworkEntry,
} from '@dovo/protocol'

export type MetaStudioFrictionInput = {
  id: string
  createdAt: string
  routeUrl: string
  taskId?: string
  viewport: { width: number; height: number }
  description: string
  expected?: string
  recentErrors: readonly { at: string; message: string; source?: string }[]
  networkSamples?: readonly {
    method: string
    url: string
    status: number
    durationMs: number
    headers: Record<string, string>
    failed: boolean
    errorText?: string
  }[]
  devServerStderrTail?: string
  screenshotRef?: string
}

const SECRET_TEXT_PATTERN =
  /(bearer\s+[a-z0-9._-]+|sk-[a-z0-9_-]{12,}|token=[a-z0-9._-]+|password=[^\s&]+)/gi

function redactInlineSecrets(text: string): { text: string; count: number } {
  let count = 0
  const redacted = text.replace(SECRET_TEXT_PATTERN, () => {
    count += 1
    return '[REDACTED]'
  })
  return { text: redacted, count }
}

/**
 * Assemble a redacted BugCapsule for Meta-Studio shake/report friction capture
 * without retaining tokens, cookies, or authorization headers.
 */
export function buildMetaStudioBugCapsule(input: MetaStudioFrictionInput): BugCapsule {
  let redactedFieldCount = 0

  const consoleEntries: BugCapsuleConsoleEntry[] = input.recentErrors.slice(0, 100).map((entry) => {
    const cleaned = redactInlineSecrets(entry.message)
    redactedFieldCount += cleaned.count
    return {
      level: 'error',
      message: cleaned.text.slice(0, 4000),
      timestamp: entry.at,
      ...(entry.source ? { source: entry.source.slice(0, 500) } : {}),
    }
  })

  const networkEntries: BugCapsuleNetworkEntry[] = (input.networkSamples ?? [])
    .slice(0, 100)
    .map((entry) => {
      const headerResult = redactBugCapsuleHeaders(entry.headers)
      redactedFieldCount += headerResult.redactedCount
      const urlClean = redactInlineSecrets(entry.url)
      redactedFieldCount += urlClean.count
      return {
        method: entry.method.slice(0, 16),
        url: urlClean.text.slice(0, 2000),
        status: Math.round(entry.status),
        durationMs: entry.durationMs,
        headers: headerResult.headers,
        failed: entry.failed,
        ...(entry.errorText ? { errorText: entry.errorText.slice(0, 500) } : {}),
      }
    })

  const domRaw = [
    `route: ${input.routeUrl}`,
    `report: ${input.description}`,
    ...(input.expected ? [`expected: ${input.expected}`] : []),
  ].join('\n')
  const domClean = redactInlineSecrets(domRaw)
  redactedFieldCount += domClean.count

  const stderrClean = redactInlineSecrets(input.devServerStderrTail ?? '')
  redactedFieldCount += stderrClean.count

  return {
    id: input.id,
    createdAt: input.createdAt,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    url: input.routeUrl.slice(0, 2000),
    viewport: {
      width: Math.max(1, Math.round(input.viewport.width)),
      height: Math.max(1, Math.round(input.viewport.height)),
    },
    domSnippet: domClean.text.slice(0, 16000),
    consoleEntries,
    networkEntries,
    devServerStderrTail: stderrClean.text.slice(0, 16000),
    ...(input.screenshotRef ? { screenshotRef: input.screenshotRef.slice(0, 500) } : {}),
    redactedFieldCount,
  }
}

export function formatMetaStudioSelfFixPrompt(capsule: BugCapsule, description: string): string {
  const lines = [
    'Meta-Studio self-fix friction report:',
    description.trim(),
    `Surface URL: ${capsule.url}`,
    `Viewport: ${capsule.viewport.width}x${capsule.viewport.height}`,
    `Captured errors: ${capsule.consoleEntries.length}, network entries: ${capsule.networkEntries.length}, redacted fields: ${capsule.redactedFieldCount}`,
  ]
  if (capsule.consoleEntries[0]) {
    lines.push(`Latest error: ${capsule.consoleEntries[0].message}`)
  }
  return lines.join('\n')
}
