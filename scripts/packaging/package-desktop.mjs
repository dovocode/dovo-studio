import { appleSpeechBinary, prepareDictationEngine } from './dictation-engine.mjs'
import { prepareCuaDriver } from './cua-driver.mjs'
import { lockedUseSigningEntries, prepareLockedUse } from './locked-use.mjs'
import { prepareRipgrep } from './ripgrep.mjs'
import { verifyMacIconToolchain } from './mac-icon-toolchain.mjs'
import { runtimeSmoke } from './runtime-smoke.mjs'
import { deploy } from './deploy.mjs'
import { stageDesktopWorkspace } from './stage-workspace.mjs'
import { desktopMiseArchive } from './desktop-mise-archive.mjs'
import { verifyDesktopImports } from './desktop-imports.mjs'
import { verifyDesktopBuild } from './desktop-build-stamp.mjs'
import {
  copyPreparedRuntime,
  pruneAstGrepLangPackages,
  pruneWindowsIllegalPaths,
  verifyWindowsRuntimeBinaries,
} from './prepared-runtime.mjs'
import { targetNodePath, targetPlatform } from './target-platform.mjs'
import { prepareWorkspaceRouterModel } from './workspace-router-model.mjs'
import { windowsReleaseConfig } from './windows-signing.mjs'
import { releaseVariant } from './release-variant.mjs'
import { createTiming, timeMacSigning } from './release-timing.mjs'
import { configureMacNotarization } from './mac-notarization.mjs'
import { configureMacSigning } from './mac-parallel-signing.mjs'
import { prepareElectron } from './prepare-electron.mjs'
import { mkdtemp, cp, mkdir, writeFile, chmod, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { build, Platform, Arch } from 'electron-builder'

export function createDesktopBuilderConfig({
  root,
  target,
  variant,
  electron,
  application,
  dictationBundle,
  cuaBundle,
  lockedUseBundle,
  ripgrepBundle,
  macSigningIdentity,
  env = process.env,
  beforePack,
  afterPack,
  afterSign,
}) {
  return {
    appId: variant.appId,
    productName: variant.productName,
    electronVersion: electron.version,
    electronDist: electron.archive,
    protocols: [
      {
        name: 'Dovo Studio links',
        schemes: target.platform === 'linux' ? ['dovo-studio', 'dovo'] : ['dovo-studio'],
        role: 'Viewer',
      },
      ...(target.platform === 'win32'
        ? []
        : [{ name: 'Web links', schemes: ['http', 'https'], role: 'Viewer' }]),
    ],
    directories: { app: application, output: join(root, 'release') },
    files: ['dist/**/*', 'dist-electron/**/*', 'package.json'],
    extraResources: [
      { from: dictationBundle, to: 'dictation' },
      { from: cuaBundle, to: 'cua' },
      ...(lockedUseBundle ? [{ from: lockedUseBundle, to: 'locked-use' }] : []),
      { from: ripgrepBundle, to: 'ripgrep' },
      { from: join(root, 'apps/desktop/build/icon.png'), to: 'icon.png' },
    ],
    ...(beforePack ? { beforePack } : {}),
    ...(afterPack ? { afterPack } : {}),
    ...(afterSign ? { afterSign } : {}),
    npmRebuild: false,
    asar: true,
    asarUnpack: ['node_modules/@trycua/**'],
    publish: [
      {
        provider: 'github',
        owner: 'dovocode',
        repo: 'dovo-studio',
        releaseType: 'draft',
        channel: variant.nightly
          ? target.platform === 'win32' && target.arch === 'arm64'
            ? 'nightly-arm64'
            : 'nightly'
          : target.platform === 'win32' && target.arch === 'arm64'
            ? 'latest-arm64'
            : 'latest',
      },
    ],
    mac: {
      icon: join(root, 'apps/desktop/build/Dovo.icon'),
      category: 'public.app-category.developer-tools',
      identity: macSigningIdentity?.replace(/^Developer ID Application:\s*/, '') ?? null,
      hardenedRuntime: true,
      entitlements: env.DOVO_MAC_APP_ENTITLEMENTS
        ? resolve(env.DOVO_MAC_APP_ENTITLEMENTS)
        : join(root, 'apps/desktop/build/entitlements.mac.plist'),
      ...(env.DOVO_MAC_PROVISIONING_PROFILE
        ? { provisioningProfile: resolve(env.DOVO_MAC_PROVISIONING_PROFILE) }
        : {}),
      entitlementsInherit: join(root, 'apps/desktop/build/entitlements.mac.plist'),
      binaries: [
        'Contents/Resources/dictation/dovo-dictation',
        'Contents/Resources/dictation/dovo-tinyasr',
        `Contents/Resources/dictation/${appleSpeechBinary}`,
        'Contents/Resources/cua/cua-driver',
        ...(lockedUseBundle
          ? lockedUseSigningEntries('', root).map((entry) => entry.relativePath)
          : []),
        'Contents/Resources/ripgrep/rg',
      ],
      extendInfo: {
        NSMicrophoneUsageDescription:
          'Use the microphone for local dictation or calls in browser pages you approve.',
        NSCameraUsageDescription: 'Use the camera in browser pages you approve.',
        NSLocationUsageDescription: 'Share your location with browser pages you approve.',
        NSBluetoothAlwaysUsageDescription:
          'Connect to Bluetooth devices you choose in browser pages.',
      },
      notarize: !!(
        env.APPLE_API_KEY ||
        (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID)
      ),
    },
    ...windowsReleaseConfig(root, variant),
    linux: {
      icon: join(root, 'apps/desktop/build/icon.png'),
      syncDesktopName: true,
      desktop: { entry: { StartupNotify: 'true' } },
      mimeTypes: [
        'x-scheme-handler/http',
        'x-scheme-handler/https',
        'x-scheme-handler/dovo-studio',
      ],
      category: 'Development',
      executableName: variant.nightly ? 'dovo-studio-nightly' : 'dovo-studio',
      maintainer: 'Dovocode <noreply@github.com>',
      artifactName: `${variant.artifactPrefix}-\${version}-linux-\${arch}.\${ext}`,
    },
    // Default fpm compression uses slow xz/xzmt (~9 minutes across .deb and .rpm on 4-core CI).
    // Standard gzip compression is supported by every dpkg and rpm release and cuts packaging by ~80%.
    // fpm expects 'gz' for --deb-compression and 'gzip' for --rpm-compression.
    deb: {
      compression: 'gz',
    },
    rpm: {
      compression: 'gzip',
    },
    artifactName: `${variant.artifactPrefix}-\${version}-\${arch}.\${ext}`,
  }
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const target = targetPlatform()
  if (target.platform === 'darwin' && target.arch !== 'arm64')
    throw new Error('Build natively on macOS arm64, Windows x64/arm64 or Linux x64/arm64.')
  if (Number(process.versions.node.split('.')[0]) !== 26)
    throw new Error('Package with Node 26, matching the runtime native modules.')
  if (target.platform === 'darwin') verifyMacIconToolchain()
  const nodeName = target.platform === 'win32' ? 'node.exe' : 'node'
  const nodeBinary = await targetNodePath(target)
  // A stable signing identity keeps macOS Keychain access consistent across local installs.
  const macSigningIdentity =
    process.env.CSC_NAME ||
    (target.platform === 'darwin' && process.env.CSC_IDENTITY_AUTO_DISCOVERY !== 'false'
      ? execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
          encoding: 'utf8',
        }).match(/"(Developer ID Application: [^"]+)"/)?.[1]
      : undefined)

  // Content verification accepts cache restores while still rejecting stale or mixed outputs.
  await verifyDesktopBuild(root)
  const platform =
    target.platform === 'darwin'
      ? Platform.MAC
      : target.platform === 'win32'
        ? Platform.WINDOWS
        : Platform.LINUX
  const targets =
    target.platform === 'darwin'
      ? ['dmg', 'zip']
      : target.platform === 'win32'
        ? ['nsis']
        : ['deb', 'rpm', 'AppImage']
  const electron = await prepareElectron(target)
  const stage = await mkdtemp(join(tmpdir(), 'dovo-package-'))
  const variant = await releaseVariant(root)
  const timing = createTiming()
  const restoreNotarization =
    target.platform === 'darwin' ? configureMacNotarization(timing) : undefined
  /** @type {Promise<PromiseSettledResult<string>[]> | undefined} */
  let miseArchive
  function startMiseArchive() {
    // afterSign runs after notarization/stapling. Both this archive and the builder's
    // DMG/ZIP targets can now read the immutable app concurrently. Observe errors
    // immediately, and wait before cleaning up even if another target fails.
    return (miseArchive ??= Promise.allSettled([
      timing.measure('Mise archive', () => desktopMiseArchive(root)),
    ]))
  }
  const endStaging = timing.start('Stage runtime and desktop dependencies')

  try {
    const runtime = join(stage, 'runtime'),
      application = join(stage, 'application')
    const source = join(stage, 'source')
    if (!process.env.DOVO_PREPARED_RUNTIME)
      await prepareWorkspaceRouterModel(join(root, 'packages/runtime/dist/models/workspace-router'))
    const dependencies = await stageDesktopWorkspace(root, source, target)
    if (process.env.DOVO_PREPARED_RUNTIME) await copyPreparedRuntime(root, runtime, target)
    else {
      deploy(
        [
          '--config.allow-unused-patches=true',
          '--config.node-linker=hoisted',
          '--config.shared-workspace-lockfile=false',
          '--filter',
          '@dovo/api',
          'deploy',
          '--prod',
          '--legacy',
          ...(target.cross ? ['--ignore-scripts'] : []),
          runtime,
        ],
        source,
      )
      await pruneAstGrepLangPackages(runtime, target)
    }
    await mkdir(join(runtime, 'bin'))
    await cp(nodeBinary, join(runtime, 'bin', nodeName))
    await chmod(join(runtime, 'bin', nodeName), 0o755)
    const runtimeRequire = createRequire(
      await realpath(join(runtime, 'node_modules/@dovo/runtime/package.json')),
    )
    const pty = dirname(runtimeRequire.resolve('node-pty/package.json'))
    if (target.platform === 'darwin')
      await chmod(join(pty, 'prebuilds/darwin-arm64/spawn-helper'), 0o755)
    // Verify the deployed dependency closure with its bundled Node, before making an installer.
    if (target.cross) {
      if (target.platform === 'win32') {
        await pruneWindowsIllegalPaths(runtime)
        await verifyWindowsRuntimeBinaries(runtime, target.arch)
      }
    } else {
      execFileSync(
        join(runtime, 'bin', nodeName),
        ['--input-type=module', '--eval', runtimeSmoke],
        {
          cwd: runtime,
          stdio: 'inherit',
          timeout: 60000,
        },
      )
    }
    // Deploy the desktop dependency closure too (notably electron-updater).
    deploy(
      [
        '--config.allow-unused-patches=true',
        '--config.node-linker=hoisted',
        '--config.shared-workspace-lockfile=false',
        '--filter',
        '@dovo/desktop',
        'deploy',
        '--prod',
        '--legacy',
        ...(target.cross ? ['--ignore-scripts'] : []),
        application,
      ],
      source,
    )
    if (target.cross && target.platform === 'win32') await pruneWindowsIllegalPaths(application)
    await cp(join(root, 'apps/desktop/dist'), join(application, 'dist'), { recursive: true })
    await cp(join(root, 'apps/desktop/dist-electron'), join(application, 'dist-electron'), {
      recursive: true,
    })
    await writeFile(
      join(application, 'package.json'),
      JSON.stringify({
        name: variant.nightly ? 'dovo-studio-nightly' : 'dovo-studio',
        version: variant.version,
        description: 'Personal agent workspace',
        author: { name: 'Dovocode', email: 'noreply@github.com' },
        homepage: 'https://github.com/dovocode/dovo-studio',
        desktopName: `${variant.appId}.desktop`,
        license: 'UNLICENSED',
        type: 'module',
        main: 'dist-electron/main.js',
        dependencies,
      }),
    )
    await verifyDesktopImports(application)
    if (process.argv.includes('--publish') && target.platform === 'darwin' && !macSigningIdentity)
      throw new Error(
        'Publishing desktop updates requires a Developer ID signing identity (CSC_NAME).',
      )
    endStaging()
    const dictationBundle = await timing.measure('Native dictation engine', () =>
      prepareDictationEngine(root, target),
    )
    const cuaBundle = await timing.measure('Bundled Cua Driver', () =>
      prepareCuaDriver(root, target),
    )
    const lockedUse = await timing.measure('macOS Locked-Use helpers', () =>
      prepareLockedUse({
        rootDir: root,
        platform: target.platform,
        arch: target.arch,
        signIdentity: macSigningIdentity,
      }),
    )
    const ripgrepBundle = await timing.measure('Bundled ripgrep', () =>
      prepareRipgrep(root, target),
    )
    let endElectronPack, endArtifacts
    const endBuilder = timing.start('electron-builder total')
    await build({
      publish: process.argv.includes('--publish') ? 'always' : 'never',
      targets: platform.createTarget(
        process.argv.includes('--dir') ? ['dir'] : targets,
        target.arch === 'arm64' ? Arch.arm64 : Arch.x64,
      ),
      config: createDesktopBuilderConfig({
        root,
        target,
        variant,
        electron,
        application,
        dictationBundle,
        cuaBundle,
        lockedUseBundle: lockedUse.available ? lockedUse.bundle : undefined,
        ripgrepBundle,
        macSigningIdentity,
        beforePack: () => {
          endElectronPack = timing.start('Electron app and resources copy')
        },
        afterPack: async (context) => {
          endElectronPack?.()
          if (target.platform === 'darwin') configureMacSigning(context.packager)
          timeMacSigning(timing, context.packager)
          const endRuntime = timing.start('Bundle and smoke-test runtime')
          const destination = join(
            context.appOutDir,
            target.platform === 'darwin'
              ? `${variant.productName}.app/Contents/Resources/runtime`
              : 'resources/runtime',
          )
          await cp(runtime, destination, {
            recursive: true,
            dereference: target.platform === 'win32',
            verbatimSymlinks: target.platform !== 'win32',
          })
          if (target.cross) {
            if (target.platform === 'win32')
              await verifyWindowsRuntimeBinaries(destination, target.arch)
          } else {
            execFileSync(
              join(destination, 'bin', nodeName),
              ['--input-type=module', '--eval', runtimeSmoke],
              { cwd: destination, stdio: 'inherit', timeout: 60000 },
            )
          }
          endRuntime()
          // Unsigned builds have no afterSign event; start the installer phase after packing.
          if (!macSigningIdentity) endArtifacts = timing.start('Installers and update archives')
        },
        // Without a Developer ID, Electron's linker signature no longer matches the renamed bundle.
        // Ad-hoc sign that fallback so Apple Silicon can launch it.
        afterSign: async (context) => {
          if (macSigningIdentity) endArtifacts = timing.start('Installers and update archives')
          if (target.platform !== 'darwin') return
          if (!macSigningIdentity) {
            const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
            execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], {
              stdio: 'inherit',
            })
            execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
          }
          void startMiseArchive()
        },
      }),
    })
    endArtifacts?.()
    endBuilder()
    if (target.platform === 'darwin') {
      // Unsigned --dir builds may not emit afterSign.
      const [result] = await startMiseArchive()
      if (result.status === 'rejected') throw result.reason
    }
  } finally {
    if (miseArchive) await miseArchive
    restoreNotarization?.()
    timing.report()
    // Windows may briefly retain file handles after the PTY child exits.
    await rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
