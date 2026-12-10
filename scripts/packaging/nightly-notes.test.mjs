import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nightlyNotes } from './nightly-notes.mjs'
await test('nightly notes include commits since the last published ancestor, skipping drafts and other branches', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dovo-nightly-notes-'))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  try {
    git('init', '-b', 'main')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.com')
    const commit = async (message) => {
      await writeFile(join(cwd, 'file'), message)
      git('add', 'file')
      git('commit', '-m', message)
      return git('rev-parse', 'HEAD')
    }
    await commit('Initial version')
    git('tag', 'v1.0.0-nightly.1')
    git('checkout', '-b', 'other')
    await commit('Unrelated branch')
    git('tag', 'v1.0.0-nightly.9')
    git('checkout', 'main')
    const first = await commit('Fix input [preview]')
    git('tag', 'v1.0.0-nightly.2')
    const last = await commit('Improve updates')
    const notes = nightlyNotes({
      cwd,
      target: last,
      repository: 'dovocode/dovo-studio',
      releases: [
        { tagName: 'v1.0.0-nightly.2', isDraft: true },
        { tagName: 'v1.0.0-nightly.9', isDraft: false },
        { tagName: 'v1.0.0-nightly.1', isDraft: false },
      ],
    })
    assert.ok(notes.includes('Fix input \\[preview\\]'))
    assert.ok(notes.includes(`/commit/${first}`))
    assert.ok(notes.includes('Improve updates'))
    assert.ok(!notes.includes('Initial version'))
    assert.ok(!notes.includes('Unrelated branch'))
    assert.ok(notes.includes(`/compare/v1.0.0-nightly.1...${last}`))
    assert.ok(
      nightlyNotes({
        cwd,
        target: last,
        repository: 'dovocode/dovo-studio',
        releases: [],
      }).includes('Initial version'),
    )
    git('tag', 'v1.0.0-nightly.3')
    assert.ok(
      nightlyNotes({
        cwd,
        target: last,
        repository: 'dovocode/dovo-studio',
        releases: [{ tagName: 'v1.0.0-nightly.3', isDraft: false }],
      }).includes('No new commits'),
    )
    await commit('Update Homebrew distribution definitions')
    await commit('Fix browser fixture for composer')
    await commit('ci: update release jobs')
    for (let index = 0; index < 9; index++) await commit(`Add useful feature ${index}`)
    git('commit', '--allow-empty', '-m', 'Add useful feature 8')
    const latest = git('rev-parse', 'HEAD')
    const withHighlights = nightlyNotes({
      cwd,
      target: latest,
      repository: 'dovocode/dovo-studio',
      releases: [{ tagName: 'v1.0.0-nightly.3', isDraft: false }],
    })
    const [highlights, complete] = withHighlights.split('## Changes')
    assert.equal(highlights.split('\n').filter((line) => line.startsWith('- ')).length, 7)
    assert.ok(highlights.includes('Add useful feature 8'))
    assert.equal(highlights.match(/Add useful feature 8/g).length, 1)
    assert.ok(!highlights.includes('Homebrew'))
    assert.ok(!highlights.includes('fixture'))
    assert.ok(!highlights.includes('ci:'))
    assert.ok(complete.includes('Homebrew'))
    assert.ok(complete.includes('Add useful feature 0'))
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

await test('nightly notes lead with changelog fragments added since the previous nightly', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dovo-nightly-fragments-'))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const fragment = (category, clients, text) =>
    `---\ncategory: ${category}\nclients: ${clients}\n---\n${text}\n`
  try {
    git('init', '-b', 'main')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.com')
    await mkdir(join(cwd, 'changelog.d'))
    await writeFile(join(cwd, 'changelog.d', 'README.md'), '# Format\n')
    await writeFile(join(cwd, 'changelog.d', '10.md'), fragment('Added', 'web', 'Old entry.'))
    git('add', '.')
    git('commit', '-m', 'Add old entry')
    git('tag', 'v1.0.0-nightly.1')
    await writeFile(
      join(cwd, 'changelog.d', '12.md'),
      fragment('Fixed', 'mobile, desktop', 'Thread titles stay after a reconnect.'),
    )
    await writeFile(join(cwd, 'changelog.d', 'broken.md'), 'no header\n')
    git('add', '.')
    git('commit', '-m', 'Fix thread titles')
    const notes = nightlyNotes({
      cwd,
      target: 'HEAD',
      repository: 'dovocode/dovo-studio',
      releases: [{ tagName: 'v1.0.0-nightly.1', isDraft: false }],
    })
    assert.ok(
      notes.startsWith(
        "## What's new\n\n### Fixed\n\n- Desktop, mobile: Thread titles stay after a reconnect. (#12)\n\n## Changes",
      ),
    )
    assert.ok(!notes.includes('Old entry'))
    assert.ok(!notes.includes('## Highlights'))
    assert.ok(notes.includes('Fix thread titles'))
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

await test('nightly notes note macOS/Linux-only daytime builds and summarize Windows catch-up releases', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dovo-nightly-win-notes-'))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const commit = async (path, text) => {
    await writeFile(join(cwd, path), text)
    git('add', '.')
    git('commit', '-m', text)
  }
  try {
    git('init', '-b', 'main')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.com')
    await commit('source', 'Initial Windows nightly')
    git('tag', 'v1.0.0-nightly.1')
    await commit('source', 'Add daytime feature')
    git('tag', 'v1.0.0-nightly.2')
    await mkdir(join(cwd, 'Formula'))
    await commit('Formula/dovo-server-nightly.rb', 'Update Homebrew distribution definitions')

    const releases = [
      { tagName: 'v1.0.0-nightly.2', isDraft: false, hasWindows: false },
      { tagName: 'v1.0.0-nightly.1', isDraft: false, hasWindows: true },
    ]
    const daytime = nightlyNotes({
      cwd,
      target: 'v1.0.0-nightly.2',
      repository: 'dovocode/dovo-studio',
      releases: [releases[1]],
      includeWindows: false,
    })
    assert.match(
      daytime,
      /Includes macOS and Linux packages\. Windows installers are published in the nightly Windows build\./,
    )

    const catchup = nightlyNotes({
      cwd,
      target: 'HEAD',
      repository: 'dovocode/dovo-studio',
      releases,
      includeWindows: true,
    })
    assert.ok(catchup.includes('Add daytime feature'))
    assert.match(catchup, /Includes the nightly Windows x64 installer.*v1\.0\.0-nightly\.2/)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
