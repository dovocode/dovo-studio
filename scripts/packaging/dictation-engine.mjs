import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, writeFile, rm, chmod, access } from 'node:fs/promises'
import { appendFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { archiveTool } from './archive-tool.mjs'
import { isWindowsPe, targetPlatform } from './target-platform.mjs'

export const appleSpeechBinary = 'dovo-apple-speech'
const appleSpeechSource = 'apps/desktop/native/apple-speech.swift'
const revision = '48f4fd7080e0d8c8c9e1310f5447d7be23fb9f3b'
const archiveHash = '6484d622a7aa3d96e9a99790d480837738aeb6b0fc16b824e9500e0706ad96b5'
const licenses = [
  ['LICENSE', 'LICENSE.transcribe'],
  ['THIRD-PARTY-LICENSES.md', 'THIRD-PARTY-LICENSES.md'],
  ['ggml/LICENSE', 'LICENSE.ggml'],
  ['src/third_party/miniz/LICENSE', 'LICENSE.miniz'],
]
// Compiler and SDK selection that changes the emitted binary without changing any source file.
const toolchainEnvironment = [
  'CC',
  'CXX',
  'CFLAGS',
  'CXXFLAGS',
  'LDFLAGS',
  'CMAKE_GENERATOR',
  'CMAKE_TOOLCHAIN_FILE',
  'DEVELOPER_DIR',
  'SDKROOT',
  'MACOSX_DEPLOYMENT_TARGET',
  'VCToolsVersion',
  'WindowsSDKVersion',
]

function toolOutput(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 30_000,
    }).trim()
  } catch {
    return `${command} unavailable`
  }
}

const supportsAppleSpeech = (platform, sdk) => platform === 'darwin' && Number.parseInt(sdk) >= 26
const fileHash = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')

const mingwPrefix = (arch) => (arch === 'arm64' ? 'aarch64-w64-mingw32' : 'x86_64-w64-mingw32')
const forbiddenMingwRuntimeDll = /^(libgcc_s_|libstdc\+\+|libwinpthread)/i

/** Verify a MinGW cross-compiled Windows binary is self-contained with no MinGW runtime DLLs. */
export function verifyStaticMingwBinary(binaryPath, arch, run = execFileSync) {
  const options = {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    maxBuffer: 64 * 1024 * 1024,
  }
  let output
  try {
    output = run(`${mingwPrefix(arch)}-objdump`, ['-p', binaryPath], options)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    output = run('objdump', ['-p', binaryPath], options)
  }
  const imports = [...output.matchAll(/^\s*DLL Name:\s*(.+)$/gm)].map((match) => match[1].trim())
  if (!imports.length) throw new Error(`Could not read PE DLL import table from ${binaryPath}`)
  const forbidden = imports.filter((dll) => forbiddenMingwRuntimeDll.test(dll))
  if (forbidden.length)
    throw new Error(
      `Cross-compiled ${binaryPath} dynamically links MinGW runtime DLLs: ${forbidden.join(', ')}`,
    )
  return imports
}

