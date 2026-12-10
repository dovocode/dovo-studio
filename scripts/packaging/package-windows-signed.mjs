import { build, Platform, Arch } from 'electron-builder'
import { cp, mkdir, mkdtemp, readdir, writeFile, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { releaseVariant } from './release-variant.mjs'
import {
  windowsReleaseConfig,
  windowsSigningOptions,
  windowsArtifactSigningOptions,
} from './windows-signing.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const [architecture, directory] = process.argv.slice(2)
if (!['linux', 'win32'].includes(process.platform) || process.arch !== 'x64')
  throw new Error('Create signed installers on Linux x64 or Windows x64')
if (!['x64', 'arm64'].includes(architecture) || !directory)
  throw new Error('Usage: package-windows-signed.mjs <x64|arm64> <unpacked-directory>')
const variant = await releaseVariant(root)
const require = createRequire(join(root, 'apps/desktop/package.json'))
const electron = JSON.parse(await readFile(require.resolve('electron/package.json'), 'utf8'))
const signing = windowsSigningOptions()
const publish = {
  provider: 'github',
  owner: 'dovocode',
  repo: 'dovo-studio',
  releaseType: 'draft',
  channel: `${variant.nightly ? 'nightly' : 'latest'}${architecture === 'arm64' ? '-arm64' : ''}`,
}
const prepackaged = resolve(directory)
// --prepackaged skips afterPack, where electron-builder normally writes this file.
await writeFile(
  join(prepackaged, 'resources/app-update.yml'),
  JSON.stringify({
    ...publish,
    publisherName: [signing.publisherName],
    updaterCacheDirName: `${variant.nightly ? 'dovo-studio-nightly' : 'dovo-studio'}-updater`,
  }),
)
const project = await mkdtemp(join(tmpdir(), 'dovo-win-nsis-'))
try {
  await writeFile(
    join(project, 'package.json'),
    JSON.stringify({
      name: variant.nightly ? 'dovo-studio-nightly' : 'dovo-studio',
      version: variant.version,
      description: 'Personal agent workspace',
      author: 'Dovocode',
      main: 'index.js',
    }),
  )
  // Build inside a short temp directory so Linux makensis never exceeds MAX_PATH (260 bytes).
  const stageOutput = join(project, 'out')
  const config = windowsReleaseConfig(root, variant)
  await build({
    projectDir: project,
    prepackaged,
    publish: 'never',
    targets: Platform.WINDOWS.createTarget(
      ['nsis'],
      architecture === 'arm64' ? Arch.arm64 : Arch.x64,
    ),
    config: {
      ...config,
      appId: variant.appId,
      productName: variant.productName,
      electronVersion: electron.version,
      directories: { output: stageOutput },
      forceCodeSigning: true,
      win: { ...config.win, signtoolOptions: windowsArtifactSigningOptions(signing) },
      nsis: {
        ...config.nsis,
        include: join(root, 'scripts/packaging/windows-uninstaller.nsh'),
      },
      publish: [publish],
    },
  })
  const releaseDir = join(root, 'release')
  await mkdir(releaseDir, { recursive: true })
  for (const entry of await readdir(stageOutput, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    if (
      entry.name.endsWith('.exe') ||
      entry.name.endsWith('.blockmap') ||
      (entry.name.endsWith('.yml') && entry.name !== 'builder-debug.yml')
    )
      await cp(join(stageOutput, entry.name), join(releaseDir, entry.name))
  }
} finally {
  await rm(project, { recursive: true, force: true })
}
