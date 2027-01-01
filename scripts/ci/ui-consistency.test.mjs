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

// Browsers remove these APIs on a plain HTTP page, which is how phones and LAN clients open Dovo.
void test('desktop and web UI code works on a plain HTTP address', () => {
  const guardedFiles = [
    'packages/studio-ui/src/clipboard.ts',
    'packages/extension-tasks/src/browser/browser-pane.tsx',
  ]
  const violations = [...desktopUiRoots, 'packages/studio-core/src'].flatMap((dir) =>
    walkFiles(join(root, dir), ['.ts', '.tsx'], [testFilePattern])
      .filter(({ rel }) => !guardedFiles.includes(rel))
      .filter(({ full }) =>
        /navigator\.clipboard\??\s*\??\.(writeText|readText)|\bcrypto\.randomUUID\b/.test(
          readFileSync(full, 'utf8'),
        ),
      )
      .map(({ rel }) => rel),
  )
  assert.deepEqual(
    violations,
    [],
    'Use copyTextToClipboard or readTextFromClipboard, and randomUUID from @dovo/protocol',
  )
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
  assert.match(select, /\boverscroll-contain\b/, 'SelectContent must contain overscroll')

  const dialog = readFileSync(join(root, 'packages/web-ui/src/dialog.tsx'), 'utf8')
  assert.match(dialog, /\boverscroll-contain\b/, 'DialogContent must contain overscroll')

  const drawer = readFileSync(join(root, 'packages/web-ui/src/drawer.tsx'), 'utf8')
  assert.match(drawer, /\boverflow-hidden\b/, 'DrawerContent must clip outer shell overflow')
  assert.match(drawer, /\boverscroll-contain\b/, 'DrawerContent must contain overscroll')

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
    /100dvw 100dvh/,
    'theme.css page background should use 100dvw 100dvh instead of static 100vw 100vh',
  )
  assert.doesNotMatch(theme, /100vw 100vh/, 'theme.css must not regress to static 100vw 100vh')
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
    'apps/site/src/app/layers.css',
    'apps/site/src/app/primitives.css',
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

const fixedTextSize = /\btext-\[\d*\.?\d+(?:px|rem)\]/g
const paletteColor =
  /\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|decoration|divide|accent|caret|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g

// The theme preview draws a miniature app window, so its text is smaller than any label people read.
const miniaturePreview = 'packages/studio-shell/src/app-settings/appearance.tsx'
// People pick browser group colors by name, so these must not follow the theme.
const namedGroupColors = 'packages/extension-tasks/src/browser/browser-groups.tsx'

function classViolations(pattern, allowedFile) {
  return [...desktopUiRoots, 'packages/web-ui/src'].flatMap((dir) =>
    walkFiles(join(root, dir), ['.ts', '.tsx'], [testFilePattern])
      .filter(({ rel }) => rel !== allowedFile)
      .flatMap(({ full, rel }) =>
        (readFileSync(full, 'utf8').match(pattern) ?? []).map((match) => `${rel}: ${match}`),
      ),
  )
}

void test('desktop and web text uses the shared type scale', () => {
  assert.deepEqual('text-[11px] text-[0.625rem] text-[0.9em] text-micro'.match(fixedTextSize), [
    'text-[11px]',
    'text-[0.625rem]',
  ])
  assert.deepEqual(
    classViolations(fixedTextSize, miniaturePreview),
    [],
    'Use text-micro, text-xs, text-control or text-sm so labels follow the text size setting',
  )
})

void test('desktop and web colors come from the theme', () => {
  assert.deepEqual(
    'text-amber-600 dark:bg-slate-400/20 text-status-warning bg-chart-1'.match(paletteColor),
    ['text-amber-600', 'bg-slate-400'],
  )
  assert.deepEqual(
    classViolations(paletteColor, namedGroupColors),
    [],
    'Use status-*, chart-* or surface tokens so custom themes and contrast settings apply',
  )
})

void test('spacing variables name a step that exists in the design scale', () => {
  const scale = readFileSync(join(root, 'packages/design/src/kernel/constants.ts'), 'utf8')
  const steps = scale.match(/SPACING_STEPS = \{([^}]*)\}/)?.[1] ?? ''
  const known = new Set(
    [...steps.matchAll(/^\s*([\d.]+):/gm)].map(([, step]) => step.replace('.', '_')),
  )
  assert.ok(known.has('2_5') && !known.has('7'), 'Read the spacing scale from the design kernel')
  const violations = [...desktopUiRoots, 'packages/web-ui/src'].flatMap((dir) =>
    walkFiles(join(root, dir), ['.css', '.ts', '.tsx'], [testFilePattern]).flatMap(
      ({ full, rel }) =>
        [...readFileSync(full, 'utf8').matchAll(/var\(--space-(\d+(?:_\d+)?)/g)]
          .filter(([, step]) => !known.has(step))
          .map(([match]) => `${rel}: ${match})`),
    ),
  )
  assert.deepEqual(violations, [], 'An unknown step makes the browser drop the whole declaration')
})

const translatedAccessibleName = /aria-label=\{[^{}]*?uiText\(\s*'([^']+)'/g
const labelSelector = /\[aria-label[*^$]?=\\?['"]([^'"\\]+)\\?['"]\]/g

void test('styles do not select an element by a label that is translated', () => {
  const labels = (pattern, text) => [...text.matchAll(pattern)].map(([, label]) => label)
  assert.deepEqual(labels(translatedAccessibleName, `<b aria-label={uiText('Close')} title="x">`), [
    'Close',
  ])
  assert.deepEqual(labels(labelSelector, `.bar [aria-label='Close'] {}`), ['Close'])
  const translated = new Set()
  const selected = []
  for (const dir of desktopUiRoots)
    for (const { full, rel } of walkFiles(join(root, dir), ['.css', '.tsx'], [testFilePattern])) {
      const text = readFileSync(full, 'utf8')
      if (rel.endsWith('.tsx'))
        for (const label of labels(translatedAccessibleName, text)) translated.add(label)
      else for (const label of labels(labelSelector, text)) selected.push(`${rel}: ${label}`)
    }
  assert.ok(translated.size > 100 && selected.length > 0, 'Read both labels and selectors')
  assert.deepEqual(
    selected.filter((entry) => translated.has(entry.slice(entry.indexOf(': ') + 2))),
    [],
    'Use a class or data attribute; the label changes with the interface language',
  )
})

// Tailwind drops a class whose colour is unknown, so the element silently loses its colour.
void test('desktop and web UI colour classes name a colour from the theme', () => {
  const theme = readFileSync(join(root, 'packages/web-ui/src/theme.css'), 'utf8')
  const known = new Set([...theme.matchAll(/--color-([a-z0-9-]+)\s*:/g)].map(([, name]) => name))
  const colourClass =
    /(?<![\w-])(?:text|bg|border|ring|outline|fill|stroke|divide|from|to|via|accent)-((?:ink|surface|status|control|accent)-[a-z0-9]+(?:-[a-z0-9]+)*)(?![\w-])/g
  const unknownColours = (source) =>
    [...source.matchAll(colourClass)].filter(([, name]) => !known.has(name)).map(([name]) => name)
  assert.deepEqual(unknownColours('text-status-warning bg-control-hover/70'), [])
  assert.deepEqual(unknownColours('text-status-warning-fg'), ['text-status-warning-fg'])
  const violations = [...desktopUiRoots, 'packages/web-ui/src'].flatMap((dir) =>
    walkFiles(join(root, dir), ['.tsx'], [testFilePattern]).flatMap(({ full, rel }) =>
      unknownColours(readFileSync(full, 'utf8')).map((name) => `${rel}: ${name}`),
    ),
  )
  assert.deepEqual(violations, [], 'Use a --color-* name from packages/web-ui/src/theme.css')
})

function readJsxTagEnd(source, start) {
  let i = start
  let braceDepth = 0
  let quote = null
  while (i < source.length) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') {
        i += 2
        continue
      }
      if (ch === quote) quote = null
      i += 1
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      i += 1
      continue
    }
    if (ch === '{') {
      braceDepth += 1
      i += 1
      continue
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1)
      i += 1
      continue
    }
    if (braceDepth === 0 && ch === '>') return i + 1
    i += 1
  }
  return -1
}

