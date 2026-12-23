import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import {
  SCRATCH_PROJECT_ID,
  decode,
  mutableStruct,
  resolveTaskDefaults,
  snapshotSchema,
  taskSchema,
  threadStartResultSchema,
  type Repository,
  type Task,
} from '@dovo/protocol'
import { readConnection, type LocalConnection } from './connection.js'

export const threadCliOptions = {
  all: { type: 'boolean' },
  worktree: { type: 'boolean' },
  main: { type: 'boolean' },
  stat: { type: 'boolean' },
} as const

export type ThreadCliValues = {
  all?: boolean
  project?: string
  worktree?: boolean
  main?: boolean
  stat?: boolean
  json?: boolean
}

export type ThreadCommand = 'threads' | 'ls' | 'inbox' | 'start' | 'diff' | 'attach'

export function threadCliHelp(cliName: string) {
  return `Usage:
  ${cliName} threads [--project <name|id>] [--all] [--json]
  ${cliName} inbox [--json]
  ${cliName} attach <thread-id> [--json]
  ${cliName} thread list|ls [--project <name|id>] [--all] [--json]
  ${cliName} thread inbox [--json]
  ${cliName} thread start <prompt> [--project <name|id>] [--worktree | --main] [--json]
  ${cliName} thread diff <thread-id> [--stat] [--json]
  ${cliName} thread attach <thread-id> [--json]

Manage threads against the local Dovo runtime in --data-dir using its owner credential.
Prefix matching is supported for <thread-id> in diff and attach.
In thread start, --project defaults to the registered project matching the current directory.`
}

const overviewSnapshotSchema = mutableStruct({
  owner: snapshotSchema.fields.owner,
  threadStartSupported: snapshotSchema.fields.threadStartSupported,
  defaults: snapshotSchema.fields.defaults,
  approvals: snapshotSchema.fields.approvals,
  questions: snapshotSchema.fields.questions,
  secureInputs: snapshotSchema.fields.secureInputs,
  terminals: snapshotSchema.fields.terminals,
  workspace: snapshotSchema.fields.workspace,
})

const threadDetailSnapshotSchema = mutableStruct({
  workspace: snapshotSchema.fields.workspace,
})

async function requestJson(
  connection: LocalConnection,
  path: string,
  body?: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const response = await fetchImpl(connection.address + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${connection.token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
  })
  if (!response.ok)
    throw new Error(`Runtime returned HTTP ${response.status}: ${await response.text()}`)
  return response.json()
}

function readRuntimeConnection(directory: string): LocalConnection {
  try {
    return readConnection(join(directory, 'runtime-connection.json'))
  } catch {
    throw new Error(
      `No running Dovo runtime found in ${directory}. Start the server or pass --data-dir <directory>.`,
    )
  }
}

function resolveProject(
  repositories: readonly Repository[],
  selector: string | undefined,
  cwd: string,
): Repository | undefined {
  const active = repositories.filter((repo) => !repo.archived)
  if (selector) {
    const query = selector.trim().toLowerCase()
    const exact = active.find(
      (repo) =>
        repo.id.toLowerCase() === query ||
        repo.name.toLowerCase() === query ||
        resolve(repo.path) === resolve(selector),
    )
    if (exact) return exact
    const matches = active.filter(
      (repo) => repo.name.toLowerCase().includes(query) || repo.id.toLowerCase().startsWith(query),
    )
    if (matches.length === 1) return matches[0]
    if (matches.length > 1)
      throw new Error(
        `Project "${selector}" matched multiple projects: ${matches.map((item) => item.name).join(', ')}.`,
      )
    throw new Error(`Project "${selector}" not found.`)
  }
  const normalizedCwd = resolve(cwd)
  const containing = active
    .filter((repo) => repo.kind !== 'scratch' && repo.path)
    .filter((repo) => {
      const root = resolve(repo.path)
      return normalizedCwd === root || normalizedCwd.startsWith(root + '/')
    })
    .sort((a, b) => b.path.length - a.path.length)
  if (containing[0]) return containing[0]
  return active.find((repo) => repo.id === SCRATCH_PROJECT_ID || repo.kind === 'scratch')
}

