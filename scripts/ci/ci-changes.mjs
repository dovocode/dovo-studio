import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ZERO_SHA = /^0+$/

// Documentation and release-note fragments do not affect build, test, or verification jobs.
const INERT_PATTERNS = [
  /^docs\//,
  /^changelog\.d\//,
  /^Formula\//,
  /^Casks\//,
  /^\.(agents|cursor|vscode|devcontainer)\//,
  /^[^/]+\.md$/,
  /^LICENSE$/,
]

// Root manifests, tool versions, shared build actions, and this workflow affect all code jobs.
const GLOBAL_CODE_PATTERNS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^vite\.config\.ts$/,
  /^tsconfig.*\.json$/,
  /^\.node-version$/,
  /^\.npmrc$/,
  /^patches\//,
  /^\.github\/workflows\/check\.yml$/,
  /^\.github\/actions\/setup-build\//,
  /^\.github\/actions\/save-dependencies\//,
  /^\.github\/actions\/task-cache\//,
  /^scripts\/ci\/build-cache\.mjs$/,
  /^scripts\/ci\/workspace-task\.mjs$/,
  /^scripts\/ci\/run-check\.mjs$/,
  /^scripts\/retry-browser\.mjs$/,
]

// Cross-package reads that are not declared in workspace package.json dependencies.
const EXTRA_OWNERS = [
  // scripts/build-hosted-catalog.mjs bundles apps/site CSS/assets and apps/artifact-server viewer.
  [/^apps\/site\//, ['@dovo/design-system']],
  [/^apps\/artifact-server\/src\/viewer\.tsx$/, ['@dovo/design-system']],
  [/^scripts\/build-hosted-catalog\.mjs$/, ['@dovo/design-system']],
  [/^scripts\/check-design-system-browser\.mjs$/, ['@dovo/design-system']],
  [/^scripts\/catalog-hosted-interactions\.mjs$/, ['@dovo/design-system']],
  [/^scripts\/ci\/design-system-shards\.mjs$/, ['@dovo/design-system']],
  [/^scripts\/ci\/run-design-system-lanes\.mjs$/, ['@dovo/design-system']],
  // Shared asset generators feed mobile, desktop, web, and design-system.
  [
    /^scripts\/(build-mobile-.*|prepare-mobile-markdown|build-mcp-apps|build-browser-viewer)\.mjs$/,
    ['@dovo/mobile', '@dovo/design-system', '@dovo/desktop', '@dovo/web'],
  ],
  [/^scripts\/build-ios-device\.mjs$/, ['@dovo/mobile']],
  [/^scripts\/packaging\/mobile-tinyasr\.mjs$/, ['@dovo/mobile']],
  // Packaging and native macOS/Windows scripts are exercised by runtime-mac, windows, and native-checks.
  [/^scripts\/packaging\//, ['@dovo/api', '@dovo/runtime', '@dovo/desktop']],
  [
    /^scripts\/(check-mobile-markdown-queue\.mjs|fixtures\/markdown-render-queue\.m)$/,
    ['@dovo/runtime'],
  ],
  [
    /^scripts\/(check-workspace-router-model|check-terminal-file-drop-native|check-peer-connection-browser)\.mjs$/,
    ['@dovo/runtime', '@dovo/desktop', '@dovo/connect-server'],
  ],
  // Browser setup affects unit, native-checks, browser, and design-system.
  [
    /^(scripts\/ci\/(install-browser\.sh|linux-apt\.mjs)|\.github\/actions\/setup-browser\/)/,
    ['@dovo/runtime', '@dovo/desktop', '@dovo/design-system'],
  ],
]

const RUNTIME_PLATFORM_PACKAGES = new Set(['@dovo/runtime', '@dovo/api', '@dovo/desktop'])
const NATIVE_CHECK_PACKAGES = new Set([
  '@dovo/runtime',
  '@dovo/api',
  '@dovo/desktop',
  '@dovo/connect-server',
])
const BROWSER_SCRIPT_PATTERN =
  /^scripts\/(run-browser-suites\.mjs|ci\/browser-.*|check-.*-browser\.mjs|browser\/)/
const CI_ONLY_SCRIPT_PATTERN =
  /^(scripts\/(ci\/.*|changelog\/.*|security\/.*|benchmarks\/.*|benchmark-.*\.mjs|lint-.*|prove\.test\.mjs|check-desktop-update-carryover\.test\.mjs|generated-assets-cache\.test\.mjs|prepare-mobile-markdown\.test\.mjs)|\.github\/workflows\/(?!check\.yml).*)/

export function readWorkspacePackages(root) {
  const workspaceText = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
  const patterns = []
  let inPackages = false
  for (const line of workspaceText.split('\n')) {
    if (/^\S/.test(line)) inPackages = line.startsWith('packages:')
    const entry = inPackages && line.match(/^\s+-\s+["']?([^"'\s]+)/)
    if (entry) patterns.push(entry[1])
  }

  const dirs = patterns.flatMap((pattern) => {
    if (!pattern.endsWith('/*')) return [pattern]
    const parent = pattern.slice(0, -2)
    const parentPath = join(root, parent)
    if (!existsSync(parentPath)) return []
    return readdirSync(parentPath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${parent}/${entry.name}`)
      .sort((a, b) => a.localeCompare(b))
  })

  const packages = []
  for (const dir of dirs) {
    const manifestPath = join(root, dir, 'package.json')
    if (!existsSync(manifestPath)) continue
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const allDeps = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    }
    packages.push({
      name: manifest.name,
      dir,
      deps: Object.entries(allDeps)
        .filter(([, version]) => String(version).startsWith('workspace:'))
        .map(([name]) => name),
    })
  }
  return packages
}

function ownersOf(file, roots) {
  const extra = EXTRA_OWNERS.flatMap(([pattern, names]) => (pattern.test(file) ? names : []))
  if (INERT_PATTERNS.some((pattern) => pattern.test(file))) return extra
  if (file.startsWith('verification/')) return extra
  if (GLOBAL_CODE_PATTERNS.some((pattern) => pattern.test(file))) return null
  if (posix.basename(file) === 'package.json') return null
  if (BROWSER_SCRIPT_PATTERN.test(file)) return extra
  if (CI_ONLY_SCRIPT_PATTERN.test(file)) return extra

  let end = file.lastIndexOf('/')
  while (end > 0) {
    const owner = roots.get(file.slice(0, end))
    if (owner) return [owner.name, ...extra]
    end = file.lastIndexOf('/', end - 1)
  }
  return extra.length > 0 ? extra : null
}

/**
 * Computes which CI jobs must run for a changed file list.
 * Fails open to all code jobs on unknown paths or missing diff information.
 */
export function decideJobs(files, packages, { full = false } = {}) {
  const allNames = new Set(packages.map((pkg) => pkg.name))
  const roots = new Map(packages.map((pkg) => [pkg.dir, pkg]))
  let affected = new Set()
  let everything = full || files === null
  let verification = full || files === null
  let browserScriptChanged = false
  let nonInertNonVerification = false
  let ciScriptOnly = false

  for (const rawFile of files ?? []) {
    const file = rawFile.replaceAll('\\', '/')
    if (file.startsWith('verification/') || file === '.github/workflows/check.yml') {
      verification = true
    }
    if (
      !INERT_PATTERNS.some((pattern) => pattern.test(file)) &&
      !file.startsWith('verification/')
    ) {
      nonInertNonVerification = true
    }
    if (BROWSER_SCRIPT_PATTERN.test(file)) {
      browserScriptChanged = true
    }

    const owners = ownersOf(file, roots)
    if (owners === null) {
      everything = true
    } else if (owners.length > 0) {
      for (const owner of owners) affected.add(owner)
    } else if (CI_ONLY_SCRIPT_PATTERN.test(file)) {
      ciScriptOnly = true
    }
  }

  if (everything) {
    affected = allNames
  } else {
    let grew = true
    while (grew) {
      grew = false
      for (const pkg of packages) {
        if (!affected.has(pkg.name) && pkg.deps.some((dep) => affected.has(dep))) {
          affected.add(pkg.name)
          grew = true
        }
      }
    }
  }

  const code = everything || nonInertNonVerification
  const hasPackages = affected.size > 0
  const onlyCiScripts = !everything && !hasPackages && !browserScriptChanged && ciScriptOnly

  return {
    verification,
    code,
    unit: everything || (code && !onlyCiScripts),
    browser: everything || browserScriptChanged || hasPackages,
    design_system: everything || affected.has('@dovo/design-system'),
    runtime_platform:
      everything || [...affected].some((name) => RUNTIME_PLATFORM_PACKAGES.has(name)),
    native_checks: everything || [...affected].some((name) => NATIVE_CHECK_PACKAGES.has(name)),
    affected: [...affected].sort((a, b) => a.localeCompare(b)),
    everything,
  }
}

function diffFiles(base, head, cwd) {
  if (!base || ZERO_SHA.test(base)) return null
  try {
    const out = execFileSync('git', ['diff', '--name-only', `${base}...${head}`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return out.split('\n').filter(Boolean)
  } catch {
    try {
      const out = execFileSync('git', ['diff', '--name-only', `${base}..${head}`], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      return out.split('\n').filter(Boolean)
    } catch {
      return null
    }
  }
}

function main() {
  const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
  const base = process.env.CI_CHANGES_BASE ?? ''
  const head = process.env.CI_CHANGES_HEAD || 'HEAD'
  const full = process.env.CI_CHANGES_FULL === 'true'
  const packages = readWorkspacePackages(root)
  const files = full ? null : diffFiles(base, head, root)
  const result = decideJobs(files, packages, { full })

  console.error(
    `CI changes (${files ? `${files.length} files` : 'full fallback'}): ` +
      `verification=${result.verification} code=${result.code} unit=${result.unit} ` +
      `browser=${result.browser} design_system=${result.design_system} ` +
      `runtime_platform=${result.runtime_platform} native_checks=${result.native_checks}`,
  )
  if (result.affected.length > 0 && !result.everything) {
    console.error(`Affected packages: ${result.affected.join(', ')}`)
  }

  for (const key of [
    'verification',
    'code',
    'unit',
    'browser',
    'design_system',
    'runtime_platform',
    'native_checks',
  ]) {
    console.log(`${key}=${result[key]}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
