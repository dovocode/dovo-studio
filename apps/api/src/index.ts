import { readRuntimeEnvironment } from './runtime-environment.js'
import { Cause, Data, Effect, Exit } from 'effect'
import { readFileSync } from 'node:fs'
import { prepareDatabaseDirectory } from '@dovo/runtime/server-maintenance'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { discoverNetworks, resolveBindHost } from './network.js'
import { publishConnection } from './connection.js'
import { writeListenAddress } from './listen-address.js'
import {
  RuntimeHost,
  RuntimeStartupError,
  runtimeLayer,
  initializeAgentDefaults,
  recordLastCrash,
  startupProfile,
} from '@dovo/runtime'
import { shutdownSignal } from './shutdown-signal.js'
import { acquireProcessLock } from './process-lock.js'
import { runtimeOwnerToken } from './owner-token.js'
import { assertLaunchAllowed, waitForActivation } from './server-update-recovery.js'
import { deferredLoginPath } from './login-path.js'

if (!process.env.DOVO_RELEASE_VERSION) {
  try {
    process.env.DOVO_RELEASE_VERSION = readFileSync(
      new URL('../../../VERSION', import.meta.url),
      'utf8',
    ).trim()
  } catch {
    try {
      const manifest: unknown = JSON.parse(
        readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
      )
      if (
        manifest &&
        typeof manifest === 'object' &&
        'version' in manifest &&
        typeof manifest.version === 'string'
      )
        process.env.DOVO_RELEASE_VERSION = manifest.version
    } catch {
      // A custom launcher may not bundle release metadata.
    }
  }
}

class RuntimeProcessError extends Data.TaggedError('RuntimeProcessError')<{
  readonly operation: string
  readonly cause: unknown
}> {
  // Without this, startup failures log only "An error has occurred".
  override get message() {
    return `Could not ${this.operation}: ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`
  }
}
const attempt = <A>(operation: string, run: () => A) =>
  Effect.try({
    try: run,
    catch: (cause) => new RuntimeProcessError({ operation, cause }),
  })

// One stray rejected promise (for example, a pipe to an agent that just exited) must not end
// every task and phone connection on this computer. Synchronous uncaught exceptions still exit.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection in the Dovo runtime', reason)
})
// A synchronous throw ends the process. Record why next to the database so the next start can
// show it in Devices & runtime, then exit non-zero so supervisors restart the runtime.
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception in the Dovo runtime', error)
  try {
    const databasePath = process.env.DOVO_DATABASE_PATH
    if (databasePath) recordLastCrash(databasePath, error)
  } catch {
    // The crash record is best effort; exiting is not.
  }
  process.exit(1)
})

// Agents are spawned by name (codex, claude, gh); resolve them like the user's terminal does.
const profile = startupProfile('server')
profile?.('modules loaded')
const shutdown = shutdownSignal(process)
const loginPath = process.env.DOVO_LOGIN_PATH === 'off' ? undefined : deferredLoginPath()
const refreshProviderPath = loginPath?.refresh
const waitForProviderPath = loginPath?.whenReady
profile?.('login path queued')

