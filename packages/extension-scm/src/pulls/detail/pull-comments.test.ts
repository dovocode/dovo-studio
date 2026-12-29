import { describe, expect, it } from 'vite-plus/test'
import type { PullComment } from '@dovo/studio-core'
import { orderedDiscussionGroups } from './comment-order'
import { pullCommentQuote } from './comment-quote'
import { githubMarkdown } from './github-markdown'

const pull = { provider: 'github' as const, repositoryUrl: 'https://github.com/dovocode/studio' }
const team = '[@dovocode/core-team](https://github.com/orgs/dovocode/teams/core-team)'

describe('GitHub team mentions', () => {
  it('links the team and leaves a versioned scoped package alone', () => {
    expect(githubMarkdown('Bump @dovo/protocol@0.4.1, ask @dovocode/core-team.', pull)).toBe(
      `Bump @dovo/protocol@<!-- -->0.4.1, ask ${team}.`,
    )
  })
  it.each([
    '@dovocode/core-team@1.2.3',
    '@dovocode/core-team@^1.0.0-beta.2',
    '@dovocode/core-team/src/index.ts',
    '@dovocode/core-team.1',
    'mail@dovocode/core-team',
    'packages/@dovocode/core-team',
    '@types/node',
    '`@dovocode/core-team`',
    '``a ` @dovocode/core-team``',
    '```sh\npnpm add @dovocode/core-team\n```',
    '~~~\n@dovocode/core-team',
    '    @dovocode/core-team',
    '[@dovocode/core-team](https://example.com)',
    'https://example.com/@dovocode/core-team',
    '<https://example.com/?q=@dovocode/core-team>',
  ])('does not link %j', (text) => {
    expect(githubMarkdown(text, pull)).not.toContain('/orgs/')
  })
  it('links again after a code block closes', () => {
    expect(githubMarkdown('```\n@dovocode/core-team\n```\n@dovocode/core-team', pull)).toBe(
      `\`\`\`\n@dovocode/core-team\n\`\`\`\n${team}`,
    )
  })
  it('uses the GitHub Enterprise host and stays off for other providers', () => {
    const text = '(@Acme/Web_Team)'
    expect(
      githubMarkdown(text, { provider: 'github', repositoryUrl: 'https://git.acme.dev/acme/app' }),
    ).toBe('([@Acme/Web_Team](https://git.acme.dev/orgs/Acme/teams/web_team))')
    expect(
      githubMarkdown(text, { provider: 'gitlab', repositoryUrl: 'https://gitlab.com/acme/app' }),
    ).toBe(text)
  })
})

const comment = (id: string, date: string, more: Partial<PullComment> = {}): PullComment => ({
  id,
  date,
  author: 'alice',
  body: id,
  kind: 'comment',
  url: `https://github.com/dovocode/studio/pull/7#${id}`,
  ...more,
})

describe('PR comment order', () => {
  const comments = [
    comment('first', '2026-01-01T10:00:00Z'),
    comment('review', '2026-01-02T10:00:00Z', { kind: 'review' }),
    comment('thread', '2026-01-01T12:00:00Z', { kind: 'inline', threadId: 't' }),
    comment('reply', '2026-01-03T10:00:00Z', { kind: 'inline', threadId: 't' }),
  ]
  const ids = (order: 'oldest' | 'newest') =>
    orderedDiscussionGroups(comments, order).map((group) => group.comments.map(({ id }) => id))
  it('reads each discussion top to bottom in both directions', () => {
    expect(ids('oldest')).toEqual([['first'], ['thread', 'reply'], ['review']])
    expect(ids('newest')).toEqual([['thread', 'reply'], ['review'], ['first']])
  })
  it('treats an unsent draft as the newest entry', () => {
    const withDraft = [comment('draft', ''), ...comments.slice(0, 2)]
    expect(orderedDiscussionGroups(withDraft, 'newest')[0]?.comments[0]?.id).toBe('draft')
    expect(orderedDiscussionGroups(withDraft, 'oldest').at(-1)?.comments[0]?.id).toBe('draft')
  })
})

describe('PR comment quote', () => {
  it('keeps author, file, line and permalink', () => {
    expect(
      pullCommentQuote(
        comment('r1', '', {
          kind: 'inline',
          path: 'src/a.ts',
          line: 12,
          body: 'Rename this.\n\nWhy?',
        }),
        { number: 7 },
      ),
    ).toBe(
      'Review comment by alice on `src/a.ts:12` in PR #7: https://github.com/dovocode/studio/pull/7#r1\n> Rename this.\n>\n> Why?',
    )
  })
  it('names an approval without a body', () => {
    expect(pullCommentQuote(comment('r2', '', { kind: 'review', body: '' }), { number: 7 })).toBe(
      'Review by alice in PR #7: https://github.com/dovocode/studio/pull/7#r2',
    )
  })
})
