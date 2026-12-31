import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { PreviewDevice } from '@dovo/protocol'
import type { NativeSimulator } from './simulator-native.js'
import { androidTool } from './android-tool.js'
import { androidScreenSize, androidKeys, nativePreparation } from './simulator-native.js'
import { HttpError } from '../errors.js'

const exec = promisify(execFile)

/** ADB works for USB and wireless phones without an emulator control port. */
export async function physicalAndroid(
  device: PreviewDevice,
  authorize?: () => void,
  signal?: AbortSignal,
): Promise<NativeSimulator> {
  const preparation = nativePreparation(authorize, signal)
  preparation.check()
  if (device.platform !== 'android' || device.kind !== 'physical' || device.state !== 'booted')
    throw new HttpError(409, 'Connect and authorize this Android phone before opening its preview.')
  const adb = await androidTool('adb')
  preparation.check()
  const target = ['-s', device.runtime]
  const command = (args: string[], commandSignal?: AbortSignal) =>
    exec(adb, [...target, ...args], {
      signal: commandSignal,
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 12 * 1024 * 1024,
    })
  const size = androidScreenSize((await command(['shell', 'wm', 'size'], signal)).stdout)
  preparation.check()
  if (!size) throw new HttpError(503, 'Could not read the Android display size.')
  let width = size.width,
    height = size.height,
    down: { x: number; y: number } | undefined,
    stop = () => {},
    onActivity = () => {}
  const point = (x: number, y: number) => ({
    x: Math.round(Math.max(0, Math.min(width - 1, x * 2))),
    y: Math.round(Math.max(0, Math.min(height - 1, y * 2))),
  })
  const shellInput = (args: string[]) => command(['shell', 'input', ...args]).then(() => undefined)
  const swipe = (from: { x: number; y: number }, to: { x: number; y: number }, ms: number) =>
    shellInput(['swipe', `${from.x}`, `${from.y}`, `${to.x}`, `${to.y}`, `${ms}`])
  return {
    screenPoints: () => ({ width: width / 2, height: height / 2 }),
    start(publish, report) {
      let stopped = false,
        failures = 0,
        unchanged = 0,
        useRaw = true,
        lastHash = '',
        lastInputAt = Date.now()
      let next: ReturnType<typeof setTimeout> | undefined
      let inFlight = false
      const captureController = new AbortController()
      const encodeRawRgba = async (raw: Buffer) => {
        if (raw.length < 16) return undefined
        const w = raw.readUInt32LE(0)
        const h = raw.readUInt32LE(4)
        const format = raw.readUInt32LE(8)
        if (format !== 1 || w <= 0 || w > 8192 || h <= 0 || h > 8192) return undefined
        const expected = w * h * 4
        const header = raw.length === expected + 16 ? 16 : raw.length === expected + 12 ? 12 : 0
        if (!header) return undefined
        const pixels = raw.subarray(header)
        const hash = createHash('sha1').update(pixels).digest('hex')
        width = w
        height = h
        if (hash === lastHash) return { unchanged: true as const }
        const data = await sharp(pixels, { raw: { width: w, height: h, channels: 4 } })
          .resize({ width: 960, height: 1600, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 72 })
          .toBuffer()
        lastHash = hash
        return { unchanged: false as const, data }
      }
      const capture = async () => {
        if (stopped || inFlight) return
        inFlight = true
        try {
          let result: { unchanged: true } | { unchanged: false; data: Buffer } | undefined
          if (useRaw) {
            try {
              const { stdout } = await exec(adb, [...target, 'exec-out', 'screencap'], {
                signal: captureController.signal,
                windowsHide: true,
                encoding: 'buffer',
                timeout: 10000,
                maxBuffer: 48 * 1024 * 1024,
              })
              result = await encodeRawRgba(stdout)
              if (!result) useRaw = false
            } catch {
              useRaw = false
            }
          }
          if (!result) {
            const { stdout } = await exec(adb, [...target, 'exec-out', 'screencap', '-p'], {
              signal: captureController.signal,
              windowsHide: true,
              encoding: 'buffer',
              timeout: 10000,
              maxBuffer: 12 * 1024 * 1024,
            })
            const hash = createHash('sha1').update(stdout).digest('hex')
            if (hash === lastHash) {
              result = { unchanged: true }
            } else {
              const image = sharp(stdout)
              const metadata = await image.metadata()
              if (!metadata.width || !metadata.height)
                throw new Error('Invalid Android screen frame')
              width = metadata.width
              height = metadata.height
              const data = await image
                .resize({ width: 960, height: 1600, fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 74 })
                .toBuffer()
              lastHash = hash
              result = { unchanged: false, data }
            }
          }
          failures = 0
          if (result.unchanged) {
            unchanged++
          } else {
            unchanged = 0
            if (!stopped)
              publish({ type: 'frame', data: result.data, width: width / 2, height: height / 2 })
          }
        } catch (error) {
          if (stopped) return
          if (++failures >= 3) {
            if (!stopped) report(error instanceof Error ? error : new Error(String(error)))
            return
          }
        } finally {
          inFlight = false
        }
        const active = Date.now() - lastInputAt < 1500 || unchanged < 4
        if (!stopped) next = setTimeout(() => void capture(), active ? 80 : 250)
      }
      onActivity = () => {
        lastInputAt = Date.now()
        unchanged = 0
        if (!stopped && !inFlight && next) {
          clearTimeout(next)
          next = setTimeout(() => void capture(), 50)
        }
      }
      void capture()
      stop = () => {
        stopped = true
        onActivity = () => {}
        clearTimeout(next)
        captureController.abort()
      }
      return stop
    },
    async input(input, authorize, signal) {
      authorize?.()
      signal?.throwIfAborted()
      onActivity()
      if (input.type === 'gesture') {
        if (input.gesture !== 'long-press' && input.gesture !== 'drag')
          throw new HttpError(409, 'This gesture is unavailable through Android’s ADB transport.')
        const from = point(input.x, input.y)
        const to = input.gesture === 'drag' ? point(input.endX, input.endY) : from
        try {
          await command(
            [
              'shell',
              'input',
              input.gesture === 'drag' ? 'draganddrop' : 'swipe',
              `${from.x}`,
              `${from.y}`,
              `${to.x}`,
              `${to.y}`,
              `${Math.round(input.durationMs)}`,
            ],
            signal,
          )
        } catch (error) {
          try {
            await shellInput(['motionevent', 'UP', `${to.x}`, `${to.y}`])
          } catch (releaseError) {
            throw new AggregateError(
              [error, releaseError],
              'Android gesture failed and its touch could not be released.',
            )
          }
          throw error
        }
      } else if (input.type === 'pointer') {
        const at = point(input.x, input.y)
        if (input.phase === 'down') down = at
        else if (input.phase === 'up' && down) {
          const from = down
          down = undefined
          if (Math.hypot(at.x - from.x, at.y - from.y) < 8)
            await shellInput(['tap', `${at.x}`, `${at.y}`])
          else await swipe(from, at, 250)
        }
      } else if (input.type === 'scroll') {
        const from = point(input.x, input.y)
        const to = point(input.x - input.deltaX, input.y - input.deltaY)
        await swipe(from, to, 250)
      } else if (input.type === 'back') await shellInput(['keyevent', '4'])
      else if (input.type === 'key') {
        const codes = androidKeys(input.key)
        await shellInput([codes.length > 1 ? 'keycombination' : 'keyevent', ...codes.map(String)])
      } else if (input.type === 'text') {
        if (/^[\x20-\x7e]+$/.test(input.text) && !input.text.includes('%s')) {
          const quoted = "'" + input.text.replaceAll(' ', '%s').replaceAll("'", "'\\''") + "'"
          await shellInput(['text', quoted])
        } else {
          const quoted = "'" + input.text.replaceAll("'", "'\\''") + "'"
          try {
            const { stdout } = await command(
              ['shell', 'cmd', 'clipboard', 'set-text', quoted],
              signal,
            )
            if (/unknown command|can't find service/i.test(stdout)) {
              throw new Error('unsupported')
            }
            await shellInput(['keyevent', '279'])
          } catch {
            throw new HttpError(
              400,
              'This Android device requires Android 12+ clipboard support for non-ASCII text.',
            )
          }
        }
      }
    },
    async release() {
      down = undefined
    },
    async close() {
      stop()
      down = undefined
    },
  }
}
