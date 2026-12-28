import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const UPSTREAM_REPO = 'trycua/cua'
const SKILL_REPO_PATH = 'libs/cua-driver/rust/Skills/cua-driver'
const TAG_PREFIX = 'cua-driver-rs-v'
const SHA256_RE = /^[a-f0-9]{64}$/
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

const TARGET_SPECS = [
  {
    key: 'darwin-arm64',
    filename: (v) => `cua-driver-rs-${v}-darwin-arm64-cli.tar.gz`,
    format: 'tar.gz',
    binaryName: 'cua-driver',
    topDir: (v) => `cua-driver-rs-${v}-darwin-arm64-cli`,
  },
  {
    key: 'darwin-x64',
    filename: (v) => `cua-driver-rs-${v}-darwin-x86_64-cli.tar.gz`,
    format: 'tar.gz',
    binaryName: 'cua-driver',
    topDir: (v) => `cua-driver-rs-${v}-darwin-x86_64-cli`,
  },
  {
    key: 'linux-arm64',
    filename: (v) => `cua-driver-rs-${v}-linux-arm64-cli.tar.gz`,
    format: 'tar.gz',
    binaryName: 'cua-driver',
    topDir: () => '',
  },
  {
    key: 'linux-x64',
    filename: (v) => `cua-driver-rs-${v}-linux-x86_64-cli.tar.gz`,
    format: 'tar.gz',
    binaryName: 'cua-driver',
    topDir: () => '',
  },
  {
    key: 'win32-arm64',
    filename: (v) => `cua-driver-rs-${v}-windows-arm64-cli.zip`,
    format: 'zip',
    binaryName: 'cua-driver.exe',
    topDir: (v) => `cua-driver-rs-${v}-windows-arm64-cli`,
  },
  {
    key: 'win32-x64',
    filename: (v) => `cua-driver-rs-${v}-windows-x86_64-cli.zip`,
    format: 'zip',
    binaryName: 'cua-driver.exe',
    topDir: (v) => `cua-driver-rs-${v}-windows-x86_64-cli`,
  },
]

const CUA_DRIVER_NPM_PACKAGES = [
  '@trycua/cua-driver-darwin-arm64',
  '@trycua/cua-driver-darwin-x64',
  '@trycua/cua-driver-linux-arm64-gnu',
  '@trycua/cua-driver-linux-x64-gnu',
  '@trycua/cua-driver-win32-arm64-msvc',
  '@trycua/cua-driver-win32-x64-msvc',
  '@trycua/cua-driver',
]

export function parseArgs(argv) {
  let version = null
  let dryRun = false
  let skipInstall = false
  let prepare = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') continue
    if (arg === '--dry-run') dryRun = true
    else if (arg === '--skip-install') skipInstall = true
    else if (arg === '--prepare') prepare = true
    else if (arg === '--version') {
      const value = argv[++i]
      if (!value) throw new Error('--version requires a version argument (e.g. 0.81.1)')
      version = value.replace(/^v/, '').replace(/^cua-driver-rs-v/, '')
    } else if (arg.startsWith('--version=')) {
      version = arg
        .slice('--version='.length)
        .replace(/^v/, '')
        .replace(/^cua-driver-rs-v/, '')
    } else if (arg === '--help' || arg === '-h') {
      return { help: true, version, dryRun, skipInstall, prepare }
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  if (version && !VERSION_RE.test(version)) {
    throw new Error(`Invalid Cua Driver version: ${version}`)
  }
  return { help: false, version, dryRun, skipInstall, prepare }
}

function githubToken() {
  const envToken = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim()
  if (envToken) return envToken
  try {
    const token = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim()
    return token || null
  } catch {
    return null
  }
}

async function fetchJson(url, headers = {}, fetchImpl = fetch) {
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(30000) })
  if (!response.ok) {
    throw new Error(`Request failed (${response.status} ${response.statusText}) for ${url}`)
  }
  return response.json()
}

async function fetchText(url, headers = {}, fetchImpl = fetch) {
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(30000) })
  if (!response.ok) {
    throw new Error(`Request failed (${response.status} ${response.statusText}) for ${url}`)
  }
  return response.text()
}

export function parseChecksumsText(text) {
  const map = new Map()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line)
    if (match) map.set(match[2].trim(), match[1].toLowerCase())
  }
  return map
}

