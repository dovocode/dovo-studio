import { describe, expect, it } from 'vite-plus/test'
import { defaultAppPreferences, type StudioCommand } from '@dovo/studio-core'
import {
  MAX_PINNED_COMMANDS,
  cyclePaletteScope,
  orderEmptyPaletteCommands,
  togglePinnedCommand,
} from './command-palette-query'
import { extractFencedCodeBlocks } from './quick-ai-session'
import { describeOutboxMutation } from './offline-outbox-drawer'
import { modifiedSettingsViewIds } from './settings-nav'
import { buildStudioShortcutReferenceGroups } from './app-settings/shortcuts'

describe('Wave 50 shell refinements (#41-#46)', () => {
  it('toggles pinned commands reversibly with a cap of 5 and ranks pinned ahead of recent (#41)', () => {
    let pinned: string[] = []
    for (let i = 1; i <= 7; i++) pinned = togglePinnedCommand(pinned, `cmd-${i}`)
    expect(pinned).toHaveLength(MAX_PINNED_COMMANDS)
    expect(pinned[0]).toBe('cmd-7')
    expect(togglePinnedCommand(pinned, 'cmd-7')).not.toContain('cmd-7')

    const commands = [
      { id: 'c1', label: 'First', run: () => {} },
      { id: 'c2', label: 'Second', run: () => {} },
      { id: 'c3', label: 'Third', run: () => {} },
    ] as unknown as StudioCommand[]
    const ordered = orderEmptyPaletteCommands(
      commands,
      ['c3'],
      { c2: { count: 4, lastUsedAt: 1000 } },
      2000,
    )
    expect(ordered.pinned.map((c) => c.id)).toEqual(['c3'])
    expect(ordered.recent.map((c) => c.id)).toEqual(['c2'])
    expect(ordered.rest.map((c) => c.id)).toEqual(['c1'])
  })

  it('cycles command palette scopes forward and backward cleanly (#42)', () => {
    const first = cyclePaletteScope(undefined, 1)
    expect(first).toBeDefined()
    expect(cyclePaletteScope(first, -1)).toBeUndefined()
  })

  it('extracts fenced code blocks from Quick AI Markdown answers (#43)', () => {
    const blocks = extractFencedCodeBlocks(
      'Run:\n```bash\npnpm check:changed\n```\nAnd inspect:\n```ts\nconst ok = true\n```',
    )
    expect(blocks).toEqual(['pnpm check:changed', 'const ok = true'])
    expect(extractFencedCodeBlocks('No code blocks here.')).toEqual([])
  })

  it('describes queued outbox API endpoints in plain language with input preview (#44)', () => {
    expect(
      describeOutboxMutation({
        method: 'POST',
        path: '/api/tasks/message',
        input: { text: 'Ship the hotfix after tests pass' },
      }),
    ).toEqual({
      label: 'Send thread message',
      detail: 'Ship the hotfix after tests pass',
    })
    expect(
      describeOutboxMutation({
        method: 'POST',
        path: '/api/custom/sync-state',
      }),
    ).toEqual({
      label: 'Custom · Sync state',
      detail: undefined,
    })
  })

  it('detects modified settings sections compared to defaults (#45)', () => {
    expect(modifiedSettingsViewIds(defaultAppPreferences).size).toBe(0)
    const modified = modifiedSettingsViewIds({
      ...defaultAppPreferences,
      codeBlockWrapDefault: !defaultAppPreferences.codeBlockWrapDefault,
      notifySound: !defaultAppPreferences.notifySound,
    })
    expect(modified.has('conversation-settings')).toBe(true)
    expect(modified.has('notifications')).toBe(true)
    expect(modified.has('diffs')).toBe(false)
  })

  it('includes Browser, Terminal, and Diff Review sections in shortcut reference groups (#46)', () => {
    const groups = buildStudioShortcutReferenceGroups({
      mod: 'Cmd',
      mac: true,
      sendWith: 'enter',
      taskLauncherShortcut: 'CommandOrControl+Shift+Space',
    })
    const headings = groups.map(([heading]) => heading)
    expect(headings).toContain('Everywhere')
    expect(headings).toContain('Browser mode')
    expect(headings).toContain('Terminal mode')
    expect(headings).toContain('Diff Review & Files')
    expect(headings).toContain('Unified & Activity Inbox')
  })
})
