import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { gunzipSync } from 'node:zlib'
import {
  dictationModel,
  dictationModelList,
  resolveDictationModel,
  resolveTinyAsrLanguagePack,
  resolveTinyAsrLanguagePacks,
  tinyAsrBaseAssets,
  tinyAsrLanguagePacks,
  tinyAsrStarterPack,
  type DictationLanguage,
  type DictationModelId,
  type DictationStatus,
  type TinyAsrAssetSpec,
} from '@dovo/protocol'

export const maxDictationSamples = 16000 * 300
async function exists(path: string) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}
async function hasNonEmptyFile(path: string) {
  try {
    return (await stat(path)).size > 0
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}
export function validateDictationPcm(pcm: unknown): asserts pcm is ArrayBuffer {
  if (
    !(pcm instanceof ArrayBuffer) ||
    !pcm.byteLength ||
    pcm.byteLength % 2 ||
    pcm.byteLength > maxDictationSamples * 2
  )
    throw new Error('Invalid dictation audio. Expected up to 5 minutes of 16 kHz mono PCM.')
}
export type DictationSession = {
  feed: (pcm: ArrayBuffer) => Promise<void>
  finish: () => Promise<string>
  done: Promise<void>
}

export interface DictationEngineOptions {
  readonly tinyAsrBinary?: string
  readonly bundledTinyAsrDirectory?: string
}

/** One streaming process per recording; audio stays in memory and the model is released afterward. */
export class DictationEngine {
  private downloaded = 0
  private downloadTotalBytes = 0
  private downloading = false
  private downloadingModelId?: DictationModelId
  private verified = new Set<DictationModelId>()
  readonly modelPath: string
  readonly tinyAsrBinary: string
  readonly bundledTinyAsrDirectory: string
  readonly userTinyAsrDirectory: string
  constructor(
    readonly binary: string,
    readonly directory: string,
    options?: DictationEngineOptions,
  ) {
    this.modelPath = join(directory, dictationModel.filename)
    const bundleDir = dirname(binary)
    this.tinyAsrBinary =
      options?.tinyAsrBinary ??
      join(bundleDir, process.platform === 'win32' ? 'dovo-tinyasr.exe' : 'dovo-tinyasr')
    this.bundledTinyAsrDirectory = options?.bundledTinyAsrDirectory ?? join(bundleDir, 'tinyasr')
    this.userTinyAsrDirectory = join(directory, 'tinyasr')
  }
  modelPathFor(modelId?: DictationModelId): string {
    const spec = resolveDictationModel(modelId)
    return spec.id === 'tinyasr'
      ? join(this.userTinyAsrDirectory, spec.filename)
      : join(this.directory, spec.filename)
  }
  private async hasTinyAsrAsset(filename: string): Promise<boolean> {
    return (
      (await hasNonEmptyFile(join(this.userTinyAsrDirectory, filename))) ||
      (await hasNonEmptyFile(join(this.bundledTinyAsrDirectory, filename)))
    )
  }
  private async isTinyAsrStarterInstalled(): Promise<boolean> {
    const required = [...tinyAsrBaseAssets.map((a) => a.filename), tinyAsrStarterPack.filename]
    const checks = await Promise.all(required.map((filename) => this.hasTinyAsrAsset(filename)))
    return checks.every(Boolean)
  }
  private async installedTinyAsrPackIds(): Promise<string[]> {
    const flags = await Promise.all(
      tinyAsrLanguagePacks.map(async (pack) =>
        (await this.hasTinyAsrAsset(pack.filename)) ? pack.id : null,
      ),
    )
    return flags.filter((id): id is string => id !== null)
  }
  private async isModelInstalled(modelId: DictationModelId): Promise<boolean> {
    if (modelId === 'tinyasr') return this.isTinyAsrStarterInstalled()
    const spec = resolveDictationModel(modelId)
    const path = join(this.directory, spec.filename)
    if (!(await exists(path))) return false
    return (await stat(path)).size === spec.bytes
  }
  private binaryFor(modelId: DictationModelId): string {
    return modelId === 'tinyasr' ? this.tinyAsrBinary : this.binary
  }
  async status(modelId?: DictationModelId): Promise<DictationStatus> {
    const spec = resolveDictationModel(modelId)
    const [engineReady, installedFlags, installedTinyAsrPacks] = await Promise.all([
      exists(this.binaryFor(spec.id)),
      Promise.all(
        dictationModelList.map(async (entry) =>
          (await this.isModelInstalled(entry.id)) ? entry.id : null,
        ),
      ),
      this.installedTinyAsrPackIds(),
    ])
    const installedModels = installedFlags.filter((id): id is DictationModelId => id !== null)
    return {
      engine: engineReady,
      model: installedModels.includes(spec.id),
      downloading: this.downloading,
      downloaded: this.downloaded,
      ...(this.downloadTotalBytes > 0 ? { downloadTotalBytes: this.downloadTotalBytes } : {}),
      modelId: spec.id,
      installedModels,
      installedTinyAsrPacks,
      ...(this.downloadingModelId ? { downloadingModelId: this.downloadingModelId } : {}),
    }
  }
  private async downloadTinyAsrAsset(asset: TinyAsrAssetSpec, signal: AbortSignal) {
    const targetPath = join(this.userTinyAsrDirectory, asset.filename)
    const partial = `${targetPath}.part`
    try {
      await mkdir(this.userTinyAsrDirectory, { recursive: true, mode: 0o700 })
      const response = await fetch(asset.url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)]),
      })
      if (!response.ok || !response.body)
        throw new Error(`Model download failed (${response.status}).`)
      const chunks: Buffer[] = []
      let assetBytes = 0
      const hash = createHash('sha256')
      for await (const raw of response.body) {
        signal.throwIfAborted()
        const chunk = Buffer.from(raw)
        assetBytes += chunk.byteLength
        this.downloaded += chunk.byteLength
        if (assetBytes > asset.bytes)
          throw new Error('The model download exceeded its expected size.')
        hash.update(chunk)
        chunks.push(chunk)
      }
      if (assetBytes !== asset.bytes || hash.digest('hex') !== asset.sha256)
        throw new Error('The downloaded model failed its integrity check. Please retry.')
      signal.throwIfAborted()
      const compressed = Buffer.concat(chunks, assetBytes)
      const uncompressed = gunzipSync(compressed)
      await writeFile(partial, uncompressed, { mode: 0o600 })
      signal.throwIfAborted()
      await rename(partial, targetPath)
    } finally {
      await rm(partial, { force: true })
    }
  }
  async install(
    signal: AbortSignal,
    modelId?: DictationModelId,
    languages?: DictationLanguage | readonly DictationLanguage[],
  ) {
    if (this.downloading) throw new Error('A dictation model download is already running.')
    const spec = resolveDictationModel(modelId)
    if (!(await exists(this.binaryFor(spec.id))))
      throw new Error(
        'The local dictation engine is missing. Development builds need pnpm prepare:dictation.',
      )
    this.downloading = true
    this.downloadingModelId = spec.id
    this.downloaded = 0
    this.downloadTotalBytes = 0
    if (spec.id === 'tinyasr') {
      try {
        const languageList = Array.isArray(languages) ? languages : languages ? [languages] : []
        const packs = resolveTinyAsrLanguagePacks(languageList)
        const candidates: TinyAsrAssetSpec[] = [...tinyAsrBaseAssets, ...packs]
        const missing: TinyAsrAssetSpec[] = []
        for (const asset of candidates) {
          if (!(await this.hasTinyAsrAsset(asset.filename))) missing.push(asset)
        }
        this.downloadTotalBytes = missing.reduce((sum, asset) => sum + asset.bytes, 0)
        for (const asset of missing) {
          await this.downloadTinyAsrAsset(asset, signal)
        }
        this.verified.add('tinyasr')
      } finally {
        this.downloading = false
        this.downloadingModelId = undefined
        this.downloadTotalBytes = 0
      }
      return
    }
    this.downloadTotalBytes = spec.bytes
    const targetPath = join(this.directory, spec.filename)
    const partial = `${targetPath}.part`
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const response = await fetch(spec.url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)]),
      })
      if (!response.ok || !response.body)
        throw new Error(`Model download failed (${response.status}).`)
      const file = await open(partial, 'w', 0o600)
      const hash = createHash('sha256')
      try {
        for await (const chunk of response.body) {
          signal.throwIfAborted()
          this.downloaded += chunk.byteLength
          if (this.downloaded > spec.bytes)
            throw new Error('The model download exceeded its expected size.')
          hash.update(chunk)
          await file.writeFile(chunk)
        }
      } finally {
        await file.close()
      }
      if (this.downloaded !== spec.bytes || hash.digest('hex') !== spec.sha256)
        throw new Error('The downloaded model failed its integrity check. Please retry.')
      signal.throwIfAborted()
      await rename(partial, targetPath)
      this.verified.add(spec.id)
    } finally {
      this.downloading = false
      this.downloadingModelId = undefined
      this.downloadTotalBytes = 0
      await rm(partial, { force: true })
    }
  }
  private async ensureTinyAsrLanguagePack(language: DictationLanguage, signal: AbortSignal) {
    const pack = resolveTinyAsrLanguagePack(language)
    if (await this.hasTinyAsrAsset(pack.filename)) return
    if (this.downloading) throw new Error('A dictation model download is already running.')
    this.downloading = true
    this.downloadingModelId = 'tinyasr'
    this.downloaded = 0
    this.downloadTotalBytes = pack.bytes
    try {
      await this.downloadTinyAsrAsset(pack, signal)
    } finally {
      this.downloading = false
      this.downloadingModelId = undefined
      this.downloadTotalBytes = 0
    }
  }
  async start(
    language: DictationLanguage,
    signal: AbortSignal,
    onText: (text: string) => void,
    modelId?: DictationModelId,
  ): Promise<DictationSession> {
    const spec = resolveDictationModel(modelId)
    const status = await this.status(spec.id)
    if (!status.engine || !status.model)
      throw new Error(
        `Download ${spec.name} in Settings → Conversation & input → Speech before recording.`,
      )
    if (spec.id === 'tinyasr') {
      await this.ensureTinyAsrLanguagePack(language, signal)
      const bundledArg = (await exists(this.bundledTinyAsrDirectory))
        ? this.bundledTinyAsrDirectory
        : '-'
      const userArg = (await exists(this.userTinyAsrDirectory)) ? this.userTinyAsrDirectory : '-'
      return startDictationProcess(
        this.tinyAsrBinary,
        [bundledArg, userArg, language, String(Math.min(4, availableParallelism()))],
        signal,
        onText,
      )
    }
    const targetPath = join(this.directory, spec.filename)
    if (!this.verified.has(spec.id)) {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(targetPath, { signal })) hash.update(chunk)
      if (hash.digest('hex') !== spec.sha256)
        throw new Error(
          'The dictation model is damaged. Download it again in Settings → Conversation & input → Speech.',
        )
      this.verified.add(spec.id)
    }
    return startDictationProcess(
      this.binary,
      [targetPath, language, String(Math.min(4, availableParallelism()))],
      signal,
      onText,
    )
  }
  async transcribe(
    pcm: ArrayBuffer,
    signal: AbortSignal,
    language: DictationLanguage = 'auto',
    modelId?: DictationModelId,
  ) {
    validateDictationPcm(pcm)
    const session = await this.start(language, signal, () => {}, modelId)
    await session.feed(pcm)
    return session.finish()
  }
}

