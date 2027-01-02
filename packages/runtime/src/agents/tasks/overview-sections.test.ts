import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../../storage/database.js'
import { RuntimeDefaults } from '../../storage/runtime-defaults.js'
import { WorkspaceStore } from '../../storage/workspace.js'
import type { Services } from '../../services.js'
import { runOverviewSectionsTool } from './overview-sections.js'

function createMockServices() {
  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const defaults = new RuntimeDefaults(db)
  return {
    store,
    defaults,
    services: { store, defaults } as unknown as Services,
  }
}

describe('overview_sections agent tool', () => {
  it('lists all four surfaces with their filter schemas and allows read-only list', () => {
    const { services } = createMockServices()
    const result = runOverviewSectionsTool(services, 'task-1', { action: 'list' }, true) as {
      surfaces: Record<
        string,
        { sections: { sections: unknown[] }; schema: { filterFields: unknown[] } }
      >
    }
    expect(Object.keys(result.surfaces).sort()).toEqual(['browser', 'pulls', 'threads', 'unified'])
    expect(result.surfaces.threads!.schema.filterFields.length).toBeGreaterThan(5)
    expect(result.surfaces.pulls!.schema.filterFields.length).toBeGreaterThan(5)

    expect(() =>
      runOverviewSectionsTool(
        services,
        'task-1',
        { action: 'create_section', surface: 'threads', name: 'Blocked' },
        true,
      ),
    ).toThrow(/READ_ONLY/)
  })

  it('creates, updates, moves, removes, and resets custom filtered sections across all 4 surfaces', () => {
    const { services, defaults, store } = createMockServices()
    const initialRev = store.version()

    // 1. Create a filtered Threads section (defaults to index 0 so first-match works)
    const createdThread = runOverviewSectionsTool(services, 'task-1', {
      command: {
        action: 'create_section',
        surface: 'threads',
        name: 'Release Failures',
        filter: {
          mode: 'all',
          rules: [
            { field: 'branch', operator: 'matches', value: 'release/*' },
            { field: 'failed', operator: 'is-true' },
          ],
        },
      },
    }) as { ok: boolean; index: number; created: { id: string; filter?: { rules: unknown[] } } }
    expect(createdThread.ok).toBe(true)
    expect(createdThread.index).toBe(0)
    expect(createdThread.created.filter?.rules).toHaveLength(2)
    expect(store.version()).toBeGreaterThan(initialRev)
    expect(defaults.get().sharedOverviewSections?.threads?.sections.sections[0]?.id).toBe(
      createdThread.created.id,
    )

    // 2. Update filter and clear it with null
    const updatedThread = runOverviewSectionsTool(services, 'task-1', {
      action: 'update_section',
      surface: 'threads',
      sectionId: createdThread.created.id,
      name: 'All Releases',
      filter: null,
    }) as { updated: { name: string; filter?: unknown } }
    expect(updatedThread.updated.name).toBe('All Releases')
    expect(updatedThread.updated.filter).toBeUndefined()

    // 3. Move section down and back to top
    const movedDown = runOverviewSectionsTool(services, 'task-1', {
      action: 'move_section',
      surface: 'threads',
      sectionId: createdThread.created.id,
      direction: 'down',
    }) as { index: number }
    expect(movedDown.index).toBe(1)

    // 4. Create filtered sections on Unified, Browser, and Pulls without clobbering Threads
    const createdUnified = runOverviewSectionsTool(services, 'task-1', {
      action: 'create_section',
      surface: 'unified',
      name: 'Studio Workspace',
      kinds: ['thread', 'terminal'],
      filter: { mode: 'all', rules: [{ field: 'project', operator: 'is', value: 'dovo-studio' }] },
    }) as { created: { id: string }; index: number }
    expect(createdUnified.index).toBe(0)

    const createdBrowser = runOverviewSectionsTool(services, 'task-1', {
      action: 'create_section',
      surface: 'browser',
      name: 'Localhost Previews',
      filter: { mode: 'all', rules: [{ field: 'domain', operator: 'is', value: 'localhost' }] },
    }) as { created: { id: string }; index: number }
    expect(createdBrowser.index).toBe(0)

    const createdPull = runOverviewSectionsTool(services, 'task-1', {
      action: 'create_section',
      surface: 'pulls',
      name: 'Security Urgent',
      filter: {
        mode: 'any',
        rules: [
          { field: 'label', operator: 'is', value: 'security' },
          { field: 'checks', operator: 'is', value: 'failing' },
        ],
      },
    }) as { created: { id: string }; index: number }
    expect(createdPull.index).toBe(0)

    const persisted = defaults.get().sharedOverviewSections
    expect(
      persisted?.threads?.sections.sections.some((s) => s.id === createdThread.created.id),
    ).toBe(true)
    expect(persisted?.unified?.sections.sections[0]?.id).toBe(createdUnified.created.id)
    expect(persisted?.browser?.sections.sections[0]?.id).toBe(createdBrowser.created.id)
    expect(persisted?.pulls?.sections.sections[0]?.id).toBe(createdPull.created.id)

    // 5. Presets, pin toggle, removal, and reset
    const presetRes = runOverviewSectionsTool(services, 'task-1', {
      action: 'apply_preset',
      surface: 'pulls',
      preset: 'by-role',
    }) as { sections: { sections: { id: string }[] } }
    expect(presetRes.sections.sections.map((s) => s.id)).toContain('authored')

    const pinRes = runOverviewSectionsTool(services, 'task-1', {
      action: 'set_pin_on_top',
      surface: 'browser',
      pinAllOnTop: false,
    }) as { sections: { pinAllOnTop: boolean } }
    expect(pinRes.sections.pinAllOnTop).toBe(false)

    runOverviewSectionsTool(services, 'task-1', {
      action: 'remove_section',
      surface: 'threads',
      sectionId: createdThread.created.id,
    })
    expect(
      defaults
        .get()
        .sharedOverviewSections?.threads?.sections.sections.some(
          (s) => s.id === createdThread.created.id,
        ),
    ).toBe(false)

    runOverviewSectionsTool(services, 'task-1', { action: 'reset', surface: 'browser' })
    expect(defaults.get().sharedOverviewSections?.browser?.sections.pinAllOnTop).toBe(true)
  })

  it('rejects unknown filter fields, invalid operators, invalid enum values, and missing values', () => {
    const { services } = createMockServices()
    expect(() =>
      runOverviewSectionsTool(services, 'task-1', {
        action: 'create_section',
        surface: 'threads',
        name: 'Bad field',
        filter: { mode: 'all', rules: [{ field: 'nonexistent', operator: 'is', value: 'x' }] },
      }),
    ).toThrow(/Unknown filter field/)

    expect(() =>
      runOverviewSectionsTool(services, 'task-1', {
        action: 'create_section',
        surface: 'pulls',
        name: 'Bad enum',
        filter: { mode: 'all', rules: [{ field: 'checks', operator: 'is', value: 'exploded' }] },
      }),
    ).toThrow(/Allowed values/)

    expect(() =>
      runOverviewSectionsTool(services, 'task-1', {
        action: 'create_section',
        surface: 'browser',
        name: 'Bad op',
        filter: {
          mode: 'all',
          rules: [{ field: 'has-thread', operator: 'contains', value: 'yes' }],
        },
      }),
    ).toThrow(/not valid/)

    expect(() =>
      runOverviewSectionsTool(services, 'task-1', {
        action: 'create_section',
        surface: 'threads',
        name: 'Missing val',
        filter: { mode: 'all', rules: [{ field: 'project', operator: 'is', value: '   ' }] },
      }),
    ).toThrow(/non-empty value/)
  })
})
