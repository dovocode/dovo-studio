import { expect, it } from 'vite-plus/test'
import { pathGlob } from './path-glob.js'

const paths = [
  'README.md',
  'src/index.ts',
  'src/ui/Button.tsx',
  'src/ui/button.test.ts',
  '.github/workflows/ci.yml',
]

it.each([
  ['src/**/*.ts', ['src/index.ts', 'src/ui/button.test.ts']],
  ['./src/*.ts', ['src/index.ts']],
  ['*.ts', ['src/index.ts', 'src/ui/button.test.ts']],
  ['*.{ts,tsx}', ['src/index.ts', 'src/ui/Button.tsx', 'src/ui/button.test.ts']],
  ['BUTTON.*', ['src/ui/Button.tsx', 'src/ui/button.test.ts']],
  ['**/*.yml', ['.github/workflows/ci.yml']],
  ['.github/**', ['.github/workflows/ci.yml']],
  ['!src/**', ['README.md', '.github/workflows/ci.yml']],
  ['src/ui', ['src/ui/Button.tsx', 'src/ui/button.test.ts']],
  ['docs/**', []],
])('selects paths with %s', (glob, expected) => {
  expect(paths.filter(pathGlob(glob))).toEqual(expected)
})

it.each([
  ['file{1..3}.ts', ['file1.ts', 'file2.ts', 'file3.ts'], ['file4.ts', 'file.ts']],
  ['file{08..10}.ts', ['file08.ts', 'file10.ts'], ['file8.ts']],
  ['{a..c}.md', ['b.md'], ['d.md']],
  ['src/{ui/**,index.{ts,js}}', ['src/ui/a/b.css', 'src/index.js'], ['src/index.css']],
  ['[a-c]?[!0-9].ts', ['b1x.ts'], ['d1x.ts', 'b11.ts', 'b/x.ts']],
  ['**/a/**/b.ts', ['a/b.ts', 'x/a/y/z/b.ts'], ['a/xb.ts', 'xa/b.ts']],
  ['app/\\[id\\]/*.tsx', ['app/[id]/page.tsx'], ['app/i/page.tsx']],
  ['{draft}[1.md', ['{draft}[1.md'], ['draft1.md']],
])('matches %s', (glob, matching, other) => {
  const matches = pathGlob(glob)
  expect(matching.filter((path) => !matches(path))).toEqual([])
  expect(other.filter(matches)).toEqual([])
})

it.each([
  ['*a*a*a*a*a*a*a*a*a*a*c', 'a'.repeat(200)],
  ['{a,b}'.repeat(20), `${'ab'.repeat(9)}ac`],
  ['**/'.repeat(60) + 'c', 'a/'.repeat(100) + 'b'],
])('rejects a near match of %s without backtracking', (glob, path) => {
  const started = performance.now()
  expect(pathGlob(glob)(path)).toBe(false)
  expect(performance.now() - started).toBeLessThan(50)
})

it.each(['{1..999999999}', '{1..1000}'.repeat(20)])('refuses the oversized glob %s', (glob) => {
  expect(() => pathGlob(glob)).toThrow('This glob is too complex')
})
