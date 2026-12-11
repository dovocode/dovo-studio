import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  executeDynamicWorkflowPhases,
  resolveOrchestratorRoleModel,
  SidecarSupervisor,
} from './supervisor.js'

describe('live Orchestrator, Dynamic Workflow executor & Sidecar OS supervisor', () => {
  const supervisors: SidecarSupervisor[] = []

  afterEach(() => {
    while (supervisors.length) supervisors.pop()?.dispose()
  })

  it('#32 routes planner vs executor roles cleanly when enabled', () => {
    const preset = {
      enabled: true,
      planner: { provider: 'claude', model: 'claude-opus-5.5', effort: 'high' as const },
      executor: { provider: 'ollama', model: 'qwen3-coder', effort: 'low' as const },
      escalateOnTestFailure: true,
      maxExecutorStepsPerPlan: 10,
    }
    expect(resolveOrchestratorRoleModel(preset, 'plan')?.model).toBe('claude-opus-5.5')
    expect(resolveOrchestratorRoleModel(preset, 'execute')?.model).toBe('qwen3-coder')
    expect(resolveOrchestratorRoleModel({ ...preset, enabled: false }, 'plan')).toBeUndefined()
  })

  it('#33 executes parallel + pipeline phases and skips already-completed agents on resume', async () => {
    const called: string[] = []
    const now = '2026-12-11T18:00:00.000Z'
    const result = await executeDynamicWorkflowPhases(
      {
        id: 'wf-live-1',
        taskId: 't1',
        title: 'Multi-file audit',
        script: 'parallel(a1, a2)',
        approved: true,
        status: 'running',
        phases: [
          { id: 'p1', title: 'Discover', mode: 'parallel', status: 'pending', logs: [] },
          { id: 'p2', title: 'Synthesize', mode: 'pipeline', status: 'pending', logs: [] },
        ],
        agents: [
          {
            id: 'a1',
            phaseId: 'p1',
            role: 'r1',
            prompt: 'p1',
            state: 'completed',
            resultSummary: 'already done',
          },
          { id: 'a2', phaseId: 'p1', role: 'r2', prompt: 'p2', state: 'pending' },
          { id: 'a3', phaseId: 'p2', role: 'synth', prompt: 'p3', state: 'pending' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      async (agent) => {
        called.push(agent.id)
        return { summary: `ok:${agent.id}` }
      },
    )
    expect(called).toEqual(['a2', 'a3'])
    expect(result.status).toBe('completed')
    expect(result.agents.every((a) => a.state === 'completed')).toBe(true)
  })

  it('#40 refuses untrusted sidecars and spawns + cleanly stops trusted OS child processes', async () => {
    const sup = new SidecarSupervisor()
    supervisors.push(sup)

    const untrusted = sup.reconcile({
      id: 'sc-untrusted',
      displayName: 'Untrusted',
      command: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 10000)'],
      restartPolicy: 'never',
      enabled: true,
      trusted: false,
    })
    expect(untrusted.state).toBe('untrusted')

    const running = sup.reconcile({
      id: 'sc-live',
      displayName: 'Live Sidecar',
      command: process.execPath,
      args: ['-e', 'console.log("sidecar-ready"); setTimeout(() => {}, 10000)'],
      restartPolicy: 'never',
      enabled: true,
      trusted: true,
    })
    expect(running.state).toBe('running')
    await new Promise((r) => setTimeout(r, 150))
    expect(sup.getLogs('sc-live').join('\n')).toContain('sidecar-ready')

    sup.stop('sc-live')
    expect(sup.getStatus('sc-live')?.state).toBe('stopped')
  })
})
