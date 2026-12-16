import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateDraftPrefillConflict,
  evaluatePasteDelivery,
  launcherWindowPresetBounds,
  parseLauncherQuery,
  popLauncherFrame,
  pushLauncherFrame,
  removeLauncherQueryChip,
  resolveDraftPrefillConflict,
  resolveFrozenActionTarget,
  resolveLauncherEscape,
  resolveStableSelection,
} from './index.js'

const fixturePath = fileURLToPath(
  new URL('../../../verification/launcher-safety-and-navigation-cases.jsonl', import.meta.url),
)

type PasteFixture = {
  kind: 'paste'
  hasVerifiedDovo: boolean
  hasCapturedExternal: boolean
  externalVerified: boolean
  allowBestEffort: boolean
  expected: string
}

type PrefillFixture = {
  kind: 'prefill'
  existing: { hasText: boolean; runtimeId: string; delegate: boolean }
  incoming: { hasPrompt: boolean; runtimeId: string; hasDelegate: boolean; delegate: boolean }
  expected: 'noop' | 'apply-direct' | 'conflict'
}

type EscapeFixture = {
  kind: 'escape'
  actionPanelOpen: boolean
  dictationActive: boolean
  inlineOverlayOpen: boolean
  stackNonEmpty: boolean
  atRootSearch: boolean
  expected: string
}

type FrozenFixture = {
  kind: 'frozen'
  frozenId: string
  rowIds: string[]
  expected: string | null
}

type Fixture = PasteFixture | PrefillFixture | EscapeFixture | FrozenFixture

const fixtures: Fixture[] = readFileSync(fixturePath, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line) as Fixture)

describe('Lean 4 verification parity: LauncherSafetyAndNavigation', () => {
  it('matches every Lean-verified paste delivery gating case', () => {
    const cases = fixtures.filter((entry): entry is PasteFixture => entry.kind === 'paste')
    expect(cases.length).toBeGreaterThanOrEqual(5)
    for (const c of cases) {
      const actual = evaluatePasteDelivery({
        hasVerifiedDovoWindow: c.hasVerifiedDovo,
        hasCapturedExternalTarget: c.hasCapturedExternal,
        externalTargetVerified: c.externalVerified,
        allowBestEffortFallback: c.allowBestEffort,
      })
      const encoded =
        actual.dispatch === 'copy-only' ? `copy-only:${actual.reason}` : actual.dispatch
      expect(encoded).toBe(c.expected)
    }
  })

  it('matches every Lean-verified Quick Task draft prefill conflict case', () => {
    const cases = fixtures.filter((entry): entry is PrefillFixture => entry.kind === 'prefill')
    expect(cases.length).toBeGreaterThanOrEqual(4)
    for (const c of cases) {
      const actual = evaluateDraftPrefillConflict(
        {
          text: c.existing.hasText ? 'Existing unfinished task' : '',
          runtimeId: c.existing.runtimeId,
          delegate: c.existing.delegate,
        },
        {
          prompt: c.incoming.hasPrompt ? 'Incoming delegation prompt' : '',
          runtimeId: c.incoming.runtimeId || undefined,
          delegate: c.incoming.hasDelegate ? c.incoming.delegate : undefined,
        },
      )
      expect(actual.kind).toBe(c.expected)
    }

    const existing = { text: 'Fix Mac bug', runtimeId: 'mac-1', delegate: false }
    const incoming = { prompt: 'Investigate Linux worker', runtimeId: 'linux-1', delegate: true }
    expect(resolveDraftPrefillConflict(existing, incoming, 'keep')).toEqual(existing)
    expect(resolveDraftPrefillConflict(existing, incoming, 'separate')).toEqual({
      text: 'Investigate Linux worker',
      runtimeId: 'linux-1',
      delegate: true,
    })
    expect(resolveDraftPrefillConflict(existing, incoming, 'append')).toEqual({
      text: 'Fix Mac bug\n\nInvestigate Linux worker',
      runtimeId: 'mac-1',
      delegate: false,
    })
  })

  it('matches every Lean-verified Escape priority case and navigation stack round-trip', () => {
    const cases = fixtures.filter((entry): entry is EscapeFixture => entry.kind === 'escape')
    expect(cases.length).toBeGreaterThanOrEqual(6)
    for (const c of cases) {
      const actual = resolveLauncherEscape({
        actionPanelOpen: c.actionPanelOpen,
        dictationActive: c.dictationActive,
        inlineOverlayOpen: c.inlineOverlayOpen,
        stackDepth: c.stackNonEmpty ? 1 : 0,
        atRootSearch: c.atRootSearch,
      })
      expect(actual).toBe(c.expected)
    }

    const frame = {
      page: 'search',
      query: 'payments',
      scope: 'Threads',
      selectedId: 'row-2',
      scrollTop: 180,
      historyFilter: 'All',
    }
    const pushed = pushLauncherFrame([], frame)
    expect(popLauncherFrame(pushed)).toEqual({ frame, rest: [] })
  })

  it('matches every Lean-verified frozen Action Panel target case and stable selection', () => {
    const cases = fixtures.filter((entry): entry is FrozenFixture => entry.kind === 'frozen')
    expect(cases.length).toBeGreaterThanOrEqual(2)
    for (const c of cases) {
      const resolved = resolveFrozenActionTarget(
        c.frozenId,
        c.rowIds.map((id) => ({ id })),
      )
      expect(resolved.status === 'resolved' ? resolved.item.id : null).toBe(c.expected)
    }

    expect(resolveStableSelection('b', [{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toEqual({
      index: 1,
      id: 'b',
    })
    expect(resolveStableSelection('missing', [{ id: 'a' }, { id: 'b' }])).toEqual({
      index: 0,
      id: 'a',
    })
  })

  it('parses composable query chips and clamps named window presets within the display work area', () => {
    const parsed = parseLauncherQuery('@linux needs:me #482 auth')
    expect(parsed.computer).toBe('linux')
    expect(parsed.status).toBe('needs-me')
    expect(parsed.prNumber).toBe(482)
    expect(parsed.text).toBe('auth')
    expect(parsed.chips).toHaveLength(3)
    expect(removeLauncherQueryChip('@linux needs:me #482 auth', 'needs:me')).toBe(
      '@linux #482 auth',
    )

    expect(parseLauncherQuery('https://github.com/dovocode/dovo-studio/pull/912')).toMatchObject({
      prNumber: 912,
      text: '#912',
    })
    expect(parseLauncherQuery('file: package.json')).toMatchObject({
      mode: 'file',
      text: 'package.json',
    })
    expect(parseLauncherQuery('> restart')).toMatchObject({
      mode: 'commands',
      text: 'restart',
    })

    const clamped = launcherWindowPresetBounds(
      'split',
      { x: 0, y: 0, width: 800, height: 600 },
      { x: 200, y: 120, width: 720, height: 540 },
    )
    expect(clamped.width).toBeLessThanOrEqual(800)
    expect(clamped.height).toBeLessThanOrEqual(600)
    expect(clamped.x).toBeGreaterThanOrEqual(0)
    expect(clamped.x + clamped.width).toBeLessThanOrEqual(800)
    expect(clamped.y).toBeGreaterThanOrEqual(0)
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(600)
  })
})
