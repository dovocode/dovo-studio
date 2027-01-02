import { describe, expect, it } from 'vite-plus/test'
import { decodeResult } from '../shared/schema.js'
import {
  addUnifiedWorkspaceSection,
  applyUnifiedWorkspacePreset,
  cloneUnifiedWorkspaceSections,
  defaultUnifiedWorkspaceSections,
  groupUnifiedWorkspaceItems,
  moveUnifiedWorkspaceSection,
  normalizeUnifiedWorkspaceSections,
  removeUnifiedWorkspaceSection,
  sameUnifiedWorkspaceSections,
  statusUnifiedWorkspaceSections,
  unifiedSectionItemKindLabels,
  unifiedWorkspaceSectionsSchema,
  updateUnifiedWorkspaceSection,
  type UnifiedSectionItemKind,
  type UnifiedWorkspaceItemStatus,
} from './unified-sections.js'

const entry = (
  id: string,
  kind: UnifiedSectionItemKind,
  status: UnifiedWorkspaceItemStatus = 'active',
  pinned = false,
) => ({ id, kind, status, pinned })

describe('unified workspace sections schema and helpers', () => {
  it('renames only the saved Captains default and still recognizes the preset', () => {
    const saved = cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections)
    const section = saved.sections.find((entry) => entry.id === 'captains')!
    section.name = 'Captains'
    const normalized = normalizeUnifiedWorkspaceSections(saved)
    expect(unifiedSectionItemKindLabels.captain).toBe('Directors')
    expect(normalized.sections).toContainEqual({
      ...section,
      id: 'captains',
      name: 'Directors',
      kinds: ['captain'],
    })
    expect(sameUnifiedWorkspaceSections(normalized, defaultUnifiedWorkspaceSections)).toBe(true)
    expect(normalizeUnifiedWorkspaceSections(normalized)).toEqual(normalized)

    section.name = 'Release leads'
    saved.sections.push({ ...section, id: 'custom-captains', name: 'Captains' })
    expect(normalizeUnifiedWorkspaceSections(saved)).toEqual(saved)
  })

  it('validates default and status presets and rejects invalid configs', () => {
    expect(
      decodeResult(unifiedWorkspaceSectionsSchema, defaultUnifiedWorkspaceSections).success,
    ).toBe(true)
    expect(
      decodeResult(unifiedWorkspaceSectionsSchema, statusUnifiedWorkspaceSections).success,
    ).toBe(true)
    for (const invalid of [
      { pinAllOnTop: true, sections: [] },
      {
        pinAllOnTop: true,
        sections: [{ id: 'a', name: 'Empty kinds', kinds: [], status: 'all', enabled: true }],
      },
      {
        pinAllOnTop: true,
        sections: [
          { id: 'dup', name: 'One', kinds: ['thread'], status: 'all', enabled: true },
          { id: 'dup', name: 'Two', kinds: ['browser'], status: 'all', enabled: true },
        ],
      },
    ]) {
      expect(decodeResult(unifiedWorkspaceSectionsSchema, invalid).success).toBe(false)
    }
  })

  it('adds, edits, reorders, toggles, removes, and switches presets cleanly', () => {
    let config = cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections)
    expect(sameUnifiedWorkspaceSections(config, defaultUnifiedWorkspaceSections)).toBe(true)

    config = addUnifiedWorkspaceSection(config, {
      name: 'Dev tools',
      kinds: ['browser', 'terminal'],
      status: 'all',
    })
    const added = config.sections.at(-1)!
    expect(added.id).toBe('custom-dev-tools')
    expect(added.kinds).toEqual(['browser', 'terminal'])
    expect(sameUnifiedWorkspaceSections(config, defaultUnifiedWorkspaceSections)).toBe(false)

    config = moveUnifiedWorkspaceSection(config, added.id, -1)
    expect(config.sections.at(-2)?.id).toBe('custom-dev-tools')

    config = updateUnifiedWorkspaceSection(config, added.id, {
      name: 'Tools & Shell',
      enabled: false,
      status: 'working',
    })
    expect(config.sections.find((section) => section.id === added.id)).toMatchObject({
      name: 'Tools & Shell',
      enabled: false,
      status: 'working',
    })

    config = removeUnifiedWorkspaceSection(config, added.id)
    expect(config.sections.some((section) => section.id === added.id)).toBe(false)

    const statusConfig = applyUnifiedWorkspacePreset({ ...config, pinAllOnTop: false }, 'by-status')
    expect(statusConfig.pinAllOnTop).toBe(false)
    expect(statusConfig.sections.map((section) => section.id)).toEqual([
      'needs-input',
      'active',
      'working',
    ])
  })

  it('never removes the last remaining section and normalizes fallback defaults', () => {
    const single = {
      pinAllOnTop: false,
      sections: [
        {
          id: 'only',
          name: 'Only',
          kinds: ['thread'] as const,
          status: 'all' as const,
          enabled: true,
        },
      ],
    }
    expect(
      removeUnifiedWorkspaceSection(
        {
          pinAllOnTop: false,
          sections: single.sections.map((s) => ({ ...s, kinds: [...s.kinds] })),
        },
        'only',
      ).sections,
    ).toHaveLength(1)
    expect(normalizeUnifiedWorkspaceSections({ pinAllOnTop: true, sections: [] })).toEqual(
      defaultUnifiedWorkspaceSections,
    )
  })
})

