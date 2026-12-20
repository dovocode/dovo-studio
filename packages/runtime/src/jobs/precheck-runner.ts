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
  /** True when the precheck command itself is broken (missing binary, permission error, syntax error, signal crash, or timeout) rather than cleanly reporting "unchanged". */
  broken: boolean
  /** Human-readable explanation when `broken` is true. */
  errorReason?: string
}

/** Run an owner-configured local shell precheck command before invoking a model turn.
 * Exit 0 -> invoke model (passing bounded stdout as untrusted data);
 * Clean non-zero (1..125 without shell syntax failure) -> skip run as `unchanged` with zero model tokens spent (invertible via `invertExitCode`);
 * Broken command (126, 127, >=128 signal, spawn ENOENT/EACCES, shell syntax error, or timeout) -> fail loudly instead of silently reporting unchanged. */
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
      broken: false,
    }
  } catch (err) {
    const e = err as {
      code?: number | string
      signal?: string | null
      killed?: boolean
      stdout?: string
      stderr?: string
      message?: string
    }
    const timedOut = Boolean(e.killed) || e.code === 'ETIMEDOUT'
    const stderr = (e.stderr ?? '').slice(0, MAX_OUTPUT_CHARS)
    const stdout = (e.stdout ?? '').slice(0, MAX_OUTPUT_CHARS)
    if (timedOut) {
      return {
        shouldRunModel: false,
        exitCode: typeof e.code === 'number' ? e.code : 124,
        stdout,
        stderr: stderr || 'Precheck timed out.',
        timedOut: true,
        broken: true,
        errorReason: 'Automation shell precheck timed out.',
      }
    }
    if (typeof e.code === 'string') {
      return {
        shouldRunModel: false,
        exitCode: 1,
        stdout,
        stderr: stderr || e.message || `Spawn error: ${e.code}`,
        timedOut: false,
        broken: true,
        errorReason: `Automation shell precheck could not start (${e.code}).`,
      }
    }
    const exitCode = typeof e.code === 'number' ? e.code : 1
    const isSignalCrash = Boolean(e.signal) || exitCode >= 128
    const isNotExecutable = exitCode === 126
    const isCommandNotFound = exitCode === 127
    const isShellSyntaxError =
      exitCode === 2 && /syntax error|unexpected token|unterminated|bad substitution/i.test(stderr)
    if (isCommandNotFound || isNotExecutable || isSignalCrash || isShellSyntaxError) {
      const errorReason = isCommandNotFound
        ? 'Automation shell precheck command was not found (exit 127).'
        : isNotExecutable
          ? 'Automation shell precheck command is not executable (exit 126).'
          : isShellSyntaxError
            ? 'Automation shell precheck has a shell syntax error (exit 2).'
            : `Automation shell precheck crashed with ${e.signal ? `signal ${e.signal}` : `exit ${exitCode}`}.`
      return {
        shouldRunModel: false,
        exitCode,
        stdout,
        stderr,
        timedOut: false,
        broken: true,
        errorReason,
      }
    }
    const passed = input.invertExitCode ? true : false
    return {
      shouldRunModel: passed,
      exitCode,
      stdout,
      stderr,
      timedOut: false,
      broken: false,
    }
  }
}
