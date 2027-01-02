import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Resolve macOS /tmp and /var symlinks so ExpoWidgets / React Native build phases see canonical paths.
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
if (process.platform !== 'darwin') throw new Error('Local iPhone builds require macOS and Xcode.')
const build = resolve(root, 'work/mobile-update-build')
const metroCache = process.env.EXPO_METRO_CACHE_OUTPUT_DIR || join(build, 'metro-cache')
mkdirSync(metroCache, { recursive: true })
const env = {
  ...process.env,
  // CocoaPods requires a UTF-8 locale when invoked from non-login subshells.
  LANG: process.env.LANG || 'en_US.UTF-8',
  LC_ALL: process.env.LC_ALL || 'en_US.UTF-8',
  // Pin Node for Xcode script phases when invoked from a GUI Terminal without shell version-manager init.
  NODE_BINARY: process.env.NODE_BINARY || process.execPath,
  // Isolate Metro's file cache per disposable build checkout to avoid stale/corrupt global tmpdir cache entries.
  EXPO_METRO_CACHE_OUTPUT_DIR: metroCache,
  DOVO_SOURCE_COMMIT: execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim(),
}
const run = (command, args, cwd = root, extraEnv = undefined) =>
  execFileSync(command, args, {
    cwd,
    env: extraEnv ? { ...env, ...extraEnv } : env,
    stdio: 'inherit',
  })
const shQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`
const mobile = join(root, 'apps/mobile')

function summarizeXcodeFailure(lines) {
  const clean = lines.map((line) => line.trim()).filter(Boolean)
  const errorLines = clean.filter(
    (line) =>
      !line.startsWith('note:') &&
      /(?:^|\s)(?:error:|❌|Command .* failed|The following build commands failed|exited with non-zero code:|No profiles for|No signing certificate|Provisioning profile|Signing for .* requires|User interaction is not allowed|errSec|BUILD FAILED)/i.test(
        line,
      ),
  )
  const failedSectionIndex = clean.findLastIndex((line) =>
    /The following build commands failed:/i.test(line),
  )
  const trailingFailure =
    failedSectionIndex >= 0 ? clean.slice(failedSectionIndex, failedSectionIndex + 6) : []
  const chosen =
    errorLines.length || trailingFailure.length
      ? Array.from(new Set([...errorLines.slice(-8), ...trailingFailure]))
      : clean.filter((line) => !line.startsWith('note:')).slice(-10)
  const summary = []
  for (const line of chosen) {
    if (/^at\s+/.test(line)) continue
    const compact = line.length > 160 ? `${line.slice(0, 159)}…` : line
    summary.push(compact)
  }
  return summary.slice(-10)
}

function runXcodeBuild(args, cwd, extraEnv = undefined) {
  return new Promise((resolveBuild, rejectBuild) => {
    const child = spawn('xcodebuild', args, {
      cwd,
      env: extraEnv ? { ...env, ...extraEnv } : env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const recent = []
    const carries = new Map()
    const capture = (stream) => (chunk) => {
      stream.write(chunk)
      const parts = ((carries.get(stream) ?? '') + chunk.toString('utf8')).split(/\r?\n/)
      carries.set(stream, parts.pop() ?? '')
      for (const line of parts) {
        recent.push(line)
        if (recent.length > 2000) recent.shift()
      }
    }
    child.stdout.on('data', capture(process.stdout))
    child.stderr.on('data', capture(process.stderr))
    child.once('error', rejectBuild)
    child.once('close', (code) => {
      for (const leftover of carries.values()) if (leftover) recent.push(leftover)
      if (code === 0) {
        resolveBuild()
        return
      }
      const excerpt = summarizeXcodeFailure(recent)
      if (excerpt.length) {
        process.stderr.write(`\n[build-ios-device] xcodebuild failed (exit ${code ?? 1}):\n`)
        for (const line of excerpt) process.stderr.write(`  ${line}\n`)
      }
      process.exit(code || 1)
    })
  })
}

// Build metadata can survive copied/restored checkouts with stale dist files.
// Always emit the workspace dependencies used by the release bundle.
for (const name of ['durable-connections', 'protocol', 'client-runtime'])
  rmSync(join(root, 'packages', name, 'tsconfig.build.tsbuildinfo'), { force: true })
run('pnpm', [
  '--filter',
  '@dovo/design',
  '--filter',
  '@dovo/web-ui',
  '--filter',
  '@dovo/durable-connections',
  '--filter',
  '@dovo/protocol',
  '--filter',
  '@dovo/client-runtime',
  '-r',
  'build',
])
run('pnpm', ['--filter', '@dovo/mobile', 'build'])
run(process.execPath, [
  'scripts/packaging/mobile-tinyasr.mjs',
  '--platform',
  'ios',
  '--sdk',
  'iphoneos',
])
// CNG regenerates the widget extension and its capabilities; CocoaPods installs native dependencies.
run('pnpm', ['exec', 'expo', 'prebuild', '--platform', 'ios', '--no-install'], mobile)
// Xcode normalizes /private/var -> /var in PROJECT_DIR, and with-node.sh overrides inherited
// NODE_BINARY from PATH unless pinned in .xcode.env.local. Pin both to canonical paths so
// ExpoWidgets / Metro watchFolders match when building inside macOS tmpdir (/var/folders).
writeFileSync(
  join(mobile, 'ios/.xcode.env.local'),
  `export NODE_BINARY=${shQuote(env.NODE_BINARY)}\nexport PROJECT_ROOT=${shQuote(mobile)}\n`,
)
const iosEnv = { PROJECT_ROOT: mobile }
run('pod', ['install'], join(mobile, 'ios'), iosEnv)
await runXcodeBuild(
  [
    '-workspace',
    'ios/DovoStudio.xcworkspace',
    '-scheme',
    'DovoStudio',
    '-configuration',
    'Release',
    '-destination',
    'generic/platform=iOS',
    '-derivedDataPath',
    build,
    '-allowProvisioningUpdates',
    ...(process.env.DOVO_APPLE_TEAM_ID
      ? [`DEVELOPMENT_TEAM=${process.env.DOVO_APPLE_TEAM_ID}`]
      : []),
    'build',
  ],
  mobile,
  iosEnv,
)
const application = join(build, 'Build/Products/Release-iphoneos/DovoStudio.app')
if (!existsSync(application)) throw new Error('Xcode finished without the expected iPhone app.')
console.log(`Signed iPhone app ready: ${application}`)
