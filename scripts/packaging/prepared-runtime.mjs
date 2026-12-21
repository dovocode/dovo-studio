import { mkdtemp, readFile, readdir, rm, writeFile, chmod, realpath, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, isAbsolute, dirname, relative } from 'node:path'
import { createRequire } from 'node:module'
import { deploy } from './deploy.mjs'
import { stageWorkspace } from './stage-workspace.mjs'
import { releaseVariant } from './release-variant.mjs'
import { buildDigest } from './build-fingerprint.mjs'
import { runtimeSmoke } from './runtime-smoke.mjs'
import { execFileSync } from 'node:child_process'
import { prepareWorkspaceRouterModel } from './workspace-router-model.mjs'
import { isWindowsPe, targetNodeVersion, targetPlatform } from './target-platform.mjs'

async function stamp(root, target = targetPlatform()) {
  const { version } = await releaseVariant(root)
  const packages = [
    'apps/api',
    'packages/runtime',
    'packages/protocol',
    'packages/client-runtime',
    'packages/durable-connections',
    'packages/push',
  ]
  return {
    version,
    platform: target.platform,
    arch: target.arch,
    node: await targetNodeVersion(root, target),
    content: await buildDigest(root, [
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'patches',
      'scripts/packaging',
      ...packages.flatMap((name) => [`${name}/package.json`, `${name}/dist`]),
    ]),
  }
}

const windowsIllegalChars = /[<>:"\\|?*]/
const windowsReservedName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
const windowsTrailingDotOrSpace = /[. ]$/

export function isWindowsIllegalName(name) {
  if (
    windowsIllegalChars.test(name) ||
    windowsReservedName.test(name) ||
    windowsTrailingDotOrSpace.test(name)
  )
    return true
  for (let i = 0; i < name.length; i++) if (name.charCodeAt(i) < 0x20) return true
  return false
}

/** Remove dependency files whose names cannot exist on Windows NTFS (e.g. colons in test mocks). */
export async function pruneWindowsIllegalPaths(directory, root = directory) {
  const removed = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (isWindowsIllegalName(entry.name)) {
      await rm(fullPath, { recursive: true, force: true })
      const rel = relative(root, fullPath).replaceAll('\\', '/')
      removed.push(rel)
      console.log(`[packaging] Removed Windows-illegal path: ${rel}`)
      continue
    }
    if (entry.isDirectory()) removed.push(...(await pruneWindowsIllegalPaths(fullPath, root)))
  }
  return removed
}

const astGrepPrebuildOs = {
  darwin: 'macOS',
  linux: 'Linux',
  win32: 'Windows',
}

const astGrepPrebuildArch = {
  x64: 'X64',
  arm64: 'ARM64',
}

/**
 * Strip C grammar sources (`src/`) and non-target platform prebuilds from deployed
 * `@ast-grep/lang-*` packages so installers only ship native grammars for the target OS/arch.
 */
