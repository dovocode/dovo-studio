import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database'
import { RemoteStepDispatchStore, remoteStepDispatchId } from './remote-step-dispatch'

describe('RemoteStepDispatchStore', () => {
  it('idempotently reconciles a remote Bot workflow step after launcher restart', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new RemoteStepDispatchStore(db)
      const first = store.ensureDispatched({
        runId: 'run-1',
        nodeId: 'mac-sign',
        attempt: 1,
        targetRuntimeId: 'mac-studio',
      })
      expect(first.created).toBe(true)
      expect(first.dispatch.dispatchId).toBe(remoteStepDispatchId('run-1', 'mac-sign', 1))

      store.markAccepted(first.dispatch.dispatchId, 'remote-task-99')

      // Simulate launcher restart retrying the same step attempt:
      const retry = store.ensureDispatched({
        runId: 'run-1',
        nodeId: 'mac-sign',
        attempt: 1,
        targetRuntimeId: 'mac-studio',
      })
      expect(retry.created).toBe(false)
      expect(retry.dispatch.status).toBe('accepted')
      expect(retry.dispatch.remoteTaskId).toBe('remote-task-99')

      store.markCompleted(first.dispatch.dispatchId, JSON.stringify({ signed: true }))
      expect(store.get(first.dispatch.dispatchId)?.status).toBe('completed')
    } finally {
      db.close()
    }
  })
})
