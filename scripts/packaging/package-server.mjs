import { prepareDictationEngine } from './dictation-engine.mjs'
import { prepareCuaDriver } from './cua-driver.mjs'
import { prepareRipgrep } from './ripgrep.mjs'
import { runtimeSmoke } from './runtime-smoke.mjs'
import { deploy } from './deploy.mjs'
import { stageWorkspace } from './stage-workspace.mjs'
import { releaseVariant } from './release-variant.mjs'
import {
  copyPreparedRuntime,
  pruneAstGrepLangPackages,
  pruneWindowsIllegalPaths,
  verifyWindowsRuntimeBinaries,
} from './prepared-runtime.mjs'
import { targetNodePath, targetPlatform } from './target-platform.mjs'
import { mkdtemp, cp, mkdir, writeFile, chmod, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { archiveTool } from './archive-tool.mjs'
import { prepareWorkspaceRouterModel } from './workspace-router-model.mjs'
const root = fileURLToPath(new URL('../../', import.meta.url))
const target = targetPlatform()
if (Number(process.versions.node.split('.')[0]) !== 26) throw new Error('Package with Node 26.')
const windows = target.platform === 'win32'
const nodeName = windows ? 'node.exe' : 'node'
const nodeBinary = await targetNodePath(target)
const { version, nightly } = await releaseVariant(root)
const launcher = nightly ? 'dovo-server-nightly' : 'dovo-server'
const stage = await mkdtemp(join(tmpdir(), 'dovo-server-package-'))
try {
  const source = join(stage, 'source'),
    archive = join(stage, 'archive')
  const server = join(archive, 'libexec/server')
  await mkdir(join(archive, 'libexec'), { recursive: true })
  if (process.env.DOVO_PREPARED_RUNTIME) {
    await copyPreparedRuntime(root, server, target)
  } else {
    await prepareWorkspaceRouterModel(join(root, 'packages/runtime/dist/models/workspace-router'))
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
        ...(target.cross ? ['--ignore-scripts'] : []),
        windows ? join(stage, 'deployed') : server,
      ],
      source,
    )
    // Materialize pnpm symlinks/junctions before archiving; ZIPs must not reference the build machine.
    if (windows) await cp(join(stage, 'deployed'), server, { recursive: true, dereference: true })
    await pruneAstGrepLangPackages(server, target)
  }
  await cp(nodeBinary, join(archive, 'libexec', nodeName))
  await chmod(join(archive, 'libexec', nodeName), 0o755)
  const runtimeRequire = createRequire(
    await realpath(join(server, 'node_modules/@dovo/runtime/package.json')),
  )
  if (target.platform === 'darwin') {
    const pty = dirname(runtimeRequire.resolve('node-pty/package.json'))
    await chmod(join(pty, `prebuilds/darwin-${target.arch}/spawn-helper`), 0o755)
  }
  await cp(await prepareDictationEngine(root, target), join(archive, 'libexec/dictation'), {
    recursive: true,
  })
  await cp(await prepareCuaDriver(root, target), join(archive, 'libexec/cua'), {
    recursive: true,
  })
  await cp(await prepareRipgrep(root, target), join(archive, 'libexec/ripgrep'), {
    recursive: true,
  })
  await mkdir(join(archive, 'bin'))
  if (windows)
    await writeFile(
      join(archive, `bin/${launcher}.cmd`),
      '@echo off\r\nsetlocal\r\nset DOVO_SERVER_DISTRIBUTION=archive\r\n"%~dp0..\\libexec\\node.exe" "%~dp0..\\libexec\\server\\dist\\server-cli.js" %*\r\nexit /b %errorlevel%\r\n',
    )
  else
    await writeFile(
      join(archive, `bin/${launcher}`),
      `#!/bin/sh
set -eu
entry="$0"
while [ -L "$entry" ]; do
  parent=$(CDPATH= cd -- "$(dirname -- "$entry")" && pwd)
  entry=$(readlink "$entry")
  case "$entry" in /*) ;; *) entry="$parent/$entry" ;; esac
done
base=$(CDPATH= cd -- "$(dirname -- "$entry")/.." && pwd)
export DOVO_SERVER_DISTRIBUTION=archive
export DOVO_SERVER_LAUNCHER="$0"
exec "$base/libexec/node" "$base/libexec/server/dist/server-cli.js" "$@"
`,
      { mode: 0o755 },
    )
  await writeFile(join(archive, 'VERSION'), `${version}\n`)
  if (target.cross) {
    if (windows) {
      await pruneWindowsIllegalPaths(server)
      await verifyWindowsRuntimeBinaries(server, target.arch)
    }
  } else {
    execFileSync(
      join(archive, 'libexec', nodeName),
      [join(server, 'dist/server-cli.js'), '--help'],
      { stdio: 'inherit' },
    )
    execFileSync(
      join(archive, 'libexec', nodeName),
      ['--input-type=module', '--eval', runtimeSmoke],
      { cwd: server, stdio: 'inherit', timeout: 60000 },
    )
  }
  const output = resolve(root, 'release')
  await mkdir(output, { recursive: true })
  const name = `Dovo-Server${nightly ? '-Nightly' : ''}-${version}-${windows ? 'windows' : target.platform === 'darwin' ? 'macos' : 'linux'}-${target.arch}.${windows ? 'zip' : 'tar.gz'}`
  execFileSync(
    archiveTool(process.platform, undefined, { format: windows ? 'zip' : 'tar' }),
    [windows ? '-acf' : '-czf', join(output, name), '-C', archive, '.'],
    { stdio: 'inherit' },
  )
  console.log(join(output, name))
} finally {
  // Windows may briefly retain file handles after the PTY child exits.
  await rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
