import { expect, it } from 'vite-plus/test'
import { localMarkdownPath } from './markdown-links.js'

it('normalizes relative file links containing ../ and ./ segments', () => {
  expect(localMarkdownPath('src/app/../lib/util.ts')).toBe('src/lib/util.ts')
  expect(localMarkdownPath('./packages/a/../b/index.ts#L10')).toBe('packages/b/index.ts')
  expect(localMarkdownPath('src/nested/../../README.md:12')).toBe('README.md')
  expect(localMarkdownPath('../outside/file.ts')).toBe('../outside/file.ts')
})
