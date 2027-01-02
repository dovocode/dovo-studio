import { describe, expect, it } from 'vite-plus/test'
import { decodeResult } from '../../shared/schema.js'
import type { PullSummary } from './pulls.js'
import {
  addPullOverviewSection,
  applyPullOverviewPreset,
  defaultPullOverviewSections,
  groupPullOverviewItems,
  movePullOverviewSection,
  normalizePullOverviewSections,
  pullOverviewSectionsSchema,
  removePullOverviewSection,
  rolePullOverviewSections,
  samePullOverviewSections,
  updatePullOverviewSection,
} from './pull-overview-sections.js'

function makePull(number: number, overrides: Partial<PullSummary> = {}): PullSummary {
  return {
    number,
    title: `PR #${number}`,
    url: `https://github.com/team/repo/pull/${number}`,
    state: 'open',
    draft: false,
    author: 'dominic',
    updatedAt: '2026-10-23T12:00:00Z',
    head: `feat/${number}`,
    base: 'main',
    labels: [],
    ...overrides,
  }
}

describe('pull-overview-sections', () => {
  it('validates default and role presets against the schema', () => {
    expect(decodeResult(pullOverviewSectionsSchema, defaultPullOverviewSections).success).toBe(true)
    expect(decodeResult(pullOverviewSectionsSchema, rolePullOverviewSections).success).toBe(true)
  })

  it('groups pull requests into the default status sections and keeps pinned PRs on top', () => {
    const pulls = [
      {
        pull: makePull(1, { viewerReviewRequested: true, checksState: 'FAILURE' }),
        pinned: false,
      },
      {
        pull: makePull(2, { viewerIsAuthor: true, checksState: 'FAILURE' }),
        pinned: false,
      },
      {
        pull: makePull(3, {
          viewerIsAuthor: true,
          checksState: 'SUCCESS',
          reviewDecision: 'APPROVED',
        }),
        pinned: false,
      },
      {
        pull: makePull(4, { viewerIsAuthor: true, checksState: 'PENDING' }),
        pinned: true,
      },
      {
        pull: makePull(5, { viewerIsAuthor: true, checksState: 'PENDING' }),
        pinned: false,
      },
      {
        pull: makePull(6, { viewerIsAuthor: true, draft: true }),
        pinned: false,
      },
      {
        pull: makePull(7, { state: 'merged' }),
        pinned: false,
      },
    ]

    const groups = groupPullOverviewItems(pulls, defaultPullOverviewSections, (item) => item)
    expect(groups.map((group) => [group.id, group.items.map((item) => item.pull.number)])).toEqual([
      ['pinned', [4]],
      ['review-requests', [1]],
      ['blocked', [2]],
      ['ready-to-merge', [3]],
      ['open', [5]],
      ['drafts', [6]],
      ['merged', [7]],
    ])
  })

  it('keeps pinned PRs inside their matching section sorted first when pinAllOnTop is off', () => {
    const pulls = [
      { pull: makePull(1, { checksState: 'PENDING' }), pinned: false },
      { pull: makePull(2, { checksState: 'PENDING' }), pinned: true },
      { pull: makePull(3, { draft: true }), pinned: false },
    ]
    const groups = groupPullOverviewItems(
      pulls,
      { ...defaultPullOverviewSections, pinAllOnTop: false },
      (item) => item,
    )
    expect(groups.map((group) => [group.id, group.items.map((item) => item.pull.number)])).toEqual([
      ['open', [2, 1]],
      ['drafts', [3]],
    ])
  })

  it('groups by role when switched to the role preset', () => {
    const pulls = [
      { pull: makePull(1, { viewerReviewRequested: true }), pinned: false },
      { pull: makePull(2, { viewerIsAuthor: true }), pinned: false },
      { pull: makePull(3, { viewerIsAssigned: true }), pinned: false },
      { pull: makePull(4, { draft: true, viewerIsAuthor: true }), pinned: false },
      { pull: makePull(5, {}), pinned: false },
    ]
    const groups = groupPullOverviewItems(pulls, rolePullOverviewSections, (item) => item)
    expect(groups.map((group) => [group.id, group.items.map((item) => item.pull.number)])).toEqual([
      ['review-requests', [1]],
      ['authored', [2]],
      ['assigned', [3]],
      ['drafts', [4]],
      ['other-open', [5]],
    ])
  })

  it('routes unmatched PRs into Other so no PR disappears when sections are disabled', () => {
    const disabledDrafts = updatePullOverviewSection(defaultPullOverviewSections, 'drafts', {
      enabled: false,
    })
    const pulls = [
      { pull: makePull(1, { checksState: 'PENDING' }), pinned: false },
      { pull: makePull(2, { draft: true }), pinned: false },
      { pull: makePull(3, { state: 'merged' }), pinned: false },
    ]
    const groups = groupPullOverviewItems(pulls, disabledDrafts, (item) => item)
    expect(groups.map((group) => [group.id, group.items.map((item) => item.pull.number)])).toEqual([
      ['open', [1]],
      ['other', [2]],
      ['merged', [3]],
    ])
  })

  it('supports adding, updating, reordering, removing, and switching presets while preserving pinAllOnTop', () => {
    let config = applyPullOverviewPreset(
      { ...defaultPullOverviewSections, pinAllOnTop: false },
      'by-role',
    )
    expect(config.pinAllOnTop).toBe(false)
    expect(config.sections.map((section) => section.id)).toEqual(
      rolePullOverviewSections.sections.map((section) => section.id),
    )

    config = addPullOverviewSection(config, {
      name: 'My Ready PRs',
      roles: ['authored'],
      status: 'ready-to-merge',
    })
    const customSection = config.sections.find((section) => section.name === 'My Ready PRs')
    expect(customSection).toBeDefined()

    config = movePullOverviewSection(config, customSection!.id, -1)
    config = updatePullOverviewSection(config, customSection!.id, {
      name: 'Ship Now',
      status: 'needs-attention',
    })
    expect(config.sections.find((section) => section.id === customSection!.id)?.name).toBe(
      'Ship Now',
    )

    config = removePullOverviewSection(config, customSection!.id)
    expect(
      samePullOverviewSections(config, { ...rolePullOverviewSections, pinAllOnTop: false }),
    ).toBe(true)

    expect(normalizePullOverviewSections(undefined)).toEqual(defaultPullOverviewSections)
  })

  it('filters pull requests by label, repository, checks, size, and stacked flags', () => {
    let config = addPullOverviewSection(defaultPullOverviewSections, {
      name: 'Small Urgent',
      roles: ['review-requested', 'authored', 'assigned', 'other'],
      status: 'all',
      filter: {
        mode: 'all',
        rules: [
          { field: 'label', operator: 'is', value: 'urgent' },
          { field: 'size', operator: 'is', value: 'small' },
          { field: 'repository', operator: 'is', value: 'dovo-studio' },
        ],
      },
    })
    const customId = config.sections.find((s) => s.name === 'Small Urgent')!.id
    while (config.sections[0]?.id !== customId) {
      config = movePullOverviewSection(config, customId, -1)
    }

    const pulls = [
      {
        pull: makePull(10, {
          labels: ['urgent'],
          additions: 20,
          deletions: 10,
          checksState: 'PENDING',
        }),
        pinned: false,
        repository: 'dovo-studio',
      },
      {
        pull: makePull(11, {
          labels: ['urgent'],
          additions: 600,
          deletions: 50,
          checksState: 'PENDING',
        }),
        pinned: false,
        repository: 'dovo-studio',
      },
      {
        pull: makePull(12, {
          labels: ['urgent'],
          additions: 15,
          deletions: 5,
          checksState: 'PENDING',
        }),
        pinned: false,
        repository: 'other-repo',
      },
    ]

    const groups = groupPullOverviewItems(pulls, config, (item) => item)
    expect(groups.map((g) => [g.id, g.items.map((i) => i.pull.number)])).toEqual([
      [customId, [10]],
      ['open', [11, 12]],
    ])
  })
})
