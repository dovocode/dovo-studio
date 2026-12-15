import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { resolveDirectPasteMode, type DirectPasteMode } from './palette-apps'
import { isActiveLauncherPopup } from './task-launcher'

type LeanCase = {
  input: {
    existsPopup: boolean
    destroyed: boolean
    visible: boolean
    focused: boolean
    hasLiveDovo: boolean
    externalTarget: boolean
    frontmostIsSelf: boolean
    allowSelf: boolean
  }
  activePopup: boolean
  pasteMode: DirectPasteMode
}

describe('TaskLauncher formal verification', () => {
  it('matches every Lean golden case in verification/task-launcher-cases.jsonl', () => {
    const file = resolve(import.meta.dirname, '../../../verification/task-launcher-cases.jsonl')
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanCase)

    expect(cases.length).toBeGreaterThan(0)

    for (const c of cases) {
      const popup = c.input.existsPopup
        ? {
            isDestroyed: () => c.input.destroyed,
            isVisible: () => {
              if (c.input.destroyed) throw new Error('Object has been destroyed')
              return c.input.visible
            },
            isFocused: () => {
              if (c.input.destroyed) throw new Error('Object has been destroyed')
              return c.input.focused
            },
          }
        : undefined

      expect(isActiveLauncherPopup(popup)).toBe(c.activePopup)
      expect(
        resolveDirectPasteMode({
          hasLiveDovoWindow: c.input.hasLiveDovo,
          externalTarget: c.input.externalTarget,
          frontmostIsSelf: c.input.frontmostIsSelf,
          allowSelf: c.input.allowSelf,
        }),
      ).toBe(c.pasteMode)
    }
  })
})
