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