const program = Effect.scoped(
  Effect.gen(function* () {
    if (process.env.DOVO_RUNTIME_ENV_FILE) {
      const path = process.env.DOVO_RUNTIME_ENV_FILE
      yield* attempt('load runtime environment', () =>
        Object.assign(process.env, readRuntimeEnvironment(path)),
      )
    }
    const databasePath =
      process.env.DOVO_DATABASE_PATH ?? join(homedir(), '.dovo', 'runtime.sqlite')
    process.env.DOVO_DATABASE_PATH = databasePath
    const directory = dirname(databasePath)
    yield* attempt('create data directory', () => prepareDatabaseDirectory(directory))
    yield* Effect.acquireRelease(
      attempt('acquire process lock', () => {
        const release = acquireProcessLock(join(directory, 'runtime-process.lock'))
        process.once('exit', release)
        return release
      }),
      (release) =>
        Effect.sync(() => {
          process.removeListener('exit', release)
          release()
        }),
    )
    // Launches outside server commands must respect an interrupted update too.
    const activationId = yield* attempt('start during an interrupted server update', () =>
      assertLaunchAllowed(directory, process.argv[1]),
    )
    const ownerToken = yield* attempt('load owner credential', () =>
      runtimeOwnerToken(directory, process.env.DOVO_OWNER_TOKEN),
    )
    // Remove owner credential from process.env immediately after startup read so child processes cannot inherit it.
    delete process.env.DOVO_OWNER_TOKEN
    const requestedHost = process.env.DOVO_HOST ?? '127.0.0.1'
    if (['local', 'tailscale', 'netbird'].includes(requestedHost) && waitForProviderPath) {
      yield* Effect.tryPromise({
        try: () => waitForProviderPath(),
        catch: (cause) => new RuntimeProcessError({ operation: 'load login PATH', cause }),
      })
    }
    const networks = ['local', 'tailscale', 'netbird'].includes(requestedHost)
      ? yield* Effect.tryPromise({
          try: discoverNetworks,
          catch: (cause) => new RuntimeProcessError({ operation: 'discover networks', cause }),
        })
      : []
    const bindHost = yield* attempt('resolve bind address', () =>
      resolveBindHost(requestedHost, networks),
    )
    profile?.('environment and network ready')
    const desktopDualListener = process.env.DOVO_DESKTOP_DUAL_LISTENER === '1'
    const externalPort = Number(process.env.PORT ?? 8787)
    const clientHost =
      desktopDualListener || ['0.0.0.0', '::'].includes(bindHost) ? '127.0.0.1' : bindHost
    const connectionAddress = (port: number) =>
      `http://${clientHost.includes(':') ? `[${clientHost}]` : clientHost}:${port}`
    const publish = (port: number) =>
      Effect.acquireRelease(
        Effect.tryPromise({
          try: () =>
            publishConnection(directory, {
              address: connectionAddress(port),
              token: ownerToken,
              pid: process.pid,
              bindHost: desktopDualListener ? '127.0.0.1' : bindHost,
            }),
          catch: (cause) => new RuntimeStartupError({ operation: 'publish connection', cause }),
        }),
        (remove) => Effect.sync(remove),
      )
    const initialize = (services: Parameters<typeof initializeAgentDefaults>[0]) =>
      Effect.tryPromise({
        try: () => initializeAgentDefaults(services),
        catch: (cause) =>
          new RuntimeStartupError({ operation: 'initialize agent defaults', cause }),
      })
    yield* Effect.gen(function* () {
      const runtime = yield* RuntimeHost
      const address = connectionAddress(runtime.port)
      if (!activationId) yield* publish(runtime.port)
      yield* Effect.sync(() => {
        if (desktopDualListener)
          writeListenAddress(join(directory, 'runtime-listen.json'), {
            address: `http://127.0.0.1:${externalPort}`,
            bindHost,
          })
        console.log(`Dovo runtime listening on ${clientHost}:${runtime.port}`)
        profile?.('connection published')
        process.send?.({ type: 'ready', port: runtime.port, address })
      })
      if (!activationId) {
        void (async () => {
          try {
            await waitForProviderPath?.()
            await initializeAgentDefaults(runtime.services)
            profile?.('agent defaults ready')
          } catch (error) {
            console.error('Could not initialize agent defaults:', error)
          }
        })()
      }
      yield* Effect.never
    }).pipe(
      Effect.provide(
        runtimeLayer({
          databasePath,
          development: process.env.DOVO_DEVELOPMENT === '1',
          ownerToken,
          refreshProviderPath,
          waitForProviderPath,
          host: desktopDualListener ? '127.0.0.1' : bindHost,
          port: desktopDualListener ? 0 : externalPort,
          waitForActivation: activationId
            ? (port, services) =>
                Effect.gen(function* () {
                  yield* initialize(services)
                  yield* publish(port)
                  yield* Effect.tryPromise({
                    try: (signal) => waitForActivation(directory, activationId, signal),
                    catch: (cause) =>
                      new RuntimeStartupError({ operation: 'wait for release activation', cause }),
                  })
                })
            : undefined,
          ...(desktopDualListener
            ? {
                external: {
                  host: bindHost,
                  port: externalPort,
                  enabled: !['127.0.0.1', 'localhost', '::1'].includes(bindHost),
                },
              }
            : {}),
        }),
      ),
    )
  }),
).pipe(
  Effect.ensuring(
    Effect.sync(() => {
      shutdown.dispose()
      if (process.connected) process.disconnect?.()
    }),
  ),
)

const result = await Effect.runPromiseExit(program, { signal: shutdown.signal })
if (Exit.isFailure(result) && !Cause.hasInterruptsOnly(result.cause)) {
  const message = Cause.pretty(result.cause)
  if (message.includes('EADDRINUSE')) {
    const port = message.match(/(?:port |:)(\d{1,5})(?:\s|$)/i)?.[1] ?? process.env.PORT ?? 8787
    console.error('Port ' + port + ' is in use. Stop the other listener or choose another --port.')
  } else console.error('Runtime failed', message)
  process.exitCode = 1
}
