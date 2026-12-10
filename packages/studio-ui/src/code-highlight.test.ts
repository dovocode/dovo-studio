import { expect, it } from 'vite-plus/test'
import type { Lang } from '@pierre/highlights'
import { importCodeTheme } from '@dovo/studio-core/code-themes'
import { studioSyntaxTheme } from '@dovo/studio-core/themes'
import {
  highlightCodeLines,
  normalizeCodeNewlines,
  readCachedCodeHighlight,
  resolveCodeLanguage,
} from './code-highlight'

const supported = new Set([
  'text',
  'ts',
  'tsx',
  'js',
  'json',
  'dockerfile',
  'makefile',
  'dotenv',
  'bash',
  'ini',
  'rs',
  'xml',
  'markdown',
])
const isSupported = (lang: string): lang is Lang => supported.has(lang)

it('resolves language IDs from paths, line suffixes, dotfiles and special filenames', () => {
  expect(resolveCodeLanguage('/home/dominic/worktree/edge.ts:18', isSupported)).toBe('ts')
  expect(resolveCodeLanguage('file:///tmp/app.tsx#L12-L20', isSupported)).toBe('tsx')
  expect(resolveCodeLanguage('/repo/Dockerfile.prod', isSupported)).toBe('dockerfile')
  expect(resolveCodeLanguage('/repo/.env.local', isSupported)).toBe('dotenv')
  expect(resolveCodeLanguage('/repo/Makefile', isSupported)).toBe('makefile')
  expect(resolveCodeLanguage('/repo/.zshrc', isSupported)).toBe('bash')
  expect(resolveCodeLanguage('/repo/Info.plist', isSupported)).toBe('xml')
  expect(resolveCodeLanguage('/repo/notes.dovoext', isSupported)).toBe('text')
  expect(resolveCodeLanguage(undefined, isSupported)).toBe('text')
})

it('highlights TypeScript with theme colors and keeps line parity across CRLF and CR', async () => {
  const dark = studioSyntaxTheme('dovo', 'dark')
  const source =
    '/** Doc */\r\nimport type { Aborted } from "./pipeline.ts";\rexport interface Item {\n  readonly key: string;\n}\n'
  const result = await highlightCodeLines(source, '/repo/edge.ts:18', dark)
  expect(result.lang).toBe('ts')
  const normalizedLines = normalizeCodeNewlines(source).split('\n')
  expect(result.tokens).toHaveLength(normalizedLines.length)
  expect(result.tokens.map((line) => line.map((token) => token.content).join(''))).toEqual(
    normalizedLines,
  )
  const exportToken = result.tokens[2]?.find((token) => token.content.includes('export'))
  expect(exportToken?.color).toBeTruthy()
  expect(exportToken?.color).not.toBe(result.fg)
  const stringToken = result.tokens[1]?.find((token) => token.content.includes('./pipeline.ts'))
  expect(stringToken?.color).toBeTruthy()
  expect(stringToken?.color).not.toBe(result.fg)
})

it('applies imported theme styles, serves warm cache hits and avoids same-length collisions', async () => {
  const custom = importCodeTheme(
    JSON.stringify({
      name: 'Preview Theme',
      colors: { 'editor.background': '#101218', 'editor.foreground': '#eef2f6' },
      tokenColors: [
        { scope: 'keyword', settings: { foreground: '#ff5588', fontStyle: 'italic bold' } },
      ],
    }),
    'preview.json',
  )
  const firstSource = 'export const value = 100'
  const secondSource = 'export const value = 200'
  const first = await highlightCodeLines(firstSource, 'sample.ts', custom)
  expect(readCachedCodeHighlight(firstSource, 'sample.ts', custom)).toBe(first)
  expect(first.bg).toBe('#101218')
  expect(first.fg).toBe('#eef2f6')
  const keyword = first.tokens[0]?.find((token) => token.content.includes('export'))
  expect(keyword?.color).toBe('#ff5588')
  expect((keyword?.fontStyle ?? 0) & 3).toBe(3)
  const second = await highlightCodeLines(secondSource, 'sample.ts', custom)
  expect(second).not.toBe(first)
  expect(second.tokens[0]?.map((token) => token.content).join('')).toBe(secondSource)
})
