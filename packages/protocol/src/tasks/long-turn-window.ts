export const DEFAULT_LONG_TURN_THRESHOLD = 40
export const DEFAULT_LONG_TURN_HEAD = 2
export const DEFAULT_LONG_TURN_TAIL = 6

export interface LongTurnWindowInput {
  itemCount: number
  expanded: boolean
  threshold?: number
  headCount?: number
  tailCount?: number
}

export type LongTurnWindow =
  | {
      mode: 'full'
      hiddenCount: 0
    }
  | {
      mode: 'head-tail'
      visibleHeadEnd: number
      hiddenStart: number
      hiddenEnd: number
      visibleTailStart: number
      hiddenCount: number
    }

/**
 * Pure opening window for long agent turns: anchors the user's prompt (head) and latest reply
 * (tail) while collapsing middle tool activity until expanded.
 */
export function computeLongTurnWindow(input: LongTurnWindowInput): LongTurnWindow {
  const itemCount = Math.max(0, Math.floor(input.itemCount))
  const threshold = Math.max(4, Math.floor(input.threshold ?? DEFAULT_LONG_TURN_THRESHOLD))
  const head = Math.max(1, Math.floor(input.headCount ?? DEFAULT_LONG_TURN_HEAD))
  const tail = Math.max(1, Math.floor(input.tailCount ?? DEFAULT_LONG_TURN_TAIL))

  if (input.expanded || itemCount <= threshold || head + tail >= itemCount) {
    return { mode: 'full', hiddenCount: 0 }
  }
  const visibleHeadEnd = head
  const visibleTailStart = itemCount - tail
  const hiddenCount = visibleTailStart - visibleHeadEnd
  if (hiddenCount <= 0) return { mode: 'full', hiddenCount: 0 }
  return {
    mode: 'head-tail',
    visibleHeadEnd,
    hiddenStart: visibleHeadEnd,
    hiddenEnd: visibleTailStart,
    visibleTailStart,
    hiddenCount,
  }
}

/**
 * Expand a local skill's Markdown instructions for `:skill` composer insertion, stripping
 * leading YAML frontmatter (`--- ... ---`) while preserving horizontal rules in the body.
 */
export function expandSkillPromptBody(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return normalized.trim()
  const closingIndex = normalized.indexOf('\n---', 4)
  if (closingIndex === -1) return normalized.trim()
  const afterFence = closingIndex + 4
  const nextChar = normalized[afterFence]
  if (nextChar !== undefined && nextChar !== '\n' && nextChar !== ' ' && nextChar !== '\t') {
    return normalized.trim()
  }
  const lineEnd = normalized.indexOf('\n', afterFence)
  const body = lineEnd === -1 ? '' : normalized.slice(lineEnd + 1)
  return body.replace(/^\n+/, '').trimEnd()
}

export interface ParsedPullRequestUrl {
  host: string
  owner: string
  repo: string
  number: number
  providerHint: 'github' | 'gitlab' | 'bitbucket' | 'forgejo' | 'azure-devops'
}

/**
 * Parse a pasted pull/merge request URL so PR search can jump straight to that PR.
 */
export function parsePullRequestUrl(raw: string): ParsedPullRequestUrl | null {
  const trimmed = raw.trim()
  if (!/^https?:\/\//i.test(trimmed)) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  const host = parsed.host.toLowerCase()
  const segments = parsed.pathname.split('/').filter(Boolean)

  // GitHub / Forgejo / Gitea: /{owner}/{repo}/pull/{number} or /pulls/{number}
  const ghMatch = /^\/([^/]+)\/([^/]+)\/pulls?\/(\d+)(?:\/|$)/.exec(parsed.pathname)
  if (ghMatch) {
    const number = Number(ghMatch[3])
    if (Number.isSafeInteger(number) && number > 0) {
      return {
        host,
        owner: ghMatch[1],
        repo: ghMatch[2],
        number,
        providerHint: host.includes('github') ? 'github' : 'forgejo',
      }
    }
  }

  // GitLab: /{group...}/{repo}/-/merge_requests/{number}
  const mrIndex = segments.indexOf('merge_requests')
  if (mrIndex >= 3 && segments[mrIndex - 1] === '-') {
    const number = Number(segments[mrIndex + 1])
    if (Number.isSafeInteger(number) && number > 0) {
      return {
        host,
        owner: segments.slice(0, mrIndex - 2).join('/'),
        repo: segments[mrIndex - 2],
        number,
        providerHint: 'gitlab',
      }
    }
  }

  // Bitbucket: /{workspace}/{repo}/pull-requests/{number}
  const bbMatch = /^\/([^/]+)\/([^/]+)\/pull-requests\/(\d+)(?:\/|$)/.exec(parsed.pathname)
  if (bbMatch) {
    const number = Number(bbMatch[3])
    if (Number.isSafeInteger(number) && number > 0) {
      return {
        host,
        owner: bbMatch[1],
        repo: bbMatch[2],
        number,
        providerHint: 'bitbucket',
      }
    }
  }

  // Azure DevOps: /{org}/{project}/_git/{repo}/pullrequest/{number}
  const adoMatch = /^\/([^/]+)\/([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)(?:\/|$)/i.exec(
    parsed.pathname,
  )
  if (adoMatch) {
    const number = Number(adoMatch[4])
    if (Number.isSafeInteger(number) && number > 0) {
      return {
        host,
        owner: `${adoMatch[1]}/${adoMatch[2]}`,
        repo: adoMatch[3],
        number,
        providerHint: 'azure-devops',
      }
    }
  }

  return null
}
