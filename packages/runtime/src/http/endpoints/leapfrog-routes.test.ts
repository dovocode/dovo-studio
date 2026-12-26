import { expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../../index.js'

it('rejects unknown triage actions before dispatching to the runtime', async () => {
  const ownerToken = 'triage-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  try {
    const dispatch = vi.spyOn(runtime.services.leapfrog, 'executeTriageAction')
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/leapfrog/triage/act`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: 'thread', triageAction: 'typo', prompt: 'never send' }),
    })
    expect(response.status).toBe(400)
    expect(dispatch).not.toHaveBeenCalled()
  } finally {
    await runtime.close()
  }
})
