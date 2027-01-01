import { describe, expect, it } from 'vite-plus/test'
import type { BotItem, MemoryEntry, Task } from '@dovo/protocol'
import {
  buildCallTranscriptMemoryKey,
  classifyUnifiedDiffLine,
  filterBotItems,
  filterWakeupRecentRuns,
  formatBotMemoryMarkdown,
  formatBotStatusBriefMarkdown,
  formatCallDuration,
  groupMemoryEntriesByPrefix,
  mergeDomainListWithLimit,
  parseBulkDomainRules,
  readBotHomeTab,
  readBotMemoryDraft,
  summarizeBotEffectivePermissions,
  wildcardParentDomain,
  writeBotHomeTab,
  writeBotMemoryDraft,
} from './bot-refinements'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
    removeItem: (k: string) => {
      map.delete(k)
    },
  }
}

describe('bot-refinements', () => {
  it('persists active Bot Home tab per bot', () => {
    const store = memoryStorage()
    expect(readBotHomeTab(store, 'bot-1')).toBe('items')
    writeBotHomeTab(store, 'bot-1', 'trust')
    expect(readBotHomeTab(store, 'bot-1')).toBe('trust')
    expect(readBotHomeTab(store, 'bot-2')).toBe('items')
  })

  it('filters bot items by status and query and formats a brief', () => {
    const items = [
      {
        id: 'i1',
        botId: 'b1',
        number: 1,
        title: 'Ship release notes',
        doneMeans: 'Merged PR',
        status: 'in-progress',
        revision: '1',
        assignee: { kind: 'bot', botId: 'b1' },
        links: [],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'i2',
        botId: 'b1',
        number: 2,
        title: 'Audit billing',
        doneMeans: '',
        status: 'done',
        revision: '2',
        assignee: { kind: 'owner' },
        links: [],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ] as unknown as BotItem[]

    expect(filterBotItems(items, 'release', 'all').map((i) => i.id)).toEqual(['i1'])
    expect(filterBotItems(items, '', 'closed').map((i) => i.id)).toEqual(['i2'])
    const md = formatBotStatusBriefMarkdown({
      task: { title: 'Ops Bot', bot: { state: 'active', role: 'Release captain' } } as Task,
      items,
      attentionCount: 1,
      runtimeName: 'Mac Studio',
    })
    expect(md).toContain('## Bot status brief: Ops Bot')
    expect(md).toContain('**#1** [in-progress] Ship release notes')
    expect(md).toContain('Open items**: 1 (1 closed)')
  })

  it('filters wakeup runs by outcome category', () => {
    const runs = [
      { at: '1', outcome: 'fired' as const },
      { at: '2', outcome: 'skipped-no-change' as const },
      { at: '3', outcome: 'deferred-quiet-hours' as const },
      { at: '4', outcome: 'deferred-busy' as const },
      { at: '5', outcome: 'failed' as const },
    ]
    expect(filterWakeupRecentRuns(runs, 'deferred')).toHaveLength(2)
    expect(filterWakeupRecentRuns(runs, 'skipped')).toHaveLength(1)
    expect(filterWakeupRecentRuns(runs, 'failed')).toHaveLength(1)
  })

  it('persists bot memory drafts and groups memory entries by slash prefix', () => {
    const store = memoryStorage()
    writeBotMemoryDraft(store, 'scope-1', { key: 'ops/deploy', content: 'Run smoke tests' })
    expect(readBotMemoryDraft(store, 'scope-1')).toEqual({
      key: 'ops/deploy',
      content: 'Run smoke tests',
    })
    writeBotMemoryDraft(store, 'scope-1', null)
    expect(readBotMemoryDraft(store, 'scope-1')).toBeNull()

    const entries = [
      {
        key: 'user/prefs',
        content: 'Brief answers',
        updatedAt: '2026-01-01T00:00:00Z',
        revision: '1',
      },
      { key: 'notes', content: 'Top level', updatedAt: '2026-01-01T00:00:00Z', revision: '2' },
      {
        key: 'ops/runbook',
        content: 'Check logs',
        updatedAt: '2026-01-01T00:00:00Z',
        revision: '3',
      },
    ] as MemoryEntry[]
    const groups = groupMemoryEntriesByPrefix(entries)
    expect(groups.map((g) => g.prefix)).toEqual(['ops', 'user', 'General'])
    expect(formatBotMemoryMarkdown('Ops', entries)).toContain('## ops/runbook')
  })

  it('classifies unified diff lines and formats call timing', () => {
    expect(classifyUnifiedDiffLine('@@ -1,2 +1,3 @@')).toBe('hunk')
    expect(classifyUnifiedDiffLine('+++ b/skill.md')).toBe('meta')
    expect(classifyUnifiedDiffLine('+added line')).toBe('add')
    expect(classifyUnifiedDiffLine('-removed line')).toBe('remove')
    expect(classifyUnifiedDiffLine(' unchanged')).toBe('context')

    expect(formatCallDuration(65)).toBe('01:05')
    expect(formatCallDuration(3661)).toBe('1:01:01')
    expect(buildCallTranscriptMemoryKey(new Date('2026-04-05T09:07:00Z'))).toBe(
      'calls/transcript-20260405-0907',
    )
  })

  it('parses bulk domains, computes wildcard parents, and summarizes permissions', () => {
    const parsed = parseBulkDomainRules('https://api.github.com/v1, npmjs.org\nnot a valid host!!')
    expect(parsed.valid).toEqual(['api.github.com', 'npmjs.org'])
    expect(parsed.invalid.length).toBeGreaterThan(0)
    expect(mergeDomainListWithLimit(['a.com'], ['a.com', 'b.com'], 2)).toEqual(['a.com', 'b.com'])
    expect(wildcardParentDomain('api.github.com')).toBe('*.github.com')
    expect(wildcardParentDomain('github.com')).toBeNull()
    expect(wildcardParentDomain('192.168.1.10')).toBeNull()

    const summary = summarizeBotEffectivePermissions(
      {
        repositoryId: 'repo-1',
        bot: {
          wakeups: [{ enabled: true }, { enabled: false }],
          resources: {
            mcpServers: [{ enabled: true }, { enabled: false }],
            skills: [{ enabled: true }],
          },
          desktop: true,
        },
      } as unknown as Task,
      { botDesktopSupported: true, egressProxySupported: true },
      'dovo-studio',
    )
    expect(summary).toEqual({
      fileScope: 'Project: dovo-studio',
      activeWakeups: 1,
      totalWakeups: 2,
      enabledMcpServers: 1,
      enabledSkills: 1,
      desktopMode: 'Isolated Bot computer',
      networkBoundary: 'Egress rules configurable',
    })
  })
})
