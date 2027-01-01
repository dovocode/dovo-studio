import { describe, expect, it } from 'vite-plus/test'
import type { BrowserTab } from './shared-browser-tabs'
import {
  boundedEditDistance,
  browserAddressInlineCompletion,
  browserAddressSuggestions,
  parseBrowserAddressInput,
  parseBrowserBangPickerInput,
  shouldPreventInlineCompletion,
} from './browser-address-suggestions'

const PRIVATE_A = 'private-00000000-0000-4000-8000-000000000001'
const PRIVATE_B = 'private-00000000-0000-4000-8000-000000000002'

function makeTab(overrides: Partial<BrowserTab> & Pick<BrowserTab, 'id' | 'url'>): BrowserTab {
  return {
    title: overrides.id,
    kind: 'web',
    profileId: 'default',
    ...overrides,
  }
}

describe('parseBrowserAddressInput', () => {
  it('detects scope discovery prefixes and active @tabs, @bookmarks, @history scopes', () => {
    const all = parseBrowserAddressInput('@', 'default')
    expect(all).toMatchObject({
      kind: 'scope-picker',
      prefix: '@',
      blockedScope: undefined,
    })
    expect(all.kind === 'scope-picker' ? all.options.map((o) => o.scope) : []).toEqual([
      'tabs',
      'bookmarks',
      'history',
    ])

    const partial = parseBrowserAddressInput('@his', 'default')
    expect(partial).toMatchObject({
      kind: 'scope-picker',
      prefix: '@his',
    })
    expect(partial.kind === 'scope-picker' ? partial.exactScope : 'wrong').toBeUndefined()
    expect(partial.kind === 'scope-picker' ? partial.options.map((o) => o.scope) : []).toEqual([
      'history',
    ])

    const exact = parseBrowserAddressInput('  @TABS', 'default')
    expect(exact).toMatchObject({
      kind: 'scope-picker',
      prefix: '@TABS',
      exactScope: 'tabs',
    })
    expect(exact.kind === 'scope-picker' ? exact.options.map((o) => o.scope) : []).toEqual(['tabs'])

    expect(parseBrowserAddressInput('@tabs react hooks ', 'default')).toEqual({
      kind: 'scoped',
      scope: 'tabs',
      query: 'react hooks ',
      unavailableInPrivate: false,
    })

    expect(parseBrowserAddressInput('@Bookmarks  docs', 'default')).toEqual({
      kind: 'scoped',
      scope: 'bookmarks',
      query: ' docs',
      unavailableInPrivate: false,
    })

    expect(parseBrowserAddressInput('@history\tlocalhost', 'default')).toEqual({
      kind: 'scoped',
      scope: 'history',
      query: 'localhost',
      unavailableInPrivate: false,
    })
  })

  it('keeps non-scope @-mentions and regular queries unscoped', () => {
    for (const raw of [
      '',
      'github.com',
      '@dovo/protocol',
      '@octocat',
      '@angular router',
      'user@example.com',
    ]) {
      expect(parseBrowserAddressInput(raw, 'default')).toEqual({
        kind: 'unscoped',
        query: raw,
      })
    }
  })

  it('restricts private profiles to @tabs and marks @bookmarks/@history unavailable', () => {
    const picker = parseBrowserAddressInput('@', PRIVATE_A)
    expect(picker).toMatchObject({
      kind: 'scope-picker',
      blockedScope: undefined,
    })
    expect(picker.kind === 'scope-picker' ? picker.options.map((o) => o.scope) : []).toEqual([
      'tabs',
    ])

    const blockedPrefix = parseBrowserAddressInput('@hist', PRIVATE_A)
    expect(blockedPrefix).toMatchObject({
      kind: 'scope-picker',
      options: [],
      blockedScope: 'history',
    })

    expect(parseBrowserAddressInput('@bookmarks secret', PRIVATE_A)).toEqual({
      kind: 'scoped',
      scope: 'bookmarks',
      query: 'secret',
      unavailableInPrivate: true,
    })

    expect(parseBrowserAddressInput('@history secret', PRIVATE_A)).toEqual({
      kind: 'scoped',
      scope: 'history',
      query: 'secret',
      unavailableInPrivate: true,
    })

    expect(parseBrowserAddressInput('@tabs notes', PRIVATE_A)).toEqual({
      kind: 'scoped',
      scope: 'tabs',
      query: 'notes',
      unavailableInPrivate: false,
    })
  })
})

