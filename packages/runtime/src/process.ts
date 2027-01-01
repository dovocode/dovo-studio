import {
  execFile,
  type ExecFileOptions,
  type ExecFileOptionsWithBufferEncoding,
  type ExecFileOptionsWithStringEncoding,
} from 'node:child_process'
import { Data, Effect } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'

export class ProcessError extends Data.TaggedError('ProcessError')<{
  readonly message: string
  readonly cause: Error
  readonly code?: string | number
  readonly signal?: NodeJS.Signals | null
  readonly stdout: string | Buffer
  readonly stderr: string | Buffer
}> {}
type Output<A> = { stdout: A; stderr: A }

export function execEffect(
  command: string,
  args: readonly string[],
  options: ExecFileOptionsWithBufferEncoding,
): Effect.Effect<Output<Buffer>, ProcessError>
export function execEffect(
  command: string,
  args?: readonly string[],
  options?: ExecFileOptionsWithStringEncoding,
): Effect.Effect<Output<string>, ProcessError>
export function execEffect(
  command: string,
  args: readonly string[] = [],
  options: ExecFileOptions = {},
): Effect.Effect<Output<string | Buffer>, ProcessError> {
  return Effect.callback((resume) => {
    // Runtime commands are background work. Without this, Windows can show a
    // console/terminal window for every Git command or executable probe.
    const child = execFile(
      command,
      [...args],
      { windowsHide: true, ...options },
      (cause, stdout, stderr) => {
        resume(
          cause
            ? Effect.fail(
                new ProcessError({
                  message: cause.message,
                  cause,
                  code: cause.code,
                  signal: cause.signal,
                  stdout,
                  stderr,
                }),
              )
            : Effect.succeed({ stdout, stderr }),
        )
      },
    )
    // Interruption must wait for the native process to exit before releasing its
    // parent scope; a canceled command may not keep writing into a closed runtime.
    return Effect.callback<void>((done) => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null)
        return done(Effect.void)
      child.once('close', () => done(Effect.void))
      child.kill('SIGKILL')
    })
  })
}

export function exec(
  command: string,
  args: readonly string[],
  options: ExecFileOptionsWithBufferEncoding,
): Promise<Output<Buffer>>
export function exec(
  command: string,
  args?: readonly string[],
  options?: ExecFileOptionsWithStringEncoding,
): Promise<Output<string>>
export function exec(
  command: string,
  args: readonly string[] = [],
  options: ExecFileOptions = {},
): Promise<Output<string | Buffer>> {
  if (options.encoding === 'buffer' || options.encoding === null)
    return runClientEffect(execEffect(command, args, { ...options, encoding: options.encoding }))
  const encoding = options.encoding ?? 'utf8'
  if (!Buffer.isEncoding(encoding))
    return Promise.reject(new TypeError(`Unknown encoding: ${encoding}`))
  return runClientEffect(execEffect(command, args, { ...options, encoding }))
}

export const RUNTIME_SECRET_ENV_KEYS = [
  'DOVO_OWNER_TOKEN',
  'DOVO_CUA_HOST_TOKEN',
  'DOVO_CUA_HOST_URL',
  'DOVO_CUA_HOST_FILE',
  'DOVO_NOTIFICATION_RELAY_TOKEN',
  'DOVO_DEVICE_TOKEN',
] as const

export function stripRuntimeSecretEnv<T extends Record<string, string | undefined>>(env: T): T {
  for (const key of RUNTIME_SECRET_ENV_KEYS) delete env[key]
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

export function processEnvironment(overrides: Record<string, string> = {}) {
  const env = stripRuntimeSecretEnv({ ...process.env, ...overrides })
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'META_API_KEY') delete env[key]
  for (const key of [
    'GH_REPO',
    'GH_HOST',
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_COMMON_DIR',
    'GIT_INDEX_FILE',
    'GIT_PREFIX',
  ])
    delete env[key]
  return env
}
const executableAvailableEffect = (command: string, env?: Record<string, string>) =>
  execEffect(command, ['--version'], {
    timeout: 5000,
    env: processEnvironment(env),
    maxBuffer: 1024 * 1024,
  }).pipe(
    Effect.as(true),
    Effect.catch((error) => Effect.succeed(error.code === 'ENOENT' ? false : undefined)),
  )
export const executableAvailable = (command: string, env?: Record<string, string>) =>
  runClientEffect(executableAvailableEffect(command, env))
