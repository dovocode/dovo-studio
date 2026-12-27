import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceDirectory = 'apps/desktop/native/locked-use'
const resources = 'Contents/Resources/locked-use'
const deploymentTarget = '13.0'
const teamPlaceholder = '__DOVO_TEAM_ID__'
const daemonPlist = 'com.dovo.studio.locked-use.broker.plist'
const scripts = ['install-locked-use.sh', 'uninstall-locked-use.sh']
const sources = [
  'DovoLockedUsePlugin.m',
  'Info.plist',
  daemonPlist,
  'dovo-locked-use-broker.swift',
  'dovo-locked-use-core.swift',
  'dovo-locked-use-guard.swift',
  ...scripts,
]
const tools = [
  {
    name: 'dovo-locked-use-broker',
    identifier: 'com.dovo.studio.locked-use.broker',
    entitlements: 'entitlements.broker.plist',
  },
  {
    name: 'dovo-locked-use-guard',
    identifier: 'com.dovo.studio.locked-use.guard',
    entitlements: 'entitlements.guard.plist',
  },
]

/**
 * Every native file inside `appPath` and how to sign it. Add each `relativePath` to
 * electron-builder's `mac.binaries`. The app's own entitlements disable library validation, so
 * these files must never inherit them.
 */
export function lockedUseSigningEntries(appPath, rootDir = repositoryRoot) {
  const entry = (name, identifier, entitlements) => ({
    path: join(appPath, resources, name),
    relativePath: `${resources}/${name}`,
    identifier,
    hardenedRuntime: true,
    entitlements: join(rootDir, sourceDirectory, entitlements),
  })
  return [
    // An explicit empty file. osx-sign gives a file without one its own default entitlements.
    entry(
      'DovoLockedUse.bundle/Contents/MacOS/DovoLockedUse',
      'com.dovo.studio.locked-use.plugin',
      'entitlements.broker.plist',
    ),
    ...tools.map(({ name, identifier, entitlements }) => entry(name, identifier, entitlements)),
  ]
}

/** The entitlements file for a locked-use binary or bundle, or undefined for every other file. */
export function lockedUseEntitlementsForPath(filePath, rootDir = repositoryRoot) {
  const path = filePath.replaceAll('\\', '/')
  if (path.endsWith(`.app/${resources}/DovoLockedUse.bundle`)) {
    return join(rootDir, sourceDirectory, 'entitlements.broker.plist')
  }
  return lockedUseSigningEntries('', rootDir).find(({ relativePath }) =>
    path.endsWith(`.app/${relativePath}`),
  )?.entitlements
}

function teamOf(signIdentity, teamId) {
  if (!signIdentity) return null
  const team = signIdentity.match(/\(([A-Z0-9]{10})\)$/)?.[1] ?? teamId
  if (!/^[A-Z0-9]{10}$/.test(team ?? ''))
    throw new Error('Set APPLE_TEAM_ID, because the signing identity does not name its Apple team.')
  return team
}

/** Gives a bare executable a bundle identifier, which codesign and the privacy settings use. */
export function toolInfoPlist(identifier) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${identifier}</string>
  <key>CFBundleName</key><string>Dovo Studio</string>
  <key>CFBundleShortVersionString</key><string>1</string>
  <key>CFBundleVersion</key><string>1</string>
</dict></plist>
`
}

export function lockedUseCommands({ source, bundle, build, arch }) {
  const target = `${arch === 'x64' ? 'x86_64' : 'arm64'}-apple-macos${deploymentTarget}`
  const xcrun = ['--sdk', 'macosx']
  return [
    [
      ...xcrun,
      'clang',
      '-target',
      target,
      '-fobjc-arc',
      '-fvisibility=hidden',
      '-Wall',
      '-Werror',
      '-O2',
      '-bundle',
      '-framework',
      'Foundation',
      '-framework',
      'Security',
      join(source, 'DovoLockedUsePlugin.m'),
      '-o',
      join(bundle, 'DovoLockedUse.bundle/Contents/MacOS/DovoLockedUse'),
    ],
    ...tools.map(({ name }) => [
      ...xcrun,
      'swiftc',
      '-target',
      target,
      '-swift-version',
      '5',
      '-O',
      '-module-name',
      name.replaceAll('-', '_'),
      join(source, 'dovo-locked-use-core.swift'),
      join(source, `${name}.swift`),
      '-Xlinker',
      '-sectcreate',
      '-Xlinker',
      '__TEXT',
      '-Xlinker',
      '__info_plist',
      '-Xlinker',
      join(build, `${name}.plist`),
      '-o',
      join(bundle, name),
    ]),
  ]
}

async function fingerprintOf(source, facts) {
  const hash = createHash('sha256').update(JSON.stringify(facts))
  for (const file of [...sources.map((name) => join(source, name)), fileURLToPath(import.meta.url)])
    hash.update(await readFile(file)).update('\0')
  return hash.digest('hex')
}

async function cached(bundle, fingerprint) {
  try {
    const manifest = JSON.parse(await readFile(join(bundle, 'build.json'), 'utf8'))
    return manifest?.fingerprint === fingerprint
  } catch (error) {
    if (error instanceof SyntaxError || error.code === 'ENOENT') return false
    throw error
  }
}

/**
 * Builds the locked-use components on a Mac. Ship `bundle` as `Resources/locked-use`.
 * `signIdentity` only names the team that the installer trusts. electron-builder signs the files
 * later, because CI imports the certificate then. Without an identity the installer refuses to run.
 */
export async function prepareLockedUse({
  rootDir = repositoryRoot,
  platform,
  arch,
  signIdentity = null,
  teamId = process.env.APPLE_TEAM_ID,
  run = execFileSync,
}) {
  if (platform !== 'darwin') return { available: false }
  const team = teamOf(signIdentity, teamId)
  const source = join(rootDir, sourceDirectory)
  const directory = join(rootDir, 'work/locked-use', `${platform}-${arch}`)
  const bundle = join(directory, 'bundle')
  const build = join(directory, 'build')
  const compiler = String(
    run('xcrun', ['--sdk', 'macosx', 'swiftc', '--version'], { encoding: 'utf8' }),
  ).trim()
  const fingerprint = await fingerprintOf(source, { arch, team, compiler })
  const result = { available: true, bundle, teamId: team }
  if (await cached(bundle, fingerprint)) return result

  for (const path of [bundle, build]) await rm(path, { recursive: true, force: true })
  await mkdir(join(bundle, 'DovoLockedUse.bundle/Contents/MacOS'), { recursive: true })
  await mkdir(build, { recursive: true })
  for (const { name, identifier } of tools)
    await writeFile(join(build, `${name}.plist`), toolInfoPlist(identifier))
  for (const args of lockedUseCommands({ source, bundle, build, arch }))
    run('xcrun', args, { stdio: 'inherit' })
  await cp(join(source, 'Info.plist'), join(bundle, 'DovoLockedUse.bundle/Contents/Info.plist'))
  await cp(join(source, daemonPlist), join(bundle, daemonPlist))
  for (const name of scripts) {
    const script = await readFile(join(source, name), 'utf8')
    await writeFile(join(bundle, name), team ? script.replace(teamPlaceholder, team) : script)
    await chmod(join(bundle, name), 0o755)
  }
  await writeFile(join(bundle, 'build.json'), `${JSON.stringify({ fingerprint })}\n`)
  return result
}
