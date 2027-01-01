import type { PullComment, PullDetail, PullSummary } from './pulls.js'
export type PullTone = 'neutral' | 'positive' | 'warning' | 'danger' | 'accent'
export type PullSignal = { label: string; tone: PullTone }

const labelKey = (name: string) => name.trim().toLowerCase()

export function matchesPullLabels(pull: Pick<PullSummary, 'labels'>, selected: readonly string[]) {
  if (!selected.length) return true
  const labels = new Set(pull.labels.map(labelKey))
  return selected.every((name) => labels.has(labelKey(name)))
}

export function removePullLabel(selected: readonly string[], name: string) {
  const key = labelKey(name)
  return selected.filter((label) => labelKey(label) !== key)
}

/** Facets describe the loaded PRs before text search. A saved selection remains clearable. */
export function pullLabelChoices(
  pulls: readonly Pick<PullSummary, 'labels' | 'labelColors'>[],
  selected: readonly string[],
) {
  const selectedKeys = new Set(selected.map(labelKey))
  const choices = new Map<
    string,
    { name: string; count: number; color?: string; selected: boolean }
  >()
  for (const pull of pulls) {
    const counted = new Set<string>()
    for (const name of pull.labels) {
      const key = labelKey(name)
      if (!key) continue
      const previous = choices.get(key)
      const color =
        pull.labelColors && Object.hasOwn(pull.labelColors, name)
          ? pull.labelColors[name]
          : undefined
      choices.set(key, {
        name: previous?.name ?? name,
        count: (previous?.count ?? 0) + Number(!counted.has(key)),
        color: previous?.color ?? color,
        selected: selectedKeys.has(key),
      })
      counted.add(key)
    }
  }
  for (const name of selected) {
    const key = labelKey(name)
    if (key && !choices.has(key)) choices.set(key, { name, count: 0, selected: true })
  }
  return [...choices.values()].sort((a, b) => a.name.localeCompare(b.name))
}
export function pullCommentSignal(
  comment: Pick<PullComment, 'kind' | 'state' | 'replyTo'>,
): PullSignal {
  if (comment.kind === 'comment') return { label: 'Discussion', tone: 'neutral' }
  if (comment.kind === 'inline')
    return { label: comment.replyTo ? 'Code reply' : 'Code comment', tone: 'neutral' }
  switch (comment.state) {
    case 'APPROVED':
      return { label: 'Approved', tone: 'positive' }
    case 'APPROVED_WITH_SUGGESTIONS':
      return { label: 'Approved with suggestions', tone: 'positive' }
    case 'WAITING_FOR_AUTHOR':
      return { label: 'Waiting for author', tone: 'warning' }
    case 'CHANGES_REQUESTED':
      return { label: 'Changes requested', tone: 'danger' }
    case 'COMMENTED':
      return { label: 'Review comment', tone: 'neutral' }
    case 'DISMISSED':
      return { label: 'Review dismissed', tone: 'neutral' }
    case 'PENDING':
      return { label: 'Pending review', tone: 'warning' }
    default:
      return { label: 'Review', tone: 'neutral' }
  }
}
export function pullState(pull: Pick<PullSummary, 'state' | 'draft'>): PullSignal {
  if (pull.state === 'merged') return { label: 'Merged', tone: 'accent' }
  if (pull.state === 'closed') return { label: 'Closed', tone: 'neutral' }
  return pull.draft ? { label: 'Draft', tone: 'neutral' } : { label: 'Open', tone: 'positive' }
}
export function pullChecksPending(pull: Pick<PullSummary, 'checksState'>) {
  return [
    'PENDING',
    'EXPECTED',
    'QUEUED',
    'REQUESTED',
    'RUNNING',
    'IN_PROGRESS',
    'WAITING',
  ].includes(pull.checksState?.toUpperCase() ?? '')
}