function findNestedDialogScrollers(source) {
  const hits = []
  const opener = /<DialogContent\b/g
  const verticalScroll = /\boverflow-(?:y-)?auto\b/
  for (let match = opener.exec(source); match; match = opener.exec(source)) {
    const openEnd = readJsxTagEnd(source, match.index)
    if (openEnd === -1) break
    const closeIndex = source.indexOf('</DialogContent>', openEnd)
    if (closeIndex === -1) break
    opener.lastIndex = closeIndex + '</DialogContent>'.length
    const attrs = source.slice(match.index, openEnd)
    if (/\boverflow-hidden\b/.test(attrs)) continue
    const body = source.slice(openEnd, closeIndex)
    for (const inner of body.matchAll(/className=[^\n>]*\boverflow-(?:y-)?auto\b[^\n>]*/g)) {
      if (!verticalScroll.test(inner[0])) continue
      const line = source.slice(0, openEnd + inner.index).split('\n').length
      hits.push(line)
    }
  }
  return hits
}

void test('desktop and web DialogContent containers do not nest vertical scrollers', () => {
  assert.deepEqual(
    findNestedDialogScrollers(
      `<DialogContent className="max-w-lg">\n  <div className="max-h-60 overflow-y-auto" />\n</DialogContent>`,
    ),
    [2],
  )
  assert.deepEqual(
    findNestedDialogScrollers(
      `<DialogContent className="flex max-w-lg flex-col overflow-hidden">\n  <div className="min-h-0 flex-1 overflow-y-auto" />\n</DialogContent>`,
    ),
    [],
  )
  assert.deepEqual(
    findNestedDialogScrollers(
      `<DialogContent className="max-w-lg">\n  <pre className="overflow-x-auto" />\n</DialogContent>`,
    ),
    [],
  )

  const violations = desktopUiRoots.flatMap((dir) =>
    walkFiles(join(root, dir), ['.tsx'], [testFilePattern]).flatMap(({ full, rel }) =>
      findNestedDialogScrollers(readFileSync(full, 'utf8')).map((line) => `${rel}:${line}`),
    ),
  )
  assert.deepEqual(
    violations,
    [],
    'DialogContent defaults to overflow-y-auto; either add flex flex-col overflow-hidden with one min-h-0 flex-1 scroller or remove the inner vertical overflow',
  )
})

