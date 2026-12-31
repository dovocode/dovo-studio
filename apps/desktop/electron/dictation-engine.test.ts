/// <reference lib="es2024" />
import { it, expect, afterEach, vi } from 'vite-plus/test'
import { mkdtemp, mkdir, writeFile, rm, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { DictationEngine, validateDictationPcm, maxDictationSamples } from './dictation-engine.js'

const fixtureModel = vi.hoisted(
  () => `
  const locale = process.argv[2];
  const frame = (text) => {
    const value = Buffer.from(text); const header = Buffer.alloc(4); header.writeUInt32LE(value.length);
    process.stdout.write(header); process.stdout.write(value);
  };
  // Split the ready header across writes to exercise the incremental pipe parser.
  process.stdout.write(Buffer.alloc(1));
  setTimeout(() => process.stdout.write(Buffer.alloc(3)), 10);
  process.stdin.on('data', () => {
    if (locale === 'en-GB') { process.stderr.write('Fixture decoder failed'); process.exit(1); }
    if (locale === 'pl-PL') { const invalid = Buffer.alloc(4); invalid.writeUInt32LE(100001); process.stdout.write(invalid); return; }
    frame('Hallo wereld 🌍');
  });
  process.stdin.on('end', () => frame('Hallo wereld 🌍.'));
`,
)

const tinyAsrFixturePayload = vi.hoisted(() => Buffer.from('tinyasr-fixture-uncompressed'))

vi.mock('@dovo/protocol', async (original) => {
  const protocol = await original<typeof import('@dovo/protocol')>()
  const { createHash } = await import('node:crypto')
  const { gzipSync } = await import('node:zlib')
  const bytes = Buffer.byteLength(fixtureModel)
  const sha256 = createHash('sha256').update(fixtureModel).digest('hex')
  const gz = gzipSync(tinyAsrFixturePayload)
  const gzBytes = gz.byteLength
  const gzSha256 = createHash('sha256').update(gz).digest('hex')
  const tinyAsrBaseAssets = protocol.tinyAsrBaseAssets.map((asset) => ({
    ...asset,
    bytes: gzBytes,
    sha256: gzSha256,
  }))
  const tinyAsrLanguagePacks = protocol.tinyAsrLanguagePacks.map((pack) => ({
    ...pack,
    bytes: gzBytes,
    sha256: gzSha256,
  }))
  const tinyAsrStarterPack = tinyAsrLanguagePacks[0]!
  const models = Object.fromEntries(
    Object.entries(protocol.dictationModels).map(([id, spec]) => [id, { ...spec, bytes, sha256 }]),
  ) as typeof protocol.dictationModels
  return {
    ...protocol,
    tinyAsrBaseAssets,
    tinyAsrLanguagePacks,
    tinyAsrStarterPack,
    resolveTinyAsrLanguagePack: (language?: string) => {
      const normalized = language?.trim().toLowerCase()
      if (!normalized || normalized === 'auto') return tinyAsrStarterPack
      const base = normalized.split(/[-_]/)[0] ?? ''
      return (
        tinyAsrLanguagePacks.find((pack) => pack.languages.includes(base)) ?? tinyAsrStarterPack
      )
    },
    resolveTinyAsrLanguagePacks: (languages?: readonly string[]) => {
      const ids = new Set<string>([tinyAsrStarterPack.id])
      for (const language of languages ?? []) {
        const normalized = language.trim().toLowerCase()
        if (!normalized || normalized === 'auto') continue
        const base = normalized.split(/[-_]/)[0] ?? ''
        const pack =
          tinyAsrLanguagePacks.find((entry) => entry.languages.includes(base)) ?? tinyAsrStarterPack
        ids.add(pack.id)
      }
      return tinyAsrLanguagePacks.filter((pack) => ids.has(pack.id))
    },
    dictationModels: models,
    dictationModelList: Object.values(models),
    dictationModel: models[protocol.defaultDictationModelId],
    resolveDictationModel: (id?: keyof typeof models) =>
      id && id in models ? models[id] : models[protocol.defaultDictationModelId],
  }
})

const directories: string[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-dictation-test-'))
  directories.push(directory)
  const binary = join(directory, 'engine')
  const tinyAsrBinary = join(
    directory,
    process.platform === 'win32' ? 'dovo-tinyasr.exe' : 'dovo-tinyasr',
  )
  await writeFile(binary, '')
  await writeFile(tinyAsrBinary, '')
  return new DictationEngine(binary, directory)
}

it('rejects malformed and oversized PCM at the native boundary', () => {
  expect(() => validateDictationPcm(new ArrayBuffer(0))).toThrow('Invalid')
  expect(() => validateDictationPcm(new ArrayBuffer(321))).toThrow('Invalid')
  expect(() => validateDictationPcm(new ArrayBuffer(maxDictationSamples * 2 + 2))).toThrow(
    'Invalid',
  )
  expect(() => validateDictationPcm('not audio')).toThrow('Invalid')
  expect(() => validateDictationPcm(new ArrayBuffer(640))).not.toThrow()
})

it('does not record or spawn until the engine and model are installed', async () => {
  const engine = await fixture()
  expect(await engine.status()).toEqual({
    engine: true,
    model: false,
    downloading: false,
    downloaded: 0,
    modelId: 'tinyasr',
    installedModels: [],
    installedTinyAsrPacks: [],
  })
  await expect(
    engine.transcribe(new ArrayBuffer(640), new AbortController().signal),
  ).rejects.toThrow('Download')
  await rm(engine.tinyAsrBinary)
  await expect(engine.install(new AbortController().signal)).rejects.toThrow('engine is missing')
  await rm(engine.binary)
  await expect(engine.install(new AbortController().signal, 'cohere-2.0')).rejects.toThrow(
    'engine is missing',
  )
})

it('reports bundled TinyASR starter assets as immediately ready without downloading', async () => {
  const engine = await fixture()
  await mkdir(engine.bundledTinyAsrDirectory, { recursive: true })
  for (const file of ['silero_vad.onnx', 'tinylid.bin', 'tinypar.tpar', 'en-es-it-pt.tzf']) {
    await writeFile(join(engine.bundledTinyAsrDirectory, file), tinyAsrFixturePayload)
  }
  expect(await engine.status('tinyasr')).toEqual({
    engine: true,
    model: true,
    downloading: false,
    downloaded: 0,
    modelId: 'tinyasr',
    installedModels: ['tinyasr'],
    installedTinyAsrPacks: ['en-es-it-pt'],
  })
})

it('downloads only missing selected TinyASR language packs with SHA-256 verification', async () => {
  const engine = await fixture()
  await mkdir(engine.bundledTinyAsrDirectory, { recursive: true })
  for (const file of ['silero_vad.onnx', 'tinylid.bin', 'tinypar.tpar', 'en-es-it-pt.tzf']) {
    await writeFile(join(engine.bundledTinyAsrDirectory, file), tinyAsrFixturePayload)
  }
  const gz = gzipSync(tinyAsrFixturePayload)
  const fetchMock = vi.fn<() => Promise<Response>>(async () => new Response(gz))
  vi.stubGlobal('fetch', fetchMock)
  await engine.install(new AbortController().signal, 'tinyasr', [
    'en-US',
    'es-ES',
    'nl-NL',
    'el-GR',
  ])
  // Bundled starter assets are skipped; only Dutch and Greek packs are fetched.
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(await engine.status('tinyasr')).toMatchObject({
    engine: true,
    model: true,
    modelId: 'tinyasr',
    installedModels: ['tinyasr'],
    installedTinyAsrPacks: ['en-es-it-pt', 'nl-sv-no-da-is-af', 'el'],
  })
  expect(await readFile(join(engine.userTinyAsrDirectory, 'nl-sv-no-da-is-af.tzf'))).toEqual(
    tinyAsrFixturePayload,
  )
  expect(await readFile(join(engine.userTinyAsrDirectory, 'el.tzf'))).toEqual(tinyAsrFixturePayload)
})

it('rejects an incomplete or altered model and removes the partial download', async () => {
  const engine = await fixture()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))),
  )
  await expect(engine.install(new AbortController().signal, 'cohere-2.0')).rejects.toThrow(
    'integrity',
  )
  expect((await engine.status('cohere-2.0')).model).toBe(false)
  expect((await engine.status('cohere-2.0')).downloading).toBe(false)
  expect((await readdir(engine.directory)).sort()).toEqual([
    process.platform === 'win32' ? 'dovo-tinyasr.exe' : 'dovo-tinyasr',
    'engine',
  ])
})

