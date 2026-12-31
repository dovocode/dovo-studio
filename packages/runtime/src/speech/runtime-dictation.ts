import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DictationEngine, maxDictationSamples, type DictationSession } from './dictation-engine.js'
import { HttpError } from '../errors.js'
import type { DictationLanguage, DictationModelId } from '@dovo/protocol'

const STREAM_IDLE_TIMEOUT_MS = 45_000

export function runtimeDictationBinary(
  options: {
    envBinary?: string
    execPath?: string
    entrypoint?: string
    platform?: NodeJS.Platform
    arch?: string
    moduleUrl?: string
    exists?: (path: string) => boolean
  } = {},
) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const name = platform === 'win32' ? 'dovo-dictation.exe' : 'dovo-dictation'
  const exists = options.exists ?? existsSync
  const envBinary =
    options.envBinary !== undefined ? options.envBinary : process.env.DOVO_DICTATION_BINARY
  if (envBinary && exists(envBinary)) return envBinary
  const execPath = options.execPath ?? process.execPath
  const entrypoint = options.entrypoint !== undefined ? options.entrypoint : process.argv[1]
  const moduleUrl = options.moduleUrl ?? import.meta.url
  const candidates = [
    // Packaged dovo-server archive: <root>/libexec/node -> <root>/libexec/dictation/<name>
    join(dirname(execPath), 'dictation', name),
    // Packaged Desktop runtime: <resources>/runtime/bin/node -> <resources>/dictation/<name>
    resolve(dirname(execPath), '..', '..', 'dictation', name),
    // Packaged Desktop or self-updated dovo-server entrypoint:
    // <resources>/runtime/dist/index.js -> <resources>/dictation/<name>
    // <archive>/libexec/server/dist/index.js -> <archive>/libexec/dictation/<name>
    ...(entrypoint ? [resolve(dirname(entrypoint), '..', '..', 'dictation', name)] : []),
  ]
  for (const candidate of candidates) if (exists(candidate)) return candidate
  if (envBinary) return envBinary
  return resolve(
    dirname(fileURLToPath(moduleUrl)),
    '../../../..',
    'work/dictation',
    `${platform}-${arch}`,
    'bundle',
    name,
  )
}

/** Extract raw 16 kHz mono 16-bit PCM directly from a matching WAV container without FFmpeg. */
export function extractPcm16kMonoWav(data: Buffer): ArrayBuffer | null {
  if (data.length < 44) return null
  if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE')
    return null
  let offset = 12
  let formatOk = false
  while (offset + 8 <= data.length) {
    const chunkId = data.toString('ascii', offset, offset + 4)
    const chunkSize = data.readUInt32LE(offset + 4)
    const bodyStart = offset + 8
    const bodyEnd = bodyStart + chunkSize
    if (bodyEnd > data.length) return null
    if (chunkId === 'fmt ') {
      if (chunkSize < 16) return null
      const audioFormat = data.readUInt16LE(bodyStart)
      const channels = data.readUInt16LE(bodyStart + 2)
      const sampleRate = data.readUInt32LE(bodyStart + 4)
      const bitsPerSample = data.readUInt16LE(bodyStart + 14)
      if (audioFormat !== 1 || channels !== 1 || sampleRate !== 16000 || bitsPerSample !== 16)
        return null
      formatOk = true
    } else if (chunkId === 'data') {
      if (!formatOk) return null
      if (!chunkSize || chunkSize % 2 !== 0) return null
      if (chunkSize > maxDictationSamples * 2) throw new Error('Recording exceeds five minutes.')
      return Uint8Array.from(data.subarray(bodyStart, bodyEnd)).buffer
    }
    offset = bodyEnd + (chunkSize % 2)
  }
  return null
}

/** Decode native recordings directly for 16 kHz mono PCM WAV, or via host FFmpeg for other codecs. */
export async function decodeDictationAudio(
  data: Buffer,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  signal.throwIfAborted()
  const directPcm = extractPcm16kMonoWav(data)
  if (directPcm) return directPcm
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.env.DOVO_FFMPEG || 'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'pipe',
        '-i',
        'pipe:0',
        '-f',
        's16le',
        '-ac',
        '1',
        '-ar',
        '16000',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
    )
    const chunks: Buffer[] = []
    let size = 0,
      failure: Error | undefined
    const stop = () => {
      failure = new Error('Dictation was cancelled.')
      child.kill('SIGKILL')
    }
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    child.on('error', () => {
      failure = new Error(
        'Install FFmpeg on this computer to transcribe phone recordings, or set DOVO_FFMPEG.',
      )
      child.kill('SIGKILL')
    })
    child.stdin.on('error', () => {}) // Exit and close below report decoder failures.
    child.stderr.resume()
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxDictationSamples * 2) {
        failure = new Error('Recording exceeds five minutes.')
        child.kill('SIGKILL')
      } else chunks.push(chunk)
    })
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (failure) reject(failure)
      else if (code !== 0 || !size || size % 2)
        reject(new Error('The recording could not be decoded. Record again.'))
      else resolve(Uint8Array.from(Buffer.concat(chunks)).buffer)
    })
    child.stdin.end(data)
  })
}

