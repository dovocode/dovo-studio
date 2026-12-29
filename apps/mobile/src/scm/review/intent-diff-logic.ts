import type { IntentDiffGroup } from '@dovo/protocol'

export type MobileDiffOrderMode = 'intent' | 'tree'

export type IntentDiffFileInput = {
  path: string
  additions?: number
  deletions?: number
}

const CATEGORY_ORDER: readonly IntentDiffGroup['category'][] = [
  'contract',
  'runtime',
  'ui',
  'config',
  'tests',
  'cleanup',
]

const CATEGORY_TITLES: Record<IntentDiffGroup['category'], string> = {
  contract: 'Contracts and schemas',
  runtime: 'Runtime and core logic',
  ui: 'User interface',
  config: 'Configuration and plugins',
  tests: 'Verification and tests',
  cleanup: 'Formatting and cleanup',
}

/** Classify a changed file path into a semantic Intent Diff review bucket. */
export function classifyIntentDiffCategory(filePath: string): IntentDiffGroup['category'] {
  const normalized = filePath.toLowerCase()
  if (/(\.test\.|\.spec\.|__tests__|\/tests\/)/.test(normalized)) return 'tests'
  if (/(packages\/protocol\/|schema|contract|types\.ts$)/.test(normalized)) return 'contract'
  if (/(app\.config\.|package\.json|tsconfig|plugins\/|\.json$|\.ya?ml$)/.test(normalized)) {
    return 'config'
  }
  if (/(\.tsx$|\/ui\/|\/screens\/|\/components\/|\.swift$)/.test(normalized)) return 'ui'
  if (/(\.md$|license|prettier|eslint)/.test(normalized)) return 'cleanup'
  return 'runtime'
}

/** Build deterministic semantic Intent Diff groups when the runtime has not pre-grouped them. */
export function buildMobileIntentDiffGroups(
  files: readonly IntentDiffFileInput[],
  serverGroups?: readonly IntentDiffGroup[],
): IntentDiffGroup[] {
  if (serverGroups && serverGroups.length > 0) {
    return [...serverGroups]
  }
  const buckets = new Map<IntentDiffGroup['category'], IntentDiffFileInput[]>()
  for (const file of files) {
    const category = classifyIntentDiffCategory(file.path)
    const list = buckets.get(category)
    if (list) list.push(file)
    else buckets.set(category, [file])
  }

  const groups: IntentDiffGroup[] = []
  for (const category of CATEGORY_ORDER) {
    const bucket = buckets.get(category)
    if (!bucket || bucket.length === 0) continue
    const churn = bucket.reduce(
      (sum, item) => sum + (item.additions ?? 0) + (item.deletions ?? 0),
      0,
    )
    const weight =
      category === 'contract'
        ? 30
        : category === 'runtime'
          ? 20
          : category === 'config'
            ? 15
            : category === 'ui'
              ? 12
              : 4
    const blastRadiusScore = Math.min(
      100,
      weight + bucket.length * 8 + Math.min(40, Math.round(churn / 15)),
    )
    groups.push({
      id: `intent:${category}`,
      title: CATEGORY_TITLES[category],
      category,
      summary: `${bucket.length} changed ${bucket.length === 1 ? 'file' : 'files'}`,
      files: bucket.map((item) => item.path),
      callerCount:
        category === 'contract' || category === 'runtime' ? bucket.length * 2 : bucket.length,
      blastRadiusScore,
      proofStatus: category === 'tests' ? 'verified' : 'unverified',
      foldedByDefault: category === 'cleanup',
    })
  }
  return groups
}
