import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vite-plus/test'
import { discoverLocalRepositories } from './discover-local.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

it('discovers Git repos and Orca/Conductor configs in standard folders while excluding existing paths', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dovo-discover-repos-'))
  dirs.push(home)
  mkdirSync(join(home, 'Projects', 'alpha', '.git'), { recursive: true })
  mkdirSync(join(home, 'Projects', 'alpha', 'nested-ignored', '.git'), { recursive: true })
  mkdirSync(join(home, 'Projects', 'existing-repo', '.git'), { recursive: true })
  mkdirSync(join(home, 'code', 'org', 'beta', '.git'), { recursive: true })
  writeFileSync(join(home, 'code', 'org', 'beta', 'orca.yaml'), 'name: beta\n')
  mkdirSync(join(home, 'dev', 'gamma'), { recursive: true })
  writeFileSync(join(home, 'dev', 'gamma', 'conductor.json'), '{}')
  mkdirSync(join(home, 'Projects', 'node_modules', 'ignored-pkg', '.git'), { recursive: true })

  const found = await discoverLocalRepositories({
    home,
    existingPaths: [join(home, 'Projects', 'existing-repo')],
  })

  expect(found.map((item) => item.name)).toEqual(['alpha', 'beta', 'gamma'])
  expect(found.find((item) => item.name === 'beta')).toMatchObject({
    hasOrca: true,
    hasConductor: false,
  })
  expect(found.find((item) => item.name === 'gamma')).toMatchObject({
    hasOrca: false,
    hasConductor: true,
  })
})
