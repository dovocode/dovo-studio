import { describe, expect, it } from 'vite-plus/test'
import type { Task } from '@dovo/studio-core'
import type { BrowserTab } from './browser/shared-browser-tabs'
import type { InboxItem } from './unified/inbox-model'
import { searchThread } from './chat/thread/thread-search'
import {
  filterMessagesForExport,
  formatConversationMarkdown,
} from './chat/thread/markdown-export-dialog'
import { expandSavedPromptTemplate, suggestSavedPromptName } from './dialogs/saved-prompts-dialog'
import { groupInboxItems } from './unified/activity-inbox'
import { formatMarkdownLink, stripTrackingParams } from './browser/browser-copy-url-button'
import {
  clampBrowserSplitRatio,
  filterBrowserTabsByQuery,
  formatBrowserMemoryBadge,
} from './browser/browser-split-helpers'
import { collectBookmarkFolders, findDuplicateBookmarks } from './browser/browser-library'
import { buildFindQuery } from './browser/browser-find-bar'
import {
  nextTerminalPane,
  sanitizeTerminalSplitWeights,
  swapTerminalGroupPanes,
} from './terminal/terminal-layout-state'
import { collectMatchingTerminalLines, pushTerminalFindHistory } from './terminal/terminal-find-bar'
import { applyConventionalPrefix, commitSubjectMetrics } from './review/commit-bar'
import { groupContentMatchesByFile, matchesPathGlobFilter } from './detail/project-file-browser'
import { findMatchesInFileContent } from './detail/task-files'

const sampleMessages: Task['messages'] = [
  { id: 'm1', role: 'user', text: 'Check API timeout handling', createdAt: '2026-06-01T10:00:00Z' },
  {
    id: 'm2',
    role: 'assistant',
    text: 'Found api retry timeout in client.ts',
    createdAt: '2026-06-01T10:01:00Z',
  },
  {
    id: 'm3',
    role: 'user',
    text: 'Please add a test',
    createdAt: '2026-06-01T10:02:00Z',
    bookmarked: true,
  },
  {
    id: 'm4',
    role: 'assistant',
    text: 'Added regression test.',
    createdAt: '2026-06-01T10:03:00Z',
  },
]