it('reports HTTP failures without leaving an installation locked', async () => {
  const engine = await fixture()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 503 })),
  )
  await expect(engine.install(new AbortController().signal, 'cohere-2.0')).rejects.toThrow('503')
  expect((await engine.status('cohere-2.0')).downloading).toBe(false)
})

it('cancels a download and permits a fresh attempt', async () => {
  const engine = await fixture()
  const controller = new AbortController()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      controller.abort()
      return new Response(new Uint8Array([1, 2]))
    }),
  )
  await expect(engine.install(controller.signal, 'cohere-2.0')).rejects.toThrow(/abort/i)
  expect((await readdir(engine.directory)).sort()).toEqual([
    process.platform === 'win32' ? 'dovo-tinyasr.exe' : 'dovo-tinyasr',
    'engine',
  ])
  expect((await engine.status('cohere-2.0')).downloading).toBe(false)
})

it('installs and reports status independently across multiple speech models', async () => {
  const engine = await fixture()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(fixtureModel)),
  )
  await engine.install(new AbortController().signal, 'cohere-2.0-nano')
  expect(await engine.status('cohere-2.0-nano')).toMatchObject({
    model: true,
    modelId: 'cohere-2.0-nano',
    installedModels: ['cohere-2.0-nano'],
  })
  expect(await engine.status('cohere-2.0')).toMatchObject({
    model: false,
    modelId: 'cohere-2.0',
    installedModels: ['cohere-2.0-nano'],
  })
  await engine.install(new AbortController().signal, 'nemotron-unified')
  expect((await engine.status('nemotron-unified')).installedModels).toEqual([
    'cohere-2.0-nano',
    'nemotron-unified',
  ])
})

