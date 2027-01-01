import { describe, expect, it } from 'vite-plus/test'
import { createCustomSkinFromBuiltin } from '@dovo/studio-core/skins'
import {
  createSkinHistory,
  evaluateSkinPaletteContrast,
  hexToRelativeLuminance,
  pushSkinHistory,
  redoSkinHistory,
  undoSkinHistory,
  wcagContrastGrade,
  wcagContrastRatio,
} from './app-settings/skin-contrast'
import { resolveDocumentLanguage } from './interface-language'

describe('Skin Studio WCAG contrast helpers (#153)', () => {
  it('computes relative luminance and WCAG 2.1 contrast ratios for 3- and 6-digit hex colors', () => {
    expect(hexToRelativeLuminance('#000')).toBe(0)
    expect(hexToRelativeLuminance('#ffffff')).toBe(1)
    expect(hexToRelativeLuminance('not-a-color')).toBeNull()

    expect(wcagContrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(wcagContrastRatio('#fff', '#000')).toBeCloseTo(21, 5)
    expect(wcagContrastRatio('#767676', '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(wcagContrastRatio('#777777', '#ffffff')).toBeLessThan(4.5)
    expect(wcagContrastRatio('#cccccc', '#ffffff')).toBeLessThan(3)
    expect(wcagContrastRatio('invalid', '#ffffff')).toBeNull()
  })

  it('assigns WCAG grades at AAA, AA, AA Large, and Fail thresholds', () => {
    expect(wcagContrastGrade(7)).toBe('AAA')
    expect(wcagContrastGrade(6.99)).toBe('AA')
    expect(wcagContrastGrade(4.5)).toBe('AA')
    expect(wcagContrastGrade(3)).toBe('AA Large')
    expect(wcagContrastGrade(2.99)).toBe('Fail')
  })

  it('evaluates palette foreground/background contrast pairs for dark and light modes', () => {
    const darkChecks = evaluateSkinPaletteContrast(
      {
        background: '#0b0d10',
        foreground: '#ffffff',
        mutedForeground: '#a1a1aa',
        accent: '#38bdf8',
        action: '#2563eb',
        actionForeground: '#ffffff',
      },
      'dark',
    )
    expect(darkChecks.map((item) => item.id)).toEqual(['body', 'muted', 'accent', 'action'])
    expect(darkChecks.find((item) => item.id === 'body')?.grade).toBe('AAA')
    expect(darkChecks.find((item) => item.id === 'action')?.ratio).toBeGreaterThan(4.5)

    const failingLight = evaluateSkinPaletteContrast(
      { background: '#ffffff', foreground: '#eeeeee' },
      'light',
    )
    expect(failingLight.find((item) => item.id === 'body')?.grade).toBe('Fail')
  })

  it('maintains an immutable undo/redo history stack and clears redo branch on new edits', () => {
    const s0 = createCustomSkinFromBuiltin('none', 'Base')
    const s1 = { ...s0, name: 'Step 1' }
    const s2 = { ...s0, name: 'Step 2' }
    const s3 = { ...s0, name: 'Branch 3' }

    const h0 = createSkinHistory(s0)
    expect(undoSkinHistory(h0)).toBe(h0)
    expect(redoSkinHistory(h0)).toBe(h0)

    // Pushing an identical state is a no-op
    expect(pushSkinHistory(h0, { ...s0 })).toBe(h0)

    const h1 = pushSkinHistory(h0, s1)
    const h2 = pushSkinHistory(h1, s2)
    expect(h2.present.name).toBe('Step 2')
    expect(h2.past.map((item) => item.name)).toEqual(['Base', 'Step 1'])

    const u1 = undoSkinHistory(h2)
    expect(u1.present.name).toBe('Step 1')
    expect(u1.future.map((item) => item.name)).toEqual(['Step 2'])

    const r1 = redoSkinHistory(u1)
    expect(r1.present.name).toBe('Step 2')
    expect(r1.future).toHaveLength(0)

    // Editing after undo drops redo history
    const branched = pushSkinHistory(u1, s3)
    expect(branched.present.name).toBe('Branch 3')
    expect(branched.future).toHaveLength(0)
    expect(branched.past.map((item) => item.name)).toEqual(['Base', 'Step 1'])
  })
})

describe('Document language & direction resolution (#151)', () => {
  it('resolves explicit LTR and RTL interface languages', () => {
    expect(resolveDocumentLanguage('en-US', [])).toEqual({ lang: 'en-US', dir: 'ltr' })
    expect(resolveDocumentLanguage('de-DE', [])).toEqual({ lang: 'de-DE', dir: 'ltr' })
    expect(resolveDocumentLanguage('ar-AR', [])).toEqual({ lang: 'ar-AR', dir: 'rtl' })
  })

  it('resolves automatic language from device preferences with RTL detection', () => {
    expect(resolveDocumentLanguage('auto', ['ar-SA', 'en-US'])).toEqual({
      lang: 'ar-AR',
      dir: 'rtl',
    })
    expect(resolveDocumentLanguage('auto', ['fr-FR'])).toEqual({
      lang: 'fr-FR',
      dir: 'ltr',
    })
    expect(resolveDocumentLanguage('auto', [])).toEqual({
      lang: 'en-US',
      dir: 'ltr',
    })
  })
})
