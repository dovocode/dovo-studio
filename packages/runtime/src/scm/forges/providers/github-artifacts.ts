import { Schema } from 'effect'
import {
  decode,
  mutableArray,
  mutableStruct,
  pullArtifactTypeSchema,
  pullArtifactUrl,
  type PullArtifact,
  type PullArtifactDeleteInput,
  type PullArtifactDetailInput,
  type PullArtifactDetailResponse,
  type PullArtifactMutationResponse,
  type PullArtifactsListInput,
  type PullArtifactsListResponse,
  type PullArtifactUpdateInput,
  type PullArtifactUpsertInput,
  type PullArtifactVersion,
} from '@dovo/protocol'
import { HttpError } from '../../../errors.js'
import type { GithubLocation } from './github-api.js'

export type GithubRunner = (args: string[], input?: string) => Promise<string>

const restActorSchema = Schema.NullOr(
  mutableStruct({
    id: Schema.Number.pipe(Schema.check(Schema.isFinite())),
    login: Schema.String,
  }),
)

const restArtifactSchema = mutableStruct({
  id: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  number: Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
  type: pullArtifactTypeSchema,
  name: Schema.String,
  body: Schema.String,
  commit_oid: Schema.optional(Schema.NullOr(Schema.String)),
  creator: Schema.optional(restActorSchema),
  updated_by_actor: Schema.optional(restActorSchema),
  created_at: Schema.String,
  updated_at: Schema.String,
})

const restArtifactVersionSchema = mutableStruct({
  version: Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
  name: Schema.String,
  body: Schema.String,
  commit_oid: Schema.optional(Schema.NullOr(Schema.String)),
  actor: Schema.optional(restActorSchema),
  created_at: Schema.String,
})

const restArtifactDetailSchema = mutableStruct({
  artifact: restArtifactSchema,
  versions: mutableArray(restArtifactVersionSchema),
  has_next_page: Schema.optional(Schema.Boolean),
})

function mapArtifact(raw: typeof restArtifactSchema.Type, pullUrl: string): PullArtifact {
  return {
    id: raw.id,
    number: raw.number,
    type: raw.type,
    name: raw.name,
    body: raw.body,
    ...(raw.commit_oid ? { commitOid: raw.commit_oid } : {}),
    ...(raw.creator ? { creator: raw.creator } : {}),
    ...(raw.updated_by_actor ? { updatedBy: raw.updated_by_actor } : {}),
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    url: pullArtifactUrl(pullUrl, raw.number),
  }
}

function mapVersion(raw: typeof restArtifactVersionSchema.Type): PullArtifactVersion {
  return {
    version: raw.version,
    name: raw.name,
    body: raw.body,
    ...(raw.commit_oid ? { commitOid: raw.commit_oid } : {}),
    ...(raw.actor ? { actor: raw.actor } : {}),
    createdAt: raw.created_at,
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new HttpError(502, 'GitHub returned an invalid pull request artifact response.')
  }
}

function translateArtifactError(error: unknown, action: 'read' | 'write'): never {
  if (error instanceof HttpError) {
    if (error.status === 404) {
      throw new HttpError(
        404,
        action === 'read'
          ? 'Pull request artifacts are not available for this pull request or GitHub account yet. Enable "Pull Request Artifacts" in GitHub Feature Preview or check repository access.'
          : 'Could not find this pull request or artifact, or Pull Request Artifacts preview is not enabled on this repository.',
      )
    }
    if (error.status === 409) {
      throw new HttpError(
        409,
        'Artifact conflict: type cannot be changed after creation, or multiple artifacts matched this name.',
      )
    }
    if (error.status === 429) {
      throw new HttpError(
        429,
        'GitHub temporarily throttled pull request artifact requests. Wait a moment and retry.',
      )
    }
  }
  throw error
}

