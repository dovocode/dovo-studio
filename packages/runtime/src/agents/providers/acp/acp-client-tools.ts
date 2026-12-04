import type { AcpClient } from './acp-client.js'
import { checkedPolicyRun, toolPolicyDisposition } from '../shared/permission-policy.js'
import type { ChildProcess } from 'node:child_process'
import { spawnHarness } from '../../../sandbox/launcher.js'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, dirname, basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { quote } from 'shell-quote'
import type { ClientCapabilities, TerminalExitStatus } from '@agentclientprotocol/sdk/unstable'
import type { AgentRun } from '../../execution/types.js'
import { processEnvironment } from '../../../process.js'
import { stopAcpChild } from './acp-process.js'

type Terminal = {
  sessionId: string
  child: ChildProcess
  output: string
  truncated: boolean
  byteLimit: number
  exit: Promise<TerminalExitStatus>
  status?: TerminalExitStatus
}

function inside(root: string, path: string) {
  const rel = relative(root, path)
  return (
    rel === '' ||
    (rel !== '..' &&
      !rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
      !isAbsolute(rel))
  )
}

export async function acpClientTools(
  run: AgentRun,
  session: () => string | undefined,
  acceptsSession?: (id: string) => boolean,
) {
  run = checkedPolicyRun(run, run.agent.provider)
  const root = await realpath(run.cwd)
  const linked = await Promise.all(
    (run.linkedDirectories ?? []).map(async (link) => ({
      access: link.access,
      path: await realpath(link.path).catch(() => undefined),
    })),
  )
  const readRoots = [root, ...linked.flatMap((link) => (link.path ? [link.path] : []))]
  const writeRoots = [
    root,
    ...linked.flatMap((link) => (link.access === 'edit' && link.path ? [link.path] : [])),
  ]
  const fullAccess = run.agent.permission === 'full-access'
  const terminals = new Map<string, Terminal>()
  const writes = new Map<Promise<void>, string>()
  const stoppingSessions = new Set<string>()
  let closing = false
  let closePromise: Promise<void> | undefined
  const toolsAllowed = run.tools !== 'none'
  const canWrite = toolsAllowed && run.agent.permission !== 'read-only'
  const canUseTerminal = canWrite

  async function checkedPath(path: string, options: { parent?: boolean; write?: boolean } = {}) {
    if (!isAbsolute(path)) throw new Error('ACP file path must be absolute')
    // Preserve symlink/.. traversal: realpath must see the original absolute path.
    const actual = await realpath(options.parent ? dirname(path) : path)
    const allowedRoots = options.write ? writeRoots : readRoots
    if (!fullAccess && !allowedRoots.some((allowed) => inside(allowed, actual)))
      throw new Error('ACP file path resolves outside the workspace')
    return options.parent ? join(actual, basename(path)) : actual
  }

  function checkSession(id: string) {
    if (closing || stoppingSessions.has(id)) throw new Error('ACP client tools are closed')
    if (!(acceptsSession ? acceptsSession(id) : id === session()))
      throw new Error('ACP session does not match this task')
    if (run.signal.aborted) throw new Error('Task cancelled')
  }

  function getTerminal(id: string, sessionId: string) {
    const terminal = terminals.get(id)
    if (!terminal || terminal.sessionId !== sessionId)
      throw new Error('ACP terminal is unavailable')
    return terminal
  }

  const client: Pick<
    AcpClient,
    | 'readTextFile'
    | 'writeTextFile'
    | 'createTerminal'
    | 'terminalOutput'
    | 'waitForTerminalExit'
    | 'killTerminal'
    | 'releaseTerminal'
  > = {
    readTextFile: toolsAllowed
      ? async (params) => {
          checkSession(params.sessionId)
          const file = await checkedPath(params.path)
          const handle = await open(
            file,
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
          )
          let content: string
          try {
            const info = await handle.stat()
            if (!info.isFile()) throw new Error('ACP file is not a regular file')
            if (info.size > 4 * 1024 * 1024) throw new Error('ACP file exceeds the 4 MB read limit')
            content = await handle.readFile({ encoding: 'utf8' })
          } finally {
            await handle.close()
          }
          if (params.line == null && params.limit == null) return { content }
          const lines = content.split('\n')
          const start = Math.max(0, (params.line ?? 1) - 1)
          return {
            content: lines
              .slice(start, params.limit == null ? undefined : start + params.limit)
              .join('\n'),
          }
        }
      : undefined,
    writeTextFile: canWrite
      ? async (params) => {
          checkSession(params.sessionId)
          const file = await checkedPath(params.path, { parent: true, write: true })
          if (Buffer.byteLength(params.content) > 4 * 1024 * 1024)
            throw new Error('ACP file exceeds the 4 MB write limit')
          if (
            toolPolicyDisposition(run, 'edit') === 'ask' &&
            (await run.approve('ACP write file', file)) === 'deny'
          )
            throw new Error('ACP file write declined')
          checkSession(params.sessionId)
          const safeFile = await checkedPath(params.path, { parent: true, write: true })
          const existing = await lstat(safeFile).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return undefined
            throw error
          })
          if (existing?.isSymbolicLink()) throw new Error('ACP file is a symbolic link')
          checkSession(params.sessionId)
          const writing = (async () => {
            const handle = await open(
              safeFile,
              constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
              0o600,
            )
            try {
              const info = await handle.stat()
              if (!info.isFile() || info.nlink !== 1)
                throw new Error('ACP file is not a regular file')
              checkSession(params.sessionId)
              await handle.truncate(0)
              await handle.writeFile(params.content)
            } finally {
              await handle.close()
            }
          })()
          writes.set(writing, params.sessionId)
          try {
            await writing
          } finally {
            writes.delete(writing)
          }
        }
      : undefined,
    createTerminal: canUseTerminal
      ? async (params) => {
          checkSession(params.sessionId)
          if (terminals.size >= 8) throw new Error('ACP terminal limit reached')
          const byteLimit = Math.min(
            Math.max(params.outputByteLimit ?? 1024 * 1024, 1),
            4 * 1024 * 1024,
          )
          if (params.cwd) await checkedPath(params.cwd, { write: true })
          if (
            toolPolicyDisposition(run, 'execute') === 'ask' &&
            (await run.approve(
              'ACP run command',
              JSON.stringify({
                command: quote([params.command, ...(params.args ?? [])]),
                cwd: params.cwd ?? root,
              }),
              params.env?.length ? undefined : 'command',
            )) === 'deny'
          )
            throw new Error('ACP terminal declined')
          checkSession(params.sessionId)
          const safeCwd = params.cwd ? await checkedPath(params.cwd, { write: true }) : root
          // Paths and approvals yield; admission must share the spawn/map registration turn.
          checkSession(params.sessionId)
          if (terminals.size >= 8) throw new Error('ACP terminal limit reached')
          const env = {
            ...processEnvironment(),
            ...Object.fromEntries((params.env ?? []).map(({ name, value }) => [name, value])),
          }
          delete env.DOVO_OWNER_TOKEN
          delete env.ELECTRON_RUN_AS_NODE
          // A sandboxed thread runs the agent's terminal commands in its container.
          const child = spawnHarness(run.sandbox, params.command, params.args ?? [], {
            windowsHide: true,
            cwd: safeCwd,
            env,
            detached: process.platform !== 'win32',
            stdio: ['ignore', 'pipe', 'pipe'],
          })
          run.onOwnedProcess?.(child)
          const id = randomUUID()
          const terminal: Terminal = {
            sessionId: params.sessionId,
            child,
            output: '',
            truncated: false,
            byteLimit,
            exit: Promise.resolve({}),
          }
          const append = (chunk: Buffer) => {
            terminal.output += chunk.toString('utf8')
            const bytes = Buffer.byteLength(terminal.output)
            if (bytes > terminal.byteLimit) {
              terminal.output = Buffer.from(terminal.output)
                .subarray(bytes - terminal.byteLimit)
                .toString('utf8')
                .replace(/^\uFFFD+/, '')
              terminal.truncated = true
            }
          }
          child.stdout.on('data', append)
          child.stderr.on('data', append)
          terminal.exit = new Promise((resolveExit, reject) => {
            child.once('error', reject)
            // `exit` can fire before the final stdout/stderr chunks are delivered.
            child.once('close', (code, signal) => {
              terminal.status = { exitCode: code, signal: signal ?? undefined }
              resolveExit(terminal.status)
            })
          })
          void terminal.exit.catch(() => {})
          terminals.set(id, terminal)
          return { terminalId: id }
        }
      : undefined,
    terminalOutput: canUseTerminal
      ? (params) => {
          checkSession(params.sessionId)
          const terminal = getTerminal(params.terminalId, params.sessionId)
          return {
            output: terminal.output,
            truncated: terminal.truncated,
            exitStatus: terminal.status,
          }
        }
      : undefined,
    waitForTerminalExit: canUseTerminal
      ? async (params) => {
          checkSession(params.sessionId)
          const terminal = getTerminal(params.terminalId, params.sessionId)
          return terminal.exit
        }
      : undefined,
    killTerminal: canUseTerminal
      ? (params) => {
          checkSession(params.sessionId)
          return stopAcpChild(getTerminal(params.terminalId, params.sessionId).child)
        }
      : undefined,
    releaseTerminal: canUseTerminal
      ? async (params) => {
          checkSession(params.sessionId)
          await stopAcpChild(getTerminal(params.terminalId, params.sessionId).child)
          terminals.delete(params.terminalId)
        }
      : undefined,
  }
  const capabilities: ClientCapabilities = {
    fs: { readTextFile: toolsAllowed, writeTextFile: canWrite },
    terminal: canUseTerminal,
  }
  return {
    client,
    capabilities,
    rebindProcesses: () => {
      for (const terminal of terminals.values()) run.onOwnedProcess?.(terminal.child)
    },
    stopSession: async (id: string) => {
      stoppingSessions.add(id)
      try {
        await Promise.allSettled(
          [...writes].filter(([, owner]) => owner === id).map(([writing]) => writing),
        )
        const selected = [...terminals.entries()].filter(
          ([, terminal]) => terminal.sessionId === id,
        )
        await Promise.all(selected.map(([, terminal]) => stopAcpChild(terminal.child)))
        for (const [terminalId] of selected) terminals.delete(terminalId)
      } finally {
        stoppingSessions.delete(id)
      }
    },
    close: () => {
      if (!closePromise) {
        closing = true
        closePromise = (async () => {
          // Approval/path waits can no longer admit writes or processes. Already-started
          // file writes must finish before the provider releases checkout ownership.
          await Promise.allSettled([...writes.keys()])
          await Promise.all([...terminals.values()].map((terminal) => stopAcpChild(terminal.child)))
          terminals.clear()
        })()
      }
      return closePromise
    },
  }
}
