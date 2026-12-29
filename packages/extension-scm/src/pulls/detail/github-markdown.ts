import type { PullDetail } from '@dovo/studio-core'

const skipped = [
  // Fenced code, up to its closing fence or the end of the text.
  '^ {0,3}(?<fence>`{3,}|~{3,})[^\\n]*(?:\\n(?! {0,3}\\k<fence>)[^\\n]*)*(?:\\n {0,3}\\k<fence>[^\\n]*)?',
  '^(?: {4}|\\t)[^\\n]*$',
  '(?<ticks>`+)(?!`)[\\s\\S]*?[^`]\\k<ticks>(?!`)',
  '<!--[\\s\\S]*?-->',
  '<[^>\\n]+>',
  '!?\\[[^\\]\\n]*\\]\\([^)\\n]*\\)',
  'https?://[^\\s<>]+',
].join('|')
const packageVersion =
  '(?<![\\w./@-])(?<name>@[a-z0-9~][\\w.~-]*/[a-z0-9~][\\w.~-]*)@(?=[\\w^~*<>=])'
const teamMention =
  '(?<![\\w./@-])@(?<org>[A-Za-z0-9][A-Za-z0-9-]*)/(?<team>[A-Za-z0-9][\\w-]*)(?![\\w/@-]|\\.\\w)'
const tokens = new RegExp(`${skipped}|${packageVersion}|${teamMention}`, 'gim')

type Groups = { name?: string; org?: string; team?: string }

/**
 * Links `@org/team` as GitHub does: only for the organization that owns the repository, and only
 * at a clean word boundary. A scoped package such as `@org/name@1.2.3` stays plain text.
 */
export function githubMarkdown(
  text: string,
  pull: Pick<PullDetail['pull'], 'provider' | 'repositoryUrl'>,
) {
  if (!text.includes('@')) return text
  const repository =
    pull.provider === 'github' && URL.canParse(pull.repositoryUrl)
      ? new URL(pull.repositoryUrl)
      : null
  const owner = repository?.pathname.split('/')[1]?.toLowerCase()
  return text.replace(tokens, (match, ...values) => {
    const { name, org, team } = values.at(-1) as Groups
    // The comment keeps Markdown from reading `name@1.2.3-beta.1` as an email address.
    if (name) return `${name}@<!-- -->`
    if (!org || !team || !repository || org.toLowerCase() !== owner) return match
    return `[${match}](${repository.origin}/orgs/${org}/teams/${team.toLowerCase()})`
  })
}
