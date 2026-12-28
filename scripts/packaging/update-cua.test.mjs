import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  buildCuaManifest,
  parseArgs,
  parseChecksumsText,
  updateBundledSkillVersionText,
  updateCua,
  updateDesktopManifestText,
  updateWorkspaceMinimumReleaseAge,
  validateSkillFiles,
} from './update-cua.mjs'

const HASH = (digit) => digit.repeat(64)

const sampleAssets = (version) => [
  { name: `cua-driver-rs-${version}-darwin-arm64-cli.tar.gz`, digest: `sha256:${HASH('1')}` },
  { name: `cua-driver-rs-${version}-darwin-x86_64-cli.tar.gz`, digest: `sha256:${HASH('2')}` },
  { name: `cua-driver-rs-${version}-linux-arm64-cli.tar.gz`, digest: `sha256:${HASH('3')}` },
  { name: `cua-driver-rs-${version}-linux-x86_64-cli.tar.gz`, digest: `sha256:${HASH('4')}` },
  { name: `cua-driver-rs-${version}-windows-arm64-cli.zip`, digest: `sha256:${HASH('5')}` },
  { name: `cua-driver-rs-${version}-windows-x86_64-cli.zip`, digest: `sha256:${HASH('6')}` },
]

void test('parseArgs normalizes versions and rejects invalid inputs', () => {
  assert.deepEqual(
    parseArgs(['--', '--version', 'cua-driver-rs-v0.82.0', '--dry-run', '--prepare']),
    {
      help: false,
      version: '0.82.0',
      dryRun: true,
      skipInstall: false,
      prepare: true,
    },
  )
  assert.throws(() => parseArgs(['--version', '../bad']), /Invalid Cua Driver version/)
  assert.throws(() => parseArgs(['--unknown']), /Unknown option/)
})

void test('buildCuaManifest validates all 6 CLI targets and falls back to SHA256SUMS', () => {
  const assets = sampleAssets('0.82.0').map((asset) =>
    asset.name.includes('linux-x86_64') ? { name: asset.name } : asset,
  )
  const sums = parseChecksumsText(`${HASH('a')}  cua-driver-rs-0.82.0-linux-x86_64-cli.tar.gz\n`)
  const manifest = buildCuaManifest('0.82.0', assets, sums)
  assert.equal(manifest.version, '0.82.0')
  assert.equal(manifest.tag, 'cua-driver-rs-v0.82.0')
  assert.equal(manifest.assets['linux-x64'].sha256, HASH('a'))
  assert.equal(manifest.assets['win32-x64'].sha256, HASH('6'))
  assert.throws(() => buildCuaManifest('0.82.0', assets), /Missing or invalid SHA-256/)
})

void test('update helpers rewrite desktop manifest, workspace exclusions, and skill version cleanly', () => {
  const desktop = JSON.stringify({ dependencies: { '@trycua/cua-driver': '0.81.1' } }, null, 2)
  assert.equal(
    JSON.parse(updateDesktopManifestText(desktop, '0.82.0')).dependencies['@trycua/cua-driver'],
    '0.82.0',
  )

  const workspace = [
    'minimumReleaseAgeExclude:',
    '  - dompurify@3.5.2',
    "  - '@trycua/cua-driver@0.81.1'",
    '',
    'overrides:',
    '  foo: 1.0.0',
    '',
  ].join('\n')
  const updatedWorkspace = updateWorkspaceMinimumReleaseAge(workspace, '0.82.0')
  assert.match(updatedWorkspace, /'@trycua\/cua-driver@0\.82\.0'/)
  assert.match(updatedWorkspace, /'@trycua\/cua-driver-darwin-arm64@0\.82\.0'/)
  assert.doesNotMatch(updatedWorkspace, /0\.81\.1/)
  // Idempotent on second pass.
  assert.equal(updateWorkspaceMinimumReleaseAge(updatedWorkspace, '0.82.0'), updatedWorkspace)

  const cuaTs = "export const BUNDLED_CUA_SKILL_VERSION = '0.81.1'\n"
  assert.equal(
    updateBundledSkillVersionText(cuaTs, '0.82.0'),
    "export const BUNDLED_CUA_SKILL_VERSION = '0.82.0'\n",
  )

  assert.throws(() => validateSkillFiles(new Map()), /missing SKILL\.md/)
  assert.throws(
    () => validateSkillFiles(new Map([['SKILL.md', 'no frontmatter']])),
    /missing YAML frontmatter/,
  )
})