/** Identify the compilers CMake will select, so runner image updates rebuild the engine. */
export function dictationToolchain(
  platform = process.platform,
  { arch = process.arch, hostPlatform = process.platform } = {},
) {
  const toolchain = { cmake: toolOutput('cmake', ['--version']).split('\n')[0] }
  if (hostPlatform === 'linux' && platform === 'win32') {
    const prefix = mingwPrefix(arch)
    toolchain.hostPlatform = hostPlatform
    toolchain.cc = toolOutput(`${prefix}-gcc`, ['--version'])
    toolchain.cxx = toolOutput(`${prefix}-g++`, ['--version'])
    toolchain.windres = toolOutput(`${prefix}-windres`, ['--version'])
  } else if (platform === 'win32') {
    const vswhere = join(
      process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
      'Microsoft Visual Studio/Installer/vswhere.exe',
    )
    toolchain.msvc = toolOutput(vswhere, [
      '-latest',
      '-products',
      '*',
      '-property',
      'catalog_productDisplayVersion',
    ])
  } else {
    toolchain.cc = toolOutput(process.env.CC || 'cc', ['--version'])
    toolchain.cxx = toolOutput(process.env.CXX || 'c++', ['--version'])
  }
  if (platform === 'darwin') {
    toolchain.sdk = toolOutput('xcrun', ['--sdk', 'macosx', '--show-sdk-version'])
    if (supportsAppleSpeech(platform, toolchain.sdk))
      toolchain.swift = toolOutput('xcrun', ['--sdk', 'macosx', 'swiftc', '--version'])
  }
  if (platform === 'linux') toolchain.glibc = process.report.getReport().header.glibcVersionRuntime
  toolchain.environment = Object.fromEntries(
    toolchainEnvironment
      .filter((name) => process.env[name])
      .map((name) => [name, process.env[name]]),
  )
  return toolchain
}

/** Hash Dovo's bundled notices by relative path, so an added, changed or deleted file rebuilds. */
async function noticesHash(directory) {
  const hash = createHash('sha256')
  const files = (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort()
  for (const file of files)
    hash
      .update(`${file}\0`)
      .update(await readFile(join(directory, file)))
      .update('\0')
  return hash.digest('hex')
}

/**
 * Fingerprint every build input: pinned upstream source, Dovo's helper and bundled notices,
 * this build recipe (CMake flags, patching and license collection), target platform/architecture
 * and toolchain.
 */
export async function dictationFingerprint(
  root,
  {
    platform = process.platform,
    arch = process.arch,
    toolchain = dictationToolchain(platform, { arch }),
  } = {},
) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        revision,
        archiveHash,
        platform,
        arch,
        helper: await fileHash(join(root, 'apps/desktop/native/dictation.cpp')),
        ...(supportsAppleSpeech(platform, toolchain.sdk)
          ? { appleSpeech: await fileHash(join(root, appleSpeechSource)) }
          : {}),
        notices: await noticesHash(join(root, 'apps/desktop/build/dictation')),
        recipe: await fileHash(fileURLToPath(import.meta.url)),
        toolchain,
      }),
    )
    .digest('hex')
}

async function cachedBundle(bundle, name, fingerprint, appleSpeech) {
  try {
    const manifest = JSON.parse(await readFile(join(bundle, 'build.json'), 'utf8'))
    // Valid JSON can still be null or a scalar; treat any malformed manifest as a miss.
    if (manifest?.fingerprint !== fingerprint) return false
    if (manifest.sha256 !== (await fileHash(join(bundle, name)))) return false
    if (
      appleSpeech &&
      manifest.appleSpeechSha256 !== (await fileHash(join(bundle, appleSpeechBinary)))
    )
      return false
    // A cache restore must carry every upstream notice, not just the executable.
    for (const file of [...licenses.map(([, to]) => to), 'LICENSE.tinyblas'])
      await access(join(bundle, file))
    return true
  } catch (error) {
    if (error instanceof SyntaxError || error.code === 'ENOENT') return false
    throw error
  }
}

