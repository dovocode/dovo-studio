import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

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
          entry.metadata?.status === 'COMPLETED',
      )
    )
      return false
    const log = await readFile(join(report.parentPath, '..', 'maestro.log'), 'utf8')
    return /maestro\.android\.DeviceServerDiedException: .*UNAVAILABLE:/.test(log)
  } catch {
    return false
  }
}

export async function runAndroidSmoke(diagnostics, run, waitForDevice) {
  const attempt = () => mkdtemp(join(diagnostics, 'android-maestro-'))
  const first = await attempt()
  const result = await run(first)
  if (result === 0 || !(await pairingSetupInterrupted(first))) return result
  console.log('Android driver disconnected before pairing. Waiting for the emulator to reconnect.')
  try {
    await waitForDevice()
  } catch (error) {
    console.error('ADB did not reconnect before the retry deadline:', error.message)
    return result
  }
  return run(await attempt())
}
