import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

const DEFAULT_MAX_RETRIES = 2
const DEVICE_SERVER_DIED = /maestro\.android\.DeviceServerDiedException: .*UNAVAILABLE\b/

async function pairingSetupInterrupted(directory) {
  const files = await readdir(directory, { recursive: true, withFileTypes: true })
  const report = files.find((entry) => entry.isFile() && entry.name === 'commands.json')
  if (!report) return false
  try {
    const commands = JSON.parse(await readFile(join(report.parentPath, report.name), 'utf8'))
    const failed = commands.find((entry) => entry.metadata?.status === 'FAILED')
    if (failed)
      return (
        failed.command?.launchAppCommand?.clearState === true &&
        /\bdevice offline\b/i.test(failed.metadata.error?.message ?? '')
      )

    // Maestro can lose its device server before it records a failed command.
    // Even an unfinished Connect tap may already have submitted the pairing.
    if (
      basename(report.parentPath) !== 'android-recovery' ||
      commands.at(-1)?.metadata?.status !== 'RUNNING' ||
      commands.some((entry) => entry.command?.tapOnElement?.selector?.idRegex === 'Connect') ||
      !commands.some(
        (entry) =>
          entry.command?.launchAppCommand?.clearState === true &&
          (entry.metadata?.status === 'COMPLETED' || entry.metadata?.status === 'RUNNING'),
      )
    )
      return false
    const log = await readFile(join(report.parentPath, '..', 'maestro.log'), 'utf8')
    return DEVICE_SERVER_DIED.test(log)
  } catch {
    return false
  }
}

export async function waitForAndroidDevice(
  runAdb,
  {
    appId = 'com.dovo.studio',
    timeoutMs = 30000,
    settleMs = 2000,
    pollMs = 1000,
    now = Date.now,
    delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {},
) {
  const deadline = now() + timeoutMs
  let lastError = new Error('Android emulator did not report ready before the deadline')
  const remaining = () => deadline - now()

  while (remaining() > 0) {
    try {
      await runAdb(['wait-for-device'], Math.max(1, remaining()))
      const boot = String(
        (await runAdb(['shell', 'getprop', 'sys.boot_completed'], Math.max(1, remaining()))) ?? '',
      ).trim()
      if (boot !== '1') {
        lastError = new Error(`Emulator boot not completed (sys.boot_completed=${boot || 'empty'})`)
      } else {
        const firstPath = String(
          (await runAdb(['shell', 'pm', 'path', appId], Math.max(1, remaining()))) ?? '',
        ).trim()
        if (!firstPath.includes('package:')) {
          lastError = new Error(`Package manager did not report ${appId} ready`)
        } else {
          if (settleMs > 0) {
            const wait = Math.min(settleMs, remaining())
            if (wait > 0) await delay(wait)
          }
          if (remaining() <= 0) {
            lastError = new Error('ADB settle verification exceeded the reconnect deadline')
            break
          }
          const secondPath = String(
            (await runAdb(['shell', 'pm', 'path', appId], Math.max(1, remaining()))) ?? '',
          ).trim()
          if (secondPath.includes('package:')) return
          lastError = new Error(`Package manager stopped reporting ${appId} after settle`)
        }
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
    }

    const wait = Math.min(pollMs, remaining())
    if (wait <= 0) break
    await delay(wait)
  }

  throw lastError
}

export async function runAndroidSmoke(
  diagnostics,
  run,
  waitForDevice,
  maxRetries = DEFAULT_MAX_RETRIES,
) {
  const attempt = () => mkdtemp(join(diagnostics, 'android-maestro-'))
  let directory = await attempt()
  let result = await run(directory)
  for (let retry = 1; retry <= maxRetries; retry++) {
    if (result === 0 || !(await pairingSetupInterrupted(directory))) return result
    console.log(
      `Android driver disconnected before pairing (attempt ${retry}/${maxRetries + 1}). Waiting for the emulator to reconnect.`,
    )
    try {
      await waitForDevice()
    } catch (error) {
      console.error('ADB did not reconnect before the retry deadline:', error.message)
      return result
    }
    directory = await attempt()
    result = await run(directory)
  }
  return result
}