/** Guard Windows 11 thread-throttling APIs missing from Ubuntu 24.04's mingw-w64 v11 headers. */
export async function patchMingwThreadThrottling(sourceDir) {
  const file = join(sourceDir, 'ggml/src/ggml-cpu/ggml-cpu.c')
  const original = await readFile(file, 'utf8')
  const pattern = /(#if\s+_WIN32_WINNT\s*>=\s*0x0602)(\r?\n\s*THREAD_POWER_THROTTLING_STATE\s+t;)/
  if (!pattern.test(original))
    throw new Error(`Expected THREAD_POWER_THROTTLING_STATE guard not found in ${file}`)
  const updated = original.replace(
    pattern,
    '$1 && defined(THREAD_POWER_THROTTLING_CURRENT_VERSION)$2',
  )
  await writeFile(file, updated)
}

/** Build on the packaging host; never download or execute a third-party binary at runtime. */
export async function prepareDictationEngine(root, target = targetPlatform()) {
  const { platform, arch, cross } = target
  const directory = join(root, 'work/dictation', `${platform}-${arch}`)
  const bundle = join(directory, 'bundle')
  const helper = join(root, 'apps/desktop/native/dictation.cpp')
  const name = platform === 'win32' ? 'dovo-dictation.exe' : 'dovo-dictation'
  const toolchain = dictationToolchain(platform, { arch })
  const appleSpeech = supportsAppleSpeech(platform, toolchain.sdk)
  const fingerprint = await dictationFingerprint(root, { platform, arch, toolchain })
  if (await cachedBundle(bundle, name, fingerprint, appleSpeech)) {
    await cp(join(root, 'apps/desktop/build/dictation'), bundle, { recursive: true })
    return bundle
  }
  const source = join(directory, `transcribe.cpp-${revision}`),
    build = join(directory, 'native-build')
  // Never mix a stale binary, notices or CMake compiler cache into a fresh build.
  for (const path of [bundle, source, build]) await rm(path, { recursive: true, force: true })
  await mkdir(directory, { recursive: true })
  const response = await fetch(
    `https://codeload.github.com/NairoDorian/transcribe.cpp/tar.gz/${revision}`,
    { signal: AbortSignal.timeout(120_000) },
  )
  if (!response.ok) throw new Error(`Dictation source download failed: ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== archiveHash)
    throw new Error('Dictation source integrity check failed.')
  const archive = join(directory, 'source.tar.gz')
  await writeFile(archive, bytes)
  execFileSync(archiveTool(), ['-xzf', archive, '-C', directory], { stdio: 'inherit' })
  if (cross && platform === 'win32') await patchMingwThreadThrottling(source)
  // Add Dovo's pipe consumer to the extracted, integrity-checked upstream project.
  const cmakePath = (path) => path.replaceAll('\\', '/')
  const cmake = join(source, 'CMakeLists.txt')
  await writeFile(
    cmake,
    (await readFile(cmake, 'utf8')) +
      `
add_executable(dovo-dictation "${cmakePath(helper)}")
target_link_libraries(dovo-dictation PRIVATE transcribe)
set_target_properties(dovo-dictation PROPERTIES CXX_STANDARD 17)
if(MINGW)
  target_link_options(dovo-dictation PRIVATE -static -static-libgcc -static-libstdc++)
endif()
`,
  )
  const mingwArgs =
    cross && platform === 'win32'
      ? [
          '-DCMAKE_SYSTEM_NAME=Windows',
          `-DCMAKE_SYSTEM_PROCESSOR=${arch === 'arm64' ? 'ARM64' : 'AMD64'}`,
          `-DCMAKE_C_COMPILER=${mingwPrefix(arch)}-gcc`,
          `-DCMAKE_CXX_COMPILER=${mingwPrefix(arch)}-g++`,
          `-DCMAKE_RC_COMPILER=${mingwPrefix(arch)}-windres`,
          '-DCMAKE_FIND_ROOT_PATH_MODE_PROGRAM=NEVER',
          '-DCMAKE_FIND_ROOT_PATH_MODE_LIBRARY=ONLY',
          '-DCMAKE_FIND_ROOT_PATH_MODE_INCLUDE=ONLY',
        ]
      : []
  execFileSync(
    'cmake',
    [
      '-S',
      source,
      '-B',
      build,
      '-DCMAKE_BUILD_TYPE=Release',
      '-DTRANSCRIBE_MODEL_SET=custom',
      '-DTRANSCRIBE_MODELS=cohere_v2,parakeet,whisper',
      '-DTRANSCRIBE_BUILD_SHARED=OFF',
      '-DTRANSCRIBE_USE_SYSTEM_BLAS=OFF',
      '-DTRANSCRIBE_BUILD_TESTS=OFF',
      '-DTRANSCRIBE_X86_CONSERVATIVE=ON',
      // MSVC ARM cannot configure GGML_NATIVE=OFF. Enable that code path while
      // fixing its feature probes to baseline ARM64, so release binaries don't
      // inherit optional instructions from the build machine's CPU.
      ...(platform === 'win32' && arch === 'arm64' && !cross
        ? [
            '-DGGML_NATIVE=ON',
            '-DGGML_MACHINE_SUPPORTS_dotprod=OFF',
            '-DGGML_MACHINE_SUPPORTS_i8mm=OFF',
            '-DGGML_MACHINE_SUPPORTS_sve=OFF',
            '-DGGML_MACHINE_SUPPORTS_sme=OFF',
            '-DGGML_MACHINE_SUPPORTS_fma=ON',
          ]
        : ['-DGGML_NATIVE=OFF']),
      '-DGGML_METAL_EMBED_LIBRARY=ON',
      '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded',
      ...mingwArgs,
    ],
    { stdio: 'inherit' },
  )
  execFileSync(
    'cmake',
    [
      '--build',
      build,
      '--config',
      'Release',
      '--target',
      'dovo-dictation',
      '--parallel',
      String(availableParallelism()),
    ],
    { stdio: 'inherit' },
  )
  await mkdir(bundle, { recursive: true })
  const builtBinary = join(build, 'bin', ...(process.platform === 'win32' ? ['Release'] : []), name)
  if (cross && platform === 'win32') {
    if (!(await isWindowsPe(builtBinary)))
      throw new Error(`Cross-compiled dictation helper is not a Windows PE binary: ${builtBinary}`)
    verifyStaticMingwBinary(builtBinary, arch)
  }
  await cp(builtBinary, join(bundle, name))
  await chmod(join(bundle, name), 0o755)
  if (appleSpeech) {
    const macArch = arch === 'arm64' ? 'arm64' : 'x86_64'
    execFileSync(
      'xcrun',
      [
        '--sdk',
        'macosx',
        'swiftc',
        '-parse-as-library',
        '-swift-version',
        '5',
        '-O',
        '-target',
        `${macArch}-apple-macos26.0`,
        join(root, appleSpeechSource),
        '-o',
        join(bundle, appleSpeechBinary),
      ],
      { stdio: 'inherit' },
    )
  }
  for (const [from, to] of licenses) await cp(join(source, from), join(bundle, to))
  await cp(join(root, 'apps/desktop/build/dictation'), bundle, { recursive: true })
  const tinyblas = await readFile(join(source, 'ggml/src/ggml-cpu/llamafile/sgemm.cpp'), 'utf8')
  await writeFile(
    join(bundle, 'LICENSE.tinyblas'),
    tinyblas.split('\n\n')[0].replace(/^\/\/ ?/gm, '') + '\n',
  )
  await writeFile(
    join(bundle, 'build.json'),
    JSON.stringify({
      revision,
      fingerprint,
      sha256: await fileHash(join(bundle, name)),
      ...(appleSpeech
        ? { appleSpeechSha256: await fileHash(join(bundle, appleSpeechBinary)) }
        : {}),
    }),
  )
  await rm(archive)
  return bundle
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const target = targetPlatform()
  if (process.argv.includes('--cache-key')) {
    // Exact-match key only: a partial restore would fail the fingerprint check and rebuild anyway.
    const key = `dictation-v1-${target.platform}-${target.arch}-${await dictationFingerprint(root, {
      platform: target.platform,
      arch: target.arch,
    })}`
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `key=${key}\npath=work/dictation/${target.platform}-${target.arch}/bundle\n`,
      )
    console.log(key)
    process.exit(0)
  }
  const bundle = await prepareDictationEngine(root, target)
  console.log(`Local dictation engine ready: ${bundle}`)
}
