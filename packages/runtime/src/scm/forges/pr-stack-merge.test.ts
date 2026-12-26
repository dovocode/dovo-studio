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
        deleteBranch: async (branch) => {
          calls.push(`delete:${branch}`)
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

  const mergeMiddle = async (options: { deleteBranches?: boolean; failRetarget?: number } = {}) => {
    const calls: string[] = []
    const member = (number: number, baseBranch: string, state: 'open' | 'closed' = 'open') => ({
      number,
      headBranch: `feat/${number}`,
      baseBranch,
      state,
      checksPassing: true,
      mergeable: true,
    })
    const result = await executePrStackMerge({
      members: [
        member(1, 'main'),
        member(2, 'feat/1'),
        member(3, 'feat/2'),
        member(4, 'feat/2', 'closed'),
        member(5, 'feat/3'),
        member(6, 'feat/1'),
      ],
      targetNumber: 2,
      defaultBranch: 'main',
      deleteBranches: options.deleteBranches,
      executor: {
        retargetPullBase: async (number, base) => {
          if (number === options.failRetarget) throw new Error('not allowed')
          calls.push(`retarget:${number}->${base}`)
        },
        mergePull: async (number) => {
          calls.push(`merge:${number}`)
        },
        deleteBranch: async (branch) => {
          calls.push(`delete:${branch}`)
        },
      },
    })
    return { calls, result }
  }

  it('retargets open members above and beside the target before deleting their base', async () => {
    const { calls, result } = await mergeMiddle()
    expect(calls).toEqual([
      'retarget:2->main',
      'merge:1',
      'retarget:6->main',
      'delete:feat/1',
      'merge:2',
      'retarget:3->main',
      'delete:feat/2',
    ])
    expect(result).toEqual({ mergedNumbers: [1, 2], retargetedNumbers: [2, 6, 3] })
  })

  it('keeps a branch that a member still needs and says why', async () => {
    const { calls, result } = await mergeMiddle({ failRetarget: 3 })
    expect(calls).toContain('delete:feat/1')
    expect(calls).not.toContain('delete:feat/2')
    expect(result.mergedNumbers).toEqual([1, 2])
    expect(result.failedNumber).toBeUndefined()
    expect(result.error).toContain('Kept branch feat/2 because PR #3')
  })

  it('leaves the rest of the stack alone when branches are kept', async () => {
    const { calls } = await mergeMiddle({ deleteBranches: false })
    expect(calls).toEqual(['retarget:2->main', 'merge:1', 'merge:2'])
  })
})
