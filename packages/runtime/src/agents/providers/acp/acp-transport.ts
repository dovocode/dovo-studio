import { ProviderConnectionLost } from '../../execution/turn-end.js'
import { spawnHarness } from '../../../sandbox/launcher.js'
import { basename } from 'node:path'
import { ndJsonStream, type Stream } from '@agentclientprotocol/sdk/unstable'
import { processEnvironment, stripRuntimeSecretEnv } from '../../../process.js'
import { stopAcpChild } from './acp-process.js'
import type { AcpLaunch } from '../../execution/types.js'

// Keep the SDK's default explicit. Large image prompts remain supported.
export const ACP_MAX_MESSAGE_BYTES = 32 * 1024 * 1024

type Lifecycle = { signal: AbortSignal; closed: Promise<void>; close: () => void }

/** Both protocols share framing and owned-process cleanup, never their wire handlers. */
export function openAcpTransport<T extends Lifecycle>(
  launch: AcpLaunch,
  connect: (stream: Stream) => T,
  cwd?: string,
  signal?: AbortSignal,
  onStderr?: (text: string) => void,
) {
  signal?.throwIfAborted()
  const env = stripRuntimeSecretEnv({ ...processEnvironment(), ...launch.env })
  const child = spawnHarness(launch.sandbox, launch.command, launch.args, {
    windowsHide: true,
    cwd,
    env,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  if (onStderr) {
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', onStderr)
  } else child.stderr.resume()
  let inputClosed = false
  const rawStream = ndJsonStream(
    new WritableStream<Uint8Array>({
      write: (chunk) =>
        new Promise<void>((resolve, reject) => {
          child.stdin.write(chunk, (error) => (error ? reject(error) : resolve()))
        }),
    }),
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        child.stdout.on('data', (chunk: Buffer) => {
          // Buffer is already a Uint8Array; copying each stdout chunk doubles transient
          // allocation for large ACP messages before the SDK's framing buffer sees it.
          if (!inputClosed) controller.enqueue(chunk)
        })
        child.stdout.on('end', () => {
          if (!inputClosed) controller.close()
          inputClosed = true
        })
        child.stdout.on('error', (error) => {
          if (!inputClosed) controller.error(error)
          inputClosed = true
        })
      },
      cancel: () => {
        inputClosed = true
        child.stdout.destroy()
      },
    }),
    { maxMessageBytes: ACP_MAX_MESSAGE_BYTES },
  )
  // MCP-forwarded form elicitations may omit `mode` (defaulting to "form"). Normalize before the
  // ACP SDK's strict `zCreateElicitationRequest` discriminator rejects them with -32602.
  const stream: Stream = {
    ...rawStream,
    readable: rawStream.readable.pipeThrough(
      new TransformStream({
        transform(message, controller) {
          if (
            message &&
            typeof message === 'object' &&
            'method' in message &&
            message.method === 'elicitation/create' &&
            'params' in message &&
            message.params &&
            typeof message.params === 'object' &&
            !Array.isArray(message.params) &&
            !('mode' in message.params) &&
            'requestedSchema' in message.params
          ) {
            controller.enqueue({
              ...message,
              params: { ...message.params, mode: 'form' },
            })
            return
          }
          controller.enqueue(message)
        },
      }),
    ),
  }
  const active = connect(stream)
  let rejectExit: (error: Error) => void = () => {}
  const exited = new Promise<never>((_, reject) => {
    rejectExit = reject
  })
  void exited.catch(() => {})
  void active.closed.then(() => {
    rejectExit(
      new ProviderConnectionLost(
        active.signal.reason instanceof Error
          ? active.signal.reason.message
          : 'ACP connection closed',
        { cause: active.signal.reason },
      ),
    )
    void close()
  })
  child.on('error', rejectExit)
  // An agent that exits closes stdin; an unobserved pipe 'error' would crash the runtime.
  child.stdin.on('error', (error) =>
    rejectExit(new ProviderConnectionLost(error.message, { cause: error })),
  )
  child.on('exit', (code) =>
    rejectExit(new ProviderConnectionLost(`ACP ${basename(launch.command)} exited (${code})`)),
  )
  const close = () => {
    signal?.removeEventListener('abort', abort)
    active.close()
    return stopAcpChild(child)
  }
  const abort = () => {
    void close()
  }
  signal?.addEventListener('abort', abort, { once: true })
  return {
    child,
    active,
    exited,
    close,
    authentication: launch.authentication,
    apiKey: !!env.XAI_API_KEY,
  }
}
