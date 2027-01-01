import { randomUUID } from 'node:crypto'
import { isAbsolute, join, relative, resolve, win32 } from 'node:path'
import {
  SCRATCH_PROJECT_ID,
  decode,
  filePreviewSchema,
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
  local: { type: 'boolean' },
  stat: { type: 'boolean' },
  reason: { type: 'string' },
  choice: { type: 'string' },
  input: { type: 'string' },
  poll: { type: 'string' },
} as const

export type ThreadCliValues = {
  all?: boolean
  project?: string
  worktree?: boolean
  main?: boolean
  local?: boolean
  stat?: boolean
  remember?: boolean
  timeout?: string
  reason?: string
  choice?: string
  input?: string
  poll?: string
  json?: boolean
}

export type ThreadCommand =
  | 'threads'
  | 'ls'
  | 'inbox'
  | 'start'
  | 'send'
  | 'stop'
  | 'approve'
  | 'deny'
  | 'answer'
  | 'wait'
  | 'diff'
  | 'attach'
  | 'show'
  | 'settle'
  | 'unsettle'

export function threadCliHelp(cliName: string) {
  return `Usage:
  ${cliName} threads [--project <name|id>] [--all] [--json]
  ${cliName} inbox [--json]
  ${cliName} attach <thread-id> [--json]
  ${cliName} thread list|ls [--project <name|id>] [--all] [--json]
  ${cliName} thread inbox [--json]
  ${cliName} thread start <prompt> [--project <name|id>] [--worktree | --main | --local] [--json]
  ${cliName} thread send <thread-id> <message> [--json]
  ${cliName} thread stop <thread-id> [--json]
  ${cliName} thread approve|deny <thread-id|approval-id> [--remember] [--reason <text>] [--json]
  ${cliName} thread answer <thread-id|question-id> <answer> [--choice <value>] [--input <field-id>] [--json]
  ${cliName} thread wait <thread-id> [--timeout <seconds>] [--poll <ms>] [--json]
  ${cliName} thread show|settle|unsettle <thread-id> [--json]
  ${cliName} thread diff <thread-id> [--stat] [--json]
  ${cliName} thread attach <thread-id> [--json]

Manage threads against the local Dovo runtime in --data-dir using its owner credential.
Prefix matching is supported for <thread-id>, <approval-id>, and <question-id> for thread commands.
In thread start, --project defaults to the registered project matching the current directory.`
}

