import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vite-plus/test'

const mobile = fileURLToPath(new URL('../../', import.meta.url))
const flows = globSync('maestro/*.yaml', { cwd: mobile }).map((path) => ({
  path,
  source: readFileSync(mobile + path, 'utf8'),
}))

it('waits only for tabs that the workbench shows', () => {
  const tabs = [
    ...readFileSync(`${mobile}src/shell/workbench.tsx`, 'utf8').matchAll(/testID="(Tab \w+)"/g),
  ].map(([, id]) => id)
  expect(tabs).toContain('Tab Tasks')
  const unknown = flows.flatMap(({ path, source }) =>
    [...source.matchAll(/id: (Tab .+)$/gm)]
      .filter(([, id]) => !tabs.includes(id))
      .map(([, id]) => `${path}: ${id}`),
  )
  expect(unknown).toEqual([])
})

it('runs only helper flows that exist', () => {
  const names = flows.map(({ path }) => path.replace(/^maestro\//, ''))
  const missing = flows.flatMap(({ path, source }) =>
    [...source.matchAll(/runFlow: (\S+\.yaml)$/gm)]
      .filter(([, name]) => !names.includes(name))
      .map(([, name]) => `${path}: ${name}`),
  )
  expect(missing).toEqual([])
})