export function pullCheckProgress(checks: PullDetail['checks']) {
  let running = 0,
    queued = 0,
    pending = 0
  for (const check of checks) {
    const status = check.status.toUpperCase()
    if (['RUNNING', 'IN_PROGRESS'].includes(status)) running++
    else if (['QUEUED', 'REQUESTED'].includes(status)) queued++
    else if (checkSignal(status).tone === 'warning') pending++
  }
  return {
    running,
    queued,
    pending,
    label: [
      running ? `${running} running` : '',
      queued ? `${queued} queued` : '',
      pending ? `${pending} pending` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  }
}

export function pullChecks(pull: PullSummary): PullSignal {
  if (pull.statusError) return { label: 'CI status unavailable', tone: 'warning' }
  if (pull.checksState === undefined) return { label: 'CI status not loaded', tone: 'neutral' }
  if (pull.checksState === null) return { label: 'No CI status reported', tone: 'neutral' }
  const status = pull.checksState.toUpperCase()
  if (status === 'SUCCESS') return { label: 'CI status: passed', tone: 'positive' }
  if (['FAILURE', 'FAILED', 'ERROR'].includes(status))
    return { label: 'CI status: failed', tone: 'danger' }
  if (['PENDING', 'EXPECTED'].includes(status))
    return { label: 'CI status: pending', tone: 'warning' }
  if (['RUNNING', 'IN_PROGRESS', 'QUEUED', 'WAITING', 'REQUESTED'].includes(status))
    return { label: `CI status: ${checkSignal(status).label.toLowerCase()}`, tone: 'warning' }
  return {
    label: `CI status: ${pull.checksState.toLowerCase().replaceAll('_', ' ')}`,
    tone: 'neutral',
  }
}
export function pullReview(pull: PullSummary): PullSignal {
  if (pull.statusError) return { label: 'Review status unavailable', tone: 'warning' }
  switch (pull.reviewDecision) {
    case 'APPROVED_WITH_SUGGESTIONS':
      return { label: 'Approved with suggestions', tone: 'positive' }
    case 'WAITING_FOR_AUTHOR':
      return { label: 'Waiting for author', tone: 'warning' }
    case 'APPROVED':
      return { label: 'Approved', tone: 'positive' }
    case 'CHANGES_REQUESTED':
      return { label: 'Changes requested', tone: 'danger' }
    case 'REVIEW_REQUIRED':
      return { label: 'Review required', tone: 'warning' }
    default:
      return { label: 'No review decision', tone: 'neutral' }
  }
}
export function pullNextStep(pull: PullSummary): PullSignal {
  if (pull.state !== 'open') return pullState(pull)
  if (pull.statusError) return { label: 'Refresh unavailable status', tone: 'warning' }
  if (pull.draft) return { label: 'Draft · work in progress', tone: 'neutral' }
  if (pull.viewerReviewRequested) return { label: 'Your review requested', tone: 'accent' }
  if (pull.reviewDecision === 'CHANGES_REQUESTED')
    return {
      label: pull.viewerIsAuthor ? 'Address requested changes' : 'Author addressing feedback',
      tone: pull.viewerIsAuthor === false ? 'neutral' : 'danger',
    }
  if (pull.reviewDecision === 'WAITING_FOR_AUTHOR')
    return {
      label: pull.viewerIsAuthor ? 'Respond to review feedback' : 'Waiting for author',
      tone: pull.viewerIsAuthor ? 'warning' : 'neutral',
    }
  if (['FAILURE', 'ERROR'].includes(pull.checksState ?? ''))
    return {
      label: pull.viewerIsAuthor ? 'Fix failing CI' : 'Inspect failing CI',
      tone: 'danger',
    }
  if (pullChecksPending(pull)) return { label: 'Waiting for CI', tone: 'neutral' }
  if (pull.reviewDecision === 'REVIEW_REQUIRED')
    return { label: 'Waiting for review', tone: 'neutral' }
  if (
    ['APPROVED', 'APPROVED_WITH_SUGGESTIONS'].includes(pull.reviewDecision ?? '') &&
    pull.checksState === 'SUCCESS'
  )
    return { label: 'Review merge readiness', tone: 'positive' }
  return { label: 'Open details to review', tone: 'neutral' }
}
/**
 * What a list row says about a pull request. Each fact appears once, so the next step is left out
 * when it only repeats the CI or review state next to it.
 */
export function pullRowSignals(pull: PullSummary): PullSignal[] {
  const active = pull.state === 'open' && !pull.draft
  const reviewRequested = active && pull.viewerReviewRequested
  if (pull.statusError)
    return [
      { label: 'Status unavailable · refresh to retry', tone: 'warning' },
      ...(reviewRequested ? [{ label: 'Your review requested', tone: 'accent' as const }] : []),
    ]
  const mergeable =
    active &&
    pull.checksState === 'SUCCESS' &&
    ['APPROVED', 'APPROVED_WITH_SUGGESTIONS'].includes(pull.reviewDecision ?? '')
  return [
    ...(pull.checksState === undefined ? [] : [pullChecks(pull)]),
    ...(pull.reviewDecision === undefined ? [] : [pullReview(pull)]),
    ...(reviewRequested || mergeable ? [pullNextStep(pull)] : []),
  ]
}
function pullPriority(pull: PullSummary) {
  if (pull.state !== 'open') return 7
  if (pull.draft) return 6
  if (pull.statusError) return 4
  if (pull.viewerReviewRequested) return 0
  if (pull.viewerIsAuthor && pull.reviewDecision === 'WAITING_FOR_AUTHOR') return 1
  const blocked =
    ['FAILURE', 'ERROR'].includes(pull.checksState ?? '') ||
    pull.reviewDecision === 'CHANGES_REQUESTED'
  if (blocked) return pull.viewerIsAuthor ? 1 : 2
  if (
    pull.viewerIsAuthor &&
    ['APPROVED', 'APPROVED_WITH_SUGGESTIONS'].includes(pull.reviewDecision ?? '') &&
    pull.checksState === 'SUCCESS'
  )
    return 3
  return 5
}
export function pullNeedsAttention(pull: PullSummary) {
  return pullPriority(pull) < 4
}
export function comparePulls(a: PullSummary, b: PullSummary, attention = true) {
  return (
    (attention ? pullPriority(a) - pullPriority(b) : 0) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    b.number - a.number ||
    a.url.localeCompare(b.url)
  )
}
export function matchesPull(pull: PullSummary, repository: string, query: string) {
  const trimmed = query.toLowerCase().trim()
  if (!trimmed) return true
  const text =
    `${repository} #${pull.number} ${pull.title} ${pull.author} ${pull.head} ${pull.base} ${pull.labels.join(' ')}`.toLowerCase()
  const authorLower = pull.author.toLowerCase()
  const repoLower = repository.toLowerCase()
  const branchLower = `${pull.head} ${pull.base}`.toLowerCase()
  const labelsLower = pull.labels.map((label) => label.toLowerCase())
  return trimmed.split(/\s+/).every((part) => {
    if (part.startsWith('author:')) {
      const target = part.slice('author:'.length).replace(/^@/, '')
      return !target || authorLower === target || authorLower.includes(target)
    }
    if (part.startsWith('label:')) {
      const target = part.slice('label:'.length)
      return !target || labelsLower.some((label) => label.includes(target))
    }
    if (part.startsWith('branch:')) {
      const target = part.slice('branch:'.length)
      return !target || branchLower.includes(target)
    }
    if (part.startsWith('repo:')) {
      const target = part.slice('repo:'.length)
      return !target || repoLower.includes(target)
    }
    return (
      text.includes(part) ||
      (/^#?0+\d+$/.test(part) && Number(part.replace(/^#/, '')) === pull.number)
    )
  })
}
export function checkSignal(status: string): PullSignal {
  status = status.toUpperCase()
  const readable = status.toLowerCase().replaceAll('_', ' ')
  const label =
    status === 'SUCCESS'
      ? 'Passed'
      : ['FAILURE', 'FAILED'].includes(status)
        ? 'Failed'
        : readable.charAt(0).toUpperCase() + readable.slice(1)
  return {
    label,
    tone: [
      'FAILURE',
      'FAILED',
      'ERROR',
      'TIMED_OUT',
      'CANCELLED',
      'ACTION_REQUIRED',
      'STALE',
    ].includes(status)
      ? 'danger'
      : [
            'PENDING',
            'QUEUED',
            'IN_PROGRESS',
            'RUNNING',
            'WAITING',
            'REQUESTED',
            'EXPECTED',
          ].includes(status)
        ? 'warning'
        : status === 'SUCCESS'
          ? 'positive'
          : 'neutral',
  }
}
export function latestPullReviews(comments: PullComment[]) {
  const reviews = new Map<string, PullComment>()
  for (const comment of comments) {
    if (
      comment.kind !== 'review' ||
      ![
        'APPROVED',
        'APPROVED_WITH_SUGGESTIONS',
        'WAITING_FOR_AUTHOR',
        'CHANGES_REQUESTED',
        'DISMISSED',
      ].includes(comment.state ?? '')
    )
      continue
    const previous = reviews.get(comment.author)
    if (!previous || comment.date >= previous.date) reviews.set(comment.author, comment)
  }
  return [...reviews.values()].sort((a, b) => a.author.localeCompare(b.author))
}
export function pullMergeability(pull: PullDetail['pull']): PullSignal {
  if (pull.state !== 'open')
    return {
      label: pull.state === 'merged' ? 'Already merged' : 'Pull request closed',
      tone: 'neutral',
    }
  if (pull.draft) return { label: 'Draft · not ready to merge', tone: 'neutral' }
  if (pull.inMergeQueue) return { label: 'In merge queue', tone: 'accent' }
  if (pull.mergeable === false || pull.mergeStateStatus === 'DIRTY')
    return { label: 'Merge conflicts', tone: 'danger' }
  if (pull.statusError || pull.mergeReadinessError)
    return { label: 'Merge readiness unavailable', tone: 'warning' }
  if (pull.reviewDecision === 'CHANGES_REQUESTED')
    return { label: 'Changes requested', tone: 'danger' }
  if (['FAILURE', 'ERROR'].includes(pull.checksState ?? ''))
    return { label: 'CI failed', tone: 'danger' }
  if (pullChecksPending(pull)) return { label: 'Waiting for CI', tone: 'warning' }
  if (pull.reviewDecision === 'REVIEW_REQUIRED')
    return { label: 'Waiting for required reviews', tone: 'warning' }
  switch (pull.mergeStateStatus) {
    case 'BLOCKED':
      return { label: 'Blocked by repository requirements', tone: 'warning' }
    case 'BEHIND':
      return { label: 'Branch update required', tone: 'warning' }
    case 'UNSTABLE':
      return { label: 'CI not passing', tone: 'warning' }
    case 'CLEAN':
    case 'HAS_HOOKS':
      return { label: 'Ready to merge', tone: 'positive' }
    case 'UNKNOWN':
      return { label: 'Merge readiness pending', tone: 'neutral' }
  }
  if (pull.mergeable === null) return { label: 'Mergeability pending', tone: 'neutral' }
  return pull.mergeable
    ? { label: 'No merge conflicts', tone: 'positive' }
    : { label: 'Merge conflicts', tone: 'danger' }
}
export function pullDetailChecks(detail: Pick<PullDetail, 'checks'>): PullSignal {
  const failed = detail.checks.filter((check) => checkSignal(check.status).tone === 'danger').length
  const progress = pullCheckProgress(detail.checks)
  const pending = progress.running + progress.queued + progress.pending
  if (failed)
    return { label: `${failed} failed${pending ? ` · ${progress.label}` : ''}`, tone: 'danger' }
  if (pending) return { label: progress.label, tone: 'warning' }
  const passed = detail.checks.filter(
    (check) => checkSignal(check.status).tone === 'positive',
  ).length
  return passed
    ? { label: `${passed} check${passed === 1 ? '' : 's'} passed`, tone: 'positive' }
    : {
        label: detail.checks.length
          ? `${detail.checks.length} check${detail.checks.length === 1 ? '' : 's'} reported`
          : 'No check reports returned',
        tone: 'neutral',
      }
}
export function pullDetailReviews(detail: PullDetail): PullSignal {
  if (detail.pull.reviewDecision !== undefined || detail.pull.statusError)
    return pullReview(detail.pull)
  const reviews = latestPullReviews(detail.comments)
  if (reviews.some((review) => review.state === 'CHANGES_REQUESTED'))
    return { label: 'Changes requested', tone: 'danger' }
  if (reviews.some((review) => review.state === 'WAITING_FOR_AUTHOR'))
    return { label: 'Waiting for author', tone: 'warning' }
  const approved = reviews.filter(
    (review) => review.state === 'APPROVED' || review.state === 'APPROVED_WITH_SUGGESTIONS',
  ).length
  return approved
    ? { label: `${approved} approval${approved === 1 ? '' : 's'}`, tone: 'positive' }
    : {
        label: detail.pull.reviewers.length ? 'Awaiting review' : 'No review decision',
        tone: 'neutral',
      }
}
