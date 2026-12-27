import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { compiledThemes, designTokens, semanticColors } from '@dovo/design'
import { mobileRadii, mobileTypeScale } from './design-tokens'

const SOURCE_DIR = join(import.meta.dirname, '..')
const CONTROLS_DIR = join(import.meta.dirname, 'controls')
const ALLOWED_HEX_FILES = new Set<string>([])

describe('mobile design tokens & hardcoded-color guard (#34)', () => {
  it('derives mobileRadii and mobileTypeScale directly from @dovo/design designTokens', () => {
    expect(mobileRadii.control).toBe(designTokens.radius.control)
    expect(mobileRadii.card).toBe(designTokens.radius.card)
    expect(mobileRadii.touchTarget).toBe(designTokens.touchTarget)
    const scaled = mobileTypeScale(1.25)
    expect(scaled.page.fontSize).toBe(
      Math.round(designTokens.typography.page.size * 1.25 * 10) / 10,
    )
    expect(scaled.row.fontSize).toBe(Math.round(designTokens.typography.row.size * 1.25 * 10) / 10)
  })

  it('prevents new hardcoded hex color literals in apps/mobile/src/ui/controls/', () => {
    const violations: string[] = []
    for (const entry of readdirSync(CONTROLS_DIR)) {
      if (!entry.endsWith('.ts') && !entry.endsWith('.tsx')) continue
      if (entry.endsWith('.test.ts') || entry.endsWith('.test.tsx') || ALLOWED_HEX_FILES.has(entry))
        continue
      const source = readFileSync(join(CONTROLS_DIR, entry), 'utf8')
      const matches = source.match(/['"]#[0-9a-fA-F]{3,8}['"]/g)
      if (matches?.length) {
        violations.push(`${entry}: ${matches.join(', ')}`)
      }
    }
    expect(violations).toEqual([])
  })

  function violations(pattern: RegExp, allowed: readonly string[] = []): string[] {
    return readdirSync(SOURCE_DIR, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) => !allowed.includes(file))
      .flatMap((file) =>
        readFileSync(join(SOURCE_DIR, file), 'utf8')
          .split('\n')
          .flatMap((line, index) => (pattern.test(line) ? [`${file}:${index + 1}`] : [])),
      )
  }

  it('keeps headings in sentence case', () => {
    expect(violations(/textTransform: 'uppercase'/)).toEqual([])
  })

  it('uses the code font from the theme', () => {
    expect(violations(/fontFamily: ['"](Menlo|Courier|monospace)/)).toEqual([])
  })

  it('separates surfaces with fills, not drop shadows', () => {
    expect(
      violations(/shadowColor:|shadowRadius:|shadowOffset:|shadowOpacity: [^0]|elevation: /),
    ).toEqual([])
  })

  it('takes tints from theme colors', () => {
    expect(violations(/['"`]rgba?\(/)).toEqual([])
  })

  it('keeps text at whole sizes of 11px or more', () => {
    // Thread titles use half sizes to match the platform list text.
    expect(
      violations(/fontSize: (?:\d+\.\d|10\b|\d\b)/, [
        'tasks/list/task-list-row.tsx',
        'workspace/standalone-row.tsx',
      ]),
    ).toEqual([])
  })

  it('reserves 11px text for fixed-size graphics', () => {
    expect(
      violations(/fontSize: (?:11\b|[^,}]*\? 11\b|[^,}]*: 11\b)/, [
        // Monograms and counts inside a fixed badge.
        'browser/browser-navigation.tsx',
        'scm/pulls/author-avatar.tsx',
        'scm/pulls/detail/pull-comments.tsx',
        'screens/repositories.tsx',
        'tasks/list/task-list-row.tsx',
        // The 44px captions, document thumbnail, diff line numbers and chart labels.
        'ui/content/artifacts.tsx',
        'ui/content/artifact-snapshot.tsx',
        'tasks/preview/interactive-diff-view.tsx',
        'ui/content/mdx-ui-blocks.tsx',
      ]),
    ).toEqual([])
  })

  describe.each([
    'widgets/tasks-widget.tsx',
    'widgets/launcher-widget.tsx',
    'live-activities/task-activity.tsx',
  ])('%s', (file) => {
    const source = readFileSync(join(SOURCE_DIR, file), 'utf8')
    const paletteSource = /const palette = \{([^}]*)\}/.exec(source)?.[1] ?? ''

    it('takes its palette from the Dovo dark theme', () => {
      const { hex } = compiledThemes.dovo.dark
      const theme: Record<string, string> = {
        background: hex.card,
        surface: hex.surfaceL3,
        elevated: hex.popover,
        selection: hex.selection,
        onAccent: hex['primary-foreground'],
        text: hex.foreground,
        muted: hex['muted-foreground'],
        accent: hex.primary,
        success: semanticColors.dark.success,
        warning: semanticColors.dark.warning,
        error: semanticColors.dark.error,
      }
      const palette = [...paletteSource.matchAll(/(\w+): '(#[0-9a-f]{6})'/g)]
      expect(palette.length).toBeGreaterThan(0)
      for (const [, name, color] of palette)
        expect({ [name!]: color }).toEqual({ [name!]: theme[name!] })
      expect(source.replace(paletteSource, '')).not.toMatch(/['"]#[0-9a-fA-F]{3,8}['"]/)
    })

    it('uses only SwiftUI imports, because the widget runs without this module', () => {
      const imports = [...source.matchAll(/^import (?!type ).*?from '([^']+)'/gms)]
      expect(imports.map((match) => match[1]).toSorted()).toEqual([
        '@expo/ui/swift-ui',
        '@expo/ui/swift-ui/modifiers',
        'expo-widgets',
      ])
      expect(source).not.toMatch(/^(?:const|let|function) /m)
    })
  })

  it('keeps Storybook SwiftUI boundary exports in sync with mobile imports', () => {
    const boundaries = readFileSync(
      join(SOURCE_DIR, '../../design-system/.storybook/mobile-native-boundaries.ts'),
      'utf8',
    )
    const exported = new Set(
      [...boundaries.matchAll(/^export const (\w+)\b/gm)].map((match) => match[1]),
    )
    const missing = readdirSync(SOURCE_DIR, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) => {
        const source = readFileSync(join(SOURCE_DIR, file), 'utf8')
        return [
          ...source.matchAll(
            /^import\s+(?!type\b)\{([^}]+)\}\s+from\s+['"]@expo\/ui\/swift-ui(?:\/modifiers)?['"]/gms,
          ),
        ].flatMap((match) =>
          match[1]!
            .split(',')
            .map((specifier) => specifier.trim())
            .filter((specifier) => specifier && !specifier.startsWith('type '))
            .map((specifier) => specifier.split(/\s+as\s+/)[0]!.trim())
            .filter((name) => !exported.has(name))
            .map((name) => `${file}: ${name}`),
        )
      })
    expect(missing).toEqual([])
  })

  it('keeps Storybook runtime provider boundary exports in sync with mobile imports', () => {
    const runtimeStub = readFileSync(
      join(SOURCE_DIR, '../../design-system/.storybook/mobile-screen-runtime.tsx'),
      'utf8',
    )
    const exported = new Set<string>()
    for (const match of runtimeStub.matchAll(/^export (?:const|function|class) (\w+)\b/gm))
      exported.add(match[1]!)
    for (const match of runtimeStub.matchAll(/^export (?!type\b)\{([^}]+)\}/gm)) {
      for (const specifier of match[1]!.split(',')) {
        const cleaned = specifier.trim()
        if (!cleaned || cleaned.startsWith('type ')) continue
        const parts = cleaned.split(/\s+as\s+/)
        exported.add((parts[1] ?? parts[0])!.trim())
      }
    }
    const missing = readdirSync(SOURCE_DIR, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== 'App.tsx')
      .flatMap((file) => {
        const source = readFileSync(join(SOURCE_DIR, file), 'utf8')
        return [
          ...source.matchAll(
            /^import\s+(?!type\b)\{([^}]+)\}\s+from\s+['"](?:\.\.?\/)+runtime\/connection\/provider['"]/gms,
          ),
        ].flatMap((match) =>
          match[1]!
            .split(',')
            .map((specifier) => specifier.trim())
            .filter((specifier) => specifier && !specifier.startsWith('type '))
            .map((specifier) => specifier.split(/\s+as\s+/)[0]!.trim())
            .filter((name) => !exported.has(name))
            .map((name) => `${file}: ${name}`),
        )
      })
    expect(missing).toEqual([])
  })

  it('uses fill or scale changes instead of opacity fades when pressed', () => {
    const pressOpacityViolations = readdirSync(SOURCE_DIR, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .flatMap((file) => {
        const source = readFileSync(join(SOURCE_DIR, file), 'utf8')
        return [...source.matchAll(/opacity:\s*[^,}]*\bpressed\b|\bactiveOpacity\b/g)].map(
          (match) => {
            const line = source.slice(0, match.index).split('\n').length
            return `${file}:${line}`
          },
        )
      })
    expect(pressOpacityViolations).toEqual([])
  })
})
