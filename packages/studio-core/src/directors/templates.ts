import type { DirectorPreset, DirectorStartIntent } from '@dovo/protocol'
import type { DirectorText } from './copy'

export type DirectorTemplate = {
  readonly id: DirectorPreset
  readonly name: string
  readonly summary: string
  /** Starting text for the form. The user can change every field before the Director starts. */
  readonly settings: Required<
    Pick<DirectorStartIntent, 'instructions' | 'rules' | 'wake' | 'executionMode'>
  >
}

/** Instructions are prompts for the agent, so they stay in English like every other prompt. */
export function directorTemplates(uiText: DirectorText): readonly DirectorTemplate[] {
  return [
    {
      id: 'feature',
      name: uiText('Feature'),
      summary: uiText('Plan one feature, split it across Crew, and bring it together.'),
      settings: {
        instructions:
          'Agree on the goal and the checks that prove it before you start Crew.\nSplit the work so that each thread owns separate files.\nReview each result against the goal before you accept it.\nReport what changed, how it was checked, and what still needs a decision.',
        rules:
          'Stay inside the files you were given.\nRun the related tests before you finish.\nReport the exact commands you ran and their results.',
        wake: 'on-finish',
        executionMode: 'coordinator',
      },
    },
    {
      id: 'triage',
      name: uiText('Triage'),
      summary: uiText(
        'Sort incoming issues, confirm the real ones, and hand over clear next steps.',
      ),
      settings: {
        instructions:
          'Group reports that share a cause.\nReproduce a report before you call it a bug.\nRank the confirmed problems by who they affect.\nAsk before you start a fix.',
        rules:
          'Investigate without changing files.\nGive the steps to reproduce, the cause, and the evidence.\nSay so when you cannot reproduce a report.',
        wake: 'on-finish',
        executionMode: 'coordinator',
      },
    },
    {
      id: 'janitor',
      name: uiText('Janitor'),
      summary: uiText('Keep a project tidy with small, safe changes that are easy to review.'),
      settings: {
        instructions:
          'Pick one small cleanup at a time.\nKeep the behavior that users rely on.\nOpen a separate change for each cleanup.\nStop and ask when a cleanup would change behavior.',
        rules:
          'Keep each change small enough to review in one sitting.\nDo not mix cleanup with features.\nRun the related checks before you finish.',
        wake: 'manual',
        executionMode: 'hybrid',
      },
    },
  ]
}
