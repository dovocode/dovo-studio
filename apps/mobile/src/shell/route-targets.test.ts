import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vite-plus/test'

const source = fileURLToPath(new URL('../', import.meta.url))
const files = (pattern: string) => globSync(pattern, { cwd: source })

/** Expo Router ignores group folders, so `(tabs)/pulls/index.tsx` is `/pulls`. */
const routePath = (path: string) =>
  '/' +
  path
    .split('/')
    .filter((part) => part && !/^\(.*\)$/.test(part) && part !== 'index')
    .join('/')
const routes = files('app/**/*.tsx')
  .filter((file) => !/_layout\.tsx$/.test(file))
  .map((file) => routePath(file.slice('app/'.length).replace(/\.tsx$/, '')))
const matches = (target: string) =>
  routes.some(
    (route) =>
      route === target || new RegExp(`^${route.replace(/\[[^\]/]+\]/g, '[^/]+')}$`).test(target),
  )

it('sends every in-app link to a screen that exists', () => {
  const links = files('**/*.{ts,tsx}')
    .filter((file) => !/\.test\.tsx?$/.test(file))
    .flatMap((file) =>
      [
        ...readFileSync(source + file, 'utf8').matchAll(
          /(?:pathname: |router\.(?:push|replace|navigate)\(|href=)'(\/[^'?]*)/g,
        ),
      ].map((match) => ({ file, target: routePath(match[1]!) })),
    )
  expect(links.length).toBeGreaterThan(20)
  expect(links.filter(({ target }) => !matches(target))).toEqual([])
  expect(matches('/task/[id]')).toBe(false)
})