function findFixedHeightVerticalScrollboxes(source) {
  const hits = []
  const classAttr = /className=(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\})/g
  for (const match of source.matchAll(classAttr)) {
    const classes = match[1] ?? match[2] ?? match[3] ?? ''
    const isContainedOverlay =
      /\b(?:absolute|fixed)\b/.test(classes) && /\boverscroll-contain\b/.test(classes)
    if (
      !isContainedOverlay &&
      /\bmax-h-(?:\d+|\[[^\]]+\])\b/.test(classes) &&
      /\boverflow-(?:y-)?auto\b/.test(classes)
    ) {
      hits.push(source.slice(0, match.index).split('\n').length)
    }
  }
  return hits
}

void test('embedded desktop panels do not nest fixed-height vertical scrollboxes inside scrollable hosts', () => {
  assert.deepEqual(
    findFixedHeightVerticalScrollboxes(`<pre className="max-h-64 overflow-auto" />`),
    [1],
  )
  assert.deepEqual(findFixedHeightVerticalScrollboxes(`<pre className="overflow-x-auto" />`), [])
  assert.deepEqual(
    findFixedHeightVerticalScrollboxes(
      `<ul className="absolute bottom-full max-h-[min(10rem,40dvh)] overflow-y-auto overscroll-contain" />`,
    ),
    [],
  )

  const embeddedFiles = [
    'packages/extension-tasks/src/chat/sharing-panel.tsx',
    'packages/extension-tasks/src/chat/artifact-feed.tsx',
    'packages/extension-tasks/src/browser/physical-controls.tsx',
    'packages/extension-tasks/src/browser/browser-bookmark-sync.tsx',
    'packages/extension-tasks/src/studio-extensions/action.tsx',
    'packages/extension-tasks/src/files/git-graph-view.tsx',
    'packages/studio-ui/src/review/review-guide.tsx',
    'packages/extension-tasks/src/review/review-annotation-tray.tsx',
    'packages/extension-scm/src/pulls/detail/code-review.tsx',
    'packages/extension-scm/src/pulls/detail/revision-comparison.tsx',
    'packages/extension-tasks/src/chat/thread/review-findings.tsx',
    'packages/extension-tasks/src/chat/thread/response-action-card.tsx',
    'packages/extension-tasks/src/chat/thread/task-activity.tsx',
    'packages/extension-tasks/src/detail/native-agent-thread.tsx',
    'packages/extension-tasks/src/detail/active-subagents-strip.tsx',
    'packages/extension-tasks/src/detail/execution-graph-panel.tsx',
    'packages/extension-tasks/src/detail/task-agent-lineage.tsx',
    'packages/extension-tasks/src/detail/leapfrog-controls.tsx',
    'packages/extension-runtime/src/activity.tsx',
    'packages/extension-tasks/src/bots/bot-memory.tsx',
    'packages/extension-tasks/src/bots/bot-skill-proposals.tsx',
    'packages/extension-tasks/src/bots/bot-template-gallery.tsx',
    'packages/studio-shell/src/app-settings/launcher.tsx',
    'packages/studio-shell/src/launcher-devtools.tsx',
    'packages/studio-shell/src/launcher-agent.tsx',
    'packages/extension-runtime/src/command-settings.tsx',
    'packages/extension-runtime/src/locked-use/locked-use-panel.tsx',
    'packages/studio-ui/src/harness-updates.tsx',
    'packages/extension-agents/src/harness-instructions.tsx',
    'packages/extension-agents/src/acp-registry.tsx',
    'packages/extension-jobs/src/automation-detail.tsx',
    'packages/studio-ui/src/components/ai-elements/mdx-ui-blocks.tsx',
    'packages/extension-tasks/src/chat/inline-diff-card.tsx',
    'packages/extension-tasks/src/decision-deck/decision-card.tsx',
    'packages/extension-tasks/src/sovereign-apps/sovereign-app-view.tsx',
    'packages/extension-tasks/src/files/saved-file-diff.tsx',
    'packages/extension-tasks/src/files/rich-data-viewers.tsx',
    'packages/extension-tasks/src/bots/rooms/bot-rooms-panel.tsx',
    'packages/studio-shell/src/app-settings/governance/local-apps.tsx',
    'packages/extension-tasks/src/dialogs/round3-4-settings-panels.tsx',
    'packages/extension-runtime/src/desktop-viewer.tsx',
    'packages/extension-tasks/src/chat/thread/preparation-progress.tsx',
  ]
  const violations = embeddedFiles.flatMap((rel) =>
    findFixedHeightVerticalScrollboxes(readFileSync(join(root, rel), 'utf8')).map(
      (line) => `${rel}:${line}`,
    ),
  )
  assert.deepEqual(
    violations,
    [],
    'Remove fixed max-h-* vertical scrollboxes from panels that already live inside scrollable dialogs, panes, or settings pages',
  )
})

