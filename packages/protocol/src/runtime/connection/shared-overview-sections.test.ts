import { describe, expect, it } from 'vite-plus/test'
import { decodeResult } from '../../shared/schema.js'
import {
  addBrowserOverviewSection,
  cloneBrowserOverviewSections,
  defaultBrowserOverviewSections,
} from '../../browser/browser-overview-sections.js'
import {
  addPullOverviewSection,
  clonePullOverviewSections,
  defaultPullOverviewSections,
} from '../../scm/pulls/pull-overview-sections.js'
import {
  addThreadOverviewSection,
  cloneThreadOverviewSections,
  defaultThreadOverviewSections,
} from '../../tasks/thread-overview-sections.js'
import {
  addUnifiedWorkspaceSection,
  cloneUnifiedWorkspaceSections,
  defaultUnifiedWorkspaceSections,
} from '../../tasks/unified-sections.js'
import {
  diffOverviewSectionsToShared,
  emptySharedOverviewSections,
  mergeSharedOverviewSections,
  overviewSectionsToolInputSchema,
  pendingSharedOverviewSections,
  projectSharedOverviewSections,
  sharedOverviewSectionsSchema,
  type LocalOverviewSectionsState,
} from './shared-overview-sections.js'

function defaultLocalState(): LocalOverviewSectionsState {
  return {
    threads: cloneThreadOverviewSections(defaultThreadOverviewSections),
    unified: cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections),
    browser: cloneBrowserOverviewSections(defaultBrowserOverviewSections),
    pulls: clonePullOverviewSections(defaultPullOverviewSections),
  }
}

describe('shared overview sections', () => {
  it('merges surfaces independently using latest revision without clobbering sibling surfaces', () => {
    const customThreads = addThreadOverviewSection(defaultThreadOverviewSections, {
      name: 'Urgent',
      kinds: ['thread'],
      filter: { mode: 'all', rules: [{ field: 'failed', operator: 'is-true' }] },
    })
    const customPulls = addPullOverviewSection(defaultPullOverviewSections, {
      name: 'Security',
      roles: ['review-requested', 'authored', 'assigned', 'other'],
      status: 'all',
      filter: { mode: 'any', rules: [{ field: 'label', operator: 'is', value: 'security' }] },
    })

    const left = {
      threads: { sections: customThreads, updatedAt: 200, changeId: 'c1' },
      pulls: {
        sections: clonePullOverviewSections(defaultPullOverviewSections),
        updatedAt: 100,
        changeId: 'c0',
      },
    }
    const right = {
      threads: {
        sections: cloneThreadOverviewSections(defaultThreadOverviewSections),
        updatedAt: 150,
        changeId: 'c2',
      },
      pulls: { sections: customPulls, updatedAt: 250, changeId: 'c3' },
    }

    const merged = mergeSharedOverviewSections(left, right)
    expect(decodeResult(sharedOverviewSectionsSchema, merged).success).toBe(true)
    expect(merged.threads?.updatedAt).toBe(200)
    expect(merged.threads?.sections.sections.some((s) => s.name === 'Urgent')).toBe(true)
    expect(merged.pulls?.updatedAt).toBe(250)
    expect(merged.pulls?.sections.sections.some((s) => s.name === 'Security')).toBe(true)

    expect(pendingSharedOverviewSections(merged, right)).toEqual({ threads: merged.threads })
    expect(pendingSharedOverviewSections(merged, left)).toEqual({ pulls: merged.pulls })
    expect(pendingSharedOverviewSections(merged, merged)).toBeUndefined()
  })

  it('does not publish unmodified defaults on first observation and preserves remote overrides', () => {
    const local = defaultLocalState()
    const first = diffOverviewSectionsToShared({
      before: null,
      after: local,
      shared: emptySharedOverviewSections(),
      now: 1000,
      createChangeId: () => 'id-1',
    })
    expect(first.changed).toBe(false)
    expect(first.shared).toEqual({})

    const remoteThreads = addThreadOverviewSection(defaultThreadOverviewSections, {
      name: 'Agent Section',
      kinds: ['thread'],
      filter: { mode: 'all', rules: [{ field: 'project', operator: 'is', value: 'studio' }] },
    })
    const remoteShared = {
      threads: { sections: remoteThreads, updatedAt: 2000, changeId: 'agent-1' },
    }
    const bootWithRemote = diffOverviewSectionsToShared({
      before: null,
      after: local,
      shared: remoteShared,
      now: 3000,
      createChangeId: () => 'id-2',
    })
    expect(bootWithRemote.changed).toBe(false)
    const projected = projectSharedOverviewSections(local, bootWithRemote.shared)
    expect(projected.threads.sections.some((s) => s.name === 'Agent Section')).toBe(true)
    expect(projected.browser).toEqual(local.browser)
  })

  it('publishes pre-existing local customizations on first observation and subsequent user edits', () => {
    const local = defaultLocalState()
    local.browser = addBrowserOverviewSection(local.browser, {
      name: 'Docs',
      kinds: ['local', 'remote'],
      status: 'active',
      filter: { mode: 'all', rules: [{ field: 'domain', operator: 'matches', value: '*.dev' }] },
    })

    const initial = diffOverviewSectionsToShared({
      before: null,
      after: local,
      shared: emptySharedOverviewSections(),
      now: 1000,
      createChangeId: () => 'c-init',
    })
    expect(initial.changed).toBe(true)
    expect(initial.shared.browser?.sections.sections.some((s) => s.name === 'Docs')).toBe(true)
    expect(initial.shared.threads).toBeUndefined()

    const edited = {
      ...local,
      unified: addUnifiedWorkspaceSection(local.unified, {
        name: 'Main Branch',
        kinds: ['thread'],
        filter: { mode: 'all', rules: [{ field: 'branch', operator: 'is', value: 'main' }] },
      }),
    }
    const afterEdit = diffOverviewSectionsToShared({
      before: local,
      after: edited,
      shared: initial.shared,
      now: 1000,
      createChangeId: () => 'c-edit',
    })
    expect(afterEdit.changed).toBe(true)
    expect(afterEdit.shared.unified?.updatedAt).toBe(1000)
    expect(afterEdit.shared.unified?.sections.sections.some((s) => s.name === 'Main Branch')).toBe(
      true,
    )
    expect(afterEdit.shared.browser?.changeId).toBe('c-init')
  })

  it('validates overviewSectionsToolInputSchema payloads cleanly', () => {
    expect(decodeResult(overviewSectionsToolInputSchema, { action: 'list' }).success).toBe(true)
    expect(
      decodeResult(overviewSectionsToolInputSchema, {
        action: 'create_section',
        surface: 'pulls',
        name: 'Urgent PRs',
        filter: {
          mode: 'any',
          rules: [
            { field: 'label', operator: 'is', value: 'urgent' },
            { field: 'checks', operator: 'is', value: 'failing' },
          ],
        },
        placement: 'top',
      }).success,
    ).toBe(true)
    expect(
      decodeResult(overviewSectionsToolInputSchema, {
        action: 'update_section',
        surface: 'threads',
        sectionId: 'custom-urgent',
        filter: null,
      }).success,
    ).toBe(true)
  })
})
