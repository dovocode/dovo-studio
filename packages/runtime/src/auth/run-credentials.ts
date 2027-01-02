import { type StudioTools, nativeAgentWorking } from '@dovo/protocol'
import { effectivePermissionPolicy } from '@dovo/protocol'
import type { MemoryScope, SandboxMode, PermissionPolicy, ContainerSandbox } from '@dovo/protocol'
import { mkdirSync, mkdtempSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import type { WorkspaceStore } from '../storage/workspace.js'
import type { CompactToolsProfile } from '../agent-tools/code-catalog.js'
import { HttpError } from '../errors.js'
import { hashSecret, newSecret } from './devices.js'

export type RunSkill = { name: string; description: string; content: string; sourcePath?: string }
export interface RunPolicy {
  readonly coordinatorOnly?: boolean
  readonly director?: boolean
  codeDirectories?: {
    cwd: string
    linked: Array<{ id: string; repositoryId: string; path: string; access: 'read-only' | 'edit' }>
    mcp?: Array<{ name: string; fingerprint: string }>
  }
  skills?: RunSkill[]
  permissions: PermissionPolicy
  taskId: string
  runId: string
  readOnly: boolean
  sandboxMode?: SandboxMode
  containerNetwork?: ContainerSandbox['network']
  artifacts: boolean
  pipelineWatching: boolean
  pullRequestWatching: boolean
  deviceHub: boolean
  studioTools?: StudioTools
  memoryScopes: MemoryScope[]
  linkedProjects?: boolean
  skillsEnabled?: boolean
  compactTools?: boolean
  compactToolsProfile?: CompactToolsProfile
  isSubagent?: boolean
  botSuggestEnabled?: boolean
  schemaProfile?: string
}
type Credential = RunPolicy & {
  expiresAt: number
  signal: AbortSignal
  controller: AbortController
  expiryTimer: ReturnType<typeof setTimeout>
  terminals: Set<string>
  bindingId?: string
  nativeSessionId?: string
  retired?: boolean
}
const registries = new WeakMap<WorkspaceStore, RunCredentials>()
export function runCredentials(store: WorkspaceStore) {
  let credentials = registries.get(store)
  if (!credentials) registries.set(store, (credentials = new RunCredentials(store)))
  return credentials
}
export const isRunToken = (token: string) => token.startsWith('dovo_run_')
export const isMcpTransportSecret = (token: string) => token.startsWith('dovo_mcp_')

/** In-memory grants disappear on restart. Files let warm MCP transports read the current
 * grant without treating a provider-session binding as a permanent bearer credential. */
export class RunCredentials {
  private grants = new Map<string, Credential>()
  private current = new Map<string, string>()
  private files = new Map<string, string>()
  private sessionTerminals = new Map<string, Set<string>>()
  private transportByBinding = new Map<string, string>()
  private transportBindings = new Map<string, { taskId: string; bindingId: string }>()
  private directory?: string
  constructor(
    private store: WorkspaceStore,
    private now = Date.now,
  ) {}
  issue(policy: RunPolicy, signal: AbortSignal, ttlMs = 12 * 60 * 60 * 1000) {
    const previous = this.current.get(policy.taskId)
    if (previous) this.revoke(previous)
    const token = `dovo_run_${newSecret()}`
    const controller = new AbortController()
    const expiryTimer = setTimeout(() => this.revoke(token), Math.max(0, ttlMs))
    expiryTimer.unref()
    const effective = effectivePermissionPolicy(policy.permissions)
    const explicitReadOnlySandbox =
      policy.sandboxMode === 'read-only' && effective.sandboxMode !== 'read-only'
    const readOnly = policy.readOnly || effective.readOnly || explicitReadOnlySandbox
    this.grants.set(hashSecret(token), {
      ...policy,
      studioTools: policy.studioTools && { ...policy.studioTools },
      permissions: { ...policy.permissions },
      readOnly,
      sandboxMode: readOnly
        ? 'read-only'
        : effective.sandboxMode === 'danger-full-access'
          ? (policy.sandboxMode ?? effective.sandboxMode)
          : effective.sandboxMode,
      memoryScopes: [...policy.memoryScopes],
      skills: policy.skills?.map((skill) => ({ ...skill })),
      signal: AbortSignal.any([signal, controller.signal]),
      controller,
      expiryTimer,
      terminals: new Set(),
      expiresAt: this.now() + ttlMs,
    })
    this.current.set(policy.taskId, token)
    return token
  }
  /** `directory` places the file where a sandboxed thread's container can read it: its own
   * mounted state directory, which holds no other thread's grant. */
  file(token: string, directory?: string) {
    const grant = this.authenticate(token)
    let file = this.files.get(grant.taskId)
    const wanted = directory ? join(directory, 'run-credential.json') : undefined
    if (wanted && directory && file !== wanted) {
      if (file) rmSync(file, { force: true })
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      file = wanted
      this.files.set(grant.taskId, file)
    }
    if (!file) {
      this.directory ??= mkdtempSync(join(tmpdir(), 'dovo-run-credentials-'))
      file = join(this.directory, `${randomUUID()}.json`)
      this.files.set(grant.taskId, file)
    }
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    const temporary = `${file}.${randomUUID()}`
    try {
      writeFileSync(temporary, JSON.stringify({ token, runId: grant.bindingId ?? grant.runId }), {
        mode: 0o600,
        flag: 'wx',
      })
      renameSync(temporary, file)
    } finally {
      rmSync(temporary, { force: true })
    }
    return file
  }
  codeDirectories(token: string, scope: NonNullable<RunPolicy['codeDirectories']>) {
    this.authenticate(token).codeDirectories = structuredClone(scope)
  }
  authenticate(token: string) {
    const grant = this.grants.get(hashSecret(token))
    if (grant && grant.expiresAt <= this.now()) this.revoke(token)
    const task = grant && this.store.get().tasks.find((task) => task.id === grant.taskId)
    if (
      !grant ||
      grant.expiresAt <= this.now() ||
      grant.signal.aborted ||
      !task ||
      (task.activeRunId !== grant.runId && task.activeRunId !== undefined) ||
      ((grant.retired || task.activeRunId === undefined) && !this.hasNativeWork(grant)) ||
      task.archived ||
      task.archivedAt
    )
      throw new HttpError(401, 'Agent run credential expired or revoked')
    return grant
  }
  private hasNativeWork(grant: Credential) {
    const task = this.store.get().tasks.find((task) => task.id === grant.taskId)
    return (
      !!grant.bindingId &&
      !!grant.nativeSessionId &&
      task?.sessionId === grant.nativeSessionId &&
      !!task.subagents?.some(
        (agent) =>
          agent.source !== 'dovo' &&
          agent.completion !== 'disposed' &&
          agent.sessionId === grant.nativeSessionId &&
          nativeAgentWorking(agent),
      )
    )
  }
  bind(token: string, bindingId: string) {
    const grant = this.authenticate(token)
    grant.bindingId = bindingId
    grant.terminals = this.sessionTerminals.get(bindingId) ?? grant.terminals
    this.sessionTerminals.set(bindingId, grant.terminals)
    this.file(token)
  }
  /**
   * Issue or reuse a session-bound loopback MCP transport secret for `(taskId, bindingId)`.
   * The secret grants NO access on its own: every HTTP MCP request still resolves and verifies
   * the task's currently active run token, returning 401 whenever the session is idle or retired.
   */
  transportSecret(token: string, bindingId: string): string {
    const grant = this.authenticate(token)
    if (grant.bindingId !== bindingId)
      throw new HttpError(403, 'Transport binding does not match active run credential')
    const existing = this.transportByBinding.get(bindingId)
    if (existing) return existing
    const secret = `dovo_mcp_${newSecret()}`
    this.transportByBinding.set(bindingId, secret)
    this.transportBindings.set(hashSecret(secret), { taskId: grant.taskId, bindingId })
    return secret
  }
  /** Resolve a loopback MCP transport secret to the currently active run token and grant. */
  authenticateTransport(secret: string, expectedTaskId?: string) {
    const binding = this.transportBindings.get(hashSecret(secret))
    if (!binding) throw new HttpError(401, 'Agent MCP transport credential expired or revoked')
    if (expectedTaskId && expectedTaskId !== binding.taskId)
      throw new HttpError(403, 'Task header does not match this agent run credential')
    const activeToken = this.current.get(binding.taskId)
    if (!activeToken) throw new HttpError(401, 'Agent run credential expired or revoked')
    const grant = this.authenticate(activeToken)
    if (grant.bindingId !== binding.bindingId)
      throw new HttpError(401, 'Agent MCP transport credential no longer owns this session')
    return { token: activeToken, grant }
  }
  releaseBinding(bindingId: string) {
    this.sessionTerminals.delete(bindingId)
    const secret = this.transportByBinding.get(bindingId)
    if (secret) {
      this.transportByBinding.delete(bindingId)
      this.transportBindings.delete(hashSecret(secret))
    }
  }
  nativeSession(token: string, sessionId: string) {
    const grant = this.grants.get(hashSecret(token))
    if (grant) grant.nativeSessionId = sessionId
  }
  /** Native children can outlive the foreground reply, but never the session, expiry,
   * cancellation, or replacement by a later run. Idle warm transports carry no grant. */
  retire(token: string) {
    const grant = this.grants.get(hashSecret(token))
    if (grant && !grant.signal.aborted && this.hasNativeWork(grant)) grant.retired = true
    else this.revoke(token)
  }
  addTerminal(token: string, id: string) {
    this.authenticate(token).terminals.add(id)
  }
  revokeTask(taskId: string) {
    const token = this.current.get(taskId)
    if (token) this.revoke(token)
  }
  revoke(token: string) {
    const key = hashSecret(token)
    const grant = this.grants.get(key)
    this.grants.delete(key)
    if (grant) {
      clearTimeout(grant.expiryTimer)
      grant.controller.abort()
    }
    if (grant && this.current.get(grant.taskId) === token) {
      this.current.delete(grant.taskId)
      const file = this.files.get(grant.taskId)
      if (file) rmSync(file, { force: true })
    }
  }
  dispose() {
    for (const token of this.current.values()) this.revoke(token)
    this.grants.clear()
    this.current.clear()
    this.files.clear()
    this.sessionTerminals.clear()
    this.transportByBinding.clear()
    this.transportBindings.clear()
    if (this.directory) rmSync(this.directory, { recursive: true, force: true })
    this.directory = undefined
  }
}
