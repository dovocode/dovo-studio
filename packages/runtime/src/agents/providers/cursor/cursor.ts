import { failedProbe } from '../shared/probe.js'
import { ProviderConnectionLost } from '../../execution/turn-end.js'
import { checkedPolicyRun } from '../shared/permission-policy.js'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { createMessageConnection, IPCMessageReader, IPCMessageWriter } from 'vscode-jsonrpc/node'
import { decode, modelCatalogSchema, supportsAccess, isImageAttachment } from '@dovo/protocol'
import type { AgentDiscovery } from '@dovo/protocol'
import {
  cursorEventSchema,
  cursorInputSchema,
  type CursorToolApprovalDecision,
  type CursorToolApprovalRequest,
} from './cursor-runtime.js'
import { z } from 'zod'
import type { AgentAdapter } from '../../execution/types.js'
import { processEnvironment } from '../../../process.js'
import { stopOwnedChild } from '../../execution/stop-owned-child.js'
import { nativeWait } from '../shared/native.js'
import {
  mcpHeaders,
  mcpServerEnvironment,
  usesInProcessHttpMcp,
} from '../../configuration/mcp-settings.js'

export function openCursorWorker(agent: AgentDiscovery, cwd: string, entry?: URL) {
  const compiled = new URL('./cursor-worker.js', import.meta.url)
  const file =
    entry ?? (existsSync(compiled) ? compiled : new URL('./cursor-worker.ts', import.meta.url))
  const execArgv = file.pathname.endsWith('.ts') ? ['--import', import.meta.resolve('tsx')] : []
  const child = spawn(process.execPath, [...execArgv, fileURLToPath(file)], {
    windowsHide: true,
    cwd,
    detached: process.platform !== 'win32',
    env: processEnvironment(agent.env),
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  // SDK logging is never the wire transport. Drain both streams to avoid backpressure.
  child.stdout?.resume()
  child.stderr?.resume()
  const rpc = createMessageConnection(new IPCMessageReader(child), new IPCMessageWriter(child))
  const lifetime = new AbortController()
  const fail = (error: Error) => {
    lifetime.abort(error)
    rpc.dispose()
  }
  child.on('error', fail)
  child.on('exit', (code) => fail(new ProviderConnectionLost(`Cursor SDK worker exited (${code})`)))
  rpc.onError(([error]) => fail(error))
  rpc.onClose(() => fail(new ProviderConnectionLost('Cursor SDK worker connection closed')))
  rpc.listen()
  return {
    child,
    rpc,
    signal: lifetime.signal,
    fail,
    async close() {
      rpc.dispose()
      await stopOwnedChild(child)
    },
  }
}

const cursorApprovalPayloadSchema = z.object({
  approvalId: z.string().min(1),
  request: z.object({ kind: z.string() }).passthrough(),
})

function describeCursorApproval(request: CursorToolApprovalRequest): {
  title: string
  detail: string
  kind?: 'command'
} | null {
  switch (request.kind) {
    case 'shell':
      return {
        title: 'Run shell command',
        detail: [
          request.command,
          request.workingDirectory ? `Directory: ${request.workingDirectory}` : '',
          request.reason ? `Reason: ${request.reason}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        kind: 'command',
      }
    case 'write':
      return {
        title: request.isNewFile ? `Create ${request.path}` : `Edit ${request.path}`,
        detail: [request.reason, request.diff].filter(Boolean).join('\n\n') || request.path,
      }
    case 'delete':
      return {
        title: `Delete ${request.path}`,
        detail: request.path,
      }
    case 'read':
      return {
        title: `Read ${request.path}`,
        detail: request.reason || request.path,
      }
    case 'mcp':
      return {
        title: `Call MCP tool ${request.serverName}.${request.toolName}`,
        detail: [request.reason, JSON.stringify(request.args, null, 2)]
          .filter(Boolean)
          .join('\n\n'),
      }
    default:
      return null
  }
}

export function createCursorAdapter(openWorker = openCursorWorker): AgentAdapter {
  return {
    async cursorRunCheckpointed(agent, cwd, sessionId, runId, signal) {
      const worker = openWorker(agent, cwd)
      try {
        return (
          (await nativeWait(
            worker.rpc.sendRequest<unknown>('checkpoint', { cwd, sessionId, runId }),
            AbortSignal.any([signal, worker.signal]),
            30000,
          )) === true
        )
      } finally {
        await worker.close()
      }
    },
    async models(agent) {
      const worker = openWorker(agent, homedir())
      try {
        return decode(
          modelCatalogSchema,
          await nativeWait(worker.rpc.sendRequest<unknown>('models'), worker.signal, 30000),
        )
      } finally {
        await worker.close()
      }
    },
    async probe(agent) {
      const worker = openWorker(agent, homedir())
      try {
        await nativeWait(worker.rpc.sendRequest('probe'), worker.signal, 30000)
        return {
          provider: 'cursor',
          available: true,
          detail: 'Cursor SDK authenticated. Agents run locally on this runtime.',
        }
      } catch (error) {
        return {
          provider: 'cursor',
          ...failedProbe(error),
          detail: error instanceof Error ? error.message : String(error),
        }
      } finally {
        await worker.close()
      }
    },
    async run(run) {
      run = checkedPolicyRun(run, 'cursor')
      run.signal.throwIfAborted()
      if (run.compact && !run.sessionId)
        throw new Error('Cursor compaction requires an existing local session')
      if (!supportsAccess('cursor', run.agent.permission))
        throw new Error('Cursor SDK does not support this access mode; choose a supported mode')
      const directory = run.ephemeral ? await mkdtemp(join(tmpdir(), 'dovo-cursor-')) : undefined
      let succeeded = false
      let worker: ReturnType<typeof openCursorWorker> | undefined
      try {
        const input = cursorInputSchema.parse({
          cwd: run.cwd,
          sessionId: run.sessionId,
          compact: run.compact,
          model: run.agent.model,
          reasoning: run.agent.reasoning,
          permission: run.agent.permission,
          tools: run.tools,
          prompt: [run.agent.instructions, run.prompt].filter(Boolean).join('\n\n'),
          images: (run.attachments ?? [])
            .filter(isImageAttachment)
            .map((file) => ({ data: file.data, mimeType: file.mime })),
          storeDirectory: directory,
          mcpServers: Object.fromEntries(
            (run.agent.resources?.mcpServers ?? [])
              .filter(
                (server) =>
                  server.enabled && run.tools !== 'none' && run.agent.permission !== 'read-only',
              )
              .map((server) => [
                server.name,
                server.transport === 'stdio' && !usesInProcessHttpMcp(server)
                  ? {
                      type: 'stdio',
                      command: server.command,
                      args: server.args,
                      env: mcpServerEnvironment(server),
                    }
                  : { type: 'http', url: server.url, headers: mcpHeaders(server) },
              ]),
          ),
        })
        worker = openWorker(run.agent, run.cwd)
        if (worker.child) run.onOwnedProcess?.(worker.child)
        const host = worker
        const signal = AbortSignal.any([run.signal, host.signal])
        const pendingApprovals = new Map<string, AbortController>()
        host.rpc.onNotification('approvalCancel', (raw: unknown) => {
          const parsed = z.object({ approvalId: z.string() }).safeParse(raw)
          if (!parsed.success) return
          pendingApprovals.get(parsed.data.approvalId)?.abort()
        })
        host.rpc.onRequest<CursorToolApprovalDecision, void>('approval', async (raw: unknown) => {
          if (signal.aborted) return { kind: 'rejected', reason: 'Run cancelled' }
          const parsed = cursorApprovalPayloadSchema.safeParse(raw)
          if (!parsed.success)
            return { kind: 'rejected', reason: 'Invalid Cursor tool approval request' }
          const description = describeCursorApproval(
            parsed.data.request as CursorToolApprovalRequest,
          )
          if (!description)
            return { kind: 'rejected', reason: 'Unsupported Cursor tool approval request' }
          const requestController = new AbortController()
          pendingApprovals.set(parsed.data.approvalId, requestController)
          try {
            const decision = await run.approve(
              description.title,
              description.detail,
              description.kind,
              { once: true },
              AbortSignal.any([signal, requestController.signal]),
            )
            return decision === 'deny'
              ? { kind: 'rejected', reason: 'Denied by user' }
              : { kind: 'approved' }
          } finally {
            pendingApprovals.delete(parsed.data.approvalId)
          }
        })
        host.rpc.onNotification('event', (raw: unknown) => {
          if (signal.aborted) return
          try {
            const event = cursorEventSchema.parse(raw)
            if (event.type === 'text') run.onText(event.text)
            else if (event.type === 'boundary') run.onTextBoundary?.()
            else if (event.type === 'session') run.onSession(event.id)
            else if (event.type === 'run') run.onEvent?.('cursor/run', event)
            else if (event.type === 'event') {
              if (event.name === 'cursor/tool_call') run.onActivity('Cursor tool activity', 'tool')
              run.onEvent?.(event.name, event.payload)
            } else {
              run.onPromptAccepted?.()
              if (event.steer)
                run.onSteer?.(async (value) => {
                  if (value.attachments?.length)
                    throw new Error(
                      'Cursor SDK steering supports text only; send attachments as a follow-up',
                    )
                  await nativeWait(host.rpc.sendRequest('steer', value.prompt), signal, 30000)
                })
            }
          } catch (error) {
            host.fail(error instanceof Error ? error : new Error(String(error)))
          }
        })
        await nativeWait(host.rpc.sendRequest('run', input), signal)
        succeeded = true
      } finally {
        run.onSteer?.(undefined)
        try {
          if (worker) {
            try {
              if (!succeeded)
                await nativeWait(worker.rpc.sendRequest('cancel'), worker.signal, 2000)
            } catch (error) {
              if (!worker.signal.aborted)
                run.onActivity(
                  `Cursor cancellation: ${error instanceof Error ? error.message : String(error)}`,
                  'status',
                )
            } finally {
              await worker.close()
            }
          }
        } finally {
          if (directory) await rm(directory, { recursive: true, force: true })
        }
      }
    },
  }
}
