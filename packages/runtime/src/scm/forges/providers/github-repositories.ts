import { mutableStruct, mutableArray } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import { Schema } from 'effect'
import {
  githubRepositoryListRequestSchema,
  type GithubOwners,
  type GithubRepositoryPage,
} from '@dovo/protocol'
import type { GitService } from '../../git/git.js'
import { HttpError, errorMessage } from '../../../errors.js'
const repositoriesSchema = mutableArray(
  mutableStruct({
    name: Schema.String,
    full_name: Schema.String,
    description: Schema.NullOr(Schema.String),
    private: Schema.Boolean,
  }),
)
const loginSchema = mutableStruct({ login: Schema.String })
const organizationsSchema = mutableArray(loginSchema)
export async function listGithubOwners(git: GitService): Promise<GithubOwners> {
  try {
    const userRaw = await git.githubAccount([
      'api',
      '--hostname',
      'github.com',
      '--method',
      'GET',
      'user',
    ])
    const { login } = decode(loginSchema, JSON.parse(userRaw))
    let organizations: string[] = []
    try {
      const orgsRaw = await git.githubAccount([
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        'user/orgs',
        '-f',
        'per_page=100',
      ])
      organizations = [
        ...new Set(
          decode(organizationsSchema, JSON.parse(orgsRaw))
            .map((org) => org.login)
            .filter((org) => org && org !== login),
        ),
      ].sort((a, b) => a.localeCompare(b))
    } catch {
      // Tokens without read:org can still create personal repositories.
    }
    return { login, organizations }
  } catch (error) {
    throw new HttpError(
      400,
      `Could not read the signed-in GitHub account. Check the configured GitHub CLI and run gh auth login --hostname github.com on the runtime host. ${errorMessage(error)}`,
    )
  }
}
export async function listGithubRepositories(
  git: GitService,
  value: unknown,
): Promise<GithubRepositoryPage> {
  const { page } = decode(githubRepositoryListRequestSchema, value)
  try {
    const result = await git.githubAccount([
      'api',
      '--hostname',
      'github.com',
      '--method',
      'GET',
      'user/repos',
      '-f',
      'affiliation=owner,collaborator,organization_member',
      '-f',
      'sort=full_name',
      '-f',
      'direction=asc',
      '-f',
      'per_page=100',
      '-f',
      `page=${page}`,
    ])
    const repositories = decode(repositoriesSchema, JSON.parse(result))
    return {
      repositories: repositories.map((repo) => ({
        name: repo.name,
        fullName: repo.full_name,
        description: repo.description ?? '',
        private: repo.private,
      })),
      nextPage: repositories.length === 100 ? page + 1 : null,
    }
  } catch (error) {
    throw new HttpError(
      400,
      `Could not list GitHub repositories. Check the configured GitHub CLI and run gh auth login --hostname github.com on the runtime host. ${errorMessage(error)}`,
    )
  }
}
