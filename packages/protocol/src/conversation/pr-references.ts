import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const prReferenceTriggerSchema = Schema.Literals(['pr_or_issue', 'gitlab_mr', 'mention'])
export type PrReferenceTrigger = Schema.Schema.Type<typeof prReferenceTriggerSchema>

export const prDeepLinkTargetSchema = mutableStruct({
  forge: Schema.Literals(['github', 'gitlab']),
  owner: maxValue(minValue(Schema.String, 1), 160),
  repo: maxValue(minValue(Schema.String, 1), 160),
  pullNumber: Schema.Int.check(Schema.isGreaterThan(0)),
  section: Schema.Literals(['overview', 'comment', 'diff-line', 'check', 'commit']),
  commentId: Schema.optional(maxValue(Schema.String, 80)),
  fileHash: Schema.optional(maxValue(Schema.String, 120)),
  lineSide: Schema.optional(Schema.Literals(['L', 'R'])),
  lineNumber: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  commitSha: Schema.optional(maxValue(Schema.String, 64)),
  checkRunId: Schema.optional(maxValue(Schema.String, 80)),
})
export type PrDeepLinkTarget = Schema.Schema.Type<typeof prDeepLinkTargetSchema>

export interface ComposerReferenceQuery {
  trigger: PrReferenceTrigger
  symbol: '#' | '!' | '@'
  query: string
  startIndex: number
  endIndex: number
}

/** Detect active `#123` (PR/issue), `!123` (GitLab MR), or `@user` reference token at cursor position. */
export function matchComposerReferenceAtCursor(
  text: string,
  cursorOffset: number,
): ComposerReferenceQuery | null {
  const before = text.slice(0, Math.max(0, Math.min(cursorOffset, text.length)))
  const match = /(?:^|[\s([{"'])([#!@])([A-Za-z0-9._-]{0,40})$/.exec(before)
  if (!match) return null
  const symbol = match[1] as '#' | '!' | '@'
  const query = match[2] ?? ''
  const endIndex = before.length
  const startIndex = endIndex - query.length - 1
  const trigger: PrReferenceTrigger =
    symbol === '#' ? 'pr_or_issue' : symbol === '!' ? 'gitlab_mr' : 'mention'
  return { trigger, symbol, query, startIndex, endIndex }
}

/** Parse a GitHub PR or GitLab MR deep link (overview, comment, diff line, check run, or commit). */
export function parsePrDeepLink(urlString: string): PrDeepLinkTarget | null {
  let url: URL
  try {
    url = new URL(urlString.trim())
  } catch {
    return null
  }
  const ghMatch =
    /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/(commits\/([0-9a-f]{7,40})|checks|files))?/i.exec(
      url.pathname,
    )
  if (ghMatch) {
    const owner = ghMatch[1]!
    const repo = ghMatch[2]!
    const pullNumber = Number(ghMatch[3])
    const sub = ghMatch[4] ?? ''
    const commitSha = ghMatch[5]
    const hash = url.hash.replace(/^#/, '')

    if (commitSha) {
      return { forge: 'github', owner, repo, pullNumber, section: 'commit', commitSha }
    }
    if (sub === 'checks') {
      const checkRunId = url.searchParams.get('check_run_id') ?? undefined
      return { forge: 'github', owner, repo, pullNumber, section: 'check', checkRunId }
    }
    const diffMatch = /^diff-([0-9a-f]+)([LR])(\d+)$/i.exec(hash)
    if (diffMatch) {
      return {
        forge: 'github',
        owner,
        repo,
        pullNumber,
        section: 'diff-line',
        fileHash: diffMatch[1]!,
        lineSide: diffMatch[2]!.toUpperCase() as 'L' | 'R',
        lineNumber: Number(diffMatch[3]),
      }
    }
    const commentMatch = /^(?:issuecomment|discussion_r)-(\d+)$/i.exec(hash)
    if (commentMatch) {
      return {
        forge: 'github',
        owner,
        repo,
        pullNumber,
        section: 'comment',
        commentId: commentMatch[1]!,
      }
    }
    return { forge: 'github', owner, repo, pullNumber, section: 'overview' }
  }

  const glMatch =
    /^\/(.+)\/([^/]+)\/-\/merge_requests\/(\d+)(?:\/(diffs|pipelines|commits))?/i.exec(url.pathname)
  if (glMatch) {
    const owner = glMatch[1]!
    const repo = glMatch[2]!
    const pullNumber = Number(glMatch[3])
    const sub = glMatch[4] ?? ''
    const hash = url.hash.replace(/^#/, '')
    const noteMatch = /^note_(\d+)$/i.exec(hash)
    if (noteMatch) {
      return {
        forge: 'gitlab',
        owner,
        repo,
        pullNumber,
        section: 'comment',
        commentId: noteMatch[1]!,
      }
    }
    if (sub === 'pipelines') {
      return { forge: 'gitlab', owner, repo, pullNumber, section: 'check' }
    }
    if (sub === 'diffs' && hash) {
      return { forge: 'gitlab', owner, repo, pullNumber, section: 'diff-line', fileHash: hash }
    }
    return { forge: 'gitlab', owner, repo, pullNumber, section: 'overview' }
  }
  return null
}

/** Parse `/side <prompt>` quick command to spin up an inline side question / sub-thread. */
export function parseSideCommand(input: string): { matched: boolean; prompt?: string } {
  const trimmed = input.trim()
  const match = /^\/side(?:\s+([\s\S]+))?$/i.exec(trimmed)
  if (!match) return { matched: false }
  return { matched: true, prompt: match[1]?.trim() || undefined }
}

export const gitlabMrActionSchema = Schema.Literals([
  'revert',
  'request_changes',
  'toggle_allow_maintainer_edit',
])
export type GitlabMrAction = Schema.Schema.Type<typeof gitlabMrActionSchema>

export const jiraCommentVisibilitySchema = Schema.Literals(['public', 'internal'])
export type JiraCommentVisibility = Schema.Schema.Type<typeof jiraCommentVisibilitySchema>
