import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { test } from 'node:test'

const root = resolve(import.meta.dirname, '../..')

function walkFiles(directory, extensions, excluded = []) {
  const results = []
  if (!existsSync(directory)) return results
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    const rel = relative(root, full).replaceAll('\\', '/')
    if (excluded.some((pattern) => pattern.test(rel))) continue
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, extensions, excluded))
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push({ full, rel })
    }
  }
  return results
}

const desktopUiRoots = [
  'packages/studio-ui/src',
  'packages/studio-shell/src',
  'packages/extension-agents/src',
  'packages/extension-jobs/src',
  'packages/extension-runtime/src',
  'packages/extension-scm/src',
  'packages/extension-tasks/src',
  'apps/desktop/src',
  'apps/web/src',
]

const testFilePattern = /\.(test|spec|stories)\.[cm]?[jt]sx?$/

void test('desktop and web UI code uses Studio confirmations instead of native window dialogs', () => {
  const violations = []
  for (const dir of desktopUiRoots) {
    for (const { full, rel } of walkFiles(join(root, dir), ['.ts', '.tsx'], [testFilePattern])) {
      const source = readFileSync(full, 'utf8')
      if (/\bwindow\.(confirm|alert|prompt)\s*\(/.test(source)) violations.push(rel)
    }
  }
  assert.deepEqual(violations, [], 'Replace window.confirm/alert/prompt with useConfirmation')
})

void test('desktop and web UI code uses shared Checkbox instead of raw checkbox inputs', () => {
  const violations = []
  for (const dir of desktopUiRoots) {
    for (const { full, rel } of walkFiles(join(root, dir), ['.tsx'], [testFilePattern])) {
      const source = readFileSync(full, 'utf8')
      if (/<input\b[^>]*type=["']checkbox["']/s.test(source)) violations.push(rel)
    }
  }
  assert.deepEqual(
    violations,
    [],
    'Use @dovo/studio-ui Checkbox instead of raw <input type="checkbox">',
  )
})

void test('desktop and web UI code uses shared Select instead of raw select elements', () => {
  const violations = []
  for (const dir of desktopUiRoots) {
    for (const { full, rel } of walkFiles(join(root, dir), ['.tsx'], [testFilePattern])) {
      const source = readFileSync(full, 'utf8')
      if (/<select\b/.test(source)) violations.push(rel)
    }
  }
  assert.deepEqual(violations, [], 'Use @dovo/studio-ui Select instead of raw <select>')
})

void test('mobile feature code uses Dovo Switch and SafeModal wrappers instead of raw react-native imports', () => {
  const violations = []
  const excluded = [testFilePattern, /^apps\/mobile\/src\/ui\//, /^apps\/mobile\/src\/catalog\//]
  for (const { full, rel } of walkFiles(join(root, 'apps/mobile/src'), ['.ts', '.tsx'], excluded)) {
    const source = readFileSync(full, 'utf8')
    for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]react-native['"]/gs)) {
      const names = match[1].split(',').map((part) => part.trim().split(/\s+as\s+/)[0])
      if (names.includes('Switch')) violations.push(`${rel} (Switch)`)
      if (names.includes('Modal')) violations.push(`${rel} (Modal)`)
    }
  }
  assert.deepEqual(
    violations,
    [],
    'Import Switch from ui/controls/switch and SafeModal from ui/layout/safe-modal',
  )
})

void test('mobile Action and SettingsAction rely on explicit destructive props rather than English text regexes', () => {
  for (const rel of [
    'apps/mobile/src/ui/controls/action.tsx',
    'apps/mobile/src/screens/settings-controls.tsx',
  ]) {
    const source = readFileSync(join(root, rel), 'utf8')
    assert.equal(
      /\/\^\((?:Forget|Delete|Remove)/.test(source),
      false,
      `${rel} must not infer destructive actions from English label prefixes`,
    )
  }
})

void test('shared web-ui primitives preserve aligned heights, card radius, dialog close shape and error contrast', () => {
  const select = readFileSync(join(root, 'packages/web-ui/src/select.tsx'), 'utf8')
  assert.match(
    select,
    /data-slot="select-trigger"/,
    'SelectTrigger should bind to @layer primitives control height',
  )
  assert.doesNotMatch(select, /\bh-9\b/, 'SelectTrigger should not drift back to h-9')

  const card = readFileSync(join(root, 'packages/web-ui/src/card.tsx'), 'utf8')
  assert.match(
    card,
    /moduleVariants/,
    'Card should compose the closed Module primitive (--radius-card)',
  )

  const textarea = readFileSync(join(root, 'packages/web-ui/src/textarea.tsx'), 'utf8')
  assert.doesNotMatch(textarea, /\bshadow-sm\b/, 'Textarea should match flat Input styling')

  const theme = readFileSync(join(root, 'packages/web-ui/src/theme.css'), 'utf8')
  assert.match(
    theme,
    /--color-destructive-foreground:\s*var\(--status-danger-on-solid\)/,
    'Destructive buttons must use --status-danger-on-solid for contrast across all polarities',
  )
  assert.match(
    theme,
    /\[data-slot='select-trigger'\]:not\(\[data-size\]\)[\s\S]*?height:\s*var\(--control-h-md\)/,
    'SelectTrigger must lock to --control-h-md alongside Button and Input',
  )
  assert.doesNotMatch(
    theme,
    /\[data-dialog-close\]\s*\{[^}]*border-radius:\s*6px/s,
    'DialogClose should retain its circular rounded-full shape',
  )
})

void test('embedded HTML surfaces align with canonical Dovo accent and semantic danger colors', () => {
  const a2ui = readFileSync(join(root, 'packages/a2ui/src/style.css'), 'utf8')
  assert.doesNotMatch(a2ui, /#d44b4b/i, 'A2UI alerts should use var(--danger)')
  assert.match(
    a2ui,
    /--accent:\s*var\(--ink-accent\)/,
    'A2UI accent must bind to Tier 2 --ink-accent',
  )
  assert.match(
    a2ui,
    /--danger:\s*var\(--status-danger-ink\)/,
    'A2UI danger must bind to Tier 2 --status-danger-ink',
  )
  assert.doesNotMatch(
    a2ui,
    /#[0-9a-f]{3,8}\b/i,
    'A2UI stylesheet must contain zero hardcoded hex literals',
  )

  const imageEditor = readFileSync(
    join(root, 'packages/client-runtime/src/images/image-editor.ts'),
    'utf8',
  )
  assert.match(imageEditor, /--focus:#89bde3/i)
  assert.match(imageEditor, /--focus:#3565a1/i)

  const exportEditor = readFileSync(
    join(root, 'packages/protocol/src/conversation/artifact-export-editor.ts'),
    'utf8',
  )
  assert.doesNotMatch(exportEditor, /#d75050/i, 'Export editor should use var(--error)')
  assert.match(exportEditor, /--focus:#89bde3/i)
  assert.match(exportEditor, /--focus:#3565a1/i)
})

void test('zero-entropy stylesheets contain zero hardcoded colors, !important, :root:root, or sRGB color-mix', () => {
  const stylesheets = [
    'packages/web-ui/src/styles.css',
    'packages/web-ui/src/theme.css',
    'packages/web-ui/src/markdown.css',
    'packages/studio-ui/src/styles.css',
    'packages/studio-ui/src/styles/base.css',
    'packages/studio-ui/src/styles/shell-chrome.css',
    'packages/studio-ui/src/styles/browser.css',
    'packages/studio-ui/src/styles/workbench.css',
    'packages/studio-ui/src/styles/settings-and-views.css',
    'packages/studio-ui/src/styles/skins.css',
    'packages/extension-tasks/src/styles.css',
    'packages/a2ui/src/style.css',
    'apps/site/src/app/site.css',
  ]
  const violations = []
  for (const rel of stylesheets) {
    const css = readFileSync(join(root, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    if (/#[0-9a-f]{3,8}\b/i.test(css)) violations.push(`${rel}: hardcoded #hex`)
    if (/\brgba?\s*\(|\bhsla?\s*\(/i.test(css)) violations.push(`${rel}: hardcoded rgb/hsl`)
    if (/!important\b/i.test(css)) violations.push(`${rel}: !important`)
    if (/:root:root\b/.test(css)) violations.push(`${rel}: :root:root specificity hack`)
    if (/color-mix\s*\(\s*in\s+srgb\b/i.test(css)) violations.push(`${rel}: sRGB color-mix`)
  }
  assert.deepEqual(violations, [], 'Core stylesheets must remain strictly zero-entropy OKLCH')
})

void test('Tailwind v4 arbitrary var() size and width utilities include explicit length hints', () => {
  const violations = []
  for (const dir of [...desktopUiRoots, 'packages/web-ui/src']) {
    for (const { full, rel } of walkFiles(join(root, dir), ['.ts', '.tsx'], [testFilePattern])) {
      const source = readFileSync(full, 'utf8')
      if (/\btext-\[var\(--type-[^\]]*-size\)\]/.test(source))
        violations.push(`${rel}: untyped text-[var(--type-*-size)] compiles to color`)
      if (/\b(?:outline|border)-\[var\(--[^\]]*-width\)\]/.test(source))
        violations.push(`${rel}: untyped outline/border-[var(--*-width)] compiles to color`)
    }
  }
  assert.deepEqual(
    violations,
    [],
    'Use text-[length:var(--...)] and outline-[length:var(--...)] so Tailwind v4 emits font-size / outline-width instead of color',
  )
})

void test('desktop workspace sidebars avoid Tailwind bg-background utilities that override @layer layouts', () => {
  const violations = []
  for (const dir of desktopUiRoots) {
    for (const { full, rel } of walkFiles(join(root, dir), ['.tsx'], [testFilePattern])) {
      const source = readFileSync(full, 'utf8')
      if (/\bstudio-(?:task|navigation)-sidebar\b[^'"`\n]*\bbg-background\b/.test(source))
        violations.push(`${rel}: bg-background on desktop sidebar overrides recessed tray canvas`)
    }
  }
  assert.deepEqual(
    violations,
    [],
    'Let @layer layouts own sidebar backgrounds so the top chrome stays continuous across traffic lights',
  )
})
