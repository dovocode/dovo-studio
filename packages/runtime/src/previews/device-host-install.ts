import { appleDeviceCommand } from './apple-device-command.js'
import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { promisify } from 'node:util'
import {
  realpath,
  stat,
  lstat,
  readdir,
  readFile,
  mkdtemp,
  mkdir,
  rename,
  rm,
} from 'node:fs/promises'
import { join, resolve, relative, isAbsolute, extname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { HttpError } from '../errors.js'
import { deviceReadiness, requireInstallReady } from './device-readiness.js'
import { previewDevices } from './devices.js'
import { androidTool } from './android-tool.js'
const exec = promisify(execFile)
/** Reject symlinks inside .app bundles as well as paths escaping the permitted task checkout. */
export async function validateArtifact(path: string, allowedRoot: string) {
  const root = await realpath(allowedRoot)
  const file = await realpath(resolve(root, path))
  const location = relative(root, file)
  if (
    !location ||
    location.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
    location === '..' ||
    isAbsolute(location)
  )
    throw new HttpError(403, 'Artifact must be inside the task checkout')
  const extension = extname(file)
  if (!['.apk', '.app'].includes(extension))
    throw new HttpError(400, 'Choose an Android .apk or an Apple .app bundle')
  const metadata = await stat(file)
  if (extension === '.apk' ? !metadata.isFile() : !metadata.isDirectory())
    throw new HttpError(400, 'Artifact type does not match its extension')
  let bytes = 0,
    files = 0
  const inspect = async (current: string) => {
    const info = await lstat(current)
    if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()))
      throw new HttpError(400, 'Artifact contains a symlink or unsupported file')
    if (++files > 100000 || (bytes += info.size) > 2 * 1024 * 1024 * 1024)
      throw new HttpError(413, 'Artifact exceeds the install limit')
    if (info.isDirectory())
      for (const name of await readdir(current)) await inspect(join(current, name))
  }
  await inspect(file)
  return { file, extension, directory: extension === '.app' }
}
export async function installNative(
  id: string,
  file: string,
  authorize: () => void = () => {},
  signal?: AbortSignal,
) {
  const device = (await previewDevices(id)).devices.find((device) => device.id === id)
  if (!device) throw new HttpError(404, 'Device is no longer available')
  requireInstallReady(await deviceReadiness(device, signal, authorize))
  authorize()
  const extension = extname(file)
  if (device.platform === 'android') {
    if (extension !== '.apk') throw new HttpError(400, 'Android devices require an .apk artifact')
    const adb = await androidTool('adb')
    authorize()
    await exec(adb, ['-s', device.runtime, 'install', '-r', file], {
      signal,
      timeout: 120000,
      maxBuffer: 1024 * 1024,
    })
  } else {
    if (process.platform !== 'darwin' || extension !== '.app')
      throw new HttpError(400, 'iOS requires a macOS host and an .app bundle')
    const { stdout } = await exec(
      'plutil',
      ['-convert', 'json', '-o', '-', join(file, 'Info.plist')],
      { timeout: 10000, maxBuffer: 1024 * 1024, signal },
    )
    const info: unknown = JSON.parse(stdout)
    const supported =
      info && typeof info === 'object' && 'CFBundleSupportedPlatforms' in info
        ? info.CFBundleSupportedPlatforms
        : undefined
    const platform = device.kind === 'physical' ? 'iPhoneOS' : 'iPhoneSimulator'
    if (!Array.isArray(supported) || !supported.includes(platform))
      throw new HttpError(400, `This target requires an app built for ${platform}`)
    if (device.kind === 'physical') {
      try {
        await readFile(join(file, 'embedded.mobileprovision'))
        await appleDeviceCommand('codesign', ['--verify', '--deep', '--strict', file], {
          signal,
          timeout: 30000,
          maxBuffer: 1024 * 1024,
        })
      } catch {
        throw new HttpError(
          400,
          'Physical iPhones require a signed .app with an embedded provisioning profile',
        )
      }
      authorize()
      await appleDeviceCommand(
        'xcrun',
        ['devicectl', 'device', 'install', 'app', '--device', device.runtime, file],
        { timeout: 120000, maxBuffer: 1024 * 1024, signal },
      )
    } else {
      authorize()
      await exec('xcrun', ['simctl', 'install', id.slice('ios:'.length), file], {
        signal,
        timeout: 120000,
        maxBuffer: 1024 * 1024,
      })
    }
  }
  return { ok: true as const }
}
type Upload = {
  owner: string
  directory: string
  path: string
  timer: ReturnType<typeof setTimeout>
  installing: boolean
}
export class DeviceHostUploads {
  private uploads = new Map<string, Upload>()
  private pending = new Set<Promise<unknown>>()
  private disposed = false
  private creating = 0
  private epoch = 0
  private installs = new Map<string, { owner: string; controller: AbortController }>()
  cancelAll() {
    this.epoch++
    for (const operation of this.installs.values()) operation.controller.abort()
    for (const [id, upload] of this.uploads)
      if (!upload.installing) this.cleanupStaging(id, upload.owner)
  }
  private cleanupStaging(id: string, owner: string) {
    const operation = this.remove(id, owner).catch((error) =>
      console.warn('Device artifact cleanup failed', error),
    )
    this.pending.add(operation)
    void operation.finally(() => this.pending.delete(operation))
  }
  cancelDevice(deviceId: string) {
    const prefix = `device-host:${JSON.stringify([deviceId]).slice(0, -1)},`
    for (const operation of this.installs.values())
      if (operation.owner.startsWith(prefix)) operation.controller.abort()
    for (const [id, upload] of this.uploads)
      if (upload.owner.startsWith(prefix) && !upload.installing)
        this.cleanupStaging(id, upload.owner)
  }
  async create(owner: string, extension: '.apk' | '.app') {
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    if (this.uploads.size + this.creating >= 20)
      throw new HttpError(409, 'Too many staged device artifacts')
    const epoch = this.epoch
    this.creating++
    let directory: string
    try {
      directory = await mkdtemp(join(tmpdir(), 'dovo-device-host-'))
    } finally {
      this.creating--
    }
    if (this.disposed || epoch !== this.epoch) {
      await rm(directory, { recursive: true, force: true })
      throw new HttpError(
        this.disposed ? 503 : 409,
        this.disposed
          ? 'Runtime is shutting down'
          : 'Artifact staging was cancelled by device cleanup',
      )
    }
    const id = randomUUID(),
      path = join(directory, `artifact${extension}`)
    const timer = setTimeout(() => {
      void this.remove(id, owner).catch((error) =>
        console.warn('Device artifact cleanup failed', error),
      )
    }, 300000)
    timer.unref()
    this.uploads.set(id, { owner, directory, path, timer, installing: false })
    return { id, path }
  }
  private get(id: string, owner: string) {
    const upload = this.uploads.get(id)
    if (!upload) throw new HttpError(404, 'Artifact staging expired')
    if (upload.owner !== owner)
      throw new HttpError(403, 'Artifact staging belongs to another paired device or task')
    return upload
  }
  async receiveUpload(
    id: string,
    owner: string,
    format: 'raw' | 'tar.gz',
    stream: IncomingMessage,
    signal?: AbortSignal,
  ) {
    const upload = this.get(id, owner)
    if (upload.installing) throw new HttpError(409, 'Artifact install is already in progress')
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    const maxBytes = 2 * 1024 * 1024 * 1024
    const targetFile = format === 'tar.gz' ? join(upload.directory, 'archive.tar.gz') : upload.path
    const expectedExt = extname(upload.path)
    if (format === 'raw' && expectedExt !== '.apk')
      throw new HttpError(400, 'Raw upload is only supported for .apk artifacts')
    if (format === 'tar.gz' && expectedExt !== '.app')
      throw new HttpError(400, 'Archive upload is only supported for .app bundles')
    clearTimeout(upload.timer)
    const write = createWriteStream(targetFile, { mode: 0o600 })
    let bytes = 0
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        if (error) {
          write.destroy()
          reject(error)
        } else {
          resolve()
        }
      }
      const onAbort = () => finish(new HttpError(409, 'Artifact upload cancelled'))
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) {
        onAbort()
        return
      }
      stream.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > maxBytes) {
          stream.destroy()
          finish(new HttpError(413, 'Artifact exceeds the 2 GB install limit'))
          return
        }
        if (!write.write(chunk)) {
          stream.pause()
          write.once('drain', () => stream.resume())
        }
      })
      stream.once('error', (error) => finish(error))
      stream.once('aborted', () => finish(new HttpError(409, 'Artifact upload interrupted')))
      stream.once('end', () => write.end())
      write.once('error', (error) => finish(error))
      write.once('finish', () => finish())
    })
    if (format === 'tar.gz') {
      const extractDir = join(upload.directory, 'extracted')
      await mkdir(extractDir, { recursive: true })
      try {
        await exec(
          'tar',
          ['-xzf', targetFile, '--no-same-owner', '--no-same-permissions', '-C', extractDir],
          { signal, timeout: 120000, maxBuffer: 1024 * 1024, windowsHide: true },
        )
        const entries = (await readdir(extractDir)).filter((name) => name.endsWith('.app'))
        if (entries.length !== 1)
          throw new HttpError(400, 'Uploaded .app archive must contain a single .app bundle')
        await rm(upload.path, { recursive: true, force: true })
        await rename(join(extractDir, entries[0]!), upload.path)
      } finally {
        await rm(targetFile, { force: true })
        await rm(extractDir, { recursive: true, force: true })
      }
    }
    upload.timer = setTimeout(() => {
      void this.remove(id, owner).catch((error) =>
        console.warn('Device artifact cleanup failed', error),
      )
    }, 300000)
    upload.timer.unref()
    return { ok: true as const, bytes }
  }
  async install(
    id: string,
    owner: string,
    deviceId: string,
    authorize: () => void = () => {},
    signal?: AbortSignal,
  ) {
    const upload = this.get(id, owner)
    if (upload.installing) throw new HttpError(409, 'Artifact install is already in progress')
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    upload.installing = true
    const controller = new AbortController()
    this.installs.set(id, { owner, controller })
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    const assertAuthorized = () => {
      combined.throwIfAborted()
      authorize()
    }
    clearTimeout(upload.timer)
    const operation = (async () => {
      try {
        const artifact = await validateArtifact(upload.path, upload.directory)
        if (basename(artifact.file) !== basename(upload.path))
          throw new HttpError(403, 'Invalid staged artifact')
        assertAuthorized()
        const result = await installNative(deviceId, artifact.file, assertAuthorized, combined)
        assertAuthorized()
        return result
      } catch (error) {
        if (combined.aborted)
          throw new HttpError(409, 'App installation was cancelled by device cleanup')
        throw error
      } finally {
        this.installs.delete(id)
        upload.installing = false
        await this.remove(id, owner)
      }
    })()
    this.pending.add(operation)
    try {
      return await operation
    } finally {
      this.pending.delete(operation)
    }
  }
  async remove(id: string, owner: string) {
    const upload = this.uploads.get(id)
    if (!upload) return
    this.get(id, owner)
    if (upload.installing) throw new HttpError(409, 'Artifact install is in progress')
    this.uploads.delete(id)
    clearTimeout(upload.timer)
    await rm(upload.directory, { recursive: true, force: true })
  }
  async dispose() {
    this.disposed = true
    this.cancelAll()
    await Promise.allSettled([...this.pending])
    await Promise.all([...this.uploads].map(([id, upload]) => this.remove(id, upload.owner)))
  }
}
