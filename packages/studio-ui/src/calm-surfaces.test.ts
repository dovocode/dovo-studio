import { globSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vite-plus/test'

it('keeps desktop and web surfaces calm and readable', () => {
  const cwd = fileURLToPath(new URL('../../../', import.meta.url))
  const files = globSync(
    '{apps/{desktop,design-system},packages/{studio-ui,studio-shell,design,extension-*}}/src/**/*.{tsx,ts,css}',
    { cwd },
  ).map((file) => file.split(sep).join('/'))
  expect(files).toContain('packages/studio-ui/src/components/ai-elements/mdx-ui-blocks.tsx')
  const violations: string[] = []
  for (const file of files) {
    if (file.includes('.test.')) continue
    const source = readFileSync(join(cwd, file), 'utf8')
    for (const match of source.matchAll(
      /active:opacity-|shadow-2?xl\b|bg-gradient-to-|animate-(?:ping|bounce)\b|text-\[(?:8|9|10)px\]/g,
    )) {
      if (
        file === 'packages/studio-shell/src/app-settings/appearance.tsx' &&
        match[0] === 'text-[8px]' &&
        source.slice(match.index - 150, match.index).includes("id === 'blueprint'") &&
        source.slice(match.index, match.index + 150).includes('⌖')
      )
        continue
      violations.push(file + ' ' + match[0])
    }
  }
  expect(violations).toEqual([])
})
