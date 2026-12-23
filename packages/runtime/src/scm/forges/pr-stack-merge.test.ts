import { describe, expect, it, vi } from 'vite-plus/test'
import { executePrStackMerge, executeRuntimePrStackMerge } from './pr-stack-merge.js'
import type { Services } from '../../services.js'

describe('pr-stack-merge', () => {
  it('aborts before merging parent when retargeting the dependent child PR fails', async () => {
    const calls: string[] = []
    const result = await executePrStackMerge({
      members: [
        {
          number: 10,
          headBranch: 'feat/base',
          baseBranch: 'main',
          state: 'open',
          checksPassing: true,
          mergeable: true,
        },
        {
          number: 11,
          headBranch: 'feat/child',
          baseBranch: 'feat/base',
          state: 'open',
          checksPassing: true,
          mergeable: true,
        },
      ],
      targetNumber: 11,
      defaultBranch: 'main',
      executor: {
        retargetPullBase: async (number, nextBase) => {
          calls.push(`retarget:${number}->${nextBase}`)
          throw new Error('gh pr edit failed')
        },
        mergePull: async (number) => {
          calls.push(`merge:${number}`)
        },
      },
    })

    expect(calls).toEqual(['retarget:11->main'])
    expect(result.mergedNumbers).toEqual([])
    expect(result.retargetedNumbers).toEqual([])
    expect(result.failedNumber).toBe(10)
    expect(result.error).toContain('gh pr edit failed')
  })

  it('revalidates forge checks and draft state before planning a stack merge', async () => {
    const mergeMock = vi.fn()
    const detailMock = vi.fn().mockResolvedValue({
      pull: {
        number: 42,
        head: 'feat/a',
        base: 'main',
        state: 'open',
        draft: false,
        mergeable: true,
        mergeStateStatus: 'CLEAN',
        checksState: 'FAILURE',
      },
      checks: [{ status: 'failed' }],
    })
    const fakeServices = {
      pulls: {
        detail: detailMock,
        merge: mergeMock,
      },
    } as unknown as Services

    const result = await executeRuntimePrStackMerge(fakeServices, '/tmp/repo', {
      members: [
        {
          number: 42,
          headBranch: 'feat/a',
          baseBranch: 'main',
          state: 'open',
          checksPassing: true,
          mergeable: true,
        },
      ],
      targetNumber: 42,
      defaultBranch: 'main',
    })

    expect(detailMock).toHaveBeenCalledWith('/tmp/repo', 42)
    expect(mergeMock).not.toHaveBeenCalled()
    expect(result.mergedNumbers).toEqual([])
    expect(result.failedNumber).toBe(42)
    expect(result.error).toContain('Cannot merge stack')
  })
})