void test('updateCua atomically updates manifest, SDK, and skill pack and is idempotent on rerun', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-update-cua-'))
  try {
    await mkdir(join(root, 'scripts/packaging'), { recursive: true })
    await mkdir(join(root, 'apps/desktop'), { recursive: true })
    await mkdir(join(root, 'packages/runtime/src/computer-use'), { recursive: true })
    await mkdir(join(root, 'packages/runtime/cua-skill'), { recursive: true })
    await mkdir(join(root, 'packages/runtime/bot-desktop'), { recursive: true })
    const dockerfile = join(root, 'packages/runtime/bot-desktop/Dockerfile')
    await writeFile(
      dockerfile,
      'ARG CUA_DRIVER_VERSION=0.81.1\nARG CUA_DRIVER_SHA256_AMD64=old\nARG CUA_DRIVER_SHA256_ARM64=old\n',
    )

    await writeFile(
      join(root, 'scripts/packaging/cua-driver-manifest.json'),
      `${JSON.stringify(buildCuaManifest('0.81.1', sampleAssets('0.81.1')), null, 2)}\n`,
    )
    await writeFile(
      join(root, 'apps/desktop/package.json'),
      `${JSON.stringify({ dependencies: { '@trycua/cua-driver': '0.81.1' } }, null, 2)}\n`,
    )
    await writeFile(
      join(root, 'pnpm-workspace.yaml'),
      "minimumReleaseAgeExclude:\n  - '@trycua/cua-driver@0.81.1'\n\noverrides:\n  foo: 1.0.0\n",
    )
    await writeFile(
      join(root, 'packages/runtime/src/computer-use/cua.ts'),
      "export const BUNDLED_CUA_SKILL_VERSION = '0.81.1'\n",
    )
    await writeFile(join(root, 'packages/runtime/cua-skill/OBSOLETE.md'), 'old file\n')

    const skillBody = '---\nname: cua-driver\ndescription: Updated skill\n---\nNew 0.82.0 guide.\n'
    const workflowBody = '# Workflow 0.82.0\n'
    const fetchImpl = async (url) => {
      if (url.endsWith('registry.npmjs.org/@trycua/cua-driver/latest')) {
        return new Response(JSON.stringify({ version: '0.82.0' }), { status: 200 })
      }
      if (url.endsWith('/releases/tags/cua-driver-rs-v0.82.0')) {
        return new Response(
          JSON.stringify({
            tag_name: 'cua-driver-rs-v0.82.0',
            draft: false,
            prerelease: true,
            assets: sampleAssets('0.82.0'),
          }),
          { status: 200 },
        )
      }
      if (url.endsWith('/Skills/cua-driver?ref=cua-driver-rs-v0.82.0')) {
        return new Response(
          JSON.stringify([
            { name: 'SKILL.md', type: 'file' },
            { name: 'WORKFLOW.md', type: 'file' },
          ]),
          { status: 200 },
        )
      }
      if (url.includes('/SKILL.md?ref=cua-driver-rs-v0.82.0')) {
        return new Response(skillBody, { status: 200 })
      }
      if (url.includes('/WORKFLOW.md?ref=cua-driver-rs-v0.82.0')) {
        return new Response(workflowBody, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }

    const calls = []
    const run = (cmd, args) => {
      calls.push([cmd, args])
    }

    const first = await updateCua({ root, fetchImpl, run })
    assert.equal(first.previousVersion, '0.81.1')
    assert.equal(first.version, '0.82.0')
    assert.deepEqual(first.changedFiles, [
      'scripts/packaging/cua-driver-manifest.json',
      'apps/desktop/package.json',
      'pnpm-workspace.yaml',
      'packages/runtime/src/computer-use/cua.ts',
      'packages/runtime/bot-desktop/Dockerfile',
      'packages/runtime/cua-skill/',
    ])
    assert.equal(
      await readFile(dockerfile, 'utf8'),
      `ARG CUA_DRIVER_VERSION=0.82.0\nARG CUA_DRIVER_SHA256_AMD64=${HASH('4')}\nARG CUA_DRIVER_SHA256_ARM64=${HASH('3')}\n`,
    )
    assert.deepEqual(calls, [['pnpm', ['install']]])
    assert.equal(
      await readFile(join(root, 'packages/runtime/cua-skill/SKILL.md'), 'utf8'),
      skillBody,
    )
    await assert.rejects(readFile(join(root, 'packages/runtime/cua-skill/OBSOLETE.md'), 'utf8'))

    // Second run at the same version makes zero changes and skips pnpm install.
    const second = await updateCua({ root, fetchImpl, run })
    assert.deepEqual(second.changedFiles, [])
    assert.equal(calls.length, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
