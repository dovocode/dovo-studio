import { describe, expect, it } from 'vite-plus/test'
import { decodeResult } from '../shared/schema.js'
import {
  addBrowserOverviewSection,
  applyBrowserOverviewPreset,
  browserOverviewItemKind,
  browserOverviewSectionsSchema,
  defaultBrowserOverviewSections,
  groupBrowserOverviewItems,
  moveBrowserOverviewSection,
  normalizeBrowserOverviewSections,
  removeBrowserOverviewSection,
  sameBrowserOverviewSections,
  statusBrowserOverviewSections,
  updateBrowserOverviewSection,
  type BrowserOverviewItemMeta,
} from './browser-overview-sections.js'

type TabFixture = { id: string } & BrowserOverviewItemMeta

describe('browser-overview-sections', () => {
  it('validates default and status presets against the schema', () => {
    expect(
      decodeResult(browserOverviewSectionsSchema, defaultBrowserOverviewSections).success,
    ).toBe(true)
    expect(decodeResult(browserOverviewSectionsSchema, statusBrowserOverviewSections).success).toBe(
      true,
    )
  })

  it('classifies local, remote, thread-linked, and private tabs consistently', () => {
    expect(browserOverviewItemKind({ kind: 'web', profileId: 'default' })).toBe('local')
    expect(browserOverviewItemKind({ kind: 'local', profileId: 'device' })).toBe('local')
    expect(browserOverviewItemKind({ kind: 'remote', profileId: 'default' })).toBe('remote')
    expect(
      browserOverviewItemKind({
        kind: 'web',
        profileId: 'default',
        thread: { id: 't1', runtimeId: 'r1' },
      }),
    ).toBe('thread')
    expect(
      browserOverviewItemKind({
        kind: 'remote',
        profileId: 'private-00000000-0000-4000-8000-000000000001',
        thread: { id: 't1', runtimeId: 'r1' },
      }),
    ).toBe('private')
  })

  it('groups tabs by type by default and keeps pinned tabs on top', () => {
    const items: TabFixture[] = [
      { id: 'local-1', kind: 'local', status: 'active', pinned: false },
      { id: 'pin-remote', kind: 'remote', status: 'active', pinned: true },
      { id: 'remote-1', kind: 'remote', status: 'active', pinned: false },
      { id: 'thread-1', kind: 'thread', status: 'active', pinned: false },
      { id: 'private-1', kind: 'private', status: 'active', pinned: false },
      { id: 'snoozed-1', kind: 'local', status: 'snoozed', pinned: false },
      { id: 'settled-1', kind: 'remote', status: 'settled', pinned: false },
    ]
    const groups = groupBrowserOverviewItems(items, defaultBrowserOverviewSections, (item) => item)
    expect(groups.map((group) => [group.id, group.items.map((item) => item.id)])).toEqual([
      ['pinned', ['pin-remote']],
      ['local', ['local-1']],
      ['remote', ['remote-1']],
      ['thread', ['thread-1']],
      ['private', ['private-1']],
      ['snoozed', ['snoozed-1']],
      ['settled', ['settled-1']],
    ])
  })

  it('keeps pinned tabs inside their matching section sorted first when pinAllOnTop is off', () => {
    const items: TabFixture[] = [
      { id: 'remote-regular', kind: 'remote', status: 'active', pinned: false },
      { id: 'remote-pinned', kind: 'remote', status: 'active', pinned: true },
      { id: 'local-regular', kind: 'local', status: 'active', pinned: false },
    ]
    const groups = groupBrowserOverviewItems(
      items,
      { ...defaultBrowserOverviewSections, pinAllOnTop: false },
      (item) => item,
    )
    expect(groups.map((group) => [group.id, group.items.map((item) => item.id)])).toEqual([
      ['local', ['local-regular']],
      ['remote', ['remote-pinned', 'remote-regular']],
    ])
  })

  it('routes unmatched tabs into Other when a matching section is disabled', () => {
    const disabledRemote = updateBrowserOverviewSection(defaultBrowserOverviewSections, 'remote', {
      enabled: false,
    })
    const items: TabFixture[] = [
      { id: 'local-1', kind: 'local', status: 'active', pinned: false },
      { id: 'remote-1', kind: 'remote', status: 'active', pinned: false },
      { id: 'settled-1', kind: 'local', status: 'settled', pinned: false },
    ]
    const groups = groupBrowserOverviewItems(items, disabledRemote, (item) => item)
    expect(groups.map((group) => [group.id, group.items.map((item) => item.id)])).toEqual([
      ['local', ['local-1']],
      ['other', ['remote-1']],
      ['settled', ['settled-1']],
    ])
  })

  it('supports adding, updating, reordering, removing, and switching presets while preserving pinAllOnTop', () => {
    let config = applyBrowserOverviewPreset(
      { ...defaultBrowserOverviewSections, pinAllOnTop: false },
      'by-status',
    )
    expect(config.pinAllOnTop).toBe(false)
    expect(config.sections.map((section) => section.id)).toEqual(['active', 'snoozed', 'settled'])

    config = addBrowserOverviewSection(config, {
      name: 'Work Remote',
      kinds: ['remote', 'thread'],
      status: 'active',
    })
    expect(config.sections[1]?.name).toBe('Work Remote')
    const customId = config.sections[1]!.id

    config = moveBrowserOverviewSection(config, customId, -1)
    expect(config.sections[0]?.id).toBe(customId)

    config = updateBrowserOverviewSection(config, customId, {
      name: 'Remote Focus',
      status: 'all',
    })
    expect(config.sections[0]?.name).toBe('Remote Focus')
    expect(config.sections[0]?.status).toBe('all')

    config = removeBrowserOverviewSection(config, customId)
    expect(
      sameBrowserOverviewSections(config, { ...statusBrowserOverviewSections, pinAllOnTop: false }),
    ).toBe(true)

    expect(normalizeBrowserOverviewSections(undefined)).toEqual(defaultBrowserOverviewSections)
  })

  it('filters browser tabs by domain wildcard, profile, group, and boolean metadata', () => {
    let config = addBrowserOverviewSection(defaultBrowserOverviewSections, {
      name: 'Localhost Dev',
      kinds: ['local', 'remote', 'thread'],
      status: 'active',
      filter: {
        mode: 'all',
        rules: [
          { field: 'domain', operator: 'is', value: 'localhost' },
          { field: 'has-thread', operator: 'is-true' },
        ],
      },
    })
    const customId = config.sections.find((s) => s.name === 'Localhost Dev')!.id
    while (config.sections[0]?.id !== customId) {
      config = moveBrowserOverviewSection(config, customId, -1)
    }

    const items: TabFixture[] = [
      {
        id: 'app-preview',
        kind: 'thread',
        status: 'active',
        pinned: false,
        url: 'http://localhost:3000/dashboard',
        hasThread: true,
      },
      {
        id: 'standalone-localhost',
        kind: 'local',
        status: 'active',
        pinned: false,
        url: 'http://localhost:5173',
        hasThread: false,
      },
      {
        id: 'docs',
        kind: 'thread',
        status: 'active',
        pinned: false,
        url: 'https://react.dev/learn',
        hasThread: true,
      },
    ]
    const groups = groupBrowserOverviewItems(items, config, (item) => item)
    expect(groups.map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([
      [customId, ['app-preview']],
      ['local', ['standalone-localhost']],
      ['thread', ['docs']],
    ])
  })
})