export class RuntimeDictation {
  readonly engine: DictationEngine
  private cancelled = new Map<string, number>()
  private active?: {
    owner: string
    id: string
    controller: AbortController
    done: Promise<unknown>
  }
  private stream?: {
    owner: string
    id: string
    controller: AbortController
    session?: DictationSession
    preview: string
    totalBytes: number
    finishing: boolean
    pending: Promise<unknown>
    done: Promise<unknown>
    idleTimer?: ReturnType<typeof setTimeout>
    onClose?: () => void
  }
  constructor(
    directory: string,
    engine = new DictationEngine(runtimeDictationBinary(), join(directory, 'dictation')),
  ) {
    this.engine = engine
  }
  private pruneCancelled(owner: string, id: string) {
    const key = JSON.stringify([owner, id])
    const now = Date.now()
    for (const [entryKey, until] of this.cancelled) if (until < now) this.cancelled.delete(entryKey)
    if (this.cancelled.has(key))
      throw new HttpError(409, 'Speech operation was cancelled. Start a new recording.')
  }
  private resetStreamIdleTimer(stream: NonNullable<RuntimeDictation['stream']>) {
    clearTimeout(stream.idleTimer)
    stream.idleTimer = setTimeout(() => {
      if (this.stream === stream && !stream.finishing) stream.controller.abort()
    }, STREAM_IDLE_TIMEOUT_MS)
  }
  private clearStream(stream: NonNullable<RuntimeDictation['stream']>) {
    clearTimeout(stream.idleTimer)
    stream.idleTimer = undefined
    if (this.stream === stream) this.stream = undefined
    if (this.resident?.controller === stream.controller) this.resident = undefined
    stream.onClose?.()
    stream.onClose = undefined
  }
  async run<T>(
    owner: string,
    id: string,
    signal: AbortSignal,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    this.pruneCancelled(owner, id)
    if (this.active || this.stream)
      throw new HttpError(
        409,
        'This computer is busy with another speech operation. Try again after it finishes.',
      )
    const controller = new AbortController()
    const entry = { owner, id, controller, done: Promise.resolve<unknown>(undefined) }
    this.active = entry
    try {
      const combined = AbortSignal.any([signal, controller.signal])
      combined.throwIfAborted()
      const done = work(combined)
      entry.done = done
      return await done
    } finally {
      if (this.active === entry) this.active = undefined
    }
  }
  private resident?: {
    controller: AbortController
    modelId?: DictationModelId
  }
  residency() {
    // The native worker owns its model only for the lifetime of a recording.
    return {
      loaded: !!this.resident,
      loadedModelId: this.resident?.modelId,
    }
  }
  async unload() {
    const worker = this.resident
    if (worker) {
      worker.controller.abort()
      await Promise.all([this.active?.done.catch(() => {}), this.stream?.done.catch(() => {})])
    }
    return { ok: true, unloaded: !!worker, loaded: !!this.resident }
  }
  async startStream(
    owner: string,
    input: {
      id: string
      language: DictationLanguage
      modelId?: DictationModelId
    },
    signal: AbortSignal,
    onClose?: () => void,
  ) {
    this.pruneCancelled(owner, input.id)
    if (this.active || this.stream)
      throw new HttpError(
        409,
        'This computer is busy with another speech operation. Try again after it finishes.',
      )
    const controller = new AbortController()
    const onStartupAbort = () => controller.abort()
    signal.addEventListener('abort', onStartupAbort, { once: true })
    if (signal.aborted) controller.abort()
    let resolveDone!: () => void
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    const entry: NonNullable<RuntimeDictation['stream']> = {
      owner,
      id: input.id,
      controller,
      preview: '',
      totalBytes: 0,
      finishing: false,
      pending: Promise.resolve(),
      done,
      onClose,
    }
    this.stream = entry
    this.resident = { controller, modelId: input.modelId }
    try {
      const session = await this.engine.start(
        input.language,
        controller.signal,
        (text) => {
          if (this.stream === entry) entry.preview = text
        },
        input.modelId,
      )
      signal.removeEventListener('abort', onStartupAbort)
      if (controller.signal.aborted || this.stream !== entry) {
        controller.abort()
        await session.done.catch(() => {})
        throw new HttpError(409, 'Recording cancelled.')
      }
      entry.session = session
      void session.done
        .catch(() => {})
        .finally(() => {
          this.clearStream(entry)
          resolveDone()
        })
      this.resetStreamIdleTimer(entry)
      return { ok: true as const }
    } catch (cause) {
      signal.removeEventListener('abort', onStartupAbort)
      this.clearStream(entry)
      resolveDone()
      throw cause
    }
  }
  async feedStream(owner: string, input: { id: string; data: string }) {
    const entry = this.stream
    if (!entry || entry.owner !== owner || entry.id !== input.id || !entry.session)
      throw new HttpError(409, 'No active dictation stream. Start a new recording.')
    if (entry.finishing || entry.controller.signal.aborted)
      throw new HttpError(409, 'Recording is already finishing or cancelled.')
    const data = Buffer.from(input.data, 'base64')
    if (data.toString('base64') !== input.data) throw new HttpError(400, 'Invalid audio encoding')
    if (!data.length || data.length % 2 !== 0) throw new HttpError(400, 'Invalid PCM recording')
    if (entry.totalBytes + data.length > maxDictationSamples * 2) {
      entry.controller.abort()
      throw new HttpError(413, 'Recording exceeds five minutes.')
    }
    entry.totalBytes += data.length
    this.resetStreamIdleTimer(entry)
    const pcm = Uint8Array.from(data).buffer
    const next = entry.pending.then(() => entry.session!.feed(pcm))
    entry.pending = next.catch(() => {})
    await next
    if (entry.controller.signal.aborted) throw new HttpError(409, 'Recording cancelled.')
    return { text: entry.preview }
  }
  async finishStream(owner: string, input: { id: string }, signal: AbortSignal) {
    const entry = this.stream
    if (!entry || entry.owner !== owner || entry.id !== input.id || !entry.session)
      throw new HttpError(409, 'No active dictation stream. Start a new recording.')
    if (entry.finishing) throw new HttpError(409, 'Dictation is already finishing.')
    entry.finishing = true
    clearTimeout(entry.idleTimer)
    const onAbort = () => entry.controller.abort()
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) entry.controller.abort()
    try {
      await entry.pending
      const text = await entry.session.finish()
      if (entry.controller.signal.aborted || signal.aborted)
        throw new HttpError(409, 'Recording cancelled.')
      return { text }
    } finally {
      signal.removeEventListener('abort', onAbort)
      entry.controller.abort()
      try {
        await entry.session.done.catch(() => {})
      } finally {
        this.clearStream(entry)
      }
    }
  }
  async transcribe(
    owner: string,
    input: {
      id: string
      data: string
      format: 'pcm' | 'encoded' | 'm4a'
      mimeType?: string
      language: DictationLanguage
      modelId?: DictationModelId
    },
    signal: AbortSignal,
  ) {
    return this.run(owner, input.id, signal, async (operation) => {
      const data = Buffer.from(input.data, 'base64')
      if (data.toString('base64') !== input.data) throw new HttpError(400, 'Invalid audio encoding')
      if (data.length > maxDictationSamples * 2) throw new HttpError(413, 'Recording is too large')
      if (
        input.format === 'm4a' &&
        (data.toString('ascii', 4, 8) !== 'ftyp' ||
          (input.mimeType && !/^audio\/(mp4|x-m4a|m4a)(;|$)/i.test(input.mimeType)))
      )
        throw new HttpError(400, 'Expected an M4A audio recording')
      const pcm =
        input.format === 'pcm'
          ? Uint8Array.from(data).buffer
          : await decodeDictationAudio(data, operation)
      if (!pcm.byteLength || pcm.byteLength % 2) throw new HttpError(400, 'Invalid PCM recording')
      const controller = new AbortController()
      const signal = AbortSignal.any([operation, controller.signal])
      const session = await this.engine.start(input.language, signal, () => {}, input.modelId)
      this.resident = { controller, modelId: input.modelId }
      try {
        for (let at = 0; at < pcm.byteLength; at += 64 * 1024)
          await session.feed(pcm.slice(at, at + 64 * 1024))
        const text = await session.finish()
        if (signal.aborted) throw new HttpError(409, 'Recording cancelled.')
        return { text }
      } finally {
        controller.abort()
        try {
          await session.done
        } finally {
          this.resident = undefined
        }
      }
    })
  }
  async cancel(owner: string, id: string) {
    this.cancelled.set(JSON.stringify([owner, id]), Date.now() + 300000)
    if (this.cancelled.size > 256) this.cancelled.delete(this.cancelled.keys().next().value!)
    const entry = this.active
    if (entry && entry.owner === owner && entry.id === id) {
      entry.controller.abort()
      await entry.done.catch(() => {})
    }
    const stream = this.stream
    if (stream && stream.owner === owner && stream.id === id) {
      stream.controller.abort()
      await stream.done.catch(() => {})
    }
  }
  async dispose() {
    this.active?.controller.abort()
    this.stream?.controller.abort()
    await Promise.all([this.active?.done.catch(() => {}), this.stream?.done.catch(() => {})])
  }
}