export function buildCuaManifest(version, releaseAssets, fallbackChecksums = new Map()) {
  if (!VERSION_RE.test(version)) throw new Error(`Invalid Cua Driver version: ${version}`)
  const byName = new Map(releaseAssets.map((asset) => [asset.name, asset]))
  const assets = {}
  for (const spec of TARGET_SPECS) {
    const filename = spec.filename(version)
    const entry = byName.get(filename)
    if (!entry) throw new Error(`Release ${TAG_PREFIX}${version} is missing asset ${filename}`)
    const digest =
      typeof entry.digest === 'string' && entry.digest.startsWith('sha256:')
        ? entry.digest.slice('sha256:'.length).toLowerCase()
        : fallbackChecksums.get(filename)
    if (!digest || !SHA256_RE.test(digest)) {
      throw new Error(`Missing or invalid SHA-256 checksum for ${filename}`)
    }
    assets[spec.key] = {
      filename,
      sha256: digest,
      format: spec.format,
      binaryName: spec.binaryName,
      topDir: spec.topDir(version),
    }
  }
  return {
    version,
    tag: `${TAG_PREFIX}${version}`,
    assets,
  }
}

export function updateDesktopManifestText(text, version) {
  const manifest = JSON.parse(text)
  if (!manifest.dependencies || typeof manifest.dependencies['@trycua/cua-driver'] !== 'string') {
    throw new Error('apps/desktop/package.json is missing dependencies["@trycua/cua-driver"]')
  }
  if (manifest.dependencies['@trycua/cua-driver'] === version) return text
  manifest.dependencies['@trycua/cua-driver'] = version
  return `${JSON.stringify(manifest, null, 2)}\n`
}

export function updateWorkspaceMinimumReleaseAge(text, version) {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => /^minimumReleaseAgeExclude\s*:/.test(line))
  if (start === -1) return text
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim() !== '' && !/^\s+/.test(lines[i])) {
      end = i
      break
    }
  }
  const section = lines.slice(start + 1, end)
  const kept = section.filter(
    (line) => !/^\s*-\s*['"]?@trycua\/cua-driver(?:-[^@'"]+)?@/.test(line),
  )
  // Insert updated entries before any trailing blank lines in the section.
  let insertAt = kept.length
  while (insertAt > 0 && kept[insertAt - 1].trim() === '') insertAt--
  const entries = CUA_DRIVER_NPM_PACKAGES.map((pkg) => `  - '${pkg}@${version}'`)
  const updatedSection = [...kept.slice(0, insertAt), ...entries, ...kept.slice(insertAt)]
  return [...lines.slice(0, start + 1), ...updatedSection, ...lines.slice(end)].join('\n')
}

export function updateBundledSkillVersionText(text, version) {
  const pattern = /export const BUNDLED_CUA_SKILL_VERSION = '[^']+'/
  if (!pattern.test(text)) {
    throw new Error(
      'Could not find BUNDLED_CUA_SKILL_VERSION in packages/runtime/src/computer-use/cua.ts',
    )
  }
  return text.replace(pattern, `export const BUNDLED_CUA_SKILL_VERSION = '${version}'`)
}

export function validateSkillFiles(files) {
  const skill = files.get('SKILL.md')
  if (!skill) throw new Error('Upstream Cua skill pack is missing SKILL.md')
  if (Buffer.byteLength(skill, 'utf8') > 64000) {
    throw new Error('Upstream SKILL.md exceeds the 64 KB runtime skill import limit')
  }
  if (!/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(skill)) {
    throw new Error('Upstream SKILL.md is missing YAML frontmatter')
  }
}

async function resolveLatestVersion(fetchImpl) {
  const pkg = await fetchJson(
    'https://registry.npmjs.org/@trycua/cua-driver/latest',
    { Accept: 'application/json' },
    fetchImpl,
  )
  if (!pkg || typeof pkg.version !== 'string' || !VERSION_RE.test(pkg.version)) {
    throw new Error('Could not resolve latest @trycua/cua-driver version from npm')
  }
  return pkg.version
}

async function fetchRelease(version, headers, fetchImpl) {
  return fetchJson(
    `https://api.github.com/repos/${UPSTREAM_REPO}/releases/tags/${TAG_PREFIX}${version}`,
    headers,
    fetchImpl,
  )
}

async function verifyNpmPackagePublished(version, fetchImpl) {
  const url = `https://registry.npmjs.org/@trycua/cua-driver/${encodeURIComponent(version)}`
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    throw new Error(
      `@trycua/cua-driver@${version} is not published on npm yet (HTTP ${response.status}). Wait for the npm publish before updating.`,
    )
  }
}

