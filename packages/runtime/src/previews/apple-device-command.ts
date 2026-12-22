import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, open, readFile, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { quote } from 'shell-quote'
import { HttpError } from '../errors.js'

const exec = promisify(execFile)
type Options = { windowsHide?: boolean; signal?: AbortSignal; timeout: number; maxBuffer: number }

const guiSessionErrorPattern =
  /CoreDeviceError[^\n]*4016|requested usage assertion requirements|errSecInternalComponent|errSecInteractionNotAllowed|User interaction is not allowed|-25308/i

async function readTail(path: string, maxBytes = 32 * 1024) {
  try {
    const info = await stat(path)
    if (info.size === 0) return ''
    const length = Math.min(info.size, maxBytes)
    const offset = info.size - length
    const handle = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      return buffer.subarray(0, bytesRead).toString('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return ''
  }
}

/** Signing and CoreDevice need the Mac user's login environment. Some SSH/daemon sessions
 * additionally lack the GUI audit session required by Apple's developer services. */
export async function appleDeviceCommand(file: string, args: string[], options: Options) {
  if (process.platform !== 'darwin') return exec(file, args, options)
  try {
    return await exec('/bin/zsh', ['-l', '-c', 'exec "$@"', 'dovo-device', file, ...args], options)
  } catch (error) {
    if (options.signal?.aborted) throw error
    const message = error instanceof Error ? error.message : String(error)
    if (!guiSessionErrorPattern.test(message)) throw error
    return guiDeviceCommand(file, args, options)
  }
}

function directBuildCommand(
  file: string,
  args: string[],
  env: Record<string, string>,
  options: Options,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(options.signal.reason ?? new Error('The operation was aborted'))
      return
    }
    const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env }
    delete childEnv.ELECTRON_RUN_AS_NODE
    const child = spawn('/bin/zsh', ['-l', '-c', 'exec "$@"', 'dovo-device', file, ...args], {
      detached: true,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let settled = false
    let size = 0
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    const killGroup = () => {
      if (child.pid && child.pid > 1) {
        try {
          process.kill(-child.pid, 'SIGTERM')
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
        }
      }
    }
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = () => {
      killGroup()
      finish(() => reject(options.signal?.reason ?? new Error('The operation was aborted')))
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      killGroup()
      finish(() => reject(new HttpError(504, 'The iPhone build timed out on the Mac.')))
    }, options.timeout)
    timer.unref()
    const capture = (target: Buffer[]) => (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > options.maxBuffer) {
        killGroup()
        finish(() => reject(new Error('Apple device command output exceeded its limit')))
        return
      }
      target.push(chunk)
    }
    child.stdout?.on('data', capture(stdoutChunks))
    child.stderr?.on('data', capture(stderrChunks))
    child.once('error', (error) => finish(() => reject(error)))
    child.once('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8')
      const stderr = Buffer.concat(stderrChunks).toString('utf8')
      if (code === 0) {
        finish(() => resolve({ stdout, stderr }))
        return
      }
      const detail = (stderr || stdout).trim().slice(-1500)
      finish(() =>
        reject(
          new HttpError(
            409,
            `Apple build command failed (exit ${code ?? 'unknown'})${detail ? `: ${detail}` : ''}`,
          ),
        ),
      )
    })
  })
}

export async function appleGuiBuild(
  file: string,
  args: string[],
  { env, logFile, ...options }: Options & { env: Record<string, string>; logFile?: string },
) {
  if (process.platform === 'darwin') {
    try {
      return await directBuildCommand(file, args, env, options)
    } catch (error) {
      if (options.signal?.aborted) throw error
      const message = error instanceof Error ? error.message : String(error)
      const logTail = logFile ? await readTail(logFile) : ''
      if (!guiSessionErrorPattern.test(`${message}\n${logTail}`)) throw error
    }
  }
  return guiDeviceCommand(
    '/usr/bin/env',
    [...Object.entries(env).map(([name, value]) => `${name}=${value}`), file, ...args],
    options,
    true,
  )
}

