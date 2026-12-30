import {
  approvalIsCurrent,
  type KnowledgeSearchHit,
  type TacticCapsule,
  type Task,
  type TaskReviewReport,
  type VerificationCommand,
} from '@dovo/protocol'

export type ReviewReadinessNextAction =
  | 'fix-findings'
  | 'view-findings'
  | 'inspect-failed-checks'
  | 'run-review'
  | 'sign-proof'
  | 'approve'
  | 'none'

export type ReviewReadinessTone = 'ready' | 'warning' | 'danger' | 'neutral'

export interface ReviewReadiness {
  tone: ReviewReadinessTone
  headline: string
  detail: string
  nextAction: ReviewReadinessNextAction
  failedCommands: readonly VerificationCommand[]
  passedCount: number
  openFindingsCount: number
  recordedFailuresCount: number
}

export function latestVerificationCommands(
  commands: readonly VerificationCommand[],
): VerificationCommand[] {
  const latest = new Map<string, VerificationCommand>()
  for (const command of commands) {
    const known = latest.get(command.command)
    if (!known || Date.parse(command.time) >= Date.parse(known.time)) {
      latest.set(command.command, command)
    }
  }
  return [...latest.values()]
}

export function summarizeReviewReadiness(input: {
  report: TaskReviewReport | null
  taskStatus?: Task['status']
  fileCount: number
  reviewsSupported: boolean
  proofSupported: boolean
  uiText?: (text: string, values?: Record<string, string | number>) => string
}): ReviewReadiness {
  const t = input.uiText ?? interpolate
  const report = input.report
  const latestCommands = latestVerificationCommands(report?.commands ?? [])
  const failedCommands = latestCommands.filter((command) => command.status === 'failed')
  const passedCount = latestCommands.filter((command) => command.status === 'passed').length
  const latestReview = report?.reviews[0]
  const openFindingsCount =
    latestReview?.findings.filter((finding) => finding.status === 'open').length ?? 0
  const addressedFindingsCount =
    latestReview?.findings.filter((finding) => finding.status === 'addressed').length ?? 0
  const recordedFailuresCount = report?.summary?.recordedFailuresCount ?? 0
  const proofStatus = report?.summary?.proofStatus ?? 'not_run'

  const base = {
    failedCommands,
    passedCount,
    openFindingsCount,
    recordedFailuresCount,
  }

  if (latestReview?.status === 'running') {
    return {
      ...base,
      tone: 'neutral',
      headline: t('Review in progress'),
      detail: t('Inspecting your changes in a separate read-only session.'),
      nextAction: 'none',
    }
  }

  if (failedCommands.length > 0) {
    return {
      ...base,
      tone: 'danger',
      headline:
        failedCommands.length === 1
          ? t('1 check failed')
          : t('{count} checks failed', { count: failedCommands.length }),
      detail: failedCommands[0]!.command,
      nextAction: 'inspect-failed-checks',
    }
  }

  if (openFindingsCount > 0) {
    return {
      ...base,
      tone: 'warning',
      headline:
        openFindingsCount === 1
          ? t('1 open finding')
          : t('{count} open findings', { count: openFindingsCount }),
      detail: t('Fix or dismiss open findings before approving.'),
      nextAction: 'fix-findings',
    }
  }

  if (recordedFailuresCount > 0) {
    return {
      ...base,
      tone: 'warning',
      headline:
        recordedFailuresCount === 1
          ? t('1 recorded failure')
          : t('{count} recorded failures', { count: recordedFailuresCount }),
      detail: t('A recorded check matched files in this diff.'),
      nextAction: 'view-findings',
    }
  }

  if (proofStatus === 'failed') {
    return {
      ...base,
      tone: 'danger',
      headline: t('Commit proof failed'),
      detail: t('A signed check on this commit failed. Fix it and sign again.'),
      nextAction: 'inspect-failed-checks',
    }
  }

  if (proofStatus === 'stale') {
    return {
      ...base,
      tone: 'warning',
      headline: t('Commit proof is stale'),
      detail: t('Files changed after signing. Commit your changes and sign again.'),
      nextAction: 'none',
    }
  }

  if (latestReview && report && !report.current) {
    return {
      ...base,
      tone: 'warning',
      headline: t('Changes moved since last review'),
      detail: t('Run a fresh review before relying on earlier findings.'),
      nextAction: input.reviewsSupported && input.taskStatus !== 'running' ? 'run-review' : 'none',
    }
  }

  if (latestReview?.status === 'completed' && approvalIsCurrent(latestReview)) {
    const canSign = input.proofSupported && proofStatus === 'not_run'
    return {
      ...base,
      tone: 'ready',
      headline:
        proofStatus === 'verified'
          ? t('Approved and proof verified')
          : t('Approved for current changes'),
      detail: canSign
        ? t('No open findings or failing checks. Commit proof is not signed yet.')
        : t('No open findings or failing checks.'),
      nextAction: canSign ? 'sign-proof' : 'none',
    }
  }

  if (addressedFindingsCount > 0) {
    return {
      ...base,
      tone: 'warning',
      headline:
        addressedFindingsCount === 1
          ? t('1 fix needs re-review')
          : t('{count} fixes need re-review', { count: addressedFindingsCount }),
      detail: t('Re-run review to verify the requested fixes.'),
      nextAction:
        input.reviewsSupported && input.taskStatus !== 'running' ? 'run-review' : 'view-findings',
    }
  }

  if (latestReview?.status === 'completed' && report?.current) {
    return {
      ...base,
      tone: 'ready',
      headline: t('Ready to approve'),
      detail:
        passedCount > 0
          ? t('Review passed with {count} passing checks and no open findings.', {
              count: passedCount,
            })
          : t('Review finished with no open findings.'),
      nextAction: 'approve',
    }
  }

  if (proofStatus === 'verified') {
    return {
      ...base,
      tone: 'ready',
      headline: t('Commit proof verified'),
      detail: t('Signed checks passed on this commit.'),
      nextAction:
        input.reviewsSupported && input.fileCount > 0 && input.taskStatus !== 'running'
          ? 'run-review'
          : 'none',
    }
  }

  if (input.fileCount > 0) {
    return {
      ...base,
      tone: 'neutral',
      headline: t('Not reviewed yet'),
      detail:
        passedCount > 0
          ? t('{count} checks passed. Run a review to inspect the diff and its callers.', {
              count: passedCount,
            })
          : t('Run a review to inspect the diff and its callers.'),
      nextAction: input.reviewsSupported && input.taskStatus !== 'running' ? 'run-review' : 'none',
    }
  }

  return {
    ...base,
    tone: 'neutral',
    headline: t('No changed files'),
    detail: t('Changes appear here once files are edited.'),
    nextAction: 'none',
  }
}

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*[a-zA-Z]`, 'g')
const NOISE_LINE =
  /^(?:\s*at\s+|\s*npm\s+(?:ERR!|warn)|\s*ERR_PNPM|\s*ELIFECYCLE|\s*Command exited|\s*[─═-]{3,}|\s*$)/i

/** Build a focused search query from a failing command and its first meaningful error line. */
export function extractFailedCheckQuery(
  command: Pick<VerificationCommand, 'command' | 'output'>,
): string {
  const cleanOutput = (command.output ?? '').replace(ANSI_ESCAPE, '')
  const lines = cleanOutput
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 6 && !NOISE_LINE.test(line))
  const errorLine =
    lines.find((line) =>
      /\b(?:error|fail|failed|exception|ts\d{4}|cannot find|unexpected|assertion|referenceerror|typeerror)\b/i.test(
        line,
      ),
    ) ?? lines[0]
  const commandLead = command.command.replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ')
  return [errorLine, commandLead].filter(Boolean).join(' ').slice(0, 120).trim()
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'failed',
  'error',
  'test',
  'pnpm',
  'node',
  'exec',
  'run',
])

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>()
  for (const part of text.toLowerCase().split(/[^a-z0-9_]+/)) {
    if (part.length >= 3 && !STOP_WORDS.has(part)) tokens.add(part)
  }
  return tokens
}

/** Match locally verified shared fixes whose error class, precondition, or rewrite overlaps the query. */
export function matchPastFixTactics(
  capsules: readonly TacticCapsule[],
  query: string,
  limit = 3,
): TacticCapsule[] {
  const queryTokens = tokenize(query)
  if (queryTokens.size === 0) return []
  return capsules
    .filter((capsule) => capsule.verifiedGreenCount > 0)
    .map((capsule) => {
      const hay = tokenize(
        `${capsule.errorClass} ${capsule.preconditionKind.replace(/_/g, ' ')} ${capsule.language} ${capsule.astPattern} ${capsule.astRewrite}`,
      )
      let overlap = 0
      for (const token of queryTokens) {
        if (hay.has(token)) overlap++
      }
      return { capsule, overlap }
    })
    .filter((entry) => entry.overlap > 0)
    .sort(
      (left, right) =>
        right.overlap - left.overlap ||
        right.capsule.verifiedGreenCount - left.capsule.verifiedGreenCount,
    )
    .slice(0, limit)
    .map((entry) => entry.capsule)
}

export function formatTacticCapsuleLabel(
  capsule: Pick<TacticCapsule, 'errorClass' | 'preconditionKind' | 'language'>,
): string {
  return `${capsule.errorClass} · ${capsule.preconditionKind.replace(/_/g, ' ')} (${capsule.language})`
}

export function formatPastFixPrompt(
  command: Pick<VerificationCommand, 'command'>,
  match:
    | { kind: 'knowledge'; hit: KnowledgeSearchHit }
    | { kind: 'tactic'; capsule: TacticCapsule },
): string {
  if (match.kind === 'tactic') {
    return [
      `The check \`${command.command}\` failed. Check if this previously verified fix applies:`,
      `- Fix: ${formatTacticCapsuleLabel(match.capsule)}`,
      `- Pattern: ${match.capsule.astPattern}`,
      `- Rewrite: ${match.capsule.astRewrite}`,
    ].join('\n')
  }
  return [
    `The check \`${command.command}\` failed. Check if this saved project note helps:`,
    `- Note: ${match.hit.title}`,
    `- Excerpt: ${match.hit.snippet}`,
  ].join('\n')
}

function interpolate(text: string, values?: Record<string, string | number>): string {
  if (!values) return text
  return text.replace(/\{(\w+)\}/g, (_, key: string) =>
    values[key] !== undefined ? String(values[key]) : `{${key}}`,
  )
}