async function pipeFixture() {
  const original = await fixture()
  const engine = new DictationEngine(process.execPath, original.directory)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(fixtureModel)),
  )
  await engine.install(new AbortController().signal, 'cohere-2.0')
  return engine
}

it('parses framed UTF-8 previews before finalization and retains the final result', async () => {
  const engine = await pipeFixture()
  const preview = Promise.withResolvers<string>()
  const session = await engine.start(
    'nl-NL',
    new AbortController().signal,
    (text) => preview.resolve(text),
    'cohere-2.0',
  )
  await session.feed(new ArrayBuffer(640))
  expect(await preview.promise).toBe('Hallo wereld 🌍')
  expect(await session.finish()).toBe('Hallo wereld 🌍.')
  await expect(session.feed(new ArrayBuffer(640))).rejects.toThrow('already finishing')
})

it('terminates an active helper on cancellation and reports process failures', async () => {
  const engine = await pipeFixture()
  const controller = new AbortController()
  const session = await engine.start('nl-NL', controller.signal, () => {}, 'cohere-2.0')
  controller.abort()
  await expect(session.done).rejects.toThrow('cancelled')
  await expect(session.finish()).rejects.toThrow('cancelled')
  const failed = await engine.start('en-GB', new AbortController().signal, () => {}, 'cohere-2.0')
  await failed.feed(new ArrayBuffer(640))
  await expect(failed.done).rejects.toThrow('Fixture decoder failed')
})

it('terminates a helper that emits an oversized transcript frame', async () => {
  const engine = await pipeFixture()
  const session = await engine.start('pl-PL', new AbortController().signal, () => {}, 'cohere-2.0')
  await session.feed(new ArrayBuffer(640))
  await expect(session.done).rejects.toThrow('unexpectedly large')
})