export async function listGithubPullArtifacts(
  run: GithubRunner,
  repo: GithubLocation,
  input: PullArtifactsListInput,
): Promise<PullArtifactsListResponse> {
  const commitScope = input.commitScope ?? 'current'
  const page = input.page ?? 1
  const perPage = input.perPage ?? 30
  const params = new URLSearchParams({
    commit_oid: commitScope,
    page: String(page),
    per_page: String(perPage),
  })
  try {
    const raw = await run([
      'api',
      '--hostname',
      repo.host,
      `${repo.path}/pulls/${input.number}/artifacts?${params.toString()}`,
    ])
    const decoded = decode(mutableArray(restArtifactSchema), parseJson(raw))
    const pullUrl = `${repo.url}/pull/${input.number}`
    return {
      items: decoded.map((item) => mapArtifact(item, pullUrl)),
      hasNextPage: decoded.length >= perPage,
      commitScope,
    }
  } catch (error) {
    translateArtifactError(error, 'read')
  }
}

export async function getGithubPullArtifact(
  run: GithubRunner,
  repo: GithubLocation,
  input: PullArtifactDetailInput,
): Promise<PullArtifactDetailResponse> {
  const page = input.page ?? 1
  const perPage = input.perPage ?? 30
  const params = new URLSearchParams({
    page: String(page),
    per_page: String(perPage),
  })
  try {
    const raw = await run([
      'api',
      '--hostname',
      repo.host,
      `${repo.path}/pulls/${input.number}/artifacts/${input.artifactNumber}?${params.toString()}`,
    ])
    const decoded = decode(restArtifactDetailSchema, parseJson(raw))
    const pullUrl = `${repo.url}/pull/${input.number}`
    return {
      artifact: mapArtifact(decoded.artifact, pullUrl),
      versions: decoded.versions.map(mapVersion),
      hasNextPage: decoded.has_next_page ?? false,
    }
  } catch (error) {
    translateArtifactError(error, 'read')
  }
}

export async function upsertGithubPullArtifact(
  run: GithubRunner,
  repo: GithubLocation,
  input: PullArtifactUpsertInput,
): Promise<PullArtifactMutationResponse> {
  const payload: Record<string, string> = {
    type: input.type ?? 'generic',
    body: input.body,
    ...(input.commitOid ? { commit_oid: input.commitOid } : {}),
  }
  try {
    const raw = await run(
      [
        'api',
        '--hostname',
        repo.host,
        '--method',
        'PUT',
        `${repo.path}/pulls/${input.number}/artifacts/${encodeURIComponent(input.name)}`,
        '--input',
        '-',
      ],
      JSON.stringify(payload),
    )
    const decoded = decode(restArtifactSchema, parseJson(raw))
    const pullUrl = `${repo.url}/pull/${input.number}`
    return { artifact: mapArtifact(decoded, pullUrl) }
  } catch (error) {
    translateArtifactError(error, 'write')
  }
}

export async function updateGithubPullArtifact(
  run: GithubRunner,
  repo: GithubLocation,
  input: PullArtifactUpdateInput,
): Promise<PullArtifactMutationResponse> {
  if (input.body === undefined && input.commitOid === undefined) {
    throw new HttpError(400, 'Provide updated artifact content or a commit SHA.')
  }
  const payload: Record<string, string> = {
    ...(input.body !== undefined ? { body: input.body } : {}),
    ...(input.commitOid !== undefined ? { commit_oid: input.commitOid } : {}),
  }
  try {
    const raw = await run(
      [
        'api',
        '--hostname',
        repo.host,
        '--method',
        'PATCH',
        `${repo.path}/pulls/${input.number}/artifacts/${input.artifactNumber}`,
        '--input',
        '-',
      ],
      JSON.stringify(payload),
    )
    const decoded = decode(restArtifactSchema, parseJson(raw))
    const pullUrl = `${repo.url}/pull/${input.number}`
    return { artifact: mapArtifact(decoded, pullUrl) }
  } catch (error) {
    translateArtifactError(error, 'write')
  }
}

export async function deleteGithubPullArtifact(
  run: GithubRunner,
  repo: GithubLocation,
  input: PullArtifactDeleteInput,
): Promise<{ ok: true }> {
  try {
    await run([
      'api',
      '--hostname',
      repo.host,
      '--method',
      'DELETE',
      `${repo.path}/pulls/${input.number}/artifacts/${input.artifactNumber}`,
    ])
    return { ok: true }
  } catch (error) {
    translateArtifactError(error, 'write')
  }
}
