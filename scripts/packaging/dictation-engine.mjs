import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, writeFile, rm, chmod, access } from 'node:fs/promises'
import { appendFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { archiveTool } from './archive-tool.mjs'
import { isWindowsPe, targetPlatform } from './target-platform.mjs'

export const appleSpeechBinary = 'dovo-apple-speech'
export const tinyAsrBinary = 'dovo-tinyasr'
export const tinyAsrBinaryName = (platform = process.platform) =>
  platform === 'win32' ? 'dovo-tinyasr.exe' : 'dovo-tinyasr'

const appleSpeechSource = 'apps/desktop/native/apple-speech.swift'
const tinyAsrHelperSource = 'apps/desktop/native/tinyasr.rs'
const revision = '48f4fd7080e0d8c8c9e1310f5447d7be23fb9f3b'
const archiveHash = '6484d622a7aa3d96e9a99790d480837738aeb6b0fc16b824e9500e0706ad96b5'
const licenses = [
  ['LICENSE', 'LICENSE.transcribe'],
  ['THIRD-PARTY-LICENSES.md', 'THIRD-PARTY-LICENSES.md'],
  ['ggml/LICENSE', 'LICENSE.ggml'],
  ['src/third_party/miniz/LICENSE', 'LICENSE.miniz'],
]

export const tinyAsrRevision = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84'
export const tinyAsrModelRevision = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239'

// Fetch only the ~780 KB Rust crate (zero Cargo dependencies) instead of the 1.3 GB repo tarball
// that bundles all 38 model files. Every source file is verified against its pinned SHA-256.
export const tinyAsrSourceFiles = [
  ['Cargo.toml', '5dab821465c3c5bdbdbc9ec7b6738b77385054771b2f769d0b907feeba013507'],
  ['LICENSE', 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'],
  ['src/compat.rs', '614383a0ce7af31c866327faba418dab9911cd3c3124088af0a0e08b625fc3f0'],
  ['src/context.rs', '0532367a667e7239d198368f196b5be100102c4835544988f201de58a89ab531'],
  ['src/fbank.rs', '890d44a9b95c8713578043099470f6eb9c85f06bf65629a12eaba48e6a86b1f0'],
  ['src/ffi.rs', '353a6fa6b764f3860819cd976e811615df386f329b087ba0197a2d97574912ed'],
  ['src/file.rs', '5eda0b1b404576e085e2c12d82214f4dd0b97373c0f0c1d6054ef760a1ecc4ad'],
  ['src/kernels.rs', '4d47ec9d2dccd5a5d1a97a9d86f155604392ae9f19b8d9da357fb84e36f6e08b'],
  ['src/lib.rs', 'ca2a8fb8882f19071f30cc39184c22e3e5949ce3cd04a2841529a6a7dfaeab08'],
  ['src/lid/ffi.rs', '868efbf536ffe2bff50483eb9671a2dc0aaf35f7629926f7d1f97ab9db9b897a'],
  ['src/lid/gemm.rs', '96caced11bfc060be46114b151ea1289dd1b60891a49ff1754cfcb9ff3d8ccfa'],
  ['src/lid/mod.rs', 'be8a8d08ce817d1617fa7d07f7d119a3efdf839cd8177856f458269746d00934'],
  ['src/model.rs', 'ad99b47f7e30680a27dff64a12d36dddd22c01a65fab979826830461de5bac96'],
  ['src/no_std_runtime.rs', '33009222938f7172063f71c39ee6827112b08f41ca6ffc5d94676c7a70f597e7'],
  ['src/onnx.rs', '0317d82b2f81170f25415414efe17d28d341ffe9150f78d665255a1a03ee0245'],
  ['src/par.rs', '3549556d97823388fa3270cc1620687265a1fd7fafe4bd8b07ff99a20d21c05c'],
  ['src/pool.rs', '9d4519d57b8d08dfcca6f54c05cb25c200ad59b3e8a228733bffa9c4e9926e24'],
  ['src/session.rs', '1a5e2778bfc1f4bb550ed55d8299c759e45f5fadb90a6ef24c5b940d302b3285'],
  ['src/text.rs', '2e4042106043cf88d0353242b1ae67ea4922e1cbea4c97b443ce86d08013f3d2'],
  ['src/tinypar.rs', '0ecdbedf6b90130b2c075ea3daa425decc0f2a87e8d0f306e78a644c487ea694'],
  ['src/vad.rs', 'edc328e0feb44cade8e3d4678bd666413e79c427328815f5d825bde184d2a819'],
  ['src/zapformer.rs', '45c60a80cbef8e01ff36adfeca3df5edd9d924c8a241f7d2cc0a51a2526ca984'],
]

export const tinyAsrStarterAssets = [
  {
    filename: 'silero_vad.onnx',
    remotePath: 'models/silero_vad.onnx.gz',
    bytes: 1936861,
    sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
  },
  {
    filename: 'tinylid.bin',
    remotePath: 'models/tinylid.bin.gz',
    bytes: 3877996,
    sha256: '40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876',
  },
  {
    filename: 'tinypar.tpar',
    remotePath: 'models/tinypar.tpar.gz',
    bytes: 714826,
    sha256: 'cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50',
  },
  {
    filename: 'en-es-it-pt.tzf',
    remotePath: 'models/en-es-it-pt.tzf.gz',
    bytes: 32201841,
    sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20',
  },
]

// Compiler and SDK selection that changes the emitted binary without changing any source file.
const toolchainEnvironment = [
  'CC',
  'CXX',
  'CFLAGS',
  'CXXFLAGS',
  'LDFLAGS',
  'RUSTFLAGS',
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
const rustCrossWindowsTarget = (arch) =>
  arch === 'arm64' ? 'aarch64-pc-windows-gnullvm' : 'x86_64-pc-windows-gnu'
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

/** Identify the compilers CMake and Cargo will select, so runner image updates rebuild the engine. */
export function dictationToolchain(
  platform = process.platform,
  { arch = process.arch, hostPlatform = process.platform } = {},
) {
  const toolchain = {
    cmake: toolOutput('cmake', ['--version']).split('\n')[0],
    rustc: toolOutput('rustc', ['--version']).split('\n')[0],
  }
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
 * Fingerprint every build input: pinned upstream sources, Dovo's helpers and bundled notices,
 * pinned starter TinyASR assets, this build recipe, target platform/architecture and toolchain.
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
        tinyAsrRevision,
        tinyAsrModelRevision,
        tinyAsrStarterAssets: tinyAsrStarterAssets.map(({ filename, sha256 }) => [
          filename,
          sha256,
        ]),
        platform,
        arch,
        helper: await fileHash(join(root, 'apps/desktop/native/dictation.cpp')),
        tinyAsrHelper: await fileHash(join(root, tinyAsrHelperSource)),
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

async function cachedBundle(bundle, name, tinyAsrName, fingerprint, appleSpeech) {
  try {
    const manifest = JSON.parse(await readFile(join(bundle, 'build.json'), 'utf8'))
    // Valid JSON can still be null or a scalar; treat any malformed manifest as a miss.
    if (manifest?.fingerprint !== fingerprint) return false
    if (manifest.sha256 !== (await fileHash(join(bundle, name)))) return false
    if (manifest.tinyAsrSha256 !== (await fileHash(join(bundle, tinyAsrName)))) return false
    if (
      appleSpeech &&
      manifest.appleSpeechSha256 !== (await fileHash(join(bundle, appleSpeechBinary)))
    )
      return false
    if (!manifest.tinyAsrAssets || typeof manifest.tinyAsrAssets !== 'object') return false
    for (const asset of tinyAsrStarterAssets) {
      const expected = manifest.tinyAsrAssets[asset.filename]
      if (!expected) return false
      if (expected !== (await fileHash(join(bundle, 'tinyasr', asset.filename)))) return false
    }
    // A cache restore must carry every upstream notice, not just the executables.
    for (const file of [...licenses.map(([, to]) => to), 'LICENSE.tinyblas', 'LICENSE.tinyasr'])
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

async function fetchVerifiedBytes(url, expectedSha256, { expectedBytes, label }) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`${label} download failed: ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (expectedBytes !== undefined && bytes.byteLength !== expectedBytes)
    throw new Error(`${label} size mismatch: expected ${expectedBytes}, got ${bytes.byteLength}`)
  if (createHash('sha256').update(bytes).digest('hex') !== expectedSha256)
    throw new Error(`${label} integrity check failed.`)
  return bytes
}

export async function prepareTinyAsr(root, directory, bundle, { platform, arch, cross }) {
  const sourceDir = join(directory, `tinyasr-${tinyAsrRevision}`)
  const targetDir = join(directory, 'tinyasr-target')
  const tinyAsrName = tinyAsrBinaryName(platform)
  const helper = join(root, tinyAsrHelperSource)
  for (const path of [sourceDir, targetDir]) await rm(path, { recursive: true, force: true })
  await mkdir(sourceDir, { recursive: true })

  // Fetch the pinned ~780 KB pure-Rust tinyasr crate in parallel with per-file SHA-256 checks.
  await Promise.all(
    tinyAsrSourceFiles.map(async ([relPath, expectedSha256]) => {
      const url = `https://raw.githubusercontent.com/dkaraush/tinyasr/${tinyAsrRevision}/${relPath}`
      const bytes = await fetchVerifiedBytes(url, expectedSha256, {
        label: `TinyASR source (${relPath})`,
      })
      const destination = join(sourceDir, relPath)
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, bytes)
    }),
  )

  // Add Dovo's pipe consumer binary to the extracted, integrity-checked crate.
  const cargoTomlPath = join(sourceDir, 'Cargo.toml')
  const cargoToml = await readFile(cargoTomlPath, 'utf8')
  const helperPath = helper.replaceAll('\\', '/')
  await writeFile(
    cargoTomlPath,
    `${cargoToml}\n[[bin]]\nname = "${tinyAsrBinary}"\npath = "${helperPath}"\n`,
  )

  const cargoArgs = [
    'build',
    '--release',
    '--offline',
    '--manifest-path',
    cargoTomlPath,
    '--target-dir',
    targetDir,
    '--bin',
    tinyAsrBinary,
  ]
  const cargoEnv = { ...process.env }
  let builtBinary
  if (cross && platform === 'win32') {
    const triple = rustCrossWindowsTarget(arch)
    cargoArgs.push('--target', triple)
    const linkerEnv = `CARGO_TARGET_${triple.toUpperCase().replaceAll('-', '_')}_LINKER`
    cargoEnv[linkerEnv] = `${mingwPrefix(arch)}-gcc`
    const existingFlags = cargoEnv.RUSTFLAGS ? `${cargoEnv.RUSTFLAGS} ` : ''
    cargoEnv.RUSTFLAGS = `${existingFlags}-C target-feature=+crt-static -C link-arg=-static -C link-arg=-static-libgcc`
    builtBinary = join(targetDir, triple, 'release', tinyAsrName)
  } else {
    if (platform === 'win32') {
      const existingFlags = cargoEnv.RUSTFLAGS ? `${cargoEnv.RUSTFLAGS} ` : ''
      cargoEnv.RUSTFLAGS = `${existingFlags}-C target-feature=+crt-static`
    }
    builtBinary = join(targetDir, 'release', tinyAsrName)
  }

  execFileSync('cargo', cargoArgs, { stdio: 'inherit', env: cargoEnv })

  if (cross && platform === 'win32') {
    if (!(await isWindowsPe(builtBinary)))
      throw new Error(`Cross-compiled TinyASR helper is not a Windows PE binary: ${builtBinary}`)
    verifyStaticMingwBinary(builtBinary, arch)
  }
  await cp(builtBinary, join(bundle, tinyAsrName))
  await chmod(join(bundle, tinyAsrName), 0o755)
  await cp(join(sourceDir, 'LICENSE'), join(bundle, 'LICENSE.tinyasr'))

  // Download, verify, and decompress starter TinyASR models (VAD, LID, TinyPar, EN/ES/IT/PT).
  const modelsDir = join(bundle, 'tinyasr')
  await mkdir(modelsDir, { recursive: true })
  const assetHashes = {}
  await Promise.all(
    tinyAsrStarterAssets.map(async (asset) => {
      const url = `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${tinyAsrModelRevision}/${asset.remotePath}`
      const compressed = await fetchVerifiedBytes(url, asset.sha256, {
        expectedBytes: asset.bytes,
        label: `TinyASR model (${asset.filename})`,
      })
      const uncompressed = gunzipSync(compressed)
      await writeFile(join(modelsDir, asset.filename), uncompressed)
      assetHashes[asset.filename] = createHash('sha256').update(uncompressed).digest('hex')
    }),
  )

  return { tinyAsrName, assetHashes }
}

/** Build on the packaging host; never download or execute a third-party binary at runtime. */
export async function prepareDictationEngine(root, target = targetPlatform()) {
  const { platform, arch, cross } = target
  const directory = join(root, 'work/dictation', `${platform}-${arch}`)
  const bundle = join(directory, 'bundle')
  const helper = join(root, 'apps/desktop/native/dictation.cpp')
  const name = platform === 'win32' ? 'dovo-dictation.exe' : 'dovo-dictation'
  const tinyAsrName = tinyAsrBinaryName(platform)
  const toolchain = dictationToolchain(platform, { arch })
  const appleSpeech = supportsAppleSpeech(platform, toolchain.sdk)
  const fingerprint = await dictationFingerprint(root, { platform, arch, toolchain })
  if (await cachedBundle(bundle, name, tinyAsrName, fingerprint, appleSpeech)) {
    await cp(join(root, 'apps/desktop/build/dictation'), bundle, { recursive: true })
    return bundle
  }
  const source = join(directory, `transcribe.cpp-${revision}`),
    build = join(directory, 'native-build')
  // Never mix a stale binary, notices or compiler cache into a fresh build.
  for (const path of [bundle, source, build]) await rm(path, { recursive: true, force: true })
  await mkdir(directory, { recursive: true })
  const bytes = await fetchVerifiedBytes(
    `https://codeload.github.com/NairoDorian/transcribe.cpp/tar.gz/${revision}`,
    archiveHash,
    { label: 'Dictation source' },
  )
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
  const { assetHashes } = await prepareTinyAsr(root, directory, bundle, { platform, arch, cross })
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
      tinyAsrRevision,
      tinyAsrModelRevision,
      fingerprint,
      sha256: await fileHash(join(bundle, name)),
      tinyAsrSha256: await fileHash(join(bundle, tinyAsrName)),
      tinyAsrAssets: assetHashes,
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
    const key = `dictation-v2-${target.platform}-${target.arch}-${await dictationFingerprint(root, {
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
