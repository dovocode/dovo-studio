import { spawn, type ChildProcess } from 'node:child_process'
import { processEnvironment } from '../process.js'
import type {
  DynamicWorkflowRun,
  OrchestratorPreset,
  OrchestratorRoleModel,
  SidecarConfig,
  SidecarStatus,
} from '@dovo/protocol'

const MAX_LOG_LINES = 200
const MAX_RESTART_BACKOFF_MS = 30_000

/** #32: Select Planner or Fast/Local Executor model for the current turn phase. */
export function resolveOrchestratorRoleModel(
  preset: OrchestratorPreset,
  phase: 'plan' | 'execute',
): OrchestratorRoleModel | undefined {
  if (!preset.enabled) return undefined
  return phase === 'plan' ? preset.planner : preset.executor
}

/** #33: Execute dynamic workflow phases (parallel or sequential pipeline) skipping already-completed agents. */
export async function executeDynamicWorkflowPhases(
  run: DynamicWorkflowRun,
  runAgent: (agent: DynamicWorkflowRun['agents'][number]) => Promise<{ summary: string }>,
): Promise<DynamicWorkflowRun> {
  const agents = run.agents.map((a) => ({ ...a }))
  const phases = run.phases.map((p) => ({ ...p, logs: [...p.logs] }))
  let anyFailed = false

  for (const phase of phases) {
    phase.status = 'running'
    const phaseAgents = agents.filter((a) => a.phaseId === phase.id)
    const invokeOne = async (agent: DynamicWorkflowRun['agents'][number]) => {
      if (agent.state === 'completed') return
      agent.state = 'running'
      try {
        const res = await runAgent(agent)
        agent.state = 'completed'
        agent.resultSummary = res.summary
        phase.logs.push(`[${agent.role}] completed`)
      } catch (err) {
        agent.state = 'failed'
        agent.error = err instanceof Error ? err.message : String(err)
        anyFailed = true
        phase.logs.push(`[${agent.role}] failed: ${agent.error}`)
      }
    }

    if (phase.mode === 'parallel') {
      await Promise.all(phaseAgents.map(invokeOne))
    } else {
      for (const agent of phaseAgents) {
        await invokeOne(agent)
        if (agent.state === 'failed') break
      }
    }
    phase.status = phaseAgents.some((a) => a.state === 'failed') ? 'failed' : 'completed'
    if (phase.status === 'failed') break
  }

  return {
    ...run,
    phases,
    agents,
    status: anyFailed ? 'failed' : 'completed',
    updatedAt: new Date().toISOString(),
  }
}

/** #40: Real OS child-process supervisor for trust-gated declarative Sidecars (`sidecar.json`). */
export class SidecarSupervisor {
  private readonly procs = new Map<
    string,
    {
      config: SidecarConfig
      child?: ChildProcess
      restartTimer?: ReturnType<typeof setTimeout>
      status: SidecarStatus
      logs: string[]
      stopping: boolean
    }
  >()

  reconcile(config: SidecarConfig): SidecarStatus {
    const existing = this.procs.get(config.id)
    if (!config.trusted) {
      this.stop(config.id)
      const status: SidecarStatus = { id: config.id, state: 'untrusted', restartCount: 0 }
      this.procs.set(config.id, { config, status, logs: existing?.logs ?? [], stopping: false })
      return status
    }
    if (!config.enabled) {
      this.stop(config.id)
      const status: SidecarStatus = {
        id: config.id,
        state: 'stopped',
        restartCount: existing?.status.restartCount ?? 0,
      }
      this.procs.set(config.id, { config, status, logs: existing?.logs ?? [], stopping: false })
      return status
    }
    if (existing?.child && !existing.child.killed && existing.status.state === 'running') {
      existing.config = config
      return existing.status
    }
    return this.start(config)
  }

  private start(config: SidecarConfig): SidecarStatus {
    const prev = this.procs.get(config.id)
    if (prev) {
      prev.stopping = true
      if (prev.restartTimer) {
        clearTimeout(prev.restartTimer)
        prev.restartTimer = undefined
      }
      if (prev.child && !prev.child.killed) {
        prev.child.kill()
        prev.child = undefined
      }
    }
    const entry = {
      config,
      child: undefined as ChildProcess | undefined,
      restartTimer: undefined as ReturnType<typeof setTimeout> | undefined,
      status: {
        id: config.id,
        state: 'running' as const,
        restartCount: prev?.status.restartCount ?? 0,
      } as SidecarStatus,
      logs: prev?.logs ?? [],
      stopping: false,
    }
    this.procs.set(config.id, entry)

    const pushLog = (line: string) => {
      entry.logs.push(line.slice(0, 500))
      if (entry.logs.length > MAX_LOG_LINES) entry.logs.shift()
    }

    try {
      const child = spawn(config.command, config.args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: processEnvironment({ DOVO_SIDECAR_ID: config.id }),
      })
      entry.child = child
      child.stdout?.on('data', (chunk: Buffer) => pushLog(chunk.toString('utf8').trim()))
      child.stderr?.on('data', (chunk: Buffer) => pushLog(chunk.toString('utf8').trim()))
      child.on('error', (err) => {
        if (this.procs.get(config.id) !== entry) return
        entry.status = {
          ...entry.status,
          state: 'crashed',
          lastError: err.message,
        }
      })
      child.on('exit', (code, signal) => {
        if (entry.child === child) entry.child = undefined
        if (this.procs.get(config.id) !== entry) return
        if (entry.stopping) {
          entry.status = { ...entry.status, state: 'stopped' }
          return
        }
        const failed = code !== 0
        entry.status = {
          ...entry.status,
          state: failed ? 'crashed' : 'stopped',
          ...(failed ? { lastError: `Exited with code ${code ?? signal ?? 'unknown'}` } : {}),
        }
        const shouldRestart =
          entry.config.restartPolicy === 'always' ||
          (entry.config.restartPolicy === 'on-failure' && failed)
        if (shouldRestart && entry.config.enabled && entry.config.trusted) {
          entry.status = { ...entry.status, restartCount: entry.status.restartCount + 1 }
          const delay = Math.min(
            MAX_RESTART_BACKOFF_MS,
            500 * 2 ** Math.min(entry.status.restartCount - 1, 6),
          )
          entry.restartTimer = setTimeout(() => {
            entry.restartTimer = undefined
            if (
              this.procs.get(config.id) === entry &&
              !entry.stopping &&
              entry.config.enabled &&
              entry.config.trusted
            ) {
              this.start(entry.config)
            }
          }, delay)
          entry.restartTimer.unref?.()
        }
      })
    } catch (err) {
      entry.status = {
        ...entry.status,
        state: 'crashed',
        lastError: err instanceof Error ? err.message : String(err),
      }
    }
    return entry.status
  }

  stop(id: string): void {
    const entry = this.procs.get(id)
    if (!entry) return
    entry.stopping = true
    if (entry.restartTimer) {
      clearTimeout(entry.restartTimer)
      entry.restartTimer = undefined
    }
    if (entry.child && !entry.child.killed) {
      entry.child.kill()
      entry.child = undefined
    }
    entry.status = { ...entry.status, state: 'stopped' }
  }

  getStatus(id: string): SidecarStatus | undefined {
    return this.procs.get(id)?.status
  }

  getLogs(id: string): string[] {
    return [...(this.procs.get(id)?.logs ?? [])]
  }

  dispose(): void {
    for (const id of [...this.procs.keys()]) this.stop(id)
  }
}