export async function pruneAstGrepLangPackages(runtimeDir, target = targetPlatform()) {
  const scopeDir = join(runtimeDir, 'node_modules/@ast-grep')
  let entries
  try {
    entries = await readdir(scopeDir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return { prunedPackages: 0, removedEntries: 0 }
    throw error
  }
  const osLabel = astGrepPrebuildOs[target.platform]
  const archLabel = astGrepPrebuildArch[target.arch]
  const keepPrebuild = osLabel && archLabel ? `prebuild-${osLabel}-${archLabel}` : null

  let prunedPackages = 0
  let removedEntries = 0
  for (const entry of entries) {
    if (!entry.name.startsWith('lang-')) continue
    const pkgDir = join(scopeDir, entry.name)
    let touched = false
    const srcDir = join(pkgDir, 'src')
    try {
      await rm(srcDir, { recursive: true, force: true })
      removedEntries++
      touched = true
    } catch {
      /* ignore missing src dir */
    }
    const prebuildsDir = join(pkgDir, 'prebuilds')
    try {
      for (const prebuild of await readdir(prebuildsDir, { withFileTypes: true })) {
        if (keepPrebuild && prebuild.name === keepPrebuild) continue
        await rm(join(prebuildsDir, prebuild.name), { recursive: true, force: true })
        removedEntries++
        touched = true
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    if (touched) prunedPackages++
  }
  return { prunedPackages, removedEntries }
}

/** Verify cross-deployed Windows native addons exist and are valid PE binaries before archiving. */
export async function verifyWindowsRuntimeBinaries(runtimeDir, arch) {
  const runtimeRequire = createRequire(
    await realpath(join(runtimeDir, 'node_modules/@dovo/runtime/package.json')),
  )
  const sqliteDir = dirname(runtimeRequire.resolve('better-sqlite3/package.json'))
  const ptyDir = dirname(runtimeRequire.resolve('node-pty/package.json'))
  const onnxDir = dirname(runtimeRequire.resolve('onnxruntime-node/package.json'))
  const sharpPkg = `@img/sharp-win32-${arch}`
  // @img/sharp-* exports "./package" (not "./package.json").
  const sharpDir = dirname(runtimeRequire.resolve(`${sharpPkg}/package`))
  const esbuildPkg = `@esbuild/win32-${arch}`
  const esbuildDir = dirname(runtimeRequire.resolve(`${esbuildPkg}/package.json`))
  const astGrepPkg = `@ast-grep/napi-win32-${arch}-msvc`
  const astGrepDir = dirname(runtimeRequire.resolve(`${astGrepPkg}/package.json`))

  const sharpLibFiles = (await readdir(join(sharpDir, 'lib'))).filter((name) =>
    name.endsWith('.node'),
  )
  if (!sharpLibFiles.length) throw new Error(`Missing native .node addon in ${sharpPkg}/lib`)

  const expected = [
    join(sqliteDir, `prebuilds/win32-${arch}.node`),
    join(ptyDir, `prebuilds/win32-${arch}/conpty.node`),
    join(ptyDir, `prebuilds/win32-${arch}/conpty_console_list.node`),
    join(onnxDir, `bin/napi-v6/win32/${arch}/onnxruntime_binding.node`),
    join(onnxDir, `bin/napi-v6/win32/${arch}/onnxruntime.dll`),
    join(sharpDir, 'lib', sharpLibFiles[0]),
    join(esbuildDir, 'esbuild.exe'),
    join(astGrepDir, `ast-grep-napi.win32-${arch}-msvc.node`),
  ]
  if (arch === 'x64') {
    const astGrepPythonDir = dirname(runtimeRequire.resolve('@ast-grep/lang-python/package.json'))
    expected.push(join(astGrepPythonDir, 'prebuilds/prebuild-Windows-X64/parser.so'))
  }
  for (const file of expected) {
    if (!(await isWindowsPe(file)))
      throw new Error(`Expected Windows PE native binary is missing or invalid: ${file}`)
  }
}

export async function prepareRuntime(root, targetDir, target = targetPlatform()) {
  await prepareWorkspaceRouterModel(join(root, 'packages/runtime/dist/models/workspace-router'))
  const stage = await mkdtemp(join(tmpdir(), 'dovo-prepare-runtime-'))
  try {
    const source = join(stage, 'source')
    await stageWorkspace(root, source, target)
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
        // Cross-target installs must not execute host-platform lifecycle scripts (e.g. esbuild, node-pty).
        ...(target.cross ? ['--ignore-scripts'] : []),
        targetDir,
      ],
      source,
    )
    await pruneAstGrepLangPackages(targetDir, target)
    if (target.platform === 'darwin') {
      const require = createRequire(
        await realpath(join(targetDir, 'node_modules/@dovo/runtime/package.json')),
      )
      const pty = dirname(require.resolve('node-pty/package.json'))
      await chmod(join(pty, `prebuilds/darwin-${target.arch}/spawn-helper`), 0o755)
    }
    if (target.cross) {
      if (target.platform === 'win32') {
        await pruneWindowsIllegalPaths(targetDir)
        await verifyWindowsRuntimeBinaries(targetDir, target.arch)
      }
    } else {
      execFileSync(process.execPath, ['--input-type=module', '--eval', runtimeSmoke], {
        cwd: targetDir,
        stdio: 'inherit',
        timeout: 60000,
      })
    }
    await writeFile(
      join(targetDir, '.dovo-runtime.json'),
      JSON.stringify(await stamp(root, target)),
    )
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

async function preparedRuntime(root, target = targetPlatform()) {
  const directory = process.env.DOVO_PREPARED_RUNTIME
  if (!directory || !isAbsolute(directory))
    throw new Error('DOVO_PREPARED_RUNTIME must be an absolute path')
  const actual = JSON.parse(await readFile(join(directory, '.dovo-runtime.json'), 'utf8'))
  if (JSON.stringify(actual) !== JSON.stringify(await stamp(root, target)))
    throw new Error(
      'Prepared runtime does not match this build, release version or native platform',
    )
  return directory
}

export async function copyPreparedRuntime(root, destination, target = targetPlatform()) {
  await cp(await preparedRuntime(root, target), destination, {
    recursive: true,
    dereference: target.platform === 'win32',
    verbatimSymlinks: target.platform !== 'win32',
  })
}