async function fetchUpstreamSkillPack(tag, headers, fetchImpl) {
  const entries = await fetchJson(
    `https://api.github.com/repos/${UPSTREAM_REPO}/contents/${SKILL_REPO_PATH}?ref=${encodeURIComponent(tag)}`,
    headers,
    fetchImpl,
  )
  if (!Array.isArray(entries)) {
    throw new Error(`Unexpected response listing ${SKILL_REPO_PATH} at ${tag}`)
  }
  const markdownFiles = entries
    .filter((entry) => entry.type === 'file' && entry.name.endsWith('.md'))
    .sort((a, b) => a.name.localeCompare(b.name))
  const contents = new Map()
  for (const entry of markdownFiles) {
    const raw = await fetchText(
      `https://api.github.com/repos/${UPSTREAM_REPO}/contents/${SKILL_REPO_PATH}/${encodeURIComponent(entry.name)}?ref=${encodeURIComponent(tag)}`,
      { ...headers, Accept: 'application/vnd.github.raw' },
      fetchImpl,
    )
    contents.set(entry.name, raw)
  }
  validateSkillFiles(contents)
  return contents
}

async function writeIfChanged(filePath, nextContent) {
  let current = null
  try {
    current = await readFile(filePath, 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  if (current === nextContent) return false
  await writeFile(filePath, nextContent, 'utf8')
  return true
}

async function syncSkillDirectory(targetDir, files) {
  let changed = false
  let existingNames = []
  try {
    existingNames = (await readdir(targetDir)).sort((a, b) => a.localeCompare(b))
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const nextNames = [...files.keys()].sort((a, b) => a.localeCompare(b))
  if (
    existingNames.length !== nextNames.length ||
    existingNames.some((name, index) => name !== nextNames[index])
  ) {
    changed = true
  } else {
    for (const [name, content] of files) {
      const current = await readFile(join(targetDir, name), 'utf8')
      if (current !== content) {
        changed = true
        break
      }
    }
  }
  if (!changed) return false
  const parent = dirname(targetDir)
  const staging = await mkdtemp(join(parent, '.cua-skill-stage-'))
  try {
    for (const [name, content] of files) {
      await writeFile(join(staging, name), content, 'utf8')
    }
    const backup = `${targetDir}.previous-${process.pid}`
    await rm(backup, { recursive: true, force: true })
    let hadTarget = false
    try {
      await rename(targetDir, backup)
      hadTarget = true
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    try {
      await rename(staging, targetDir)
    } catch (error) {
      if (hadTarget) await rename(backup, targetDir)
      throw error
    }
    if (hadTarget) await rm(backup, { recursive: true, force: true })
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  return true
}

export async function updateCua({
  root = REPO_ROOT,
  version = null,
  dryRun = false,
  skipInstall = false,
  prepare = false,
  fetchImpl = fetch,
  run = execFileSync,
} = {}) {
  const token = githubToken()
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'dovo-studio-update-cua',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const targetVersion = version ?? (await resolveLatestVersion(fetchImpl))
  const release = await fetchRelease(targetVersion, headers, fetchImpl)
  if (release.draft) {
    throw new Error(`Release ${release.tag_name} is still a draft`)
  }
  const resolvedVersion = release.tag_name.slice(TAG_PREFIX.length)
  if (!VERSION_RE.test(resolvedVersion)) {
    throw new Error(`Unexpected release tag format: ${release.tag_name}`)
  }

  let fallbackChecksums = new Map()
  const sumsAsset = (release.assets ?? []).find(
    (asset) => asset.name === 'SHA256SUMS' || asset.name === 'checksums.txt',
  )
  const needsFallback = TARGET_SPECS.some((spec) => {
    const filename = spec.filename(resolvedVersion)
    const entry = (release.assets ?? []).find((asset) => asset.name === filename)
    return !(typeof entry?.digest === 'string' && entry.digest.startsWith('sha256:'))
  })
  if (needsFallback && sumsAsset?.browser_download_url) {
    fallbackChecksums = parseChecksumsText(
      await fetchText(sumsAsset.browser_download_url, headers, fetchImpl),
    )
  }

  const manifest = buildCuaManifest(resolvedVersion, release.assets ?? [], fallbackChecksums)
  if (version) await verifyNpmPackagePublished(resolvedVersion, fetchImpl)
  const skillFiles = await fetchUpstreamSkillPack(manifest.tag, headers, fetchImpl)

  const manifestPath = join(root, 'scripts/packaging/cua-driver-manifest.json')
  const desktopPackagePath = join(root, 'apps/desktop/package.json')
  const workspaceYamlPath = join(root, 'pnpm-workspace.yaml')
  const cuaTsPath = join(root, 'packages/runtime/src/computer-use/cua.ts')
  const skillDir = join(root, 'packages/runtime/cua-skill')
  const dockerfilePath = 'packages/runtime/bot-desktop/Dockerfile'
  let dockerfile = await readFile(join(root, dockerfilePath), 'utf8')
  for (const [name, value] of Object.entries({
    CUA_DRIVER_VERSION: manifest.version,
    CUA_DRIVER_SHA256_AMD64: manifest.assets['linux-x64'].sha256,
    CUA_DRIVER_SHA256_ARM64: manifest.assets['linux-arm64'].sha256,
  })) {
    const pin = new RegExp(`^ARG ${name}=.*$`, 'm')
    if (!pin.test(dockerfile)) throw new Error(`Missing ${name} in ${dockerfilePath}`)
    dockerfile = dockerfile.replace(pin, `ARG ${name}=${value}`)
  }

  const previousManifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const nextManifestText = `${JSON.stringify(manifest, null, 2)}\n`
  const nextDesktopText = updateDesktopManifestText(
    await readFile(desktopPackagePath, 'utf8'),
    resolvedVersion,
  )
  const nextWorkspaceText = updateWorkspaceMinimumReleaseAge(
    await readFile(workspaceYamlPath, 'utf8'),
    resolvedVersion,
  )
  const nextCuaTsText = updateBundledSkillVersionText(
    await readFile(cuaTsPath, 'utf8'),
    resolvedVersion,
  )

  if (dryRun) {
    return {
      previousVersion: previousManifest.version,
      version: resolvedVersion,
      tag: manifest.tag,
      skillFiles: [...skillFiles.keys()],
      changedFiles: [],
      dryRun: true,
    }
  }

  const changedFiles = []
  if (await writeIfChanged(manifestPath, nextManifestText)) {
    changedFiles.push('scripts/packaging/cua-driver-manifest.json')
  }
  const desktopChanged = await writeIfChanged(desktopPackagePath, nextDesktopText)
  if (desktopChanged) changedFiles.push('apps/desktop/package.json')
  const workspaceChanged = await writeIfChanged(workspaceYamlPath, nextWorkspaceText)
  if (workspaceChanged) changedFiles.push('pnpm-workspace.yaml')
  if (await writeIfChanged(cuaTsPath, nextCuaTsText)) {
    changedFiles.push('packages/runtime/src/computer-use/cua.ts')
  }
  if (await writeIfChanged(join(root, dockerfilePath), dockerfile))
    changedFiles.push(dockerfilePath)
  if (await syncSkillDirectory(skillDir, skillFiles)) {
    changedFiles.push('packages/runtime/cua-skill/')
  }

  if (!skipInstall && (desktopChanged || workspaceChanged)) {
    run('pnpm', ['install'], { cwd: root, stdio: 'inherit' })
  }
  if (!skipInstall && prepare) {
    run('pnpm', ['prepare:cua'], { cwd: root, stdio: 'inherit' })
  }

  return {
    previousVersion: previousManifest.version,
    version: resolvedVersion,
    tag: manifest.tag,
    skillFiles: [...skillFiles.keys()],
    changedFiles,
    dryRun: false,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(`Usage: pnpm update:cua [--version X.Y.Z] [--dry-run] [--skip-install] [--prepare]

Updates Dovo Studio's bundled Cua Driver binaries manifest (all 6 target SHA-256s),
@trycua/cua-driver SDK version, and bundled official skill pack (packages/runtime/cua-skill/).`)
    process.exit(0)
  }
  const result = await updateCua(options)
  if (result.dryRun) {
    console.log(
      `[dry-run] Cua Driver ${result.previousVersion} -> ${result.version} (${result.tag}, ${result.skillFiles.length} skill files verified)`,
    )
  } else if (result.changedFiles.length === 0) {
    console.log(
      `Cua Driver is already up to date at ${result.version} (${result.skillFiles.length} bundled skill files verified).`,
    )
  } else {
    console.log(
      `Updated Cua Driver ${result.previousVersion} -> ${result.version} (${result.tag}):\n` +
        result.changedFiles.map((file) => `  - ${file}`).join('\n') +
        '\nNext: run `pnpm prepare:cua && pnpm test:ci:scripts && pnpm exec vp test packages/runtime/src/computer-use/cua.test.ts`',
    )
  }
}
