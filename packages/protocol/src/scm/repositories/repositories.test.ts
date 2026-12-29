import { decode, decodeResult } from '../../shared/schema.js'
import { expect, it } from 'vite-plus/test'
import {
  addRepositorySchema,
  githubRepositorySchema,
  projectFolderSlug,
  safeFolderNameSchema,
} from './repositories.js'
it.each([
  'owner/repo',
  ' https://github.com/owner/repo.git ',
  'https://github.com/owner/repo/',
  'https://github.com/owner/repo/pull/123',
  'https://github.com/owner/repo/pull/123/files#diff-1',
  'https://github.com/owner/repo/issues/45',
  'https://github.com/owner/repo/commit/0123456789abcdef',
  'https://github.com/owner/repo/tree/main/packages/core',
  'https://github.com/owner/repo/blob/main/README.md',
  'https://github.com/owner/repo/actions',
  'https://github.com/owner/repo/releases',
  'gh repo clone owner/repo',
  'git clone https://github.com/owner/repo.git',
])('normalizes a GitHub repository: %s', (value) => {
  expect(decode(githubRepositorySchema, value)).toEqual({
    name: 'repo',
    url: 'https://github.com/owner/repo.git',
  })
})
it.each([
  '',
  '../..',
  'owner/..',
  'owner/.',
  'owner/repo/tree/main',
  'https://evil.test/owner/repo',
  'https://github.com@evil.test/owner/repo',
  'https://token@github.com/owner/repo',
  'file:///tmp/repo',
  'git@github.com:owner/repo',
  'owner/repo?token=secret',
  'owner/repo#main',
  '--help',
  'owner/repo\\escape',
  'git clone --depth=1 https://github.com/owner/repo.git',
  'gh repo clone owner/repo -- --depth=1',
])('rejects unsafe or unsupported clone input: %s', (value) => {
  expect(decodeResult(githubRepositorySchema, value).success).toBe(false)
})
it('validates the selected source, trims names and preserves exact folder paths', () => {
  expect(decode(addRepositorySchema, { source: 'dovo', name: ' My notes ' })).toEqual({
    source: 'dovo',
    name: 'My notes',
  })
  for (const name of ['', '   ', 'x'.repeat(201)])
    expect(decodeResult(addRepositorySchema, { source: 'dovo', name }).success).toBe(false)
  expect(
    decode(addRepositorySchema, {
      source: 'local',
      name: ' Project ',
      path: ' ~/Code/project ',
    }),
  ).toEqual({
    source: 'local',
    name: 'Project',
    path: ' ~/Code/project ',
  })
  expect(
    decodeResult(addRepositorySchema, {
      source: 'github',
      name: 'Project',
      repository: 'owner/repo',
    }).success,
  ).toBe(false)
  expect(
    decodeResult(addRepositorySchema, {
      source: 'local',
      name: ' ',
      path: '/tmp',
    }).success,
  ).toBe(false)
  expect(
    decodeResult(addRepositorySchema, {
      source: 'local',
      name: 'Project',
      path: '/tmp\0bad',
    }).success,
  ).toBe(false)
})

it('validates unified new project creation, safe folder names, and GitHub creation options', () => {
  expect(projectFolderSlug(' My Cool App!! ')).toBe('my-cool-app')
  expect(projectFolderSlug("Dominic's App")).toBe('dominics-app')
  expect(projectFolderSlug('Dominic\u2019s Studio')).toBe('dominics-studio')
  expect(projectFolderSlug('Café API')).toBe('cafe-api')
  expect(projectFolderSlug('   ')).toBe('project')

  expect(
    decode(addRepositorySchema, {
      source: 'new',
      name: '  Demo App ',
      directory: '/tmp/code',
      folderName: 'demo-app',
      initGit: true,
      createReadme: true,
      initialCommit: true,
      github: {
        name: ' acme/demo-app ',
        visibility: 'private',
        description: '  Demo service  ',
        push: true,
      },
    }),
  ).toEqual({
    source: 'new',
    name: 'Demo App',
    directory: '/tmp/code',
    folderName: 'demo-app',
    initGit: true,
    createReadme: true,
    initialCommit: true,
    github: {
      name: 'acme/demo-app',
      visibility: 'private',
      description: 'Demo service',
      push: true,
    },
  })

  for (const badFolder of ['', '.', '..', 'a/b', 'a\\b', '-flag', 'bad\0name']) {
    expect(decodeResult(safeFolderNameSchema, badFolder).success).toBe(false)
  }
  for (const badGithub of ['', '--public', '../evil', 'owner/..', 'a/b/c']) {
    expect(
      decodeResult(addRepositorySchema, {
        source: 'new',
        name: 'Demo',
        github: { name: badGithub, visibility: 'private' },
      }).success,
    ).toBe(false)
  }
})
