import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runtimeSmoke } from './runtime-smoke.mjs'
import { windowsSigningFiles } from './windows-signing-files.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function sevenZipBinary() {
  const candidates = ['7z', 'C:\\Program Files\\7-Zip\\7z.exe']
  for (const candidate of candidates) {
    if (candidate.includes('\\') && !existsSync(candidate)) continue
    const probe = spawnSync(candidate, ['--help'], { stdio: 'ignore' })
    if (!probe.error) return candidate
  }
  throw new Error('7-Zip (7z) is required on Windows to inspect the signed NSIS installer')
}

async function findFiles(directory, predicate) {
  const found = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) found.push(...(await findFiles(fullPath, predicate)))
    else if (entry.isFile() && predicate(entry.name, fullPath)) found.push(fullPath)
  }
  return found.sort((a, b) => a.localeCompare(b))
}

export function verifyDictationHelper(executablePath, spawn = spawnSync) {
  const result = spawn(executablePath, ['__dovo_missing_model__.gguf', 'en', '1'], {
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  })
  if (result.error) throw result.error
  const stderr = result.stderr ?? ''
  // Exit code 1 with the expected model-load diagnostic proves libtranscribe, ggml, and the
  // statically linked CRT initialized cleanly on Windows without missing DLLs (0xC0000135).
  if (result.status !== 1 || !stderr.includes('Could not load speech model:'))
    throw new Error(
      `Dictation helper smoke failed for ${executablePath} (status=${result.status}): ${stderr.slice(0, 1000)}`,
    )
}

export function verifyTinyAsrHelper(executablePath, spawn = spawnSync) {
  const result = spawn(executablePath, ['__dovo_missing_dir__', '-', 'en', '1'], {
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  })
  if (result.error) throw result.error
  const stderr = result.stderr ?? ''
  if (result.status !== 1 || !stderr.includes('Could not load TinyASR models:'))
    throw new Error(
      `TinyASR helper smoke failed for ${executablePath} (status=${result.status}): ${stderr.slice(0, 1000)}`,
    )
}

export function verifyRipgrepHelper(executablePath, spawn = spawnSync) {
  const result = spawn(executablePath, ['--version'], {
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true,
  })
  if (result.error) throw result.error
  const stdout = result.stdout ?? ''
  if (result.status !== 0 || !stdout.includes('ripgrep'))
    throw new Error(
      `ripgrep smoke failed for ${executablePath} (status=${result.status}): ${(result.stderr ?? stdout).slice(0, 1000)}`,
    )
}

function verifySignaturesWithSignTool(files, expectedPublisher, stageDir) {
  if (!expectedPublisher?.trim()) throw new Error('Missing AZURE_SIGNING_PUBLISHER')
  const listPath = join(stageDir, 'verify-files.json')
  const script = `
$ErrorActionPreference = 'Stop'
$signTool = Get-ChildItem "\${env:ProgramFiles(x86)}\\Windows Kits\\10\\bin\\*\\x64\\signtool.exe" | Sort-Object FullName -Descending | Select-Object -First 1
if (-not $signTool) { throw 'Windows SDK SignTool is missing' }
$paths = @(Get-Content -LiteralPath $env:DOVO_VERIFY_LIST -Raw | ConvertFrom-Json)
if (-not $paths.Count) { throw 'No Windows binaries selected for signature verification' }
foreach ($path in $paths) {
  $file = Get-Item -LiteralPath $path
  # /pa verifies the embedded signature against the Windows Authenticode policy.
  & $signTool.FullName verify /pa /v $file.FullName
  if ($LASTEXITCODE -ne 0) { throw "Invalid embedded signature: $($file.FullName)" }
  $signedCertificate = [System.Security.Cryptography.X509Certificates.X509Certificate]::CreateFromSignedFile($file.FullName)
  $certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($signedCertificate)
  try {
    $publisher = $certificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
    if ($publisher -cne $env:AZURE_SIGNING_PUBLISHER) { throw "Unexpected publisher for $($file.FullName): $publisher" }
  } finally {
    $certificate.Dispose()
    $signedCertificate.Dispose()
  }
}
Write-Host "Verified $($paths.Count) Windows PE signatures with SignTool for publisher '$($env:AZURE_SIGNING_PUBLISHER)'."
`
  return writeFile(listPath, JSON.stringify(files)).then(() => {
    execFileSync('pwsh', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: 'inherit',
      env: {
        ...process.env,
        DOVO_VERIFY_LIST: listPath,
        AZURE_SIGNING_PUBLISHER: expectedPublisher,
      },
      timeout: 300_000,
    })
  })
}

