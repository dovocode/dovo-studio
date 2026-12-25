import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { uploadReleaseAssets } from './upload-release-assets.mjs'

await test('uploads largest files first with bounded concurrency and retries transient failures', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-upload-assets-'))
  try {
    await writeFile(join(directory, 'small.yml'), 'a')
    await writeFile(join(directory, 'large.dmg'), 'x'.repeat(200))
    await writeFile(join(directory, 'medium.deb'), 'y'.repeat(80))

    let active = 0
    let maxActive = 0
    const started = []
    let mediumFailures = 0

    const uploaded = await uploadReleaseAssets('v1.0.0', directory, {
      concurrency: 2,
      attempts: 2,
      uploadFile: async (tag, filePath) => {
        assert.equal(tag, 'v1.0.0')
        const name = filePath.split('/').at(-1)
        started.push(name)
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 15))
        active -= 1
        if (name === 'medium.deb' && mediumFailures === 0) {
          mediumFailures += 1
          throw new Error('transient upload timeout')
        }
      },
    })

    assert.equal(maxActive, 2)
    assert.deepEqual(started.slice(0, 2), ['large.dmg', 'medium.deb'])
    assert.deepEqual(
      [...uploaded].sort((a, b) => a.localeCompare(b)),
      ['large.dmg', 'medium.deb', 'small.yml'],
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

await test('fails when the directory has no release files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-upload-empty-'))
  try {
    await assert.rejects(uploadReleaseAssets('v1.0.0', directory), /No release files found/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
