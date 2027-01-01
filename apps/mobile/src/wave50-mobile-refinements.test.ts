import { describe, expect, it } from 'vite-plus/test'
import type { RuntimeOverview } from '@dovo/protocol'
import {
  parsePersistedQuickAiState,
  serializePersistedQuickAiState,
  type QuickAiChat,
} from './shell/quick-ai-session'
import { filterQuickOpenItems, type QuickOpenItem } from './shell/quick-open-items'
import {
  MOBILE_TERMINAL_MAX_FONT_SIZE,
  MOBILE_TERMINAL_MIN_FONT_SIZE,
  parseTerminalGroups,
  serializeTerminalGroups,
  stepMobileTerminalFontSize,
  terminalGroupsStorageKey,
} from './terminal/terminal-group-storage'
import {
  adjacentActiveBrowserTab,
  recentBrowserTargetThreads,
  type BrowserTab,
} from './browser/browser-state'
import { composerActionHapticKind } from './tasks/composer/composer-haptics'

describe('Wave 50 mobile refinements (#47-#50)', () => {
  it('persists mobile Quick AI chats without credentials and tolerates corrupt storage (#47)', () => {
    const chat: QuickAiChat = {
      id: 'chat-1',
      runtimeId: 'rt-1',
      runtimeName: 'Mac Studio',
      turns: [{ question: 'Status?', answer: 'All green', modelName: 'Claude' }],
      question: 'Follow-up',
      context: '',
      model: 'claude',
    }
    const serialized = serializePersistedQuickAiState({
      activeChat: chat,
      recentChats: [chat],
    })
    expect(serialized).not.toContain('token')
    const restored = parsePersistedQuickAiState(serialized)
    expect(restored.activeChat?.id).toBe('chat-1')
    expect(restored.recentChats).toHaveLength(1)
    expect(parsePersistedQuickAiState('{bad json')).toEqual({ activeChat: null, recentChats: [] })
  })

  it('supports one-tap Recent filter chip in mobile Quick Open (#47)', () => {
    const items: QuickOpenItem[] = [
      { id: 'nav:settings', kind: 'navigation', title: 'Settings' },
      { id: 'thread:1', kind: 'thread', title: 'Fix sync', statusBucket: 'working' },
      { id: 'thread:2', kind: 'thread', title: 'Docs update' },
    ]
    expect(filterQuickOpenItems(items, '', 'recent').map((i) => i.id)).toEqual([
      'thread:1',
      'thread:2',
    ])
  })

  it('persists mobile terminal split groups without auth tokens and clamps font stepping (#48)', () => {
    const key = terminalGroupsStorageKey('rt-1', 'task-42')
    expect(key).toContain('rt-1')
    expect(key).toContain('task-42')

    const serialized = serializeTerminalGroups([
      { id: 'g1', layout: 'columns', sessions: ['t1', 't2'] },
    ])
    expect(parseTerminalGroups(serialized)).toEqual([
      { id: 'g1', layout: 'columns', sessions: ['t1', 't2'] },
    ])
    expect(parseTerminalGroups('not-json')).toEqual([])

    expect(stepMobileTerminalFontSize(MOBILE_TERMINAL_MIN_FONT_SIZE, -1)).toBe(
      MOBILE_TERMINAL_MIN_FONT_SIZE,
    )
    expect(stepMobileTerminalFontSize(MOBILE_TERMINAL_MAX_FONT_SIZE, 1)).toBe(
      MOBILE_TERMINAL_MAX_FONT_SIZE,
    )
    expect(stepMobileTerminalFontSize(14, 1)).toBe(15)
  })

  it('finds adjacent active browser tabs and recent connected target threads (#49)', () => {
    const now = Date.parse('2026-06-01T12:00:00Z')
    const tabs: BrowserTab[] = [
      {
        id: 't1',
        kind: 'local',
        profileId: 'device',
        url: 'http://127.0.0.1:3000',
        title: 'One',
        visitedAt: now,
      },
      {
        id: 't2',
        kind: 'local',
        profileId: 'device',
        url: 'https://example.com',
        title: 'Snoozed',
        visitedAt: now,
        snoozedUntil: now + 3600_000,
      },
      {
        id: 't3',
        kind: 'local',
        profileId: 'device',
        url: 'https://example.org',
        title: 'Two',
        visitedAt: now,
      },
      {
        id: 't4',
        kind: 'local',
        profileId: 'device',
        url: 'https://example.net',
        title: 'Preview',
        visitedAt: now,
        previewOf: 't3',
      },
    ]
    expect(adjacentActiveBrowserTab(tabs, 't1', 'next', now)?.id).toBe('t3')
    expect(adjacentActiveBrowserTab(tabs, 't3', 'prev', now)?.id).toBe('t1')
    expect(adjacentActiveBrowserTab(tabs, 't1', 'prev', now)).toBeUndefined()

    const overviews = [
      {
        profile: { id: 'r1', name: 'Studio Mac' },
        connected: true,
        snapshot: {
          workspace: {
            tasks: [
              { id: 'old', title: 'Old thread', updatedAt: '2026-06-01T09:00:00Z' },
              { id: 'arch', title: 'Archived', archived: true, updatedAt: '2026-06-01T12:00:00Z' },
              { id: 'new', title: 'Recent thread', updatedAt: '2026-06-01T11:30:00Z' },
            ],
          },
        },
      },
      {
        profile: { id: 'r2', name: 'Offline Box' },
        connected: false,
        snapshot: {
          workspace: {
            tasks: [{ id: 'off', title: 'Offline thread', updatedAt: '2026-06-01T12:00:00Z' }],
          },
        },
      },
    ] as unknown as RuntimeOverview[]

    expect(recentBrowserTargetThreads(overviews, 2).map((t) => t.taskId)).toEqual(['new', 'old'])
  })

  it('maps composer Send, Queue, and Stop to distinct tactile feedback kinds (#50)', () => {
    expect(composerActionHapticKind('send')).toBe('light')
    expect(composerActionHapticKind('queue')).toBe('selection')
    expect(composerActionHapticKind('stop')).toBe('medium')
  })
})
