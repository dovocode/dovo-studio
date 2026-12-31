import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'

const appsDir = new URL('../../apps', import.meta.url)

await test('service Dockerfiles never pass --offline to pnpm deploy after pnpm fetch', async () => {
  const entries = await readdir(appsDir, { withFileTypes: true })
  let checked = 0
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const path = join(appsDir.pathname, entry.name, 'Dockerfile')
    let content
    try {
      content = await readFile(path, 'utf8')
    } catch {
      continue
    }
    checked += 1
    for (const line of content.split(/\r?\n/)) {
      if (/\bpnpm\b.*\bdeploy\b/.test(line)) {
        assert.doesNotMatch(
          line,
          /(^|\s)--offline(\s|$)/,
          `${entry.name}/Dockerfile must not pass --offline to pnpm deploy (pnpm fetch omits registry metadata and triggers ERR_PNPM_NO_OFFLINE_META); use --prefer-offline instead`,
        )
      }
    }
  }
  assert.ok(checked >= 4, `Expected at least 4 app Dockerfiles, found ${checked}`)
})