function resolveThreadByIdOrPrefix(tasks: readonly Task[], rawId: string): Task {
  const query = rawId.trim()
  if (!query) throw new Error('Specify a thread ID.')
  const exact = tasks.find((task) => task.id === query)
  if (exact) return exact
  const prefix = tasks.filter((task) => task.id.startsWith(query))
  if (prefix.length === 1) return prefix[0]!
  if (prefix.length > 1)
    throw new Error(
      `Thread ID "${query}" is ambiguous (${prefix
        .slice(0, 5)
        .map((task) => task.id)
        .join(', ')}).`,
    )
  throw new Error(`Thread "${query}" not found.`)
}

function shortTitle(prompt: string): string {
  const firstLine = prompt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  if (!firstLine) return 'New thread'
  return firstLine.length > 72 ? `${firstLine.slice(0, 71)}…` : firstLine
}

function summarizeFileChange(file: Task['files'][number]) {
  const beforeLines = file.before ? file.before.split('\n') : []
  const afterLines = file.after ? file.after.split('\n') : []
  const status = !file.before ? 'added' : !file.after ? 'deleted' : 'modified'
  let start = 0
  while (
    start < beforeLines.length &&
    start < afterLines.length &&
    beforeLines[start] === afterLines[start]
  )
    start++
  let endBefore = beforeLines.length - 1
  let endAfter = afterLines.length - 1
  while (
    endBefore >= start &&
    endAfter >= start &&
    beforeLines[endBefore] === afterLines[endAfter]
  ) {
    endBefore--
    endAfter--
  }
  const midBefore = beforeLines.slice(start, endBefore + 1)
  const midAfter = afterLines.slice(start, endAfter + 1)
  let removed = midBefore.length
  let added = midAfter.length
  const diffLines: string[] = []
  if (midBefore.length && midAfter.length && midBefore.length * midAfter.length <= 250_000) {
    const n = midBefore.length
    const m = midAfter.length
    const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) {
      const row = dp[i]!
      const nextRow = dp[i + 1]!
      for (let j = m - 1; j >= 0; j--) {
        row[j] =
          midBefore[i] === midAfter[j] ? nextRow[j + 1]! + 1 : Math.max(nextRow[j]!, row[j + 1]!)
      }
    }
    const common = dp[0]![0]!
    removed = n - common
    added = m - common
    if (removed || added) {
      diffLines.push(`@@ -${start + 1},${n} +${start + 1},${m} @@`)
      let i = 0
      let j = 0
      while (i < n && j < m) {
        if (midBefore[i] === midAfter[j]) {
          diffLines.push(` ${midBefore[i]}`)
          i++
          j++
        } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
          diffLines.push(`-${midBefore[i]}`)
          i++
        } else {
          diffLines.push(`+${midAfter[j]}`)
          j++
        }
      }
      while (i < n) diffLines.push(`-${midBefore[i++]}`)
      while (j < m) diffLines.push(`+${midAfter[j++]}`)
    }
  } else if (removed || added) {
    diffLines.push(`@@ -${start + 1},${removed} +${start + 1},${added} @@`)
    for (let i = start; i <= endBefore; i++) diffLines.push(`-${beforeLines[i]}`)
    for (let i = start; i <= endAfter; i++) diffLines.push(`+${afterLines[i]}`)
  }
  return {
    path: file.path,
    status,
    additions: added,
    deletions: removed,
    diff: diffLines.join('\n'),
  }
}