describe('groupUnifiedWorkspaceItems', () => {
  const sample = [
    entry('pin-page', 'browser', 'active', true),
    entry('pin-captain', 'captain', 'working', true),
    entry('pin-settled-thread', 'thread', 'settled', true),
    entry('blocked-captain', 'captain', 'needs-input'),
    entry('running-captain', 'captain', 'working'),
    entry('idle-captain', 'captain', 'active'),
    entry('running-thread', 'thread', 'working'),
    entry('open-thread', 'thread', 'active'),
    entry('docs-page', 'browser', 'active'),
    entry('shell', 'terminal', 'working'),
    entry('snoozed-thread', 'thread', 'snoozed'),
    entry('settled-page', 'browser', 'settled'),
  ]

  it('separates Directors, Threads, Browser, and Terminals by default with Pinned on top', () => {
    const grouped = groupUnifiedWorkspaceItems(sample, defaultUnifiedWorkspaceSections)
    expect(
      grouped.main.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['pinned', ['pin-page', 'pin-captain', 'pin-settled-thread']],
      ['needs-input', ['blocked-captain']],
      ['captains', ['running-captain', 'idle-captain']],
      ['threads', ['running-thread', 'open-thread']],
      ['browser', ['docs-page']],
      ['terminals', ['shell']],
    ])
    expect(
      grouped.later.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['snoozed', ['snoozed-thread']],
      ['settled', ['settled-page']],
    ])
  })

  it('keeps pinned items at the top of their own sections when pinAllOnTop is false', () => {
    const config = {
      ...cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections),
      pinAllOnTop: false,
    }
    const grouped = groupUnifiedWorkspaceItems(sample, config)
    expect(
      grouped.main.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['needs-input', ['blocked-captain']],
      ['captains', ['pin-captain', 'running-captain', 'idle-captain']],
      ['threads', ['pin-settled-thread', 'running-thread', 'open-thread']],
      ['browser', ['pin-page', 'docs-page']],
      ['terminals', ['shell']],
    ])
    // Pinned settled thread stayed in Threads instead of disappearing into Later.
    expect(
      grouped.later.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['snoozed', ['snoozed-thread']],
      ['settled', ['settled-page']],
    ])
  })

  it('lets custom sections combine kinds and honors first-match section ordering', () => {
    let config = cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections)
    config = addUnifiedWorkspaceSection(config, {
      id: 'tools',
      name: 'Dev tools',
      kinds: ['browser', 'terminal'],
      status: 'all',
    })
    // Move Dev tools above Browser and Terminals so it claims both kinds first.
    config = moveUnifiedWorkspaceSection(config, 'tools', -1)
    config = moveUnifiedWorkspaceSection(config, 'tools', -1)

    const grouped = groupUnifiedWorkspaceItems(sample, config)
    expect(
      grouped.main.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['pinned', ['pin-page', 'pin-captain', 'pin-settled-thread']],
      ['needs-input', ['blocked-captain']],
      ['captains', ['running-captain', 'idle-captain']],
      ['threads', ['running-thread', 'open-thread']],
      ['tools', ['docs-page', 'shell']],
    ])
  })

  it('places unmatched active items into Other when sections are disabled so nothing vanishes', () => {
    const config = updateUnifiedWorkspaceSection(
      cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections),
      'browser',
      { enabled: false },
    )
    const grouped = groupUnifiedWorkspaceItems(sample, config)
    expect(grouped.main.at(-1)).toMatchObject({
      id: 'other',
      name: 'Other',
      items: [expect.objectContaining({ id: 'docs-page' })],
    })
  })

  it('supports the By status preset and respects groupWorking=false', () => {
    const grouped = groupUnifiedWorkspaceItems(sample, statusUnifiedWorkspaceSections, {
      groupWorking: true,
    })
    expect(
      grouped.main.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['pinned', ['pin-page', 'pin-captain', 'pin-settled-thread']],
      ['needs-input', ['blocked-captain']],
      ['active', ['idle-captain', 'open-thread', 'docs-page']],
      ['working', ['running-captain', 'running-thread', 'shell']],
    ])

    const flatWorking = groupUnifiedWorkspaceItems(sample, statusUnifiedWorkspaceSections, {
      groupWorking: false,
    })
    expect(flatWorking.main.map((section) => section.id)).toEqual([
      'pinned',
      'needs-input',
      'active',
    ])
    expect(
      flatWorking.main.find((section) => section.id === 'active')?.items.map((i) => i.id),
    ).toEqual([
      'running-captain',
      'idle-captain',
      'running-thread',
      'open-thread',
      'docs-page',
      'shell',
    ])
  })

  it('evaluates advanced filter rules across threads, browser tabs, and terminals', () => {
    let config = cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections)
    config = addUnifiedWorkspaceSection(config, {
      id: 'docs-and-studio',
      name: 'Docs & Studio',
      kinds: ['thread', 'browser', 'terminal'],
      status: 'all',
      filter: {
        mode: 'any',
        rules: [
          { field: 'domain', operator: 'matches', value: '*.github.com' },
          { field: 'project', operator: 'is', value: 'studio' },
        ],
      },
    })
    while (config.sections[0]?.id !== 'docs-and-studio') {
      config = moveUnifiedWorkspaceSection(config, 'docs-and-studio', -1)
    }

    const grouped = groupUnifiedWorkspaceItems(
      [
        {
          id: 'gh-docs',
          kind: 'browser',
          status: 'active',
          pinned: false,
          url: 'https://docs.github.com/en/actions',
        },
        {
          id: 'studio-term',
          kind: 'terminal',
          status: 'working',
          pinned: false,
          project: 'studio',
        },
        {
          id: 'other-thread',
          kind: 'thread',
          status: 'active',
          pinned: false,
          project: 'mobile',
        },
      ],
      config,
    )
    expect(
      grouped.main.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['docs-and-studio', ['gh-docs', 'studio-term']],
      ['threads', ['other-thread']],
    ])
  })
})
