import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const MAX_OUTPUT_CHARS = 24_000

export interface PrecheckOutcome {
  shouldRunModel: boolean
  exitCode: number
  stdout: string
  stderr: string
  timedOut: boolean
}

/** Run an owner-configured local shell precheck command before invoking a model turn.
 * Exit 0 -> invoke model (passing bounded stdout as untrusted data);
 * Non-zero -> skip run as `unchanged` with zero model tokens spent (invertible via `invertExitCode`). */
export async function runAutomationPrecheck(input: {
  command: string
  cwd: string
  timeoutSeconds?: number
  invertExitCode?: boolean
}): Promise<PrecheckOutcome> {
  const timeoutMs = Math.min(60, Math.max(1, input.timeoutSeconds ?? 15)) * 1000
  const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
  const args = process.platform === 'win32' ? ['/c', input.command] : ['-c', input.command]

  try {
    const { stdout, stderr } = await execFileAsync(shell, args, {
      cwd: input.cwd,
      timeout: timeoutMs,
      maxBuffer: 512 * 1024,
      env: { ...process.env, CI: 'true', DOVO_PRECHECK: '1' },
    })
    const passed = input.invertExitCode ? false : true
    return {
      shouldRunModel: passed,
      exitCode: 0,
      stdout: stdout.slice(0, MAX_OUTPUT_CHARS),
      stderr: stderr.slice(0, MAX_OUTPUT_CHARS),
      timedOut: false,
    }
  } catch (err) {
    const e = err as { code?: number | string; killed?: boolean; stdout?: string; stderr?: string }
    const timedOut = Boolean(e.killed) || e.code === 'ETIMEDOUT'
    const exitCode = typeof e.code === 'number' ? e.code : 1
    if (timedOut) {
      return {
        shouldRunModel: false,
        exitCode,
        stdout: (e.stdout ?? '').slice(0, MAX_OUTPUT_CHARS),
        stderr: (e.stderr ?? 'Precheck timed out.').slice(0, MAX_OUTPUT_CHARS),
        timedOut: true,
      }
    }
    const passed = input.invertExitCode ? true : false
    return {
      shouldRunModel: passed,
      exitCode,
      stdout: (e.stdout ?? '').slice(0, MAX_OUTPUT_CHARS),
      stderr: (e.stderr ?? '').slice(0, MAX_OUTPUT_CHARS),
      timedOut: false,
    }
  }
}
