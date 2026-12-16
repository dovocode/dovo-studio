import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import {
  clampSettingsWindowBounds,
  collectGlobalShortcutBindings,
  conflictsForGlobalShortcut,
  detectGlobalShortcutConflicts,
  normalizeGlobalShortcut,
  reduceSettingsWindowNavigation,
  type SettingsWindowBounds,
} from './index.js'

const fixturePath = fileURLToPath(
  new URL('../../../verification/settings-window-and-shortcuts-cases.jsonl', import.meta.url),
)

type NavFixture = {
  kind: 'nav'
  state: {
    viewId: string
    entityId: string | null
    environmentId: string
    projectId: string
    dirty: boolean
  }
  target: {
    viewId: string | null
    entityId: string | null
    environmentId: string | null
    projectId: string | null
  }
  allowDiscard: boolean
  expected: {
    accepted: boolean
    viewId: string
    entityId: string | null
    environmentId: string
    projectId: string
    dirty: boolean
  }
}

type BoundsFixture = {
  kind: 'bounds'
  bounds: SettingsWindowBounds
  display: SettingsWindowBounds
  minWidth: number
  minHeight: number
  expected: SettingsWindowBounds
}

type ShortcutsFixture = {
  kind: 'shortcuts'
  bindings: Array<{ id: string; canonical: string }>
  expected: { hasConflict: boolean; conflictingIds: string[] }
}

type Fixture = NavFixture | BoundsFixture | ShortcutsFixture

const fixtures: Fixture[] = readFileSync(fixturePath, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line) as Fixture)

describe('Lean 4 verification parity: SettingsWindowAndShortcuts', () => {
  it('matches every Lean-verified Settings window navigation case', () => {
    const navFixtures = fixtures.filter((entry): entry is NavFixture => entry.kind === 'nav')
    expect(navFixtures.length).toBeGreaterThanOrEqual(4)
    for (const entry of navFixtures) {
      const result = reduceSettingsWindowNavigation(
        {
          viewId: entry.state.viewId,
          entityId: entry.state.entityId ?? undefined,
          environmentId: entry.state.environmentId,
          projectId: entry.state.projectId,
          dirty: entry.state.dirty,
        },
        {
          ...(entry.target.viewId !== null ? { viewId: entry.target.viewId } : {}),
          ...(entry.target.entityId !== null ? { entityId: entry.target.entityId } : {}),
          ...(entry.target.environmentId !== null
            ? { environmentId: entry.target.environmentId }
            : {}),
          ...(entry.target.projectId !== null ? { projectId: entry.target.projectId } : {}),
        },
        entry.allowDiscard,
      )
      expect(result.accepted).toBe(entry.expected.accepted)
      expect(result.state.viewId).toBe(entry.expected.viewId)
      expect(result.state.entityId ?? null).toBe(entry.expected.entityId)
      expect(result.state.environmentId).toBe(entry.expected.environmentId)
      expect(result.state.projectId).toBe(entry.expected.projectId)
      expect(result.state.dirty).toBe(entry.expected.dirty)
    }
  })

  it('matches every Lean-verified display-clamped bounds case', () => {
    const boundsFixtures = fixtures.filter(
      (entry): entry is BoundsFixture => entry.kind === 'bounds',
    )
    expect(boundsFixtures.length).toBeGreaterThanOrEqual(4)
    for (const entry of boundsFixtures) {
      const actual = clampSettingsWindowBounds(entry.bounds, [entry.display], {
        width: 1040,
        height: 720,
        minWidth: entry.minWidth,
        minHeight: entry.minHeight,
      })
      expect(actual).toEqual(entry.expected)
    }
  })

  it('matches every Lean-verified global shortcut conflict case', () => {
    const shortcutFixtures = fixtures.filter(
      (entry): entry is ShortcutsFixture => entry.kind === 'shortcuts',
    )
    expect(shortcutFixtures.length).toBeGreaterThanOrEqual(4)
    for (const entry of shortcutFixtures) {
      const conflicts = detectGlobalShortcutConflicts(
        entry.bindings.map((b) => ({ id: b.id, scope: 'palette', label: b.id, raw: b.canonical })),
        true,
      )
      expect(conflicts.length > 0).toBe(entry.expected.hasConflict)
      const conflictingIds = entry.bindings
        .filter((b) => conflictsForGlobalShortcut(b.id, conflicts).length > 0)
        .map((b) => b.id)
      expect(conflictingIds).toEqual(entry.expected.conflictingIds)
    }
  })

  it('normalizes cross-platform accelerator aliases and detects conflicts across all 4 global registries', () => {
    expect(normalizeGlobalShortcut('CommandOrControl+Shift+Space', true)).toBe('meta+shift+space')
    expect(normalizeGlobalShortcut('Shift+Cmd+Spacebar', true)).toBe('meta+shift+space')
    expect(normalizeGlobalShortcut('CommandOrControl+Shift+Space', false)).toBe('ctrl+shift+space')
    expect(normalizeGlobalShortcut('Control+Shift+Space', false)).toBe('ctrl+shift+space')

    const bindings = collectGlobalShortcutBindings({
      taskLauncherShortcut: 'CommandOrControl+Shift+Space',
      paletteSettings: {
        shortcut: 'Cmd+Shift+Space',
        historyShortcut: 'Alt+Shift+V',
        aiShortcut: '',
        selectionShortcut: '',
        dictationShortcut: 'Option+Shift+v',
        capture: true,
        days: 7,
        excluded: [],
        hidden: [],
        commands: [
          {
            id: 'cmd-1',
            kind: 'snippet',
            name: 'Deploy note',
            value: 'Deployed',
            shortcut: 'CommandOrControl+Alt+K',
          },
        ],
        appKeys: [{ id: '/Applications/Cursor.app', shortcut: 'Option+Cmd+k' }],
      },
      apps: [{ id: '/Applications/Cursor.app', name: 'Cursor' }],
    })
    const conflicts = detectGlobalShortcutConflicts(bindings, true)
    expect(conflicts).toHaveLength(3)
    expect(
      conflictsForGlobalShortcut('launcher:new-thread', conflicts).map((entry) => entry.label),
    ).toEqual(['Command palette'])
    expect(
      conflictsForGlobalShortcut('palette:historyShortcut', conflicts).map((entry) => entry.label),
    ).toEqual(['System-wide dictation'])
    expect(
      conflictsForGlobalShortcut('command:cmd-1', conflicts).map((entry) => entry.label),
    ).toEqual(['App: Cursor'])
  })
})