async function guiDeviceCommand(
  file: string,
  args: string[],
  options: Options,
  processGroup = false,
) {
  const consoleUser = await exec('/usr/bin/stat', ['-f', '%u', '/dev/console'], options)
  if (consoleUser.stdout.trim() !== String(process.getuid?.()))
    throw new HttpError(
      409,
      'Sign in to the Mac desktop as the user running Device Hub, then retry the device action.',
    )
  const directory = await mkdtemp(join(tmpdir(), 'dovo-apple-device-'))
  const output = join(directory, 'stdout'),
    errors = join(directory, 'stderr'),
    exit = join(directory, 'exit'),
    pid = join(directory, 'pid')
  let completed = false
  try {
    const script = join(directory, 'command.zsh')
    // Build children include pnpm, Metro and Xcode. Give the whole build its own
    // process group so cancellation also reaches those children, and strip
    // ELECTRON_RUN_AS_NODE so it does not leak into nested build scripts.
    const buildRunner = `
const { spawn } = require('node:child_process')
const { existsSync, writeFileSync } = require('node:fs')
const [directory, pidFile, file, ...args] = process.argv.slice(1)
if (!existsSync(directory)) process.exit(1)
const childEnv = { ...process.env }
delete childEnv.ELECTRON_RUN_AS_NODE
const child = spawn(file, args, { detached: true, stdio: 'inherit', env: childEnv })
child.on('error', error => { console.error(error.message); process.exitCode = 1 })
child.on('exit', code => { process.exitCode = code ?? 1 })
if (child.pid) {
  try { writeFileSync(pidFile, String(child.pid)) }
  catch { process.kill(-child.pid, 'SIGTERM') }
}
`
    const command = processGroup
      ? quote([
          '/usr/bin/env',
          'ELECTRON_RUN_AS_NODE=1',
          process.execPath,
          '-e',
          buildRunner,
          directory,
          pid,
          file,
          ...args,
        ])
      : quote([file, ...args])
    await writeFile(
      script,
      `#!/bin/zsh -l\numask 077\n${command} > ${quote([output])} 2> ${quote([errors])} &\ndevice_child=$!\n${processGroup ? '' : `print -r -- "$device_child" > ${quote([pid])}\n`}if wait "$device_child"; then device_status=0; else device_status=$?; fi\nprint -r -- "$device_status" > ${quote([exit + '.tmp'])}\n/bin/mv ${quote([exit + '.tmp', exit])}\n`,
      { mode: 0o700 },
    )
    options.signal?.throwIfAborted()
    try {
      await exec(
        '/usr/bin/osascript',
        [
          '-e',
          'on run argv\n tell application "Terminal" to do script (item 1 of argv)\nend run',
          '--',
          quote(['/bin/zsh', '-l', script]),
        ],
        options,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/not authorized to send apple events|-1743/i.test(message))
        throw new HttpError(
          409,
          'macOS blocked Automation access to Terminal. Allow Dovo Studio in System Settings → Privacy & Security → Automation, or unlock the Mac login keychain, then retry.',
        )
      throw error
    }
    const deadline = Date.now() + options.timeout
    while (Date.now() < deadline) {
      options.signal?.throwIfAborted()
      let code: string
      try {
        code = await readFile(exit, 'utf8')
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
        await delay(100, undefined, { signal: options.signal })
        continue
      }
      completed = true
      const [out, err] = await Promise.all([stat(output), stat(errors)])
      if (out.size + err.size > options.maxBuffer)
        throw new Error('Apple device command output exceeded its limit')
      const stdout = await readFile(output, 'utf8'),
        stderr = await readFile(errors, 'utf8')
      if (code.trim() !== '0')
        throw new HttpError(
          409,
          `Apple device command failed in the logged-in session: ${stderr || stdout}`,
        )
      return { stdout, stderr }
    }
    throw new HttpError(
      504,
      processGroup
        ? 'The iPhone build timed out in the Mac desktop session.'
        : 'Apple device command timed out in the logged-in session. Check that the iPhone is unlocked, connected and trusts this Mac.',
    )
  } finally {
    await cleanupCommand(directory, pid, completed, processGroup)
  }
}

async function cleanupCommand(
  directory: string,
  pid: string,
  completed: boolean,
  processGroup: boolean,
) {
  try {
    if (!completed) {
      const child = Number((await readFile(pid, 'utf8')).trim())
      if (Number.isSafeInteger(child) && child > 1)
        process.kill(processGroup ? -child : child, 'SIGTERM')
    }
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      ['ENOENT', 'ESRCH'].includes(String(error.code))
    ))
      throw error
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
