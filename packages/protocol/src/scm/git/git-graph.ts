import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../../shared/schema.js'

export const gitGraphCommitSchema = mutableStruct({
  hash: maxValue(minValue(Schema.String, 4), 64),
  shortHash: maxValue(minValue(Schema.String, 4), 16),
  parents: mutableArray(maxValue(Schema.String, 64)),
  refs: mutableArray(maxValue(Schema.String, 240)),
  subject: maxValue(Schema.String, 500),
  authorName: maxValue(Schema.String, 160),
  authorDate: maxValue(Schema.String, 80),
  lane: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type GitGraphCommit = Schema.Schema.Type<typeof gitGraphCommitSchema>

export const gitGraphResponseSchema = mutableStruct({
  branch: Schema.optional(Schema.String),
  commits: mutableArray(gitGraphCommitSchema),
  truncated: Schema.Boolean,
})
export type GitGraphResponse = Schema.Schema.Type<typeof gitGraphResponseSchema>

export const gitBlameLineSchema = mutableStruct({
  lineNumber: Schema.Int.check(Schema.isGreaterThan(0)),
  commitHash: maxValue(minValue(Schema.String, 4), 64),
  shortHash: maxValue(minValue(Schema.String, 4), 16),
  author: maxValue(Schema.String, 160),
  authorTime: Schema.optional(Schema.String),
  summary: maxValue(Schema.String, 400),
  text: Schema.String,
})
export type GitBlameLine = Schema.Schema.Type<typeof gitBlameLineSchema>

export const gitBlameResponseSchema = mutableStruct({
  path: maxValue(minValue(Schema.String, 1), 1000),
  lines: mutableArray(gitBlameLineSchema),
  truncated: Schema.Boolean,
})
export type GitBlameResponse = Schema.Schema.Type<typeof gitBlameResponseSchema>

export const prStackAutoMergeRequestSchema = mutableStruct({
  repositoryId: maxValue(minValue(Schema.String, 1), 160),
  pullNumber: Schema.Int.check(Schema.isGreaterThan(0)),
  includeStack: Schema.Boolean,
  mergeMethod: Schema.optional(Schema.Literals(['merge', 'squash', 'rebase'])),
})
export type PrStackAutoMergeRequest = Schema.Schema.Type<typeof prStackAutoMergeRequestSchema>

/** Assign simple deterministic visual graph lanes to topological commits so UI can render
 * branch/merge rails without external layout libraries. */
export function assignGitGraphLanes(
  commits: readonly Omit<GitGraphCommit, 'lane'>[],
): GitGraphCommit[] {
  const activeLanes: Array<string | null> = []
  return commits.map((commit) => {
    let lane = activeLanes.indexOf(commit.hash)
    if (lane === -1) {
      lane = activeLanes.indexOf(null)
      if (lane === -1) {
        lane = activeLanes.length
        activeLanes.push(commit.hash)
      } else {
        activeLanes[lane] = commit.hash
      }
    }
    const [firstParent, ...otherParents] = commit.parents
    activeLanes[lane] = firstParent ?? null
    for (const parent of otherParents) {
      if (!activeLanes.includes(parent)) {
        const free = activeLanes.indexOf(null)
        if (free === -1) activeLanes.push(parent)
        else activeLanes[free] = parent
      }
    }
    return { ...commit, lane }
  })
}
