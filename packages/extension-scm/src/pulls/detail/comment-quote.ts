import type { PullComment, PullDetail } from '@dovo/studio-core'

const kinds: Record<PullComment['kind'], string> = {
  comment: 'Comment',
  review: 'Review',
  inline: 'Review comment',
}
const quoteLimit = 3000

/** Quotes a PR comment for an agent with its author, file, line and permalink. */
export function pullCommentQuote(
  comment: Pick<PullComment, 'author' | 'body' | 'kind' | 'line' | 'path' | 'url'>,
  pull: Pick<PullDetail['pull'], 'number'>,
) {
  const location = comment.path
    ? ` on \`${comment.path}${comment.line ? `:${comment.line}` : ''}\``
    : ''
  const source = `${kinds[comment.kind]} by ${comment.author}${location} in PR #${pull.number}: ${comment.url}`
  const body = comment.body.trim()
  if (!body) return source
  const quoted = body.length > quoteLimit ? `${body.slice(0, quoteLimit).trimEnd()}…` : body
  return `${source}\n${quoted
    .split(/\r?\n/)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')}`
}