function parseArgs(argv) {
  const options = { arch: 'x64' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--installer-dir') options.installerDir = resolve(argv[++i])
    else if (arg === '--server-dir') options.serverDir = resolve(argv[++i])
    else if (arg === '--arch') options.arch = argv[++i]
    else throw new Error(`Unknown argument: ${arg}`)
  }
  if (!options.installerDir || !options.serverDir)
    throw new Error(
      'Usage: verify-windows-release.mjs --installer-dir <dir> --server-dir <dir> [--arch x64|arm64]',
    )
  return options
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'win32')
    throw new Error('verify-windows-release.mjs must run on Windows')
  const { installerDir, serverDir, arch } = parseArgs(process.argv.slice(2))
  const publisher = process.env.AZURE_SIGNING_PUBLISHER
  if (!publisher?.trim()) throw new Error('Missing AZURE_SIGNING_PUBLISHER')

  const installers = (await readdir(installerDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(`-windows-${arch}.exe`))
    .map((entry) => join(installerDir, entry.name))
  if (installers.length !== 1)
    throw new Error(
      `Expected exactly 1 Windows ${arch} installer in ${installerDir}, found ${installers.length}`,
    )
  const installerPath = installers[0]

  const serverArchives = (await readdir(serverDir, { withFileTypes: true }))
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith('Dovo-Server') &&
        entry.name.endsWith(`-windows-${arch}.zip`),
    )
    .map((entry) => join(serverDir, entry.name))
  if (serverArchives.length !== 1)
    throw new Error(
      `Expected exactly 1 Windows ${arch} server archive in ${serverDir}, found ${serverArchives.length}`,
    )
  const serverArchivePath = serverArchives[0]

  const stage = await mkdtemp(join(tmpdir(), 'dovo-windows-verify-'))
  try {
    const sevenZip = sevenZipBinary()
    const installerExtract = join(stage, 'installer')
    const appExtract = join(stage, 'app')
    const serverExtract = join(stage, 'server')
    const serverSmokeDir = join(stage, 'server-smoke')
    await Promise.all([
      mkdir(installerExtract, { recursive: true }),
      mkdir(appExtract, { recursive: true }),
      mkdir(serverExtract, { recursive: true }),
      mkdir(serverSmokeDir, { recursive: true }),
    ])

    // 1. Extract the NSIS installer to inspect both the embedded uninstaller and shipped app payload.
    execFileSync(sevenZip, ['x', '-y', `-o${installerExtract}`, installerPath], {
      stdio: 'inherit',
    })
    const uninstallers = await findFiles(installerExtract, (name) =>
      /^Uninstall.*\.exe$/i.test(name),
    )
    if (!uninstallers.length)
      throw new Error(`No embedded uninstaller found inside ${installerPath}`)

    const payloadArchiveName = arch === 'arm64' ? 'app-arm64.7z' : 'app-64.7z'
    const payloadSuffix = `-${arch}.nsis.7z`
    const payloadArchives = await findFiles(installerExtract, (name) => {
      const lower = name.toLowerCase()
      return lower === payloadArchiveName || lower.endsWith(payloadSuffix)
    })
    if (payloadArchives.length !== 1)
      throw new Error(
        `Expected ${payloadArchiveName} inside ${installerPath}, found ${payloadArchives.length}`,
      )
    execFileSync(sevenZip, ['x', '-y', `-o${appExtract}`, payloadArchives[0]], {
      stdio: 'inherit',
    })

    // 2. Verify Windows Authenticode trust chain and publisher on installer, uninstaller, and all app PEs.
    const appPeFiles = await windowsSigningFiles(appExtract)
    const appRuntimeDir = join(appExtract, 'resources', 'runtime')
    const appNode = join(appRuntimeDir, 'bin', 'node.exe')
    const appDictation = join(appExtract, 'resources', 'dictation', 'dovo-dictation.exe')
    const appTinyAsr = join(appExtract, 'resources', 'dictation', 'dovo-tinyasr.exe')
    const appRipgrep = join(appExtract, 'resources', 'ripgrep', 'rg.exe')
    const appElevate = join(appExtract, 'resources', 'elevate.exe')
    for (const required of [appNode, appDictation, appTinyAsr, appRipgrep, appElevate]) {
      if (!appPeFiles.includes(resolve(required)))
        throw new Error(
          `Expected packaged Windows PE binary missing from installer payload: ${required}`,
        )
    }
    await verifySignaturesWithSignTool(
      [installerPath, ...uninstallers, ...appPeFiles],
      publisher,
      stage,
    )

    // 3. Exercise bundled Node, better-sqlite3, node-pty, onnxruntime-node, sharp, and esbuild.
    console.log('Running desktop runtimeSmoke on extracted Windows app...')
    execFileSync(appNode, ['--input-type=module', '--eval', runtimeSmoke], {
      cwd: appRuntimeDir,
      stdio: 'inherit',
      timeout: 120_000,
    })

    // 4. Exercise the MinGW cross-compiled dictation binaries and bundled ripgrep on Windows.
    console.log('Smoke-testing desktop dovo-dictation.exe...')
    verifyDictationHelper(appDictation)
    console.log('Smoke-testing desktop dovo-tinyasr.exe...')
    verifyTinyAsrHelper(appTinyAsr)
    console.log('Smoke-testing desktop rg.exe...')
    verifyRipgrepHelper(appRipgrep)

    // 5. Verify Dovo-Server ZIP launcher lifecycle, runtimeSmoke, and dictation binary.
    console.log('Running Windows server archive lifecycle smoke...')
    execFileSync(
      'pwsh',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-File',
        join(root, 'scripts/packaging/windows-server-smoke.ps1'),
        '-Archive',
        serverArchivePath,
        '-Directory',
        serverSmokeDir,
      ],
      { stdio: 'inherit', timeout: 120_000 },
    )
    execFileSync(sevenZip, ['x', '-y', `-o${serverExtract}`, serverArchivePath], {
      stdio: 'inherit',
    })
    const serverNode = join(serverExtract, 'libexec', 'node.exe')
    const serverRuntime = join(serverExtract, 'libexec', 'server')
    const serverDictation = join(serverExtract, 'libexec', 'dictation', 'dovo-dictation.exe')
    const serverTinyAsr = join(serverExtract, 'libexec', 'dictation', 'dovo-tinyasr.exe')
    const serverRipgrep = join(serverExtract, 'libexec', 'ripgrep', 'rg.exe')
    console.log('Running server runtimeSmoke on extracted Windows server archive...')
    execFileSync(serverNode, ['--input-type=module', '--eval', runtimeSmoke], {
      cwd: serverRuntime,
      stdio: 'inherit',
      timeout: 120_000,
    })
    console.log('Smoke-testing server dovo-dictation.exe...')
    verifyDictationHelper(serverDictation)
    console.log('Smoke-testing server dovo-tinyasr.exe...')
    verifyTinyAsrHelper(serverTinyAsr)
    console.log('Smoke-testing server rg.exe...')
    verifyRipgrepHelper(serverRipgrep)
    console.log('Windows release verification passed.')
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
