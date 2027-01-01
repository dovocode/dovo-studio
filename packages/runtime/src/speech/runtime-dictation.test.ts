import { expect, it, vi } from 'vite-plus/test'
import { RuntimeDictation, decodeDictationAudio, runtimeDictationBinary } from './runtime-dictation'
import { DictationEngine } from './dictation-engine'
import { startRuntime } from '../index'
import { decode, dictationStatusSchema, taskSchema } from '@dovo/protocol'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'

it('points to the speech settings when the recording model is missing', async () => {
  const engine = new DictationEngine('/missing', '/unused')
  await expect(engine.start('auto', new AbortController().signal, () => {})).rejects.toThrow(
    'Settings → Conversation & input → Speech',
  )
})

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

it.skipIf(!ffmpegAvailable)(
  'accepts native M4A, aborts on device revocation before revoke returns and releases the worker',
  async () => {
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: randomBytes(32).toString('hex'),
      port: 0,
    })
    const token = randomBytes(32).toString('hex')
    const device = runtime.services.devices.add('Phone', token)
    const dictation = runtime.services.dictation
    let started!: (signal: AbortSignal) => void
    const ready = new Promise<AbortSignal>((resolve) => {
      started = resolve
    })
    const start = vi.spyOn(dictation.engine, 'start').mockImplementation(async (_, signal) => ({
      feed: async (pcm) => {
        expect(pcm.byteLength).toBeGreaterThan(0)
        started(signal)
      },
      finish: async () =>
        new Promise<string>((resolve) =>
          signal.addEventListener('abort', () => resolve('discard this result'), { once: true }),
        ),
      done: new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      ),
    }))
    try {
      const recorded = spawnSync(process.env.DOVO_FFMPEG || 'ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=16000:cl=mono',
        '-t',
        '1',
        '-c:a',
        'aac',
        '-movflags',
        'frag_keyframe+empty_moov',
        '-f',
        'mp4',
        'pipe:1',
      ])
      expect(recorded.status).toBe(0)
      const input = {
        id: 'record',
        format: 'm4a',
        mimeType: 'audio/mp4',
        language: 'auto',
        data: recorded.stdout.toString('base64'),
      }
      const post = (body: unknown) =>
        fetch('http://127.0.0.1:' + runtime.port + '/api/dictation/transcribe', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      expect((await post({ ...input, data: 'AAAA' })).status).toBe(400)
      const statusBefore = await fetch(
        'http://127.0.0.1:' + runtime.port + '/api/dictation/status',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: '{}',
        },
      )
      expect(statusBefore.status).toBe(200)
      const idleStatus = await statusBefore.json()
      expect(decode(dictationStatusSchema, idleStatus).model).toBeTypeOf('boolean')
      expect(idleStatus.loaded).toBe(false)
      const response = post(input)
      const signal = await Promise.race([
        ready,
        response.then((res) => {
          throw new Error('HTTP ' + res.status)
        }),
      ])
      expect(dictation.residency().loaded).toBe(true)
      const statusActive = await fetch(
        'http://127.0.0.1:' + runtime.port + '/api/dictation/status',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: '{}',
        },
      )
      expect(statusActive.status).toBe(200)
      const activeStatus = await statusActive.json()
      expect(decode(dictationStatusSchema, activeStatus).model).toBeTypeOf('boolean')
      expect(activeStatus.loaded).toBe(true)
      runtime.services.devices.revoke(device)
      expect(signal.aborted).toBe(true)
      expect((await response).ok).toBe(false)
      expect(await (await response).text()).not.toContain('discard this result')
      expect(dictation.residency().loaded).toBe(false)
    } finally {
      start.mockRestore()
      await runtime.close()
    }
  },
)

it('unloads an active speech worker, discards late text and accepts a new recording', async () => {
  const engine = new DictationEngine('/missing', '/unused')
  const service = new RuntimeDictation('/unused', engine)
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  const start = vi
    .spyOn(engine, 'start')
    .mockImplementationOnce(async (_, signal) => ({
      feed: async () => {},
      finish: async () =>
        new Promise<string>((resolve) => {
          signal.addEventListener('abort', () => resolve('stale'), { once: true })
          started()
        }),
      done: new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      ),
    }))
    .mockImplementationOnce(async () => ({
      feed: async () => {},
      finish: async () => 'fresh',
      done: Promise.resolve(),
    }))
  const transcribe = (id: string) =>
    service.transcribe(
      'phone',
      { id, language: 'auto', format: 'pcm', data: 'AAA=' },
      new AbortController().signal,
    )
  try {
    const first = transcribe('one')
    const result = first.catch((error: unknown) => error)
    await ready
    expect(service.residency().loaded).toBe(true)
    expect(await service.unload()).toEqual({ ok: true, unloaded: true, loaded: false })
    expect(await result).toBeInstanceOf(Error)
    expect(await transcribe('two')).toEqual({ text: 'fresh' })
    expect(start).toHaveBeenCalledTimes(2)
  } finally {
    start.mockRestore()
    await service.dispose()
  }
})

it('streams PCM chunks over HTTP, returns live interim preview text, and enforces ownership and revocation', async () => {
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const phoneToken = randomBytes(32).toString('base64url')
  const otherToken = randomBytes(32).toString('base64url')
  runtime.services.devices.add('Phone', phoneToken)
  runtime.services.devices.add('Other', otherToken)
  const received: number[] = []
  const start = vi
    .spyOn(runtime.services.dictation.engine, 'start')
    .mockImplementation(async (_language, signal, onText) => {
      let aborted = false
      const done = new Promise<void>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            aborted = true
            resolve()
          },
          { once: true },
        )
      })
      return {
        feed: async (pcm) => {
          received.push(pcm.byteLength)
          onText(received.length === 1 ? 'Hello' : 'Hello world')
        },
        finish: async () => (aborted ? '' : 'Hello world!'),
        done,
      }
    })
  const post = (path: string, body: unknown, credential = phoneToken) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/dictation/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  try {
    const started = await post('stream/start', { id: 'live-1', language: 'en-US' })
    expect(started.status).toBe(200)
    expect(await started.json()).toEqual({ ok: true })
    expect(runtime.services.dictation.residency().loaded).toBe(true)

    // Another paired device cannot feed or steal the active stream.
    const stolen = await post('stream/feed', { id: 'live-1', data: 'AAAA' }, otherToken)
    expect(stolen.status).toBe(409)

    const chunk1 = await post('stream/feed', {
      id: 'live-1',
      data: Buffer.alloc(640).toString('base64'),
    })
    expect(chunk1.status).toBe(200)
    expect(await chunk1.json()).toEqual({ text: 'Hello' })

    const chunk2 = await post('stream/feed', {
      id: 'live-1',
      data: Buffer.alloc(640).toString('base64'),
    })
    expect(chunk2.status).toBe(200)
    expect(await chunk2.json()).toEqual({ text: 'Hello world' })

    const finished = await post('stream/finish', { id: 'live-1' })
    expect(finished.status).toBe(200)
    expect(await finished.json()).toEqual({ text: 'Hello world!' })
    expect(received).toEqual([640, 640])
    expect(runtime.services.dictation.residency().loaded).toBe(false)
  } finally {
    start.mockRestore()
    await runtime.close()
  }
})