function findWholeScrollDialogs(source) {
  const hits = []
  const opener = /<DialogContent\b/g
  for (let match = opener.exec(source); match; match = opener.exec(source)) {
    const openEnd = readJsxTagEnd(source, match.index)
    if (openEnd === -1) break
    opener.lastIndex = openEnd
    const tag = source.slice(match.index, openEnd)
    if (/\boverflow-(?:y-)?auto\b/.test(tag) || /\bmax-h-\[[^\]]*\d+vh\b/.test(tag)) {
      hits.push(source.slice(0, match.index).split('\n').length)
    }
  }
  return hits
}

void test('audited desktop and web dialogs pin headers and footers with flex-col overflow-hidden and dvh', () => {
  assert.deepEqual(
    findWholeScrollDialogs(`<DialogContent className="max-h-[85vh] overflow-y-auto">`),
    [1],
  )
  assert.deepEqual(
    findWholeScrollDialogs(
      `<DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">`,
    ),
    [],
  )

  const auditedDialogFiles = [
    'packages/extension-tasks/src/review/local-commit-picker.tsx',
    'packages/extension-tasks/src/chat/composer/thread-context-picker.tsx',
    'packages/extension-tasks/src/bots/bot-settings.tsx',
    'packages/extension-tasks/src/bots/bot-work-summary.tsx',
    'packages/extension-tasks/src/bots/bot-create-dialog.tsx',
    'packages/extension-scm/src/pulls/list/create.tsx',
    'packages/extension-scm/src/work/work-form.tsx',
    'packages/extension-tasks/src/dialogs/harness-dialog.tsx',
    'packages/extension-tasks/src/dialogs/continue-elsewhere-dialog.tsx',
    'packages/extension-tasks/src/chat/thread/thread-action-editor.tsx',
    'packages/extension-tasks/src/chat/thread/automation-action-review.tsx',
    'packages/extension-tasks/src/chat/thread/response-action-card.tsx',
    'packages/extension-tasks/src/race/model-race-dialog.tsx',
    'packages/studio-ui/src/resources/mcp-editor.tsx',
    'packages/extension-tasks/src/resources/mcp-editor.tsx',
    'packages/studio-ui/src/resources/skill-editor.tsx',
    'packages/studio-ui/src/resources/mcp-presets.tsx',
    'packages/studio-shell/src/report-problem/report-problem-dialog.tsx',
    'packages/studio-shell/src/app-settings/licenses.tsx',
    'packages/extension-tasks/src/browser/browser-element-feedback.tsx',
    'packages/extension-tasks/src/browser/browser-workflow.tsx',
    'packages/extension-tasks/src/browser/browser-contact.tsx',
    'packages/extension-tasks/src/browser/browser-payment.tsx',
    'packages/extension-tasks/src/browser/browser-web-apps.tsx',
    'packages/extension-tasks/src/browser/protocol-capture-action.tsx',
    'packages/extension-tasks/src/browser/shared-browser-actions.tsx',
    'packages/extension-runtime/src/computer-updates.tsx',
    'packages/extension-runtime/src/linux-setup-guide.tsx',
    'packages/extension-runtime/src/locked-use/quick-unlock-dialog.tsx',
    'packages/extension-runtime/src/saved-actions.tsx',
    'packages/extension-runtime/src/view.tsx',
    'packages/extension-scm/src/connections/forge-connections.tsx',
    'packages/extension-scm/src/connections/jira-binding.tsx',
    'packages/extension-scm/src/connections/projects-menu.tsx',
    'packages/extension-scm/src/connections/projects-settings.tsx',
    'packages/extension-scm/src/connections/project-deletion.tsx',
    'packages/extension-scm/src/pulls/list/view.tsx',
    'packages/extension-tasks/src/chat/thread/quote-selection.tsx',
    'packages/extension-tasks/src/chat/composer/image-ocr.tsx',
    'packages/studio-ui/src/resources/catalog-picker.tsx',
    'packages/extension-tasks/src/browser/browser-groups.tsx',
    'packages/extension-tasks/src/browser/browser-reader.tsx',
    'packages/extension-tasks/src/browser/bug-capsule-action.tsx',
    'packages/extension-tasks/src/dialogs/project-instructions-dialog.tsx',
    'packages/extension-scm/src/pulls/detail/code-review.tsx',
    'packages/extension-scm/src/work/linear-issues.tsx',
    'packages/extension-agents/src/agent-editor.tsx',
    'packages/extension-tasks/src/browser/browser-pane.tsx',
    'packages/extension-tasks/src/chat/composer/composer-workspace.tsx',
    'packages/extension-tasks/src/chat/composer/queue-templates.tsx',
    'packages/extension-tasks/src/chat/thread/task-evidence.tsx',
    'packages/extension-tasks/src/detail/checkpoint-review.tsx',
    'packages/extension-tasks/src/detail/task-context-menu.tsx',
    'packages/extension-scm/src/connections/repository-dialog.tsx',
    'packages/studio-ui/src/create-organization-dialog.tsx',
    'packages/studio-shell/src/app-settings/appearance.tsx',
    'packages/studio-shell/src/app-settings/reset-credits.tsx',
    'packages/extension-tasks/src/bots/orchestrator/preflight-dialog.tsx',
    'packages/extension-tasks/src/briefs/promote-to-brief-dialog.tsx',
    'packages/extension-tasks/src/chat/actions/suggest-routine.tsx',
    'packages/extension-tasks/src/chat/artifact-library-actions.tsx',
    'packages/extension-tasks/src/chat/thread/side-question.tsx',
    'packages/extension-tasks/src/dialogs/snooze-dialog.tsx',
    'packages/extension-tasks/src/list/archived-view.tsx',
    'packages/extension-tasks/src/list/section-order-dialog.tsx',
    'packages/extension-scm/src/connections/create-github.tsx',
    'packages/extension-scm/src/pulls/detail/ask-agent.tsx',
    'packages/extension-scm/src/work/work-task-links.tsx',
    'packages/extension-runtime/src/pairing-client.tsx',
    'packages/extension-jobs/src/view.tsx',
    'packages/extension-agents/src/resources/project-mcp-servers.tsx',
    'packages/extension-runtime/src/worktrees-view.tsx',
    'packages/extension-runtime/src/memory-view.tsx',
    'packages/extension-jobs/src/automation-detail.tsx',
    'packages/studio-shell/src/task-launcher-controls.tsx',
    'packages/extension-tasks/src/view.tsx',
    'packages/extension-tasks/src/bots/live-views-dialog.tsx',
    'packages/extension-tasks/src/terminal/terminal-rename.tsx',
    'packages/extension-tasks/src/terminal/terminal-close-dialog.tsx',
    'packages/extension-tasks/src/studio-extensions/components.tsx',
    'packages/extension-scm/src/work/content.tsx',
    'packages/extension-tasks/src/detail/rename-thread.tsx',
    'packages/extension-tasks/src/detail/task-branch-menu.tsx',
    'packages/extension-tasks/src/detail/task-waiting-panel.tsx',
    'packages/extension-scm/src/connections/project-transfer.tsx',
    'packages/extension-tasks/src/dialogs/task-search-dialog.tsx',
    'packages/extension-tasks/src/chat/sharing-panel.tsx',
    'packages/extension-tasks/src/chat/composer/chat-image-edit.tsx',
    'packages/extension-tasks/src/chat/composer/composer-command-dialog.tsx',
    'packages/extension-tasks/src/chat/thread/pull-link-actions.tsx',
    'packages/extension-tasks/src/chat/thread/message-queue.tsx',
    'packages/extension-tasks/src/chat/thread/tool-result-images.tsx',
    'packages/extension-tasks/src/chat/thread/task-message-response.tsx',
  ]
  const violations = auditedDialogFiles.flatMap((rel) =>
    findWholeScrollDialogs(readFileSync(join(root, rel), 'utf8')).map((line) => `${rel}:${line}`),
  )
  assert.deepEqual(
    violations,
    [],
    'Use flex max-h-[...dvh] flex-col overflow-hidden with a min-h-0 flex-1 overflow-y-auto body so dialog headers and footers stay pinned',
  )
})

