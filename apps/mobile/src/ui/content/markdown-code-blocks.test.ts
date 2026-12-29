import { expect, it } from 'vite-plus/test'
import {
  markdownCodeBlocks,
  parseCodeFenceHeader,
  validateCheckoutCodeLocation,
} from './markdown-code-blocks'

it('preserves surrounding Markdown and extracts literal code with its language', () => {
  const text = 'Before\n\n````tsx\nconst x = `\n```mermaid\nA-->B\n```\n`\n````\n\nAfter'
  const parts = markdownCodeBlocks(text)
  expect(parts.map((part) => part.kind)).toEqual(['markdown', 'code', 'markdown'])
  expect(parts[1]).toMatchObject({
    language: 'tsx',
    text: 'const x = `\n```mermaid\nA-->B\n```\n`',
    offset: 8,
  })
  expect(parts[0].text + text.slice(parts[1].offset, parts[2].offset) + parts[2].text).toBe(text)
})

it('preserves unfinished fences and nested Markdown structure', () => {
  for (const text of [
    '```ts\nconst n = 1;',
    '- List\n\n  ```ts\n  const n = 1;\n  ```',
    '    const n = 1;',
  ])
    expect(markdownCodeBlocks(text)).toEqual([{ kind: 'markdown', text, offset: 0 }])
})

it('handles unlabelled, tilde and CRLF fences without interpreting source images', () => {
  expect(markdownCodeBlocks('~~~\r\n![literal](image.png)\r\n~~~')).toEqual([
    { kind: 'code', language: undefined, text: '![literal](image.png)', offset: 0 },
  ])
})

it('carries filename and line metadata while keeping copied code identical (#89)', () => {
  const body = 'export const answer = 42'
  const md = [
    '```ts',
    body,
    '```',
    '',
    '```ts src/auth.ts:42',
    body,
    '```',
    '',
    '```ts title="src/session.ts" line=18',
    body,
    '```',
  ].join('\n')

  const codeParts = markdownCodeBlocks(md).filter((part) => part.kind === 'code')
  expect(codeParts).toHaveLength(3)

  // First example: language only
  expect(codeParts[0]).toMatchObject({ language: 'ts', text: body })
  expect(codeParts[0].filename).toBeUndefined()
  expect(codeParts[0].line).toBeUndefined()

  // Second and third examples: filename and line preserved
  expect(codeParts[1]).toMatchObject({
    language: 'ts',
    filename: 'src/auth.ts',
    line: 42,
    text: body,
  })
  expect(codeParts[2]).toMatchObject({
    language: 'ts',
    filename: 'src/session.ts',
    line: 18,
    text: body,
  })

  // Identical copied code across all three
  expect(new Set(codeParts.map((part) => part.text))).toEqual(new Set([body]))

  // Also supports language:path#Lline and validates checkout-safe paths
  expect(parseCodeFenceHeader('tsx:app/page.tsx#L12-L20', null)).toEqual({
    language: 'tsx',
    filename: 'app/page.tsx',
    line: 12,
    endLine: 20,
  })
  expect(validateCheckoutCodeLocation('./src/auth.ts')).toBe('src/auth.ts')
  expect(validateCheckoutCodeLocation('../secrets.env')).toBeUndefined()
  expect(validateCheckoutCodeLocation('/etc/passwd')).toBeUndefined()
  expect(validateCheckoutCodeLocation('https://example.com/a.ts')).toBeUndefined()
})
