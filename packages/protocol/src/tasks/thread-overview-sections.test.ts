import { describe, expect, it } from 'vite-plus/test'
import { decodeResult } from '../shared/schema.js'
import {
  addThreadOverviewSection,
  applyLegacyThreadSectionOrder,
  applyThreadOverviewPreset,
  cloneThreadOverviewSections,
  defaultThreadOverviewSections,
  deriveLegacyThreadSectionOrder,
  groupThreadOverviewItems,
  moveThreadOverviewSection,
  removeThreadOverviewSection,
  resolveThreadOverviewSections,
  sameThreadOverviewSections,
  statusThreadOverviewSections,
  threadOverviewSectionsSchema,
  updateThreadOverviewSection,
  type ThreadOverviewGroupItem,
} from './thread-overview-sections.js'

type Item = ThreadOverviewGroupItem & { id: string }

describe('thread overview sections', () => {
  it('validates schema invariants and rejects duplicate IDs or empty kinds', () => {
    expect(decodeResult(threadOverviewSectionsSchema, defaultThreadOverviewSections).success).toBe(
      true,
    )
    expect(decodeResult(threadOverviewSectionsSchema, statusThreadOverviewSections).success).toBe(
      true,
    )
    expect(
      decodeResult(threadOverviewSectionsSchema, { pinAllOnTop: true, sections: [] }).success,
    ).toBe(false)
    expect(
      decodeResult(threadOverviewSectionsSchema, {
        pinAllOnTop: true,
        sections: [
          { id: 'dup', name: 'A', kinds: ['thread'], status: 'all', enabled: true },
          { id: 'dup', name: 'B', kinds: ['captain'], status: 'all', enabled: true },
        ],
      }).success,
    ).toBe(false)
    expect(
      decodeResult(threadOverviewSectionsSchema, {
        pinAllOnTop: true,
        sections: [{ id: 'empty', name: 'Empty', kinds: [], status: 'all', enabled: true }],
      }).success,
    ).toBe(false)
  })

  it('separates Captains from Open threads by default while keeping Pinned on top', () => {
    const items: Item[] = [
      { id: 'pin-cap', kind: 'captain', pinned: true, status: 'active' },
      { id: 'pin-settled', kind: 'thread', pinned: true, status: 'settled' },
      { id: 'need-thr', kind: 'thread', pinned: false, status: 'needs-input' },
      { id: 'cap-open', kind: 'captain', pinned: false, status: 'active' },
      { id: 'cap-work', kind: 'captain', pinned: false, status: 'working' },
      { id: 'thr-open', kind: 'thread', pinned: false, status: 'active' },
      { id: 'thr-work', kind: 'thread', pinned: false, status: 'working' },
      { id: 'thr-wait', kind: 'thread', pinned: false, status: 'waiting' },
      { id: 'thr-snooze', kind: 'thread', pinned: false, status: 'snoozed' },
      { id: 'thr-done', kind: 'thread', pinned: false, status: 'settled' },
    ]
    const grouped = groupThreadOverviewItems(items, defaultThreadOverviewSections)
    expect(grouped.pinAllOnTop).toBe(true)
    expect(grouped.sections.map((section) => [section.id, section.items.map((i) => i.id)])).toEqual(
      [
        ['pinned', ['pin-cap', 'pin-settled']],
        ['needs-input', ['need-thr']],
        ['captains', ['cap-open', 'cap-work']],
        ['active', ['thr-open']],
        ['working', ['thr-work']],
        ['waiting', ['thr-wait']],
        ['snoozed', ['thr-snooze']],
        ['settled', ['thr-done']],
      ],
    )
  })

  it('keeps pinned items at the top of their own section when pinAllOnTop is off', () => {
    const items: Item[] = [
      { id: 'cap-1', kind: 'captain', pinned: false, status: 'active' },
      { id: 'cap-pin', kind: 'captain', pinned: true, status: 'settled' },
      { id: 'thr-1', kind: 'thread', pinned: false, status: 'active' },
      { id: 'thr-pin', kind: 'thread', pinned: true, status: 'snoozed' },
      { id: 'work-1', kind: 'thread', pinned: false, status: 'working' },
      { id: 'work-pin', kind: 'thread', pinned: true, status: 'working' },
    ]
    const grouped = groupThreadOverviewItems(items, {
      ...cloneThreadOverviewSections(defaultThreadOverviewSections),
      pinAllOnTop: false,
    })
    expect(grouped.sections.map((section) => [section.id, section.items.map((i) => i.id)])).toEqual(
      [
        ['captains', ['cap-pin', 'cap-1']],
        ['active', ['thr-pin', 'thr-1']],
        ['working', ['work-pin', 'work-1']],
      ],
    )
  })

  it('respects workingSection false by routing running threads into Open', () => {
    const items: Item[] = [
      { id: 'thr-open', kind: 'thread', pinned: false, status: 'active' },
      { id: 'thr-work', kind: 'thread', pinned: false, status: 'working' },
    ]
    const grouped = groupThreadOverviewItems(items, defaultThreadOverviewSections, {
      groupWorking: false,
    })
    expect(grouped.sections.map((section) => [section.id, section.items.map((i) => i.id)])).toEqual(
      [['active', ['thr-open', 'thr-work']]],
    )
  })

  it('routes unmatched active items into Other while keeping disabled Snoozed/Settled hidden', () => {
    const config = updateThreadOverviewSection(
      updateThreadOverviewSection(
        cloneThreadOverviewSections(defaultThreadOverviewSections),
        'captains',
        { enabled: false },
      ),
      'settled',
      { enabled: false },
    )
    const items: Item[] = [
      { id: 'cap-open', kind: 'captain', pinned: false, status: 'active' },
      { id: 'thr-open', kind: 'thread', pinned: false, status: 'active' },
      { id: 'thr-done', kind: 'thread', pinned: false, status: 'settled' },
    ]
    const grouped = groupThreadOverviewItems(items, config)
    expect(grouped.sections.map((section) => [section.id, section.items.map((i) => i.id)])).toEqual(
      [
        ['active', ['thr-open']],
        ['other', ['cap-open']],
      ],
    )
  })

  it('supports adding, moving, editing, removing sections, and switching presets', () => {
    let config = cloneThreadOverviewSections(defaultThreadOverviewSections)
    config = addThreadOverviewSection(config, {
      name: 'Running Captains',
      kinds: ['captain'],
      status: 'working',
    })
    const added = config.sections.at(-1)!
    expect(added.id).toBe('custom-running-captains')
    // Move above Captains so first-match claims working Captains before Captains.
    while (config.sections.findIndex((section) => section.id === added.id) > 1) {
      config = moveThreadOverviewSection(config, added.id, -1)
    }
    const grouped = groupThreadOverviewItems(
      [
        { id: 'cap-work', kind: 'captain', pinned: false, status: 'working' },
        { id: 'cap-open', kind: 'captain', pinned: false, status: 'active' },
      ],
      config,
    )
    expect(grouped.sections.map((section) => [section.id, section.items.map((i) => i.id)])).toEqual(
      [
        ['custom-running-captains', ['cap-work']],
        ['captains', ['cap-open']],
      ],
    )

    config = removeThreadOverviewSection(config, added.id)
    expect(sameThreadOverviewSections(config, defaultThreadOverviewSections)).toBe(true)

    const byStatus = applyThreadOverviewPreset({ ...config, pinAllOnTop: false }, 'by-status')
    expect(byStatus.pinAllOnTop).toBe(false)
    expect(byStatus.sections.map((section) => section.id)).toEqual([
      'needs-input',
      'active',
      'working',
      'waiting',
      'snoozed',
      'settled',
    ])
  })

  it('bridges legacy threadSectionOrder losslessly in both directions', () => {
    const legacy = ['pinned', 'waiting', 'active', 'working', 'snoozed', 'settled'] as const
    const resolved = resolveThreadOverviewSections(undefined, legacy)
    expect(resolved.sections.map((section) => section.id)).toEqual([
      'needs-input',
      'captains',
      'waiting',
      'active',
      'working',
      'snoozed',
      'settled',
    ])
    expect(deriveLegacyThreadSectionOrder(resolved)).toEqual([...legacy])

    const reordered = applyLegacyThreadSectionOrder(defaultThreadOverviewSections, [
      'settled',
      'snoozed',
      'waiting',
      'working',
      'active',
      'pinned',
    ])
    expect(deriveLegacyThreadSectionOrder(reordered)).toEqual([
      'pinned',
      'settled',
      'snoozed',
      'waiting',
      'working',
      'active',
    ])
  })
})
