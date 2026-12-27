import { globSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vite-plus/test'

const mobile = fileURLToPath(new URL('../../', import.meta.url))
const app = `${mobile}src/app`
const stories = `${mobile}.rnstorybook/stories/screens-shell-routes`
const screens = (cwd: string) =>
  globSync('**/*.tsx', { cwd })
    .filter((path) => path !== '_layout.tsx')
    .sort()

it('shows every app route in the native navigation stories', () => {
  expect(screens(stories)).toEqual(screens(app))
})

it('points each story route at the app route with the same path', () => {
  const wrong = screens(stories).filter((path) => {
    const file = `${stories}/${path}`
    const target = readFileSync(file, 'utf8').match(/from '([^']+)'/)?.[1] ?? ''
    return relative(app, resolve(dirname(file), target)) + '.tsx' !== path
  })
  expect(wrong).toEqual([])
})
