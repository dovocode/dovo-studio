import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from '@babel/parser'
import { expect, it } from 'vite-plus/test'
import english from './interface-catalogs/en'

// The language setting covers navigation, settings labels and shared controls on desktop and web.
const root = fileURLToPath(new URL('../../', import.meta.url))
const alwaysTranslated = ['studio-shell/src', 'studio-ui/src', 'extension-agents/src']
const settingsPages = [
  'extension-jobs/src',
  'extension-runtime/src',
  'extension-scm/src',
  'extension-tasks/src',
]
const settingsComponent =
  /<(?:SettingRow|SettingsGroup|SettingsPage|SettingsSaveBar|SettingsScopePage)\b/
const copyProps = new Set(['aria-label', 'title', 'placeholder', 'label', 'alt'])
// Examples people type or paste, such as main or github.com, keep their exact spelling.
const example = /:\/\/|^\S*[/.]\S*$|^(?:main|dev|work|octocat|az login|default)$/

const translated = (text: string) =>
  Object.hasOwn(english, text) && /[a-z]{2}/i.test(text) && !example.test(text)

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) return files(path)
    return /\.tsx$/.test(path) && !/\.(?:test|stories)\./.test(path) ? [path] : []
  })
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {}
}

/** Part of a longer sentence stays literal: one translated word inside it would read wrong. */
function wholeLabel(children: unknown) {
  const content = (Array.isArray(children) ? children.map(object) : []).filter(
    (child) =>
      child.type === 'JSXExpressionContainer' ||
      (child.type === 'JSXText' && String(child.value).trim()),
  )
  return content.length === 1 && content[0]?.type === 'JSXText'
    ? String(content[0].value)
        .replace(/\s*\n\s*/g, ' ')
        .trim()
    : undefined
}

function literalCopy(source: string) {
  const found: string[] = []
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit)
    const node = object(value)
    if (typeof node.type !== 'string' || node.type === 'ClassDeclaration') return
    if (node.type === 'JSXElement') {
      const tag = object(object(node.openingElement).name).name
      if (tag === 'code' || tag === 'kbd' || tag === 'pre') return
      const label = wholeLabel(node.children)
      if (label) found.push(label)
    }
    const attribute = object(node.value)
    if (
      node.type === 'JSXAttribute' &&
      copyProps.has(String(object(node.name).name)) &&
      typeof attribute.value === 'string'
    )
      found.push(attribute.value)
    for (const [key, child] of Object.entries(node)) if (key !== 'loc') visit(child)
  }
  visit(parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program)
  return found.filter(translated)
}

it('finds copy that skips its translation and leaves examples alone', () => {
  expect(literalCopy(`<Button title="Cancel">Save changes</Button>`)).toEqual([
    'Save changes',
    'Cancel',
  ])
  expect(
    literalCopy(`<Input placeholder="main" title={uiText('Cancel')}>{uiText('Save')}</Input>`),
  ).toEqual([])
})

it('leaves part of a longer sentence alone', () => {
  expect(literalCopy(`<p>{count} files, Open</p>`)).toEqual([])
  expect(literalCopy(`<Button><Icon /> Open</Button>`)).toEqual(['Open'])
})

it('shows navigation, settings and shared controls in the chosen language', () => {
  const covered = [
    ...alwaysTranslated.flatMap((dir) => files(root + dir)),
    ...settingsPages
      .flatMap((dir) => files(root + dir))
      .filter((file) => settingsComponent.test(readFileSync(file, 'utf8'))),
  ]
  const skipped = covered.flatMap((file) =>
    literalCopy(readFileSync(file, 'utf8')).map((text) => `${file.slice(root.length)}: ${text}`),
  )
  expect(skipped).toEqual([])
}, 15_000)