describe('boundedEditDistance', () => {
  it('computes insert, delete, substitute, and adjacent transposition distances', () => {
    expect(boundedEditDistance('github', 'github', 2)).toBe(0)
    expect(boundedEditDistance('githbu', 'github', 1)).toBe(1)
    expect(boundedEditDistance('gihub', 'github', 1)).toBe(1)
    expect(boundedEditDistance('gitthub', 'github', 1)).toBe(1)
    expect(boundedEditDistance('githib', 'github', 1)).toBe(1)
    expect(boundedEditDistance('githb.cm', 'github.com', 2)).toBe(2)
    expect(boundedEditDistance('abcdef', 'zzzzzz', 2)).toBe(3)
  })
})

describe('browserAddressSuggestions', () => {
  it('scopes suggestions cleanly to @tabs, @bookmarks, or @history even when pages overlap', () => {
    const shared = makeTab({
      id: 'shared',
      url: 'https://docs.example.test/api',
      title: 'API Docs',
    })
    const tabOnly = makeTab({ id: 'tab-only', url: 'https://tab.example.test/', title: 'Open Tab' })
    const bookmarkOnly = makeTab({
      id: 'bookmark-only',
      url: 'https://bookmark.example.test/',
      title: 'Saved Bookmark',
    })
    const historyOnly = makeTab({
      id: 'history-only',
      url: 'https://history.example.test/',
      title: 'Visited History',
    })

    const tabs = [shared, tabOnly]
    const bookmarks = [shared, bookmarkOnly]
    const visits = [shared, historyOnly]

    expect(
      browserAddressSuggestions('@tabs ', tabs, bookmarks, visits, 'default').map((s) => [
        s.tab.id,
        s.source,
      ]),
    ).toEqual([
      ['shared', 'Tab'],
      ['tab-only', 'Tab'],
    ])

    expect(
      browserAddressSuggestions('@bookmarks ', tabs, bookmarks, visits, 'default').map((s) => [
        s.tab.id,
        s.source,
      ]),
    ).toEqual([
      ['shared', 'Bookmark'],
      ['bookmark-only', 'Bookmark'],
    ])

    expect(
      browserAddressSuggestions('@history ', tabs, bookmarks, visits, 'default').map((s) => [
        s.tab.id,
        s.source,
      ]),
    ).toEqual([
      ['shared', 'History'],
      ['history-only', 'History'],
    ])

    // Exact scope keyword without trailing space also filters to that scope.
    expect(
      browserAddressSuggestions('@history', tabs, bookmarks, visits, 'default').map(
        (s) => s.tab.id,
      ),
    ).toEqual(['shared', 'history-only'])

    // Query inside scope matches only within that scope.
    expect(
      browserAddressSuggestions('@bookmarks history', tabs, bookmarks, visits, 'default'),
    ).toEqual([])
    expect(
      browserAddressSuggestions('@history history', tabs, bookmarks, visits, 'default').map(
        (s) => s.tab.id,
      ),
    ).toEqual(['history-only'])
  })

  it('enforces strict private and cross-profile isolation in both unscoped and scoped modes', () => {
    const normalTab = makeTab({
      id: 'normal-tab',
      url: 'https://normal.example.test/',
      title: 'Normal Docs',
      profileId: 'default',
    })
    const workTab = makeTab({
      id: 'work-tab',
      url: 'https://work.example.test/',
      title: 'Work Docs',
      profileId: 'work',
    })
    const privateTabA = makeTab({
      id: 'private-a',
      url: 'https://secret-a.example.test/',
      title: 'Private A Docs',
      profileId: PRIVATE_A,
    })
    const privateTabB = makeTab({
      id: 'private-b',
      url: 'https://secret-b.example.test/',
      title: 'Private B Docs',
      profileId: PRIVATE_B,
    })
    const normalBookmark = makeTab({
      id: 'normal-bm',
      url: 'https://saved.example.test/',
      title: 'Saved Docs',
      profileId: 'default',
    })
    const leakedPrivateBookmark = makeTab({
      id: 'leaked-bm',
      url: 'https://leaked.example.test/',
      title: 'Leaked Docs',
      profileId: PRIVATE_A,
    })
    const normalVisit = makeTab({
      id: 'normal-visit',
      url: 'https://visited.example.test/',
      title: 'Visited Docs',
      profileId: 'default',
    })
    const previewTab = makeTab({
      id: 'preview',
      url: 'https://preview.example.test/',
      title: 'Preview Docs',
      profileId: 'default',
      previewOf: 'normal-tab',
    })

    const tabs = [normalTab, workTab, privateTabA, privateTabB, previewTab]
    const bookmarks = [normalBookmark, leakedPrivateBookmark]
    const visits = [normalVisit]

    // Normal profile never sees private tabs, private bookmarks, or previews.
    const normalResults = browserAddressSuggestions('docs', tabs, bookmarks, visits, 'default').map(
      (s) => s.tab.id,
    )
    expect(normalResults).toEqual(['normal-tab', 'normal-bm', 'work-tab', 'normal-visit'])
    expect(normalResults).not.toContain('private-a')
    expect(normalResults).not.toContain('private-b')
    expect(normalResults).not.toContain('leaked-bm')
    expect(normalResults).not.toContain('preview')

    // Private profile A sees ONLY its own private tabs, never normal tabs, private B, bookmarks, or history.
    expect(
      browserAddressSuggestions('docs', tabs, bookmarks, visits, PRIVATE_A).map((s) => s.tab.id),
    ).toEqual(['private-a'])
    expect(
      browserAddressSuggestions('@tabs docs', tabs, bookmarks, visits, PRIVATE_A).map(
        (s) => s.tab.id,
      ),
    ).toEqual(['private-a'])
    expect(
      browserAddressSuggestions('@bookmarks docs', tabs, bookmarks, visits, PRIVATE_A),
    ).toEqual([])
    expect(browserAddressSuggestions('@history docs', tabs, bookmarks, visits, PRIVATE_A)).toEqual(
      [],
    )
    expect(browserAddressSuggestions('@bookmarks ', tabs, bookmarks, visits, PRIVATE_A)).toEqual([])
    expect(browserAddressSuggestions('@history ', tabs, bookmarks, visits, PRIVATE_A)).toEqual([])
  })

  it('ranks exact host and prefix matches ahead of weaker title/path matches and considers all candidates before capping', () => {
    const fillerTabs = Array.from({ length: 10 }, (_, idx) =>
      makeTab({
        id: `filler-${idx}`,
        url: `https://blog.example.test/post-${idx}/mentioning-github`,
        title: `Article ${idx} about github`,
        visitedAt: 100 + idx,
      }),
    )
    const exactHistory = makeTab({
      id: 'github-root',
      url: 'https://github.com/',
      title: 'GitHub',
      visitedAt: 50,
    })
    const deepGithub = makeTab({
      id: 'github-deep',
      url: 'https://github.com/org/repo/pull/999',
      title: 'PR #999 · org/repo',
      visitedAt: 90,
    })
    const subGithub = makeTab({
      id: 'github-sub',
      url: 'https://docs.github.com/en/actions',
      title: 'GitHub Actions Docs',
      visitedAt: 95,
    })

    const results = browserAddressSuggestions(
      'github.com',
      fillerTabs,
      [deepGithub, subGithub],
      [exactHistory],
      'default',
    )
    expect(results).toHaveLength(3)
    expect(results.map((r) => r.tab.id)).toEqual(['github-root', 'github-deep', 'github-sub'])

    // Typing "github" ranks exact host/prefix candidates above 10 open tabs mentioning github in path/title.
    const prefixResults = browserAddressSuggestions(
      'github',
      fillerTabs,
      [deepGithub, subGithub],
      [exactHistory],
      'default',
    )
    expect(prefixResults).toHaveLength(8)
    expect(prefixResults[0]!.tab.id).toBe('github-root')
    expect(prefixResults.slice(0, 3).map((r) => r.tab.id)).toContain('github-deep')
    expect(prefixResults.slice(0, 3).map((r) => r.tab.id)).toContain('github-sub')
  })

  it('prefers current profile and recency when match quality ties', () => {
    const olderOther = makeTab({
      id: 'work-api',
      url: 'https://api.example.test/v1',
      title: 'API Reference',
      profileId: 'work',
      visitedAt: 1000,
    })
    const newerDefault = makeTab({
      id: 'default-api',
      url: 'https://api.example.test/v1',
      title: 'API Reference',
      profileId: 'default',
      visitedAt: 2000,
    })
    expect(
      browserAddressSuggestions(
        'api.example.test',
        [olderOther, newerDefault],
        [],
        [],
        'default',
      ).map((s) => s.tab.id),
    ).toEqual(['default-api', 'work-api'])
    expect(
      browserAddressSuggestions('api.example.test', [olderOther, newerDefault], [], [], 'work').map(
        (s) => s.tab.id,
      ),
    ).toEqual(['work-api', 'default-api'])

    // Within the same profile, more recent visits rank higher on equal matches.
    const olderSame = makeTab({
      id: 'older-same',
      url: 'https://api.example.test/v1/old',
      title: 'API Reference',
      profileId: 'default',
      visitedAt: 1000,
    })
    const newerSame = makeTab({
      id: 'newer-same',
      url: 'https://api.example.test/v1/new',
      title: 'API Reference',
      profileId: 'default',
      visitedAt: 3000,
    })
    expect(
      browserAddressSuggestions(
        'api.example.test/v1',
        [olderSame, newerSame],
        [],
        [],
        'default',
      ).map((s) => s.tab.id),
    ).toEqual(['newer-same', 'older-same'])
  })

  it('matches typos across hosts, host:port, paths, titles, and local files without noisy false positives', () => {
    const github = makeTab({
      id: 'github',
      url: 'https://github.com/dovo/studio/issues',
      title: 'Issues · dovo/studio',
    })
    const localhost = makeTab({
      id: 'localhost',
      url: 'http://localhost:3000/dashboard',
      title: 'Local Dashboard',
    })
    const reactDocs = makeTab({
      id: 'react',
      url: 'https://react.dev/reference/react/hooks',
      title: 'React Hooks Documentation',
    })
    const postPage = makeTab({
      id: 'post',
      url: 'https://blog.example.test/post',
      title: 'Post Archive',
    })
    const localPdf = makeTab({
      id: 'pdf',
      url: 'file:///Users/demo/quarterly-report.pdf',
      title: 'Quarterly Report',
    })
    const all = [github, localhost, reactDocs, postPage, localPdf]

    // Omission, transposition, substitution, insertion
    expect(browserAddressSuggestions('gihub', [], all, [], 'default')[0]?.tab.id).toBe('github')
    expect(browserAddressSuggestions('githbu', [], all, [], 'default')[0]?.tab.id).toBe('github')
    expect(browserAddressSuggestions('githib', [], all, [], 'default')[0]?.tab.id).toBe('github')
    expect(browserAddressSuggestions('gitthub', [], all, [], 'default')[0]?.tab.id).toBe('github')

    // Host:port and prefix typos
    expect(browserAddressSuggestions('loclahost:3000', [], all, [], 'default')[0]?.tab.id).toBe(
      'localhost',
    )
    expect(browserAddressSuggestions('loclah', [], all, [], 'default')[0]?.tab.id).toBe('localhost')

    // Multi-edit on long host & domain/path typo & scheme prefix
    expect(browserAddressSuggestions('githb.cm', [], all, [], 'default')[0]?.tab.id).toBe('github')
    expect(browserAddressSuggestions('gihub.com/dovo', [], all, [], 'default')[0]?.tab.id).toBe(
      'github',
    )
    expect(browserAddressSuggestions('https://gihub.com', [], all, [], 'default')[0]?.tab.id).toBe(
      'github',
    )

    // Title prefix typo & multi-term typo query
    expect(browserAddressSuggestions('reaxt documnt', [], all, [], 'default')[0]?.tab.id).toBe(
      'react',
    )

    // Local file typo
    expect(browserAddressSuggestions('reprot.pdf', [], all, [], 'default')[0]?.tab.id).toBe('pdf')

    // Works inside @history / @bookmarks / @tabs scopes too
    expect(browserAddressSuggestions('@history gihub', [], [], all, 'default')[0]?.tab.id).toBe(
      'github',
    )

    // False positive guards: short 4-char substitution with different first char ("host" vs "post")
    // and unrelated strings must not match.
    expect(browserAddressSuggestions('host', [], [postPage], [], 'default')).toEqual([])
    expect(browserAddressSuggestions('no-such-suggestion-xyz', all, all, all, 'default')).toEqual(
      [],
    )
  })

  it('preserves empty-query ordering/dedup and matches HTTP LAN/VPN addresses', () => {
    const tab = makeTab({ id: 'one', url: 'https://example.test', title: 'Example' })
    const privateTab = makeTab({
      id: 'secret',
      url: 'https://secret.test',
      title: 'Secret',
      profileId: PRIVATE_A,
    })
    const other = makeTab({
      id: 'other-profile',
      url: 'https://example.test',
      title: 'Example',
      profileId: 'work',
    })
    const saved = makeTab({ id: 'saved', url: 'https://saved.test', title: 'Saved' })
    expect(
      browserAddressSuggestions('', [tab, privateTab, other], [tab, saved], [saved], 'default').map(
        (s) => [s.tab.id, s.source],
      ),
    ).toEqual([
      ['one', 'Tab'],
      ['other-profile', 'Tab'],
      ['saved', 'Bookmark'],
    ])
    expect(
      browserAddressSuggestions('', [tab, privateTab], [saved], [saved], PRIVATE_A).map(
        (s) => s.tab.id,
      ),
    ).toEqual(['secret'])

    const lan = makeTab({
      id: 'lan',
      url: 'http://100.64.0.1:8080/status',
      title: 'Tailscale Status',
    })
    const vpn = makeTab({
      id: 'vpn',
      url: 'http://dev.netbird.local:3000/metrics',
      title: 'NetBird Metrics',
    })
    expect(browserAddressSuggestions('100.64', [lan, vpn], [], [], 'default')[0]?.tab.id).toBe(
      'lan',
    )
    expect(browserAddressSuggestions('netbrdi', [lan, vpn], [], [], 'default')[0]?.tab.id).toBe(
      'vpn',
    )
  })
})