export async function startDictationProcess(
  binary: string,
  args: string[],
  signal: AbortSignal,
  onText: (text: string) => void,
): Promise<DictationSession> {
  signal.throwIfAborted()
  const child = spawn(binary, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let text = '',
    diagnostics = '',
    pending = Buffer.alloc(0),
    total = 0
  let started = false,
    finishing = false
  let failure: Error | undefined
  const fail = (error: Error) => {
    failure ??= error
    child.kill('SIGKILL')
  }
  const abort = () => fail(new Error('Dictation was cancelled.'))
  signal.addEventListener('abort', abort, { once: true })
  let readyResolve: () => void, readyReject: (error: Error) => void
  const ready = new Promise<void>((resolve, reject) => {
    readyResolve = resolve
    readyReject = reject
  })
  const startupTimer = setTimeout(
    () => fail(new Error('The speech model took too long to load.')),
    120_000,
  )
  let finishTimer: ReturnType<typeof setTimeout> | undefined
  const limitTimer = setTimeout(
    () => fail(new Error('Dictation exceeded its recording time limit.')),
    420_000,
  )
  child.stderr.on('data', (chunk: Buffer) => {
    diagnostics = (diagnostics + chunk.toString('utf8')).slice(-4000)
  })
  child.stdout.on('data', (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk])
    while (pending.length >= 4) {
      const length = pending.readUInt32LE(0)
      if (length > 100_000)
        return fail(new Error('The dictation transcript was unexpectedly large.'))
      if (pending.length < 4 + length) return
      const value = pending.subarray(4, 4 + length).toString('utf8')
      pending = pending.subarray(4 + length)
      if (!started) {
        if (length) return fail(new Error('Invalid dictation engine response.'))
        started = true
        clearTimeout(startupTimer)
        readyResolve()
      } else {
        text = value
        try {
          onText(text)
        } catch (cause) {
          return fail(cause instanceof Error ? cause : new Error(String(cause)))
        }
      }
    }
  })
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', (error) => {
      failure ??= error
    })
    child.on('close', (code) => {
      signal.removeEventListener('abort', abort)
      clearTimeout(startupTimer)
      clearTimeout(finishTimer)
      clearTimeout(limitTimer)
      if (!failure && (code !== 0 || !started || !finishing || pending.length))
        failure = new Error(
          `Local dictation failed${diagnostics ? ': ' + diagnostics.trim() : '.'}`,
        )
      if (failure) {
        readyReject(failure)
        reject(failure)
      } else resolve()
    })
  })
  // Feed/finish and the IPC owner observe failures; attach now while waiting for readiness.
  void done.catch(() => undefined)
  await ready
  signal.throwIfAborted()
  return {
    done,
    feed: async (pcm) => {
      validateDictationPcm(pcm)
      if (failure) throw failure
      if (finishing) throw new Error('Dictation is already finishing.')
      total += pcm.byteLength
      if (total > maxDictationSamples * 2) {
        const error = new Error('Dictation is limited to five minutes.')
        fail(error)
        throw error
      }
      await new Promise<void>((resolve, reject) => {
        child.stdin.write(Buffer.from(pcm), (error) => (error ? reject(error) : resolve()))
      })
    },
    finish: async () => {
      if (failure) throw failure
      if (finishing) throw new Error('Dictation is already finishing.')
      if (total < 320) {
        fail(new Error('No speech was recorded.'))
        await done
      }
      finishing = true
      finishTimer = setTimeout(() => fail(new Error('Dictation took too long to finish.')), 120_000)
      child.stdin.end()
      await done
      return text.trim()
    },
  }
}