const overviewSnapshotSchema = mutableStruct({
  owner: snapshotSchema.fields.owner,
  threadStartSupported: snapshotSchema.fields.threadStartSupported,
  defaults: snapshotSchema.fields.defaults,
  approvals: snapshotSchema.fields.approvals,
  questions: snapshotSchema.fields.questions,
  secureInputs: snapshotSchema.fields.secureInputs,
  runs: snapshotSchema.fields.runs,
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
  method?: 'PATCH',
): Promise<unknown> {
  const response = await fetchImpl(connection.address + path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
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
  const path = join(directory, 'runtime-connection.json')
  try {
    return readConnection(path)
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new Error(
        `No running Dovo runtime found in ${directory}. Start the server or pass --data-dir <directory>.`,
      )
    }
    throw new Error(
      `Could not read runtime connection file ${path}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

function isWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
}

function sameResolvedPath(a: string, b: string): boolean {
  if (process.platform === 'win32' || isWindowsPath(a) || isWindowsPath(b)) {
    return win32.resolve(a).toLowerCase() === win32.resolve(b).toLowerCase()
  }
  return resolve(a) === resolve(b)
}

function isPathInside(rootPath: string, targetPath: string): boolean {
  if (process.platform === 'win32' || isWindowsPath(rootPath) || isWindowsPath(targetPath)) {
    const root = win32.resolve(rootPath).toLowerCase()
    const target = win32.resolve(targetPath).toLowerCase()
    const rel = win32.relative(root, target)
    return (
      rel === '' ||
      (rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../') && !win32.isAbsolute(rel))
    )
  }
  const root = resolve(rootPath)
  const target = resolve(targetPath)
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel))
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
        sameResolvedPath(repo.path, selector),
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
  const containing = active
    .filter((repo) => repo.kind !== 'scratch' && repo.path)
    .filter((repo) => isPathInside(repo.path, cwd))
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

function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.split('\n')
  if (text.endsWith('\n')) lines.pop()
  return lines
}

function inferStatusFromMetadata(file: Task['files'][number]): 'added' | 'deleted' | 'modified' {
  if (file.preview?.before && !file.preview?.after) return 'deleted'
  if (!file.preview?.before && file.preview?.after) return 'added'
  if (file.preview?.before && file.preview?.after) return 'modified'
  if (file.gitStatus) {
    if (file.gitStatus.workingTree === 'untracked' || file.gitStatus.index === 'added')
      return 'added'
    if (file.gitStatus.workingTree === 'deleted' || file.gitStatus.index === 'deleted')
      return 'deleted'
  }
  return 'modified'
}

function countPatchLines(patch: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of splitLines(patch)) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions++
    else if (line.startsWith('-') && !line.startsWith('---')) deletions++
  }
  return { additions, deletions }
}

function summarizeTextDiff(
  path: string,
  before: string,
  after: string,
  explicitStatus?: 'added' | 'deleted' | 'modified',
) {
  const beforeLines = splitLines(before)
  const afterLines = splitLines(after)
  const status = explicitStatus ?? (!before ? 'added' : !after ? 'deleted' : 'modified')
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
    path,
    status,
    additions: added,
    deletions: removed,
    diff: diffLines.join('\n'),
  }
}

async function summarizeFileChange(
  file: Task['files'][number],
  connection: LocalConnection,
  taskId: string,
  includePatch: boolean,
  fetchImpl: typeof fetch,
) {
  if (!file.preview || file.before || file.after) {
    return summarizeTextDiff(file.path, file.before, file.after)
  }
  const fallbackStatus = inferStatusFromMetadata(file)
  if (!['deferred', 'large', 'symlink'].includes(file.preview.kind)) {
    return {
      path: file.path,
      status: fallbackStatus,
      additions: file.preview.savedCheckpoint?.additions ?? 0,
      deletions: file.preview.savedCheckpoint?.deletions ?? 0,
      diff: '',
    }
  }
  try {
    const preview = decode(
      filePreviewSchema,
      await requestJson(
        connection,
        '/api/tasks/file/preview',
        { id: taskId, path: file.path, working: true, full: true, patch: includePatch },
        fetchImpl,
      ),
    )
    const hasBefore = Boolean(preview.before ?? file.preview.before)
    const hasAfter = Boolean(preview.after ?? file.preview.after)
    const status =
      !hasBefore && hasAfter ? 'added' : hasBefore && !hasAfter ? 'deleted' : fallbackStatus
    if (preview.patch && (preview.before?.truncated || preview.after?.truncated)) {
      const counts = countPatchLines(preview.patch)
      return {
        path: file.path,
        status,
        additions: counts.additions,
        deletions: counts.deletions,
        diff: preview.patch,
      }
    }
    if (preview.before?.text !== undefined || preview.after?.text !== undefined) {
      return summarizeTextDiff(
        file.path,
        preview.before?.text ?? '',
        preview.after?.text ?? '',
        status,
      )
    }
    return {
      path: file.path,
      status,
      additions: file.preview.savedCheckpoint?.additions ?? 0,
      deletions: file.preview.savedCheckpoint?.deletions ?? 0,
      diff: preview.patch ?? '',
    }
  } catch {
    return {
      path: file.path,
      status: fallbackStatus,
      additions: file.preview.savedCheckpoint?.additions ?? 0,
      deletions: file.preview.savedCheckpoint?.deletions ?? 0,
      diff: '',
    }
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
    sleep?: (ms: number) => Promise<void>
    now?: () => number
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
        `[${item.kind}] ${item.taskId.slice(0, 8)}  ${item.thread}: ${item.summary.replace(/\s+/g, ' ').trim()}`,
      )
    }
    return 0
  }

  if (command === 'send') {
    const [rawId, ...rest] = args
    const text = rest.join(' ').trim()
    if (!rawId || !text)
      throw new Error(`Usage: ${cliName} thread send <thread-id> <message> [--json]`)
    const connection = readRuntimeConnection(directory)
    const overview = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    const target = resolveThreadByIdOrPrefix(overview.workspace.tasks, rawId)
    const messageId = randomUUID()
    const ack = decode(
      threadStartResultSchema,
      await requestJson(
        connection,
        '/api/tasks/message',
        {
          id: target.id,
          messageId,
          text,
          attachmentIds: [],
        },
        fetchImpl,
      ),
    )
    const output = { id: target.id, messageId, ok: ack.ok, revision: ack.revision }
    if (values.json) print(JSON.stringify(output))
    else
      print(
        `Sent message ${messageId.slice(0, 8)} to thread ${target.id.slice(0, 8)} (${target.title}).`,
      )
    return 0
  }

  if (command === 'stop') {
    if (args.length !== 1) throw new Error(`Usage: ${cliName} thread stop <thread-id> [--json]`)
    const connection = readRuntimeConnection(directory)
    const overview = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    const target = resolveThreadByIdOrPrefix(overview.workspace.tasks, args[0]!)
    const activeRunId = target.activeRunId
    if (!activeRunId) {
      if (values.json)
        print(JSON.stringify({ id: target.id, stopped: false, status: target.status }))
      else print(`Thread ${target.id.slice(0, 8)} has no active run (${target.status}).`)
      return 0
    }
    await requestJson(
      connection,
      '/api/tasks/cancel',
      { id: target.id, runId: activeRunId },
      fetchImpl,
    )
    if (values.json) print(JSON.stringify({ id: target.id, runId: activeRunId, stopped: true }))
    else print(`Stopped active run ${activeRunId.slice(0, 8)} on thread ${target.id.slice(0, 8)}.`)
    return 0
  }

  if (command === 'approve' || command === 'deny') {
    if (args.length !== 1)
      throw new Error(
        `Usage: ${cliName} thread ${command} <thread-id|approval-id> [--remember] [--reason <text>] [--json]`,
      )
    const query = args[0]!.trim()
    const connection = readRuntimeConnection(directory)
    const overview = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    const directMatches = overview.approvals.filter(
      (item) => item.id === query || item.id.startsWith(query),
    )
    let targetApproval = directMatches.length === 1 ? directMatches[0] : undefined
    if (directMatches.length > 1)
      throw new Error(
        `Approval ID "${query}" is ambiguous (${directMatches.map((item) => item.id).join(', ')}).`,
      )
    if (!targetApproval) {
      const task = resolveThreadByIdOrPrefix(overview.workspace.tasks, query)
      const byTask = overview.approvals.filter((item) => item.taskId === task.id)
      if (!byTask.length)
        throw new Error(`No pending approval found for thread ${task.id.slice(0, 8)}.`)
      if (byTask.length > 1)
        throw new Error(
          `Thread ${task.id.slice(0, 8)} has ${byTask.length} pending approvals. Pass an approval ID: ${byTask.map((item) => item.id).join(', ')}.`,
        )
      targetApproval = byTask[0]!
    }
    const allow = command === 'approve'
    await requestJson(
      connection,
      '/api/approvals',
      {
        id: targetApproval.id,
        allow,
        ...(allow && values.remember ? { remember: true } : {}),
        ...(values.reason
          ? { decision: allow ? { kind: 'allow' } : { kind: 'deny', reason: values.reason } }
          : {}),
      },
      fetchImpl,
    )
    const output = {
      id: targetApproval.id,
      taskId: targetApproval.taskId,
      decision: allow ? 'approved' : 'denied',
      remember: Boolean(allow && values.remember),
    }
    if (values.json) print(JSON.stringify(output))
    else
      print(
        `${allow ? 'Approved' : 'Denied'} request ${targetApproval.id.slice(0, 8)} on thread ${targetApproval.taskId.slice(0, 8)}.`,
      )
    return 0
  }

  if (command === 'answer') {
    const [rawId, ...rest] = args
    const text = (values.choice ?? rest.join(' ')).trim()
    if (!rawId || !text)
      throw new Error(
        `Usage: ${cliName} thread answer <thread-id|question-id> <answer> [--choice <value>] [--input <field-id>] [--json]`,
      )
    const query = rawId.trim()
    const connection = readRuntimeConnection(directory)
    const overview = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    const directMatches = overview.questions.filter(
      (item) => item.id === query || item.id.startsWith(query),
    )
    let targetQuestion = directMatches.length === 1 ? directMatches[0] : undefined
    if (directMatches.length > 1)
      throw new Error(
        `Question ID "${query}" is ambiguous (${directMatches.map((item) => item.id).join(', ')}).`,
      )
    if (!targetQuestion) {
      const task = resolveThreadByIdOrPrefix(overview.workspace.tasks, query)
      const byTask = overview.questions.filter((item) => item.taskId === task.id)
      if (!byTask.length)
        throw new Error(`No pending question found for thread ${task.id.slice(0, 8)}.`)
      if (byTask.length > 1)
        throw new Error(
          `Thread ${task.id.slice(0, 8)} has ${byTask.length} pending questions. Pass a question ID: ${byTask.map((item) => item.id).join(', ')}.`,
        )
      targetQuestion = byTask[0]!
    }
    const field = values.input
      ? targetQuestion.prompt.questions.find((item) => item.id === values.input)
      : targetQuestion.prompt.questions[0]
    if (!field)
      throw new Error(
        values.input
          ? `Question field "${values.input}" not found.`
          : `Question ${targetQuestion.id} has no answerable fields.`,
      )
    const answers = { [field.id]: text }
    await requestJson(
      connection,
      '/api/tasks/answer',
      { id: targetQuestion.id, answers },
      fetchImpl,
    )
    const output = {
      id: targetQuestion.id,
      taskId: targetQuestion.taskId,
      fieldId: field.id,
      answer: text,
      ok: true,
    }
    if (values.json) print(JSON.stringify(output))
    else
      print(
        `Answered question ${targetQuestion.id.slice(0, 8)} (${field.id}) on thread ${targetQuestion.taskId.slice(0, 8)}.`,
      )
    return 0
  }

  if (command === 'wait') {
    if (args.length !== 1)
      throw new Error(
        `Usage: ${cliName} thread wait <thread-id> [--timeout <seconds>] [--poll <ms>] [--json]`,
      )
    const timeoutSeconds = values.timeout !== undefined ? Number(values.timeout) : 300
    if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0)
      throw new Error('--timeout must be a positive number of seconds.')
    const pollMs = values.poll !== undefined ? Number(values.poll) : 500
    if (!Number.isFinite(pollMs) || pollMs < 10)
      throw new Error('--poll must be a number of milliseconds >= 10.')
    const sleep =
      io.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    const now = io.now ?? Date.now
    const deadline = now() + timeoutSeconds * 1000
    const connection = readRuntimeConnection(directory)
    let resolvedId: string | undefined
    while (true) {
      const overview = decode(
        overviewSnapshotSchema,
        await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
      )
      const target = resolveThreadByIdOrPrefix(overview.workspace.tasks, resolvedId ?? args[0]!)
      resolvedId = target.id
      const approvals = overview.approvals.filter((item) => item.taskId === target.id)
      const questions = overview.questions.filter((item) => item.taskId === target.id)
      const needsInput = approvals.length > 0 || questions.length > 0
      const active = target.status === 'running' || Boolean(target.activeRunId)
      if (!active || needsInput) {
        const result = {
          id: target.id,
          title: target.title,
          status: target.status,
          timedOut: false,
          waitingForInput: needsInput,
          approvals: approvals.map((item) => ({ id: item.id, title: item.title })),
          questions: questions.map((item) => ({ id: item.id, title: item.prompt.title })),
          error: target.error ?? null,
        }
        if (values.json) print(JSON.stringify(result))
        else if (needsInput)
          print(
            `Thread ${target.id.slice(0, 8)} is waiting for input (${approvals.length} approvals, ${questions.length} questions).`,
          )
        else
          print(
            `Thread ${target.id.slice(0, 8)} reached status "${target.status}"${target.error ? `: ${target.error}` : ''}.`,
          )
        return target.status === 'failed' ? 1 : 0
      }
      if (now() >= deadline) {
        const result = {
          id: target.id,
          title: target.title,
          status: target.status,
          timedOut: true,
        }
        if (values.json) print(JSON.stringify(result))
        else
          print(
            `Timed out after ${timeoutSeconds}s waiting for thread ${target.id.slice(0, 8)} (status: ${target.status}).`,
          )
        return 124
      }
      await sleep(Math.min(pollMs, Math.max(10, deadline - now())))
    }
  }

  if (command === 'start') {
    const prompt = args.join(' ').trim()
    if (!prompt)
      throw new Error(
        `Usage: ${cliName} thread start <prompt> [--project <name|id>] [--worktree | --main | --local] [--json]`,
      )
    if (values.worktree && (values.main || values.local))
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
      : values.main || values.local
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

  if (['attach', 'show', 'settle', 'unsettle'].includes(command)) {
    if (args.length !== 1)
      throw new Error(`Usage: ${cliName} thread ${command} <thread-id> [--json]`)
    const connection = readRuntimeConnection(directory)
    const overview = decode(
      overviewSnapshotSchema,
      await requestJson(connection, '/api/snapshot?scope=overview', undefined, fetchImpl),
    )
    const target = resolveThreadByIdOrPrefix(overview.workspace.tasks, args[0]!)
    const liveTerminal = overview.terminals.find(
      (terminal) => terminal.taskId === target.id && !terminal.exited && !terminal.dormant,
    )
    if (command === 'settle' || command === 'unsettle') {
      const archived = command === 'settle'
      if (Boolean(target.archived) !== archived) {
        if (archived)
          await requestJson(
            connection,
            '/api/tasks/list-action',
            {
              action: 'settle',
              id: target.id,
              expectedArchived: target.archived ?? null,
              expectedSnoozedUntil: target.snoozedUntil ?? null,
              snoozedUntil: null,
            },
            fetchImpl,
          )
        else
          await requestJson(
            connection,
            '/api/workspace',
            {
              collection: 'tasks',
              id: target.id,
              changes: { archived: { before: true, after: false } },
            },
            fetchImpl,
            'PATCH',
          )
      }
      print(
        values.json
          ? JSON.stringify({ id: target.id, archived })
          : `${target.id} ${archived ? 'settled' : 'unsettled'}`,
      )
      return 0
    }
    if (command === 'attach' && liveTerminal && !values.json && io.attachTerminal) {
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
    if (command === 'show' && values.json) {
      print(
        JSON.stringify({
          ...full,
          messages: full.messages.map((message) => ({
            ...message,
            sender: {
              role: message.role,
              source: message.source ?? null,
              device:
                message.source?.kind === 'thread'
                  ? {
                      runtimeId: message.source.runtimeId,
                      name: message.source.computerName ?? null,
                    }
                  : null,
            },
          })),
        }),
      )
      return 0
    }
    const recentMessages = full.messages.slice(command === 'show' ? 0 : -6).map((message) => ({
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
        `Running terminal: ${liveTerminal.id}. Attach with: ${cliName} terminal attach ${liveTerminal.id}`,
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
  const files = await Promise.all(
    (full.files ?? []).map((file) =>
      summarizeFileChange(file, connection, full.id, !values.stat, fetchImpl),
    ),
  )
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