describe('browserAddressInlineCompletion', () => {
  const visits = [
    makeTab({
      id: 'gh-repo',
      url: 'https://github.com/dovo/studio',
      title: 'Dovo Studio',
      visitedAt: 500,
    }),
    makeTab({
      id: 'gh-query',
      url: 'https://github.com/search?q=dovo',
      title: 'GitHub Search',
      visitedAt: 900,
    }),
    makeTab({
      id: 'gh-hash',
      url: 'https://github.com/dovo/studio#readme',
      title: 'Studio Readme',
      visitedAt: 950,
    }),
    makeTab({
      id: 'lan-http',
      url: 'http://100.64.0.10:8080/dashboard',
      title: 'LAN Dashboard',
      visitedAt: 400,
    }),
    makeTab({
      id: 'private-visit',
      url: 'https://secret.example.test/',
      title: 'Secret',
      profileId: PRIVATE_A,
      visitedAt: 1000,
    }),
  ]

  it('completes visited hosts first, preserves typed casing, and completes clean paths only after slash', () => {
    expect(browserAddressInlineCompletion('GIT', visits, 'default')).toEqual({
      typed: 'GIT',
      completion: 'GIThub.com',
      suffix: 'hub.com',
      url: 'https://github.com/',
    })

    // Path completion activates only once the user types "/", and skips URLs with query or hash.
    expect(browserAddressInlineCompletion('github.com/d', visits, 'default')).toEqual({
      typed: 'github.com/d',
      completion: 'github.com/dovo/studio',
      suffix: 'ovo/studio',
      url: 'https://github.com/dovo/studio',
    })
    expect(browserAddressInlineCompletion('github.com/s', visits, 'default')).toBeUndefined()

    // Explicit HTTP LAN addresses keep HTTP scheme.
    expect(browserAddressInlineCompletion('http://100.64', visits, 'default')).toEqual({
      typed: 'http://100.64',
      completion: 'http://100.64.0.10:8080',
      suffix: '.0.10:8080',
      url: 'http://100.64.0.10:8080/',
    })
  })

  it('suppresses completion for private profiles, scoped input, bangs, whitespace, or preventInline', () => {
    expect(browserAddressInlineCompletion('git', visits, 'default', true)).toBeUndefined()
    expect(browserAddressInlineCompletion('git', visits, PRIVATE_A)).toBeUndefined()
    expect(browserAddressInlineCompletion('secret', visits, 'default')).toBeUndefined()
    expect(browserAddressInlineCompletion('@tabs', visits, 'default')).toBeUndefined()
    expect(browserAddressInlineCompletion('!g', visits, 'default')).toBeUndefined()
    expect(browserAddressInlineCompletion('git ', visits, 'default')).toBeUndefined()
    expect(browserAddressInlineCompletion('react', [], 'default')).toBeUndefined()
  })

  it('detects leading and trailing bang picker prefixes without double-matching active bangs', () => {
    expect(parseBrowserBangPickerInput('!')).toEqual({ mode: 'leading', prefix: '' })
    expect(parseBrowserBangPickerInput('  !GH')).toEqual({ mode: 'leading', prefix: 'gh' })
    expect(parseBrowserBangPickerInput('react hooks !md')).toEqual({
      mode: 'trailing',
      prefix: 'md',
      beforeQuery: 'react hooks',
    })
    expect(parseBrowserBangPickerInput('!gh react')).toBeUndefined()
    expect(parseBrowserBangPickerInput('!gh react !md')).toBeUndefined()
    expect(parseBrowserBangPickerInput('react hooks')).toBeUndefined()
  })

  it('suppresses inline completion on paste, delete, cut, and multi-char bulk inserts', () => {
    expect(shouldPreventInlineCompletion('git', 'gi')).toBe(true)
    expect(shouldPreventInlineCompletion('gi', 'g', { deleted: true })).toBe(true)
    expect(shouldPreventInlineCompletion('', 'git', { pasted: true })).toBe(true)
    expect(shouldPreventInlineCompletion('g', 'git')).toBe(true)
    expect(shouldPreventInlineCompletion('g', 'gi')).toBe(false)
    expect(shouldPreventInlineCompletion('gi', 'git')).toBe(false)
  })
})