function findUncappedPopovers(source) {
  const hits = []
  const opener = /<Popover\.Content\b/g
  for (let match = opener.exec(source); match; match = opener.exec(source)) {
    const openEnd = readJsxTagEnd(source, match.index)
    if (openEnd === -1) break
    opener.lastIndex = openEnd
    const tag = source.slice(match.index, openEnd)
    if (!tag.includes('var(--available-height)') || /\bmax-h-\[[^\]]*\d+vh\b/.test(tag)) {
      hits.push(source.slice(0, match.index).split('\n').length)
    }
  }
  return hits
}

void test('audited desktop and web popovers cap height with --available-height instead of static vh', () => {
  assert.deepEqual(findUncappedPopovers(`<Popover.Content className="z-50 w-72 p-2">`), [1])
  assert.deepEqual(
    findUncappedPopovers(`<Popover.Content className="z-50 max-h-[75vh] overflow-auto">`),
    [1],
  )
  assert.deepEqual(
    findUncappedPopovers(
      `<Popover.Content className="z-50 max-h-[min(75dvh,var(--available-height))] overflow-y-auto overscroll-contain">`,
    ),
    [],
  )

  const auditedPopoverFiles = [
    'packages/extension-tasks/src/chat/composer/composer.tsx',
    'packages/extension-scm/src/connections/projects-menu.tsx',
    'packages/extension-tasks/src/chat/composer/composer-project.tsx',
    'packages/studio-shell/src/appearance-switcher.tsx',
    'packages/extension-scm/src/connections/project-icon-settings.tsx',
    'packages/extension-runtime/src/bot-computer/bot-computer-tray.tsx',
    'packages/extension-tasks/src/bots/bot-computer-menu.tsx',
    'packages/extension-runtime/src/bot-computer/bot-computer-bar.tsx',
    'packages/studio-ui/src/settings-layout.tsx',
    'packages/extension-tasks/src/browser/browser-site-controls.tsx',
    'packages/extension-tasks/src/browser/physical-controls.tsx',
    'packages/extension-tasks/src/browser/device-deployment.tsx',
    'packages/extension-tasks/src/browser/design-token-popover.tsx',
    'packages/extension-scm/src/work/jira-toolbar.tsx',
    'packages/studio-ui/src/settings-scope-page.tsx',
    'packages/studio-shell/src/settings-nav.tsx',
    'packages/studio-shell/src/activity-bar.tsx',
    'packages/studio-shell/src/task-launcher.tsx',
    'packages/extension-runtime/src/computer-settings/preference-layers.tsx',
    'packages/extension-tasks/src/browser/browser-history-button.tsx',
    'packages/extension-tasks/src/chat/composer/composer-workspace.tsx',
    'packages/extension-tasks/src/list/thread-display-options.tsx',
    'packages/extension-tasks/src/detail/thread-tools-menu.tsx',
    'packages/extension-tasks/src/unified/workspace-input.tsx',
    'packages/extension-tasks/src/chat/daily-ergonomics-ui.tsx',
  ]
  const violations = auditedPopoverFiles.flatMap((rel) =>
    findUncappedPopovers(readFileSync(join(root, rel), 'utf8')).map((line) => `${rel}:${line}`),
  )
  assert.deepEqual(
    violations,
    [],
    'Cap floating Popover.Content overlays to var(--available-height) so they never clip off shorter viewports',
  )

  const menuSource = readFileSync(
    join(root, 'packages/studio-ui/src/components/ui/menu.tsx'),
    'utf8',
  )
  assert.match(
    menuSource,
    /max-h-\[var\(--available-height\)\]/,
    'menuContentClassName must cap height with --available-height',
  )
  assert.match(
    menuSource,
    /\boverflow-y-auto\b/,
    'menuContentClassName must scroll vertically when capped',
  )
  assert.match(menuSource, /\boverscroll-contain\b/, 'menuContentClassName must contain overscroll')

  const settingSource = readFileSync(
    join(root, 'packages/studio-ui/src/setting-source.tsx'),
    'utf8',
  )
  assert.match(
    settingSource,
    /var\(--available-height\)/,
    'SettingSource popover must cap height with --available-height',
  )
  assert.match(
    settingSource,
    /\boverscroll-contain\b/,
    'SettingSource popover must contain overscroll',
  )
  assert.doesNotMatch(settingSource, /\b\d+vh\b/, 'SettingSource popover must not use static vh')

  const baseCss = readFileSync(join(root, 'packages/studio-ui/src/styles/base.css'), 'utf8')
  assert.doesNotMatch(
    baseCss,
    /max-height:\s*\d+vh\b/,
    'base.css markdown table scroller should use dvh instead of static vh',
  )

  const auditedMenuFiles = [
    'packages/studio-shell/src/activity-bar.tsx',
    'packages/extension-tasks/src/browser/browser-extensions.tsx',
    'packages/extension-tasks/src/chat/composer/composer-sandbox.tsx',
    'packages/extension-tasks/src/chat/composer/composer-workspace.tsx',
    'packages/extension-tasks/src/chat/composer/composer.tsx',
    'packages/extension-tasks/src/review/changes-menu.tsx',
    'packages/extension-tasks/src/review/code-review-report.tsx',
    'packages/extension-tasks/src/chat/actions/retry-turn.tsx',
    'packages/extension-scm/src/connections/repository-actions.tsx',
    'packages/extension-tasks/src/detail/task-branch-menu.tsx',
    'packages/extension-tasks/src/detail/task-project-actions.tsx',
    'packages/studio-ui/src/composer-settings-controls.tsx',
    'packages/studio-ui/src/repository-open-items.tsx',
    'packages/extension-scm/src/work/content.tsx',
    'packages/extension-scm/src/connections/projects-menu.tsx',
    'packages/extension-scm/src/connections/directory-picker.tsx',
    'packages/extension-scm/src/pulls/list/start-task.tsx',
    'packages/extension-scm/src/pulls/list/row.tsx',
    'packages/extension-scm/src/pulls/list/actions.tsx',
    'packages/extension-jobs/src/automation-detail.tsx',
    'packages/extension-runtime/src/pairing-client.tsx',
    'packages/extension-tasks/src/studio-extensions/components.tsx',
    'packages/extension-tasks/src/chat/artifacts.tsx',
    'packages/extension-tasks/src/chat/artifact-library-actions.tsx',
    'packages/extension-tasks/src/browser/browser-tab-row.tsx',
    'packages/extension-tasks/src/browser/browser-pane.tsx',
    'packages/extension-tasks/src/browser/device-list.tsx',
    'packages/extension-tasks/src/terminal/terminal-session.tsx',
    'packages/extension-tasks/src/terminal/terminal-context-menu.tsx',
    'packages/extension-tasks/src/chat/thread/thread-link-menu.tsx',
    'packages/extension-tasks/src/chat/thread/task-message-response.tsx',
    'packages/extension-tasks/src/chat/thread/side-question.tsx',
    'packages/extension-tasks/src/list/task-row.tsx',
    'packages/extension-tasks/src/list/task-list.tsx',
    'packages/extension-tasks/src/list/nested-threads.tsx',
    'packages/extension-tasks/src/bots/bot-strip.tsx',
    'packages/extension-tasks/src/detail/right-pane-tabs.tsx',
    'packages/extension-tasks/src/detail/task-project-panel.tsx',
    'packages/extension-tasks/src/detail/task-lifecycle-actions.tsx',
  ]
  const findUncappedMenus = (source) => {
    const hits = []
    const opener = /<(?:DropdownMenu|ContextMenu)\.(?:Sub)?Content\b|<Menu(?:Sub)?Content\b/g
    for (let match = opener.exec(source); match; match = opener.exec(source)) {
      const openEnd = readJsxTagEnd(source, match.index)
      if (openEnd === -1) break
      opener.lastIndex = openEnd
      const tag = source.slice(match.index, openEnd)
      if (/^<Menu(?:Sub)?Content\b/.test(tag)) {
        if (/\bmax-h-(?:\d+|\[[^\]]*\d+vh)/.test(tag)) {
          hits.push(source.slice(0, match.index).split('\n').length)
        }
        continue
      }
      if (!tag.includes('var(--available-height)') || !tag.includes('overscroll-contain')) {
        hits.push(source.slice(0, match.index).split('\n').length)
      }
    }
    return hits
  }
  assert.deepEqual(findUncappedMenus(`<DropdownMenu.Content className="z-50 w-72 p-1">`), [1])
  assert.deepEqual(findUncappedMenus(`<MenuSubContent className="max-h-72 overflow-y-auto">`), [1])
  assert.deepEqual(
    findUncappedMenus(
      `<DropdownMenu.Content className="z-50 max-h-[var(--available-height)] overflow-y-auto overscroll-contain">`,
    ),
    [],
  )
  const menuViolations = auditedMenuFiles.flatMap((rel) =>
    findUncappedMenus(readFileSync(join(root, rel), 'utf8')).map((line) => `${rel}:${line}`),
  )
  assert.deepEqual(
    menuViolations,
    [],
    'Cap floating DropdownMenu/ContextMenu/MenuSubContent overlays with var(--available-height) and overscroll-contain',
  )

  for (const rel of [
    'packages/extension-tasks/src/studio-extensions/source-access.tsx',
    'packages/extension-tasks/src/dashboards/view.tsx',
    'packages/extension-tasks/src/detail/task-context-menu.tsx',
  ]) {
    const source = readFileSync(join(root, rel), 'utf8')
    assert.match(source, /var\(--available-height/, `${rel} menu class must cap height`)
    assert.match(source, /\boverscroll-contain\b/, `${rel} menu class must contain overscroll`)
  }
})

void test('desktop, web, and embedded surfaces use dvh units, overscroll-contain, and focus/touch guards', () => {
  const messageResponse = readFileSync(
    join(root, 'packages/studio-ui/src/components/ai-elements/message-response-impl.tsx'),
    'utf8',
  )
  assert.doesNotMatch(messageResponse, /65vh/, 'Use 65dvh instead of static 65vh for table cap')

  for (const rel of [
    'packages/studio-shell/src/task-launcher-window.tsx',
    'apps/desktop/src/input-preview.tsx',
    'packages/extension-tasks/src/thread-share.tsx',
    'packages/extension-runtime/src/desktop-viewer.tsx',
  ]) {
    const source = readFileSync(join(root, rel), 'utf8')
    assert.doesNotMatch(
      source,
      /\bh-screen\b/,
      `${rel} should use h-dvh instead of static h-screen`,
    )
  }

  const browserViewer = readFileSync(
    join(root, 'packages/protocol/src/browser-viewer.html'),
    'utf8',
  )
  assert.doesNotMatch(browserViewer, /max-height:\s*(?:60|40)vh\b/)
  assert.match(browserViewer, /overscroll-behavior:\s*contain/)

  const a2uiCss = readFileSync(join(root, 'packages/a2ui/src/style.css'), 'utf8')
  assert.match(a2uiCss, /\.a2ui-modal\s*\{[^}]*overscroll-behavior:\s*contain/s)
  assert.match(a2uiCss, /min\(480px,\s*65dvh\)/)

  const artifactDovoUi = readFileSync(
    join(root, 'packages/runtime/src/artifacts/dovo-ui/dovo-ui-module.js'),
    'utf8',
  )
  assert.match(artifactDovoUi, /min\(320px, 50dvh\)/)
  assert.match(artifactDovoUi, /overscrollBehavior:\s*'contain'/)

  const richUi = readFileSync(
    join(root, 'packages/studio-ui/src/components/ai-elements/rich-ui-blocks.tsx'),
    'utf8',
  )
  assert.match(richUi, /\bpointer-coarse:opacity-100\b/)
  assert.match(richUi, /\boverscroll-contain\b/)
  assert.match(richUi, /event\.key !== 'Tab'/)

  for (const rel of [
    'packages/studio-ui/src/components/ai-elements/queue.tsx',
    'packages/studio-ui/src/review/organize-review.tsx',
    'packages/extension-tasks/src/chat/composer/file-mentions.tsx',
    'packages/extension-tasks/src/chat/thread/watch-message.tsx',
    'packages/extension-tasks/src/chat/thread/native-todos.tsx',
    'packages/extension-tasks/src/bots/orchestrator/supervision-strip.tsx',
    'packages/extension-tasks/src/review/review-pane.tsx',
    'packages/extension-tasks/src/chat/thread/context-meter.tsx',
    'apps/desktop/src/shadow-pair-panel.tsx',
  ]) {
    const source = readFileSync(join(root, rel), 'utf8')
    assert.match(
      source,
      /\boverscroll-contain\b/,
      `${rel} scrollable surface must contain overscroll`,
    )
  }
})

function findRawTextareas(source) {
  const hits = []
  for (const match of source.matchAll(/<textarea\b/g)) {
    hits.push(source.slice(0, match.index).split('\n').length)
  }
  return hits
}

void test('audited desktop and web forms use shared Textarea instead of raw textarea elements', () => {
  assert.deepEqual(findRawTextareas(`<textarea className="w-full" />`), [1])
  assert.deepEqual(findRawTextareas(`<Textarea className="text-xs" />`), [])

  const auditedTextareaFiles = [
    'packages/extension-tasks/src/chat/thread/quote-selection.tsx',
    'packages/extension-tasks/src/chat/composer/image-ocr.tsx',
    'packages/extension-tasks/src/browser/browser-element-feedback.tsx',
    'packages/extension-tasks/src/browser/browser-workflow.tsx',
    'packages/extension-scm/src/pulls/detail/artifacts.tsx',
    'packages/extension-jobs/src/run-audit.tsx',
    'packages/extension-tasks/src/chat/thread/task-questions.tsx',
    'packages/extension-tasks/src/chat/composer/composer-draft-recovery.tsx',
    'packages/extension-tasks/src/chat/composer/composer-dictation.tsx',
    'packages/studio-shell/src/dictation-notice.tsx',
    'packages/studio-shell/src/task-launcher.tsx',
    'packages/studio-shell/src/launcher-devtools.tsx',
    'packages/studio-shell/src/launcher-comparison.tsx',
    'packages/studio-shell/src/launcher-project.tsx',
    'packages/studio-shell/src/launcher-template.tsx',
    'packages/studio-shell/src/launcher-agent.tsx',
    'packages/studio-shell/src/launcher-clipboard-history.tsx',
    'packages/studio-shell/src/launcher-dictation.tsx',
    'packages/studio-shell/src/launcher-notes.tsx',
    'packages/studio-shell/src/desktop-palette-view.tsx',
    'packages/studio-shell/src/quick-ai.tsx',
  ]
  const violations = auditedTextareaFiles.flatMap((rel) =>
    findRawTextareas(readFileSync(join(root, rel), 'utf8')).map((line) => `${rel}:${line}`),
  )
  assert.deepEqual(
    violations,
    [],
    'Use shared Textarea from @dovo/studio-ui so focus rings, high-contrast tokens, and skin surfaces stay consistent',
  )
})

function findRawTextInputs(source) {
  const hits = []
  const opener = /<input\b/g
  const nonTextType = /\btype\s*=\s*["'](?:file|range|radio|hidden|color|checkbox)["']/
  for (let match = opener.exec(source); match; match = opener.exec(source)) {
    const openEnd = readJsxTagEnd(source, match.index)
    if (openEnd === -1) break
    opener.lastIndex = openEnd
    const tag = source.slice(match.index, openEnd)
    if (nonTextType.test(tag)) continue
    hits.push(source.slice(0, match.index).split('\n').length)
  }
  return hits
}

void test('audited desktop and web forms use shared Input instead of raw text/search/password/number input elements', () => {
  assert.deepEqual(findRawTextInputs(`<input type="search" className="w-full" />`), [1])
  assert.deepEqual(findRawTextInputs(`<input className="w-full" />`), [1])
  assert.deepEqual(findRawTextInputs(`<input type="file" className="sr-only" />`), [])
  assert.deepEqual(findRawTextInputs(`<Input type="search" className="h-7" />`), [])

  const auditedInputFiles = [
    'packages/studio-ui/src/components/ai-elements/mdx-dynamic-blocks.tsx',
    'packages/extension-tasks/src/browser/browser-pdf-annotator.tsx',
    'packages/extension-tasks/src/browser/browser-site-controls.tsx',
    'packages/extension-tasks/src/chat/competitive-workspace-ui.tsx',
    'packages/extension-tasks/src/chat/composer/composer-project.tsx',
    'packages/extension-tasks/src/chat/thread/chat-thread.tsx',
    'packages/extension-tasks/src/chat/thread/plan-approval.tsx',
    'packages/extension-tasks/src/chat/thread/task-secure-inputs.tsx',
    'packages/extension-tasks/src/detail/leapfrog-controls.tsx',
    'packages/extension-tasks/src/detail/subagent-row.tsx',
    'packages/extension-tasks/src/dialogs/welcome-cli-setup.tsx',
    'packages/extension-tasks/src/review/review-pane.tsx',
    'packages/extension-tasks/src/terminal/terminal-find-bar.tsx',
    'packages/extension-tasks/src/terminal/terminal-pane.tsx',
    'packages/extension-runtime/src/desktop-viewer.tsx',
    'packages/extension-runtime/src/power-tools-settings.tsx',
    'packages/extension-jobs/src/automation-builder-chat.tsx',
  ]
  const violations = auditedInputFiles.flatMap((rel) =>
    findRawTextInputs(readFileSync(join(root, rel), 'utf8')).map((line) => `${rel}:${line}`),
  )
  assert.deepEqual(
    violations,
    [],
    'Use shared Input from @dovo/studio-ui or @dovo/web-ui/input so focus rings, high-contrast tokens, and skin surfaces stay consistent',
  )
})
