import type { IntentDiffGroup, StackedPrSlice } from '@dovo/protocol'

export type IntentSection = IntentDiffGroup & {
  /** Files of this group that the open diff contains. */
  shown: string[]
}

/** The computer groups the working tree. The open diff can hold other files, so report those too. */
export function intentSections(groups: readonly IntentDiffGroup[], paths: readonly string[]) {
  const open = new Set(paths)
  const grouped = new Set(groups.flatMap((group) => group.files))
  return {
    sections: groups
      .map((group): IntentSection => ({
        ...group,
        shown: group.files.filter((path) => open.has(path)),
      }))
      .filter((section) => section.shown.length > 0),
    ungrouped: paths.filter((path) => !grouped.has(path)),
  }
}

/** One hue from pale to strong. The number next to it carries the exact value. */
export const blastRadiusShade = (score: number) =>
  `color-mix(in oklab, var(--ink-accent) ${Math.round(10 + Math.min(100, Math.max(0, score)) * 0.8)}%, var(--surface-l2))`

export const stackPrompt = (slices: readonly StackedPrSlice[]) =>
  [
    'Split the current changes into this stack of pull requests. Build and test each branch before you open its draft pull request.',
    ...slices.map(
      ({ order, branchName, title, files, dependsOnOrder }) =>
        `${order}. ${title} (${branchName}${dependsOnOrder ? `, on top of ${dependsOnOrder}` : ''}): ${files.join(', ')}`,
    ),
  ].join('\n')

export const redTeamPrompt = (paths: readonly string[]) =>
  [
    'Review the current changes as an attacker and as a careful maintainer. Look for bugs, races, broken contracts and security problems.',
    'For each finding, give the file, the line and a short way to reproduce it. Do not change files.',
    `Files: ${paths.join(', ')}`,
  ].join('\n')
