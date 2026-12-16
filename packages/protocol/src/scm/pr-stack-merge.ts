import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const prStackMergeMethodSchema = Schema.Literals(['squash', 'merge', 'rebase'])
export type PrStackMergeMethod = Schema.Schema.Type<typeof prStackMergeMethodSchema>

export const prStackMemberSchema = mutableStruct({
  number: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  headBranch: maxValue(minValue(Schema.String, 1), 256),
  baseBranch: maxValue(minValue(Schema.String, 1), 256),
  state: Schema.Literals(['open', 'merged', 'closed']),
  checksPassing: Schema.Boolean,
  mergeable: Schema.Boolean,
})
export type PrStackMember = Schema.Schema.Type<typeof prStackMemberSchema>

export const prStackMergeRequestSchema = mutableStruct({
  cwd: maxValue(minValue(Schema.String, 1), 1024),
  targetNumber: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  method: Schema.optional(prStackMergeMethodSchema),
  deleteBranches: Schema.optional(Schema.Boolean),
})
export type PrStackMergeRequest = Schema.Schema.Type<typeof prStackMergeRequestSchema>

/** Input schema for the `pr_stack_merge` MCP tool exposed on `dovo_task`. */
export const prStackMergeToolInputSchema = mutableStruct({
  cwd: maxValue(minValue(Schema.String, 1), 1024),
  targetNumber: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  defaultBranch: maxValue(minValue(Schema.String, 1), 256),
  method: Schema.optional(prStackMergeMethodSchema),
  deleteBranches: Schema.optional(Schema.Boolean),
  members: maxValue(mutableArray(prStackMemberSchema), 40),
})
export type PrStackMergeToolInput = Schema.Schema.Type<typeof prStackMergeToolInputSchema>

export const prStackMergeResultSchema = mutableStruct({
  mergedNumbers: mutableArray(Schema.Number),
  retargetedNumbers: mutableArray(Schema.Number),
  failedNumber: Schema.optional(Schema.Number),
  error: Schema.optional(Schema.String),
})
export type PrStackMergeResult = Schema.Schema.Type<typeof prStackMergeResultSchema>

export type PrStackPlanRejection =
  | 'target-not-found'
  | 'already-merged'
  | 'closed-member'
  | 'cycle'
  | 'checks-failing'
  | 'not-mergeable'

export type PrStackMergePlan =
  | {
      ok: true
      /** Ordered bottom-up from the stack root toward `targetNumber`. */
      steps: Array<{ number: number; headBranch: string; baseBranch: string; retargetTo: string }>
    }
  | {
      ok: false
      reason: PrStackPlanRejection
      offendingNumber?: number
    }

/**
 * Pure bottom-up planner for single-call agent PR stack merges.
 * Walks from `targetNumber` down through `baseBranch -> headBranch` links to the trunk base,
 * rejects cycles, closed unmerged ancestors, failing checks, or unmergeable PRs, and computes
 * the exact retarget base branch for every upper PR after its parent merges.
 */
export function planPrStackMerge(input: {
  members: readonly PrStackMember[]
  targetNumber: number
  defaultBranch: string
}): PrStackMergePlan {
  const byNumber = new Map<number, PrStackMember>()
  const byHead = new Map<string, PrStackMember>()
  for (const member of input.members) {
    byNumber.set(member.number, member)
    if (member.state !== 'closed') {
      byHead.set(member.headBranch, member)
    }
  }
  const target = byNumber.get(input.targetNumber)
  if (!target) return { ok: false, reason: 'target-not-found', offendingNumber: input.targetNumber }
  if (target.state === 'merged') {
    return { ok: false, reason: 'already-merged', offendingNumber: target.number }
  }
  if (target.state === 'closed') {
    return { ok: false, reason: 'closed-member', offendingNumber: target.number }
  }

  const chainTopDown: PrStackMember[] = []
  const visited = new Set<number>()
  let cursor: PrStackMember | undefined = target
  while (cursor) {
    if (visited.has(cursor.number)) {
      return { ok: false, reason: 'cycle', offendingNumber: cursor.number }
    }
    visited.add(cursor.number)
    chainTopDown.push(cursor)
    if (cursor.baseBranch === input.defaultBranch) break
    const parent = byHead.get(cursor.baseBranch)
    if (!parent) {
      // Check if an unmerged closed PR sits on that branch.
      const closedParent = input.members.find(
        (m) => m.headBranch === cursor!.baseBranch && m.state === 'closed',
      )
      if (closedParent) {
        return { ok: false, reason: 'closed-member', offendingNumber: closedParent.number }
      }
      break
    }
    if (parent.state === 'merged') break
    if (parent.state === 'closed') {
      return { ok: false, reason: 'closed-member', offendingNumber: parent.number }
    }
    cursor = parent
  }

  const bottomUp = [...chainTopDown].reverse()
  const rootBase = bottomUp[0]?.baseBranch ?? input.defaultBranch
  for (const member of bottomUp) {
    if (!member.checksPassing) {
      return { ok: false, reason: 'checks-failing', offendingNumber: member.number }
    }
    if (!member.mergeable) {
      return { ok: false, reason: 'not-mergeable', offendingNumber: member.number }
    }
  }
  return {
    ok: true,
    steps: bottomUp.map((member) => ({
      number: member.number,
      headBranch: member.headBranch,
      baseBranch: member.baseBranch,
      retargetTo: rootBase,
    })),
  }
}
