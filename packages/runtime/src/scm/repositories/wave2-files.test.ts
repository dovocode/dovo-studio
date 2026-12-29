import { expect, it } from 'vite-plus/test'
import { mkdtemp, rm, mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseRtf } from './rtf-preview.js'
import { safeFile } from './paths.js'
it.each([
  [10001, '82a0', 'あ'],
  [10002, 'a4a4', '中'],
  [10003, 'b0a1', '가'],
  [10008, 'd6d0', '中'],
  [0, '8e', 'é'],
] as const)('decodes Mac RTF %i', (cp, hex, expected) => {
  const bytes = hex
    .match(/../g)!
    .map((x) => "\\'" + x)
    .join('')
  const result = parseRtf(
    Buffer.from('{\\rtf1\\mac' + (cp ? '\\ansicpg' + cp : '') + ' ' + bytes + '}'),
  )
  expect(
    result
      .flat()
      .map((span) => span.text)
      .join(''),
  ).toBe(expected)
})
it('forbids data directory writes, renames and unlinks via real and symlink paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-data-'))
  try {
    const dataDir = join(root, 'state')
    await mkdir(dataDir)
    await writeFile(join(dataDir, 'studio.db'), 'test')
    await symlink(dataDir, join(root, 'alias'), 'dir')
    for (const path of ['state', 'state/studio.db', 'alias/file', 'alias', 'state/new/file'])
      for (const followFinalSymlink of [true, false])
        await expect(safeFile(root, path, { dataDir, followFinalSymlink })).rejects.toMatchObject({
          status: 403,
        })
    expect(await safeFile(root, 'state-copy/file', { dataDir })).toBe(join(root, 'state-copy/file'))
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

it('matches normalized text and maps highlights back to the original spelling', async () => {
  const { ProjectBrowser } = await import('./project-browser')
  const { GitService } = await import('../git/git')
  const dir = await mkdtemp(join(tmpdir(), 'dovo-search-'))
  try {
    const text = 'Some cafe\u0301 by Dominic’s desk'
    await writeFile(join(dir, 'note.txt'), text)
    const { listDirectories } = await import('./directories')
    const name = 'Dominic’s Cafe\u0301'
    await mkdir(join(dir, name))
    const result = await listDirectories({ path: dir, query: "dominic's café" })
    expect(result.entries.map((entry) => entry.name)).toEqual([name])
    const browser = new ProjectBrowser(new GitService())
    const { matches } = await browser.search(dir, "café by Dominic's", true)
    expect(matches).toHaveLength(1)
    const { excerpt, matchStart, matchEnd } = matches[0]
    expect(excerpt.slice(matchStart, matchEnd)).toBe('cafe\u0301 by Dominic’s')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
