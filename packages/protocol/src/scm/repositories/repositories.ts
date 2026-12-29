import { mutableStruct } from '../../shared/schema.js'
import { maxValue, minValue, refine } from '../../shared/schema.js'
import { Schema, SchemaGetter, SchemaIssue, Effect } from 'effect'
import { forgeBindingSchema } from '../forges/forges.js'
import {
  githubRepositoryDescriptionSchema,
  githubRepositoryNameSchema,
} from './repository-tools.js'

/** Derive a safe filesystem folder and GitHub repository slug from a display project name. */
export function projectFolderSlug(value: string): string {
  return (
    value
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['\u2018\u2019\u02BC]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'project'
  )
}

export const safeFolderNameSchema = refine(
  maxValue(
    minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1, 'Enter a folder name'),
    120,
  ),
  (value) => value !== '.' && value !== '..' && !value.startsWith('-') && !/[/\\\0]/.test(value),
  'Enter a single folder name without slashes',
)

const GITHUB_SUBPAGES = new Set([
  'tree',
  'blob',
  'codespaces',
  'settings',
  'actions',
  'releases',
  'branches',
  'tags',
  'pulls',
  'issues',
  'commits',
  'discussions',
  'projects',
  'wiki',
  'security',
  'pulse',
  'graphs',
  'network',
  'search',
  'find',
  'compare',
])

// Only repository roots, clone commands, or standard GitHub subpage links on github.com are accepted, never credentials, query strings, or arbitrary remotes.
export const githubRepositorySchema = maxValue(
  Schema.String.pipe(Schema.decodeTo(Schema.Trim)),
  500,
).pipe(
  Schema.decodeTo(mutableStruct({ name: Schema.String, url: Schema.String }), {
    decode: SchemaGetter.transformEffect((raw) => {
      const value = raw.replace(/^(?:gh\s+repo\s+clone|git\s+clone)\s+(?!-)/i, '').trim()
      if (!value || /\s/.test(value)) {
        return Effect.fail(
          new SchemaIssue.InvalidValue(undefined, {
            message: 'Enter owner/repo or https://github.com/owner/repo',
          }),
        )
      }
      const fullGithubUrl = /^https:\/\/github\.com\//i.test(value)
      let slug = value.replace(/^https:\/\/github\.com\//i, '')
      if (fullGithubUrl) {
        if (slug.includes('?')) {
          return Effect.fail(
            new SchemaIssue.InvalidValue(undefined, {
              message: 'Enter owner/repo or https://github.com/owner/repo',
            }),
          )
        }
        slug = slug.replace(/#.*$/, '')
      }
      slug = slug.replace(/\/$/, '').replace(/\.git$/, '')
      const parts = slug.split('/')
      const [owner, rawName, resource, target] = parts
      const isGithubResourceLink =
        fullGithubUrl &&
        ((resource === 'pull' && /^\d+$/.test(target ?? '')) ||
          (resource === 'issues' && /^\d+$/.test(target ?? '')) ||
          (resource === 'commit' && /^[a-f0-9]{7,40}$/i.test(target ?? '')) ||
          (resource !== undefined && GITHUB_SUBPAGES.has(resource.toLowerCase())))
      const name = rawName?.replace(/\.git$/i, '')
      if (
        (parts.length !== 2 && !isGithubResourceLink) ||
        !owner ||
        !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(owner) ||
        !name ||
        !/^[a-z\d._-]+$/i.test(name) ||
        name === '.' ||
        name === '..'
      )
        return Effect.fail(
          new SchemaIssue.InvalidValue(undefined, {
            message: 'Enter owner/repo or https://github.com/owner/repo',
          }),
        )
      return Effect.succeed({ name, url: `https://github.com/${owner}/${name}.git` })
    }),
    encode: SchemaGetter.transform((value) => value.url),
  }),
)
const name = maxValue(
  minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1, 'Enter a project name'),
  200,
)
// Preserve paths returned by the folder picker, including legal trailing whitespace.
const path = refine(
  maxValue(minValue(Schema.String, 1, 'Enter a path on the runtime host'), 4096),
  (value) => !value.includes('\0'),
  'Invalid path',
)
export const newProjectGithubSchema = mutableStruct({
  name: githubRepositoryNameSchema,
  visibility: Schema.Literals(['private', 'public']),
  description: Schema.optional(githubRepositoryDescriptionSchema),
  push: Schema.optional(Schema.Boolean),
})
export const addRepositorySchema = Schema.Union([
  mutableStruct({
    source: Schema.Literal('dovo'),
    name,
  }),
  mutableStruct({
    source: Schema.Literal('new'),
    name,
    directory: Schema.optional(path),
    folderName: Schema.optional(safeFolderNameSchema),
    initGit: Schema.optional(Schema.Boolean),
    createReadme: Schema.optional(Schema.Boolean),
    initialCommit: Schema.optional(Schema.Boolean),
    github: Schema.optional(newProjectGithubSchema),
  }),
  mutableStruct({
    source: Schema.Literal('local'),
    name,
    path,
  }),
  mutableStruct({
    source: Schema.Literal('forge'),
    name,
    directory: path,
    forge: forgeBindingSchema,
  }),
  mutableStruct({
    source: Schema.Literal('github'),
    name,
    repository: githubRepositorySchema,
    directory: path,
  }),
])
export { REPOSITORY_CLONE_TIMEOUT_MS } from '../../shared/request-timeout.js'