export async function runThreadCommand(
  directory: string,
  command: ThreadCommand,
  args: readonly string[],
  values: ThreadCliValues,
  cliName: string,
  io: {
    stdout: Pick<NodeJS.WritableStream, 'write'>
    cwd?: string
    fetch?: typeof fetch
    attachTerminal?: (terminalId: string) => Promise<number>
  } = { stdout: process.stdout },
): Promise<number> {
  const fetchImpl = io.fetch ?? fetch
  const cwd = io.cwd ?? process.cwd()
  const print = (line: string) => {
    io.stdout.write(line + '\n')
  }

  if (command === 'threads' || command === 'ls') {
    if (args.length)
      throw new Error(`Usage: ${cliName} threads [--project <name|id>] [--all] [--json]`)
    const connection = readRuntimeConnection(directory)
    const snapshot = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    const reposById = new Map(snapshot.workspace.repositories.map((repo) => [repo.id, repo]))
    const projectFilter = values.project
      ? resolveProject(snapshot.workspace.repositories, values.project, cwd)
      : undefined
    const tasks = snapshot.workspace.tasks
      .filter((task) => !task.replica)
      .filter((task) => values.all || !task.archivedAt)
      .filter((task) => !projectFilter || task.repositoryId === projectFilter.id)
      .sort((a, b) =>
        (b.updatedAt ?? b.createdAt ?? '').localeCompare(a.updatedAt ?? a.createdAt ?? ''),
      )
      .map((task) => ({
        id: task.id,
        status: task.status,
        project: reposById.get(task.repositoryId)?.name ?? task.repositoryId,
        branch: task.checkoutBranch ?? '',
        title: task.title,
        updatedAt: task.updatedAt ?? task.createdAt ?? '',
        archived: !!task.archivedAt,
      }))
    if (values.json) {
      print(JSON.stringify(tasks))
      return 0
    }
    if (!tasks.length) {
      print('No threads found.')
      return 0
    }
    for (const row of tasks) {
      const id = row.id.slice(0, 8)
      const status = row.status.padEnd(9)
      const project = row.project.slice(0, 20).padEnd(20)
      const branch = row.branch ? ` [${row.branch}]` : ''
      print(`${id}  ${status}  ${project}  ${row.title}${branch}`)
    }
    return 0
  }

  if (command === 'inbox') {
    if (args.length) throw new Error(`Usage: ${cliName} inbox [--json]`)
    const connection = readRuntimeConnection(directory)
    const snapshot = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    const tasksById = new Map(snapshot.workspace.tasks.map((task) => [task.id, task]))
    const items = [
      ...snapshot.approvals.map((approval) => ({
        kind: 'approval' as const,
        id: approval.id,
        taskId: approval.taskId,
        thread: tasksById.get(approval.taskId)?.title ?? approval.taskId,
        summary: approval.title || approval.detail,
      })),
      ...snapshot.questions.map((question) => ({
        kind: 'question' as const,
        id: question.id,
        taskId: question.taskId,
        thread: tasksById.get(question.taskId)?.title ?? question.taskId,
        summary: question.prompt.title,
      })),
      ...(snapshot.secureInputs ?? []).map((input) => ({
        kind: 'secure-input' as const,
        id: input.id,
        taskId: input.taskId,
        thread: tasksById.get(input.taskId)?.title ?? input.taskId,
        summary: input.title,
      })),
      ...snapshot.workspace.tasks
        .filter((task) => !task.replica && !task.archivedAt && task.status === 'failed')
        .map((task) => ({
          kind: 'failed' as const,
          id: task.id,
          taskId: task.id,
          thread: task.title,
          summary: task.error ?? 'Run failed',
        })),
    ]
    if (values.json) {
      print(JSON.stringify(items))
      return 0
    }
    if (!items.length) {
      print('Inbox is clear.')
      return 0
    }
    for (const item of items) {
      print(
        `[${item.kind}] ${item.taskId.slice(0, 8)}  ${item.thread} — ${item.summary.replace(/\s+/g, ' ').trim()}`,
      )
    }
    return 0
  }

  if (command === 'start') {
    const prompt = args.join(' ').trim()
    if (!prompt)
      throw new Error(
        `Usage: ${cliName} thread start <prompt> [--project <name|id>] [--worktree | --main] [--json]`,
      )
    if (values.worktree && values.main)
      throw new Error('Choose either --worktree or --main, not both.')
    const connection = readRuntimeConnection(directory)
    const snapshot = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    if (!snapshot.threadStartSupported)
      throw new Error('This runtime does not support atomic CLI thread start. Update Dovo runtime.')
    const project = resolveProject(snapshot.workspace.repositories, values.project, cwd)
    if (!project)
      throw new Error(
        'No project matched this directory and no scratch project is registered. Pass --project <name|id>.',
      )
    const defaults = resolveTaskDefaults(snapshot.defaults, project)
    const execution: 'worktree' | 'main' = values.worktree
      ? 'worktree'
      : values.main
        ? 'main'
        : defaults.execution === 'worktree' && project.kind !== 'scratch'
          ? 'worktree'
          : 'main'
    const agentId = snapshot.workspace.agents[0]?.id ?? ''
    const id = randomUUID()
    const messageId = randomUUID()
    const title = shortTitle(prompt)
    const createTask = decode(taskSchema, {
      id,
      title,
      repositoryId: project.id,
      agentId,
      harness: defaults.harness,
      execution,
      status: 'draft',
      createdAt: new Date().toISOString(),
      messages: [],
      files: [],
      draft: '',
      example: false,
    })
    const ack = decode(
      threadStartResultSchema,
      await requestJson(
        connection,
        '/api/tasks/message',
        {
          id,
          messageId,
          text: prompt,
          attachmentIds: [],
          createTask,
          initialTitle: { before: title, after: title },
        },
        fetchImpl,
      ),
    )
    const output = {
      id,
      messageId,
      title,
      project: project.name,
      repositoryId: project.id,
      execution,
      provider: defaults.harness.provider,
      model: defaults.harness.model,
      ok: ack.ok,
      revision: ack.revision,
    }
    if (values.json) print(JSON.stringify(output))
    else print(`Started thread ${id} in ${project.name} (${execution}): ${title}`)
    return 0
  }

  if (command === 'attach') {
    if (args.length !== 1) throw new Error(`Usage: ${cliName} thread attach <thread-id> [--json]`)
    const connection = readRuntimeConnection(directory)
    const overview = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    const target = resolveThreadByIdOrPrefix(overview.workspace.tasks, args[0]!)
    const liveTerminal = overview.terminals.find(
      (terminal) => terminal.taskId === target.id && !terminal.exited && !terminal.dormant,
    )
    if (liveTerminal && !values.json && io.attachTerminal) {
      return io.attachTerminal(liveTerminal.id)
    }
    const detail = decode(
      threadDetailSnapshotSchema,
      await requestJson(
        connection,
        `/api/snapshot?scope=threads&task=${encodeURIComponent(target.id)}`,
        undefined,
        fetchImpl,
      ),
    )
    const full = detail.workspace.tasks.find((task) => task.id === target.id) ?? target
    const recentMessages = full.messages.slice(-6).map((message) => ({
      id: message.id,
      role: message.role,
      text: message.text,
      createdAt: message.createdAt,
    }))
    if (values.json) {
      print(
        JSON.stringify({
          id: full.id,
          title: full.title,
          status: full.status,
          branch: full.checkoutBranch ?? null,
          terminalId: liveTerminal?.id ?? null,
          recentMessages,
        }),
      )
      return 0
    }
    print(
      `Thread ${full.id.slice(0, 8)} · ${full.title} [${full.status}]${full.checkoutBranch ? ` (${full.checkoutBranch})` : ''}`,
    )
    if (liveTerminal) {
      print(
        `Running terminal: ${liveTerminal.id} — attach with: ${cliName} terminal attach ${liveTerminal.id}`,
      )
    }
    if (!recentMessages.length) {
      print('No messages yet.')
      return 0
    }
    for (const message of recentMessages) {
      const preview = message.text.trim().slice(0, 400) || '(empty)'
      print(`\n[${message.role}] ${preview}`)
    }
    return 0
  }

  // diff
  if (args.length !== 1)
    throw new Error(`Usage: ${cliName} thread diff <thread-id> [--stat] [--json]`)
  const connection = readRuntimeConnection(directory)
  const overview = decode(
    overviewSnapshotSchema,
    await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
  )
  const target = resolveThreadByIdOrPrefix(overview.workspace.tasks, args[0]!)
  const detail = decode(
    threadDetailSnapshotSchema,
    await requestJson(
      connection,
      `/api/snapshot?scope=threads&task=${encodeURIComponent(target.id)}`,
      undefined,
      fetchImpl,
    ),
  )
  const full = detail.workspace.tasks.find((task) => task.id === target.id) ?? target
  const files = (full.files ?? []).map(summarizeFileChange)
  if (values.json) {
    print(
      JSON.stringify({
        id: full.id,
        title: full.title,
        branch: full.checkoutBranch ?? null,
        files: files.map((file) => ({
          path: file.path,
          status: file.status,
          additions: file.additions,
          deletions: file.deletions,
          ...(values.stat ? {} : { diff: file.diff }),
        })),
      }),
    )
    return 0
  }
  if (!files.length) {
    print(`No changed files in thread ${full.id.slice(0, 8)} (${full.title}).`)
    return 0
  }
  if (values.stat) {
    for (const file of files) {
      print(`${file.status.padEnd(10)} +${file.additions} -${file.deletions}  ${file.path}`)
    }
    return 0
  }
  for (const file of files) {
    print(`=== ${file.path} (${file.status}, +${file.additions}/-${file.deletions}) ===`)
    if (file.diff) print(file.diff)
  }
  return 0
}
