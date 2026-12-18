import { expect, it, vi } from 'vite-plus/test'
import { RuntimeDictation, decodeDictationAudio, runtimeDictationBinary } from './runtime-dictation'
import { DictationEngine } from './dictation-engine'
import { startRuntime } from '../index'
import { decode, taskSchema } from '@dovo/protocol'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'

it('keeps cancellation scoped to a device and remembers cancel-before-admission', async () => {
  const service = new RuntimeDictation('/unused', new DictationEngine('/missing', '/unused'))
  let admitted: () => void = () => {}
  const ready = new Promise<void>((resolve) => {
    admitted = resolve
  })
  const result = service.run(
    'phone',
    'recording',
    new AbortController().signal,
    (signal) =>
      new Promise<void>((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
        admitted()
      }),
  )
  const failure = result.catch((cause: unknown) => cause)
  await ready
  await service.cancel('other-phone', 'recording')
  await expect(
    service.run('other-phone', 'next', new AbortController().signal, async () => undefined),
  ).rejects.toThrow('busy')
  await service.cancel('phone', 'recording')
  expect(await failure).toEqual(new Error('cancelled'))
  await service.cancel('phone', 'not-started')
  await expect(
    service.run('phone', 'not-started', new AbortController().signal, async () => undefined),
  ).rejects.toThrow('cancelled')
  expect(
    await service.run(
      'other-phone',
      'not-started',
      new AbortController().signal,
      async () => 'allowed',
    ),
  ).toBe('allowed')
  await service.dispose()
})
it('rejects malformed audio and aborts the engine on a failed feed', async () => {
  const engine = new DictationEngine('/missing', '/unused')
  const service = new RuntimeDictation('/unused', engine)
  const start = vi.spyOn(engine, 'start').mockImplementation(async (_, signal) => ({
    feed: async () => {
      throw new Error('Feed failed')
    },
    finish: async () => 'unused',
    done: new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    ),
  }))
  try {
    await expect(
      service.transcribe(
        'phone',
        { id: 'bad', data: 'AAAA=', format: 'pcm', language: 'auto' },
        new AbortController().signal,
      ),
    ).rejects.toThrow('encoding')
    await expect(
      service.transcribe(
        'phone',
        { id: 'odd', data: 'YQ==', format: 'pcm', language: 'auto' },
        new AbortController().signal,
      ),
    ).rejects.toThrow('PCM')
    expect(start).not.toHaveBeenCalled()
    await expect(
      service.transcribe(
        'phone',
        { id: 'feed', data: 'AAA=', format: 'pcm', language: 'auto' },
        new AbortController().signal,
      ),
    ).rejects.toThrow('Feed failed')
  } finally {
    await service.dispose()
  }
})
const ffmpegAvailable = !spawnSync(process.env.DOVO_FFMPEG || 'ffmpeg', ['-version']).error
it.skipIf(!ffmpegAvailable)(
  'decodes a real WAV through host FFmpeg and observes cancellation',
  async () => {
    const samples = 1600
    const wav = Buffer.alloc(44 + samples * 2)
    wav.write('RIFF', 0)
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(16000, 24)
    wav.writeUInt32LE(32000, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(samples * 2, 40)
    expect((await decodeDictationAudio(wav, AbortSignal.timeout(5000))).byteLength).toBe(
      samples * 2,
    )
    await expect(decodeDictationAudio(wav, AbortSignal.abort())).rejects.toThrow('abort')
  },
)
it('requires device authentication over HTTP, binds audio to an existing task, and blocks revoked devices', async () => {
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const phoneToken = randomBytes(32).toString('base64url')
  const phone = runtime.services.devices.add('Phone', phoneToken)
  const transcribe = vi
    .spyOn(runtime.services.dictation, 'transcribe')
    .mockResolvedValue({ text: 'Runtime transcript' })
  const input = { id: 'session', taskId: 'task', language: 'auto', format: 'pcm', data: 'AAA=' }
  const call = (path: string, input: unknown, credential = phoneToken) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/dictation/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  try {
    expect((await call('transcribe', input, 'invalid')).status).toBe(401)
    expect((await call('transcribe', input)).status).toBe(404)
    runtime.services.store.update((workspace) => ({
      ...workspace,
      tasks: [
        decode(taskSchema, {
          id: 'task',
          title: 'Task',
          repositoryId: 'missing',
          agentId: '',
          status: 'draft',
          createdAt: '',
          messages: [],
          files: [],
          draft: '',
          example: false,
        }),
      ],
    }))
    expect(await (await call('transcribe', input)).json()).toEqual({ text: 'Runtime transcript' })
    expect(transcribe).toHaveBeenCalledWith(phone, input, expect.any(AbortSignal))
    const crossRuntimeInput = {
      id: 'cross-runtime-session',
      language: 'auto',
      format: 'pcm',
      data: 'AAA=',
    }
    expect(await (await call('transcribe', crossRuntimeInput)).json()).toEqual({
      text: 'Runtime transcript',
    })
    expect(transcribe).toHaveBeenCalledWith(phone, crossRuntimeInput, expect.any(AbortSignal))
    expect(JSON.stringify(runtime.services.store.get())).not.toContain('Runtime transcript')
    runtime.services.devices.revoke(phone)
    expect((await call('transcribe', input)).status).toBe(401)
    expect((await call('transcribe', crossRuntimeInput)).status).toBe(401)
    expect(transcribe).toHaveBeenCalledTimes(2)
  } finally {
    await runtime.close()
    transcribe.mockRestore()
  }
})

it('resolves the bundled dictation engine across Desktop apps, server archives, and self-updates without manual env setup', () => {
  const macBinary =
    '/Applications/Dovo Studio (Nightly).app/Contents/Resources/dictation/dovo-dictation'
  expect(
    runtimeDictationBinary({
      envBinary: '',
      execPath: '/Applications/Dovo Studio (Nightly).app/Contents/Resources/runtime/bin/node',
      entrypoint:
        '/Applications/Dovo Studio (Nightly).app/Contents/Resources/runtime/dist/index.js',
      platform: 'darwin',
      arch: 'arm64',
      exists: (path) => path === macBinary,
    }),
  ).toBe(macBinary)

  // Stale DOVO_DICTATION_BINARY (e.g. moved .app bundle) falls back to the active packaged binary.
  expect(
    runtimeDictationBinary({
      envBinary: '/Old/Location/dovo-dictation',
      execPath: '/Applications/Dovo Studio (Nightly).app/Contents/Resources/runtime/bin/node',
      entrypoint:
        '/Applications/Dovo Studio (Nightly).app/Contents/Resources/runtime/dist/index.js',
      platform: 'darwin',
      arch: 'arm64',
      exists: (path) => path === macBinary,
    }),
  ).toBe(macBinary)

  // Server archive launched via an older node binary still finds the updated release's dictation engine.
  const updatedServerBinary = '/opt/dovo/releases/new/libexec/dictation/dovo-dictation'
  expect(
    runtimeDictationBinary({
      envBinary: '',
      execPath: '/opt/dovo/releases/old/libexec/node',
      entrypoint: '/opt/dovo/releases/new/libexec/server/dist/index.js',
      platform: 'linux',
      arch: 'x64',
      exists: (path) => path === updatedServerBinary,
    }),
  ).toBe(updatedServerBinary)

  // Packaged Windows Desktop app resolves dovo-dictation.exe from resources/dictation.
  const winBinary = '/opt/dovo/resources/dictation/dovo-dictation.exe'
  expect(
    runtimeDictationBinary({
      envBinary: '',
      execPath: '/opt/dovo/resources/runtime/bin/node.exe',
      entrypoint: '/opt/dovo/resources/runtime/dist/index.js',
      platform: 'win32',
      arch: 'x64',
      exists: (path) => path === winBinary,
    }),
  ).toBe(winBinary)

  // Explicit override is preserved when no packaged binary exists.
  expect(
    runtimeDictationBinary({
      envBinary: '/custom/dovo-dictation',
      execPath: '/usr/bin/node',
      entrypoint: '/repo/apps/api/dist/index.js',
      platform: 'darwin',
      arch: 'arm64',
      exists: () => false,
    }),
  ).toBe('/custom/dovo-dictation')
})

it('decodes 16 kHz mono PCM WAV recordings (with filler chunks) directly without requiring FFmpeg', async () => {
  const samples = 800
  const filler = Buffer.from('FLLR\x04\x00\x00\x00\x00\x00\x00\x00', 'binary')
  const header = Buffer.alloc(36)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + filler.length + 8 + samples * 2 - 8, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(16000, 24)
  header.writeUInt32LE(32000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  const dataHeader = Buffer.alloc(8)
  dataHeader.write('data', 0)
  dataHeader.writeUInt32LE(samples * 2, 4)
  const pcm = Buffer.alloc(samples * 2, 0x2a)
  const wav = Buffer.concat([header, filler, dataHeader, pcm])
  const previousFfmpeg = process.env.DOVO_FFMPEG
  process.env.DOVO_FFMPEG = '/nonexistent/ffmpeg-for-test'
  try {
    const decoded = await decodeDictationAudio(wav, AbortSignal.timeout(5000))
    expect(decoded.byteLength).toBe(samples * 2)
    expect(Buffer.from(decoded).equals(pcm)).toBe(true)
  } finally {
    if (previousFfmpeg === undefined) delete process.env.DOVO_FFMPEG
    else process.env.DOVO_FFMPEG = previousFfmpeg
  }
})