describe('Wave 50 refinements in @dovo/extension-tasks', () => {
  it('filters thread search by role and case sensitivity (#1)', () => {
    expect(searchThread(sampleMessages, 'api').map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(searchThread(sampleMessages, 'api', { role: 'assistant' }).map((m) => m.id)).toEqual([
      'm2',
    ])
    expect(searchThread(sampleMessages, 'API', { matchCase: true }).map((m) => m.id)).toEqual([
      'm1',
    ])
  })

  it('filters and formats scoped Markdown thread exports (#8)', () => {
    expect(filterMessagesForExport(sampleMessages, 'assistant').map((m) => m.id)).toEqual([
      'm2',
      'm4',
    ])
    expect(filterMessagesForExport(sampleMessages, 'bookmarked').map((m) => m.id)).toEqual(['m3'])
    const md = formatConversationMarkdown({
      title: 'Fix timeout',
      messages: sampleMessages,
      scope: 'assistant',
      includeTimestamps: false,
      includeTurnMeta: false,
    })
    expect(md).toContain('# Fix timeout')
    expect(md).not.toContain('Check API timeout handling')
    expect(md).toContain('Added regression test.')
  })

  it('expands saved prompt template tokens and suggests concise slugs (#5)', () => {
    const expanded = expandSavedPromptTemplate(
      'Review {{branch}} in {{project}} on {{date}} (keep {{unknown}})',
      { branch: 'feat/polish', project: 'dovo-studio', date: '2026-06-01' },
    )
    expect(expanded).toBe('Review feat/polish in dovo-studio on 2026-06-01 (keep {{unknown}})')
    expect(suggestSavedPromptName('  First line of prompt\nsecond line')).toBe('first-line-of')
  })

  it('groups activity inbox items by priority, project, and computer (#12)', () => {
    const items = [
      {
        key: 'a',
        kind: 'approval',
        runtimeName: 'Mac Studio',
        repositoryName: 'api',
      },
      {
        key: 'b',
        kind: 'finished-turn',
        runtimeName: 'Linux Box',
        repositoryName: '',
      },
    ] as unknown as InboxItem[]

    expect(groupInboxItems(items, 'priority', 'all').map((g) => g.id)).toEqual([
      'urgent',
      'activity',
    ])
    expect(groupInboxItems(items, 'project', 'all').map((g) => g.label)).toEqual(['api', 'General'])
    expect(groupInboxItems(items, 'computer', 'all').map((g) => g.label)).toEqual([
      'Linux Box',
      'Mac Studio',
    ])
  })

  it('strips tracking query parameters while preserving HTTP LAN URLs and ref params (#18)', () => {
    expect(
      stripTrackingParams('http://192.168.1.40:51464/app?tab=2&utm_source=x&fbclid=123#top'),
    ).toBe('http://192.168.1.40:51464/app?tab=2#top')
    expect(
      stripTrackingParams('https://example.com/docs?ref=main&gclid=abc&utm_medium=email&q=search'),
    ).toBe('https://example.com/docs?ref=main&q=search')
    expect(formatMarkdownLink('https://example.com/a', 'Docs [v2]')).toBe(
      '[Docs \\[v2\\]](https://example.com/a)',
    )
  })

  it('clamps browser split ratio, filters tabs, and formats memory badges (#16, #17, #23)', () => {
    expect(clampBrowserSplitRatio(0.05)).toBe(0.2)
    expect(clampBrowserSplitRatio(0.95)).toBe(0.8)
    expect(clampBrowserSplitRatio(0.5)).toBe(0.5)

    const tabs = [
      { id: 't1', title: 'Local Dev', url: 'http://127.0.0.1:3000', pinned: false },
      { id: 't2', title: 'GitHub PR', url: 'https://github.com/dovo/studio', pinned: true },
    ] as unknown as BrowserTab[]
    expect(filterBrowserTabsByQuery(tabs, '127.0.0.1').map((t) => t.id)).toEqual(['t1'])
    expect(formatBrowserMemoryBadge(256 * 1024)?.level).toBe('normal')
    expect(formatBrowserMemoryBadge(600 * 1024)?.level).toBe('warn')
    expect(formatBrowserMemoryBadge(1200 * 1024)?.level).toBe('high')
  })

  it('collects bookmark folders with counts and finds duplicate normalized URLs (#19)', () => {
    const bookmarks = [
      { id: 'b1', url: 'https://example.com/docs/', title: 'Docs', folder: 'Work' },
      { id: 'b2', url: 'https://example.com/docs', title: 'Docs copy', folder: 'Work' },
      { id: 'b3', url: 'http://10.0.0.5:8080/status', title: 'LAN', folder: 'Infra' },
    ] as unknown as BrowserTab[]
    expect(collectBookmarkFolders(bookmarks)).toEqual([
      { name: 'Infra', count: 1 },
      { name: 'Work', count: 2 },
    ])
    expect(findDuplicateBookmarks(bookmarks).map((b) => b.id)).toEqual(['b2'])
  })

  it('builds whole-word browser find queries without altering plain searches (#20)', () => {
    expect(buildFindQuery('token', false, false)).toEqual({ text: 'token', regex: false })
    expect(buildFindQuery('a+b', false, true)).toEqual({ text: '\\b(?:a\\+b)\\b', regex: true })
    expect(buildFindQuery('foo|bar', true, true)).toEqual({
      text: '\\b(?:foo|bar)\\b',
      regex: true,
    })
  })

  it('sanitizes terminal split weights, cycles panes, and swaps panes cleanly (#25, #27)', () => {
    expect(
      sanitizeTerminalSplitWeights({
        g1: [3, 1],
        invalid: [-1, 2],
      }),
    ).toEqual({ g1: [3, 1] })
    expect(nextTerminalPane(['a', 'b', 'c'], 'c', 1)).toBe('a')
    expect(nextTerminalPane(['a', 'b', 'c'], 'a', -1)).toBe('c')
    const swapped = swapTerminalGroupPanes(
      [{ id: 'g1', layout: 'columns', sessions: ['a', 'b'] }],
      'g1',
      'a',
    )
    expect(swapped[0]?.sessions).toEqual(['b', 'a'])
  })

  it('maintains deduplicated terminal find history and collects unique matching lines (#26)', () => {
    const history = pushTerminalFindHistory(['warn', 'error'], 'error')
    expect(history).toEqual(['error', 'warn'])
    expect(
      collectMatchingTerminalLines([
        { lineNumber: 12, line: 'FAIL src/app.test.ts', matchStart: 0, matchEnd: 4 },
        { lineNumber: 12, line: 'FAIL src/app.test.ts', matchStart: 5, matchEnd: 8 },
        { lineNumber: 28, line: 'AssertionError: expected 1 to be 2', matchStart: 0, matchEnd: 14 },
      ]),
    ).toBe('FAIL src/app.test.ts\nAssertionError: expected 1 to be 2')
  })

  it('computes commit subject metrics and swaps conventional commit prefixes (#32)', () => {
    expect(commitSubjectMetrics('fix: handle empty list')).toEqual({
      length: 22,
      status: 'ok',
    })
    expect(commitSubjectMetrics('a'.repeat(58)).status).toBe('warn')
    expect(commitSubjectMetrics('a'.repeat(75)).status).toBe('danger')
    expect(applyConventionalPrefix('handle empty list', 'fix:')).toBe('fix: handle empty list')
    expect(applyConventionalPrefix('feat(ui): handle empty list', 'refactor:')).toBe(
      'refactor: handle empty list',
    )
  })

  it('matches include/exclude path globs and groups content matches by file (#35)', () => {
    expect(matchesPathGlobFilter('packages/ui/button.tsx', '*.tsx, !*.test.tsx')).toBe(true)
    expect(matchesPathGlobFilter('packages/ui/button.test.tsx', '*.tsx, !*.test.tsx')).toBe(false)
    expect(matchesPathGlobFilter('packages/ui/button.tsx', 'packages/ui/**')).toBe(true)

    const grouped = groupContentMatchesByFile([
      { path: 'a.ts', line: 1 },
      { path: 'b.ts', line: 3 },
      { path: 'a.ts', line: 9 },
    ])
    expect(grouped.map((entry) => [entry.path, entry.matches.length])).toEqual([
      ['a.ts', 2],
      ['b.ts', 1],
    ])
  })

  it('finds all in-file matches with line and column numbers (#36)', () => {
    const content = 'const Foo = 1\nconst foo = Foo + 2\n'
    expect(findMatchesInFileContent(content, 'foo', false)).toEqual([
      { line: 1, column: 7, text: 'const Foo = 1' },
      { line: 2, column: 7, text: 'const foo = Foo + 2' },
      { line: 2, column: 13, text: 'const foo = Foo + 2' },
    ])
    expect(findMatchesInFileContent(content, 'Foo', true).map((m) => [m.line, m.column])).toEqual([
      [1, 7],
      [2, 13],
    ])
  })
})
