import { Schema } from 'effect'
import {
  decode,
  decodeResult,
  linearConnectionsSchema,
  linearIssueActionsSchema,
  linearIssueQuerySchema,
  mutableArray,
  mutableStruct,
  type LinearConnectionCommand,
  type LinearIssueAction,
  type LinearIssueCreate,
  type linearIssueActionsQuerySchema,
} from '@dovo/protocol'
import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { linearKeySourceSchema } from '@dovo/protocol'
import { HttpError } from '../../errors.js'

const responseSchema = mutableStruct({
  data: Schema.optional(
    mutableStruct({
      issues: mutableStruct({
        nodes: mutableArray(
          mutableStruct({
            id: Schema.String,
            identifier: Schema.String,
            title: Schema.String,
            description: Schema.NullOr(Schema.String),
            url: Schema.String,
            state: mutableStruct({ name: Schema.String }),
            assignee: Schema.optional(Schema.NullOr(mutableStruct({ name: Schema.String }))),
            priority: Schema.optional(Schema.NullOr(Schema.Number)),
            priorityLabel: Schema.optional(Schema.NullOr(Schema.String)),
            labels: Schema.optional(
              Schema.NullOr(
                mutableStruct({
                  nodes: mutableArray(mutableStruct({ name: Schema.String })),
                }),
              ),
            ),
          }),
        ),
        pageInfo: mutableStruct({
          hasNextPage: Schema.Boolean,
          endCursor: Schema.NullOr(Schema.String),
        }),
      }),
    }),
  ),
  errors: Schema.optional(mutableArray(Schema.Unknown)),
})

const query = `query DovoIssues($after: String, $filter: IssueFilter!, $first: Int!) {
  issues(first: $first, after: $after, orderBy: updatedAt, filter: $filter) {
    nodes {
      id identifier title description url state { name }
      assignee { name }
      priority priorityLabel
      labels(first: 10) { nodes { name } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`

const stateFields = mutableStruct({ id: Schema.String, name: Schema.String })
const issueActionsResponse = mutableStruct({
  data: mutableStruct({
    issue: Schema.NullOr(
      mutableStruct({
        id: Schema.String,
        state: stateFields,
        team: mutableStruct({
          key: Schema.String,
          states: mutableStruct({ nodes: mutableArray(stateFields) }),
        }),
        comments: mutableStruct({
          nodes: mutableArray(
            mutableStruct({
              id: Schema.String,
              body: Schema.String,
              user: Schema.NullOr(mutableStruct({ name: Schema.String })),
            }),
          ),
        }),
      }),
    ),
  }),
})
const issueActionsQuery = `query DovoIssueActions($id: String!) {
  issue(id: $id) {
    id state { id name } team { key states(first: 100) { nodes { id name } } }
    comments(first: 20) { nodes { id body user { name } } }
  }
}`
const updateState = `mutation DovoIssueStatus($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) { success }
}`
const createComment = `mutation DovoIssueComment($input: CommentCreateInput!) {
  commentCreate(input: $input) { success }
}`
const createIssueMutation = `mutation DovoIssueCreate($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue {
      id identifier title description url state { name }
      assignee { name }
      priority priorityLabel
      labels(first: 10) { nodes { name } }
    }
  }
}`
const firstTeamQuery = `query DovoFirstLinearTeam { teams(first: 50) { nodes { id key } } }`
const createIssueResponse = mutableStruct({
  data: mutableStruct({
    issueCreate: Schema.optional(
      mutableStruct({
        success: Schema.Boolean,
        issue: Schema.optional(
          Schema.NullOr(
            mutableStruct({
              id: Schema.String,
              identifier: Schema.String,
              title: Schema.String,
              description: Schema.optional(Schema.NullOr(Schema.String)),
              url: Schema.String,
              state: Schema.optional(Schema.NullOr(mutableStruct({ name: Schema.String }))),
              assignee: Schema.optional(Schema.NullOr(mutableStruct({ name: Schema.String }))),
              priority: Schema.optional(Schema.NullOr(Schema.Number)),
              priorityLabel: Schema.optional(Schema.NullOr(Schema.String)),
              labels: Schema.optional(
                Schema.NullOr(
                  mutableStruct({
                    nodes: mutableArray(mutableStruct({ name: Schema.String })),
                  }),
                ),
              ),
            }),
          ),
        ),
      }),
    ),
  }),
})
const firstTeamResponse = mutableStruct({
  data: mutableStruct({
    teams: mutableStruct({
      nodes: mutableArray(mutableStruct({ id: Schema.String, key: Schema.String })),
    }),
  }),
})
const mutationResponse = mutableStruct({
  data: mutableStruct({
    issueUpdate: Schema.optional(mutableStruct({ success: Schema.Boolean })),
    commentCreate: Schema.optional(mutableStruct({ success: Schema.Boolean })),
  }),
})
const latestComment = `query DovoCommentReceipt($id: String!) {
  comment(id: $id) { id body issue { id } }
}`
const commentResponse = mutableStruct({
  data: mutableStruct({
    comment: Schema.NullOr(
      mutableStruct({
        id: Schema.String,
        body: Schema.String,
        issue: Schema.NullOr(mutableStruct({ id: Schema.String })),
      }),
    ),
  }),
})

function linearReadKey() {
  return process.env.DOVO_LINEAR_API_KEY?.trim()
}

export class LinearSettings {
  private _revision = 0
  private cachedKey: string | undefined
  private keyLoaded = false
  private cachedRows?: {
    connections: unknown[]
    bindings: Array<{ repositoryId: string; connectionId: string; team: string; revision: string }>
  }
  private cachedResult?: {
    revision: number
    repoKey: string
    value: ReturnType<typeof decode<typeof linearConnectionsSchema>>
  }
  get revision() {
    return this._revision
  }
  private invalidate() {
    this._revision++
    this.cachedRows = undefined
    this.cachedResult = undefined
    this.keyLoaded = false
    this.cachedKey = undefined
  }
  constructor(private readonly db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS linear_connections (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL, revision TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS linear_bindings (
        repository_id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, team TEXT NOT NULL, revision TEXT NOT NULL
      );
    `)
  }
  connections(repositories: ReadonlySet<string>) {
    if (!this.cachedRows) {
      this.cachedRows = {
        connections: this.db
          .prepare('SELECT id, name, revision FROM linear_connections ORDER BY name,id')
          .all(),
        bindings: this.db
          .prepare<
            [],
            { repositoryId: string; connectionId: string; team: string; revision: string }
          >(
            'SELECT repository_id AS repositoryId, connection_id AS connectionId, team, revision FROM linear_bindings ORDER BY repository_id',
          )
          .all(),
      }
    }
    const repoKey =
      this.cachedRows.bindings.length === 0
        ? ''
        : this.cachedRows.bindings
            .filter((binding) => repositories.has(binding.repositoryId))
            .map((binding) => `${binding.repositoryId}:${binding.revision}`)
            .join('\0')
    if (
      this.cachedResult &&
      this.cachedResult.revision === this._revision &&
      this.cachedResult.repoKey === repoKey
    ) {
      return this.cachedResult.value
    }
    const value = decode(linearConnectionsSchema, {
      connections: this.cachedRows.connections,
      bindings: this.cachedRows.bindings.filter((binding) =>
        repositories.has(binding.repositoryId),
      ),
    })
    this.cachedResult = { revision: this._revision, repoKey, value }
    return value
  }
  private connection(id: string) {
    return this.db
      .prepare<[string], { name: string; key: string; revision: string }>(
        'SELECT name,key,revision FROM linear_connections WHERE id=?',
      )
      .get(id)
  }
  private binding(repositoryId: string) {
    return this.db
      .prepare<[string], { connectionId: string; team: string; revision: string }>(
        'SELECT connection_id AS connectionId,team,revision FROM linear_bindings WHERE repository_id=?',
      )
      .get(repositoryId)
  }
  async configure(
    command: LinearConnectionCommand,
    projects: () => ReadonlySet<string>,
    authorize: () => void,
  ) {
    const repositories = projects()
    this.db.transaction(() => {
      const remove = this.db.prepare('DELETE FROM linear_bindings WHERE repository_id=?')
      for (const { id } of this.db
        .prepare<[], { id: string }>('SELECT repository_id AS id FROM linear_bindings')
        .all())
        if (!repositories.has(id)) remove.run(id)
    })()
    switch (command.action) {
      case 'save': {
        const key = checkedKey(command.key)
        const previous = this.connection(command.id)
        if (previous?.name === command.name && previous.key === key) break
        if (previous?.revision !== command.expectedRevision)
          throw new HttpError(409, 'The Linear connection changed. Reload and try again.')
        await readLinearIssues({}, key, 1)
        authorize()
        this.db.transaction(() => {
          const current = this.connection(command.id)
          if (current?.name === command.name && current.key === key) return
          if (current?.revision !== command.expectedRevision)
            throw new HttpError(409, 'The Linear connection changed. Reload and try again.')
          if (
            !current &&
            this.db.prepare('SELECT count(*) FROM linear_connections').pluck().get() === 20
          )
            throw new HttpError(409, 'This computer can save up to 20 Linear connections.')
          this.db
            .prepare(`
            INSERT INTO linear_connections VALUES (?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name,key=excluded.key,revision=excluded.revision
          `)
            .run(command.id, command.name, key, randomUUID())
        })()
        break
      }
      case 'remove': {
        const current = this.connection(command.id)
        if (!current) break
        if (current.revision !== command.expectedRevision)
          throw new HttpError(409, 'The Linear connection changed. Reload and try again.')
        if (
          this.db
            .prepare('SELECT 1 FROM linear_bindings WHERE connection_id=? LIMIT 1')
            .get(command.id)
        )
          throw new HttpError(409, 'Remove the project bindings for this Linear connection first.')
        this.db.prepare('DELETE FROM linear_connections WHERE id=?').run(command.id)
        break
      }
      case 'bind': {
        if (!repositories.has(command.repositoryId)) throw new HttpError(404, 'Project not found.')
        if (!this.connection(command.connectionId))
          throw new HttpError(404, 'Linear connection not found.')
        const current = this.binding(command.repositoryId)
        const team = command.team.toUpperCase()
        if (current?.connectionId === command.connectionId && current.team === team) break
        if (current?.revision !== command.expectedRevision)
          throw new HttpError(409, 'The Linear project binding changed. Reload and try again.')
        if (
          !current &&
          this.db.prepare('SELECT count(*) FROM linear_bindings').pluck().get() === 100
        )
          throw new HttpError(409, 'This computer can save up to 100 Linear project bindings.')
        this.db
          .prepare(`
          INSERT INTO linear_bindings VALUES (?,?,?,?)
          ON CONFLICT(repository_id) DO UPDATE SET connection_id=excluded.connection_id,team=excluded.team,revision=excluded.revision
        `)
          .run(command.repositoryId, command.connectionId, team, randomUUID())
        break
      }
      case 'unbind': {
        const current = this.binding(command.repositoryId)
        if (!current) break
        if (current.revision !== command.expectedRevision)
          throw new HttpError(409, 'The Linear project binding changed. Reload and try again.')
        this.db
          .prepare('DELETE FROM linear_bindings WHERE repository_id=?')
          .run(command.repositoryId)
        break
      }
    }
    this.invalidate()
    return this.connections(projects())
  }
  private issueSource(
    input: Pick<typeof linearIssueQuerySchema.Type, 'repositoryId' | 'connectionId'>,
    hasProject: (id: string) => boolean,
  ) {
    const { repositoryId, connectionId } = input
    const version = (...identity: string[]) =>
      createHash('sha256').update(JSON.stringify(identity)).digest('hex')
    if (!repositoryId && !connectionId) {
      const key = this.key()
      if (!key) throw new HttpError(404, 'Linear is not configured on this computer.')
      return { key, version: version(key), current: () => this.key() === key }
    }
    if (repositoryId && connectionId)
      throw new HttpError(400, 'Choose a Linear project or a connection.')
    const binding =
      repositoryId && hasProject(repositoryId) ? this.binding(repositoryId) : undefined
    const id = binding?.connectionId ?? connectionId
    const connection = id && this.connection(id)
    if (!id || !connection) throw new HttpError(404, 'This Linear source is unavailable.')
    return {
      key: connection.key,
      team: binding?.team,
      version: version(id, connection.revision, binding?.revision ?? ''),
      current: () =>
        this.connection(id)?.revision === connection.revision &&
        (!repositoryId ||
          (hasProject(repositoryId) && this.binding(repositoryId)?.revision === binding?.revision)),
    }
  }
  async issues(input: typeof linearIssueQuerySchema.Type, hasProject: (id: string) => boolean) {
    const source = this.issueSource(input, hasProject)
    const result = await readLinearIssues(input, source.key, 25, source.team)
    if (!source.current()) throw linearSourceChanged()
    return result
  }
  async issueActions(
    input: typeof linearIssueActionsQuerySchema.Type,
    hasProject: (id: string) => boolean,
    action?: LinearIssueAction,
    authorize?: () => void,
  ) {
    const source = this.issueSource(input, hasProject)
    if (action && source.version !== action.sourceVersion) throw linearSourceChanged()
    const read = () => readIssueActions(input.issueId, source.key, source.team)
    let issue = await read()
    if (!source.current()) throw linearSourceChanged()
    if (action) {
      authorize?.()
      if (action.action === 'set-status' && issue.state.id !== action.stateId) {
        if (issue.state.id !== action.expectedStateId)
          throw new HttpError(409, 'The Linear issue status changed. Refresh and try again.', {
            mutationRejected: true,
          })
        if (!issue.team.states.nodes.some(({ id }) => id === action.stateId))
          throw new HttpError(400, 'Choose a status from this Linear team.', {
            mutationRejected: true,
          })
        const response = await linearGraphQL(source.key, updateState, {
          id: issue.id,
          input: { stateId: action.stateId },
        })
        if (!decodeResult(mutationResponse, response).data?.data.issueUpdate?.success)
          throw new HttpError(422, 'Linear could not change this issue status.')
      } else if (action.action === 'comment') {
        await postLinearComment(source.key, issue.id, action.commentId, action.body)
      }
      issue = await read()
      if (!source.current())
        throw new HttpError(
          409,
          'This Linear source changed after the action. Select it again to check the issue.',
        )
    }
    return decode(linearIssueActionsSchema, {
      sourceVersion: source.version,
      state: issue.state,
      states: issue.team.states.nodes,
      comments: issue.comments.nodes.map(({ user, ...comment }) => ({
        ...comment,
        author: user?.name ?? '',
      })),
    })
  }
  private savedKey() {
    if (!this.keyLoaded) {
      const key = this.db
        .prepare("SELECT value FROM documents WHERE id = 'linear-api-key'")
        .pluck()
        .get()
      this.cachedKey = typeof key === 'string' ? key : undefined
      this.keyLoaded = true
    }
    return this.cachedKey
  }
  key() {
    return this.savedKey() ?? linearReadKey()
  }
  source(): typeof linearKeySourceSchema.Type {
    return this.savedKey() ? 'saved' : linearReadKey() ? 'environment' : 'none'
  }
  async save(input: unknown, authorize: () => void) {
    const key = checkedKey(
      typeof input === 'object' && input !== null && 'key' in input && typeof input.key === 'string'
        ? input.key.trim()
        : '',
    )
    const previous = this.savedKey()
    await readLinearIssues({}, key, 1)
    authorize()
    if (this.savedKey() !== previous)
      throw new HttpError(409, 'The Linear key changed while testing. Try again.')
    this.db
      .prepare("INSERT OR REPLACE INTO documents (id, value) VALUES ('linear-api-key', ?)")
      .run(key)
    this.invalidate()
  }
  remove() {
    this.db.prepare("DELETE FROM documents WHERE id = 'linear-api-key'").run()
    this.invalidate()
  }
  async createIssue(input: { title: string; description: string; teamId?: string }) {
    const key = this.key()
    if (!key) throw new HttpError(400, 'Configure a Linear API key before creating Linear issues.')
    let teamId = input.teamId?.trim()
    if (!teamId) {
      const teamData = await linearGraphQL(key, firstTeamQuery, {})
      teamId = decodeResult(firstTeamResponse, teamData).data?.data.teams.nodes[0]?.id
      if (!teamId) throw new HttpError(400, 'No Linear team is available for this API key.')
    }
    const response = await linearGraphQL(key, createIssueMutation, {
      input: { teamId, title: input.title, description: input.description },
    })
    const created = decodeResult(createIssueResponse, response).data?.data.issueCreate
    if (!created?.success || !created.issue) {
      throw new HttpError(422, 'Linear could not create this issue.')
    }
    return {
      provider: 'linear' as const,
      issueId: created.issue.id,
      issueKey: created.issue.identifier,
      title: created.issue.title,
      url: created.issue.url,
      state: created.issue.state?.name,
    }
  }
  async createIssueForSource(
    input: LinearIssueCreate,
    hasProject: (id: string) => boolean,
    authorize: () => void,
  ) {
    const source = this.issueSource(input, hasProject)
    authorize()
    const teamData = await linearGraphQL(source.key, firstTeamQuery, {})
    const teams = decodeResult(firstTeamResponse, teamData).data?.data.teams.nodes ?? []
    const matchedTeam = source.team
      ? teams.find((team) => team.key.toUpperCase() === source.team!.toUpperCase())
      : teams[0]
    if (!matchedTeam) {
      throw new HttpError(
        400,
        source.team
          ? `Linear team ${source.team} is unavailable for this connection.`
          : 'No Linear team is available for this Linear source.',
      )
    }
    const response = await linearGraphQL(source.key, createIssueMutation, {
      input: {
        teamId: matchedTeam.id,
        title: input.title,
        description: input.description ?? '',
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
      },
    })
    const created = decodeResult(createIssueResponse, response).data?.data.issueCreate
    if (!created?.success || !created.issue) {
      throw new HttpError(422, 'Linear could not create this issue.')
    }
    if (!source.current()) throw linearSourceChanged()
    const labelNames = created.issue.labels?.nodes.map((node) => node.name).filter(Boolean)
    return {
      issue: {
        id: created.issue.id,
        identifier: created.issue.identifier,
        title: created.issue.title,
        url: created.issue.url,
        description: created.issue.description ?? input.description ?? '',
        status: created.issue.state?.name ?? 'Backlog',
        ...(created.issue.assignee?.name ? { assignee: created.issue.assignee.name } : {}),
        ...(typeof created.issue.priority === 'number' ? { priority: created.issue.priority } : {}),
        ...(created.issue.priorityLabel ? { priorityLabel: created.issue.priorityLabel } : {}),
        ...(labelNames?.length ? { labels: labelNames } : {}),
      },
    }
  }
}

function checkedKey(input: string) {
  const key = input.trim()
  if (!/^[!-~]{1,512}$/.test(key)) throw new HttpError(400, 'Enter a valid Linear API key.')
  return key
}

function linearSourceChanged() {
  return new HttpError(409, 'This Linear source changed. Select it again.', {
    mutationRejected: true,
  })
}

async function readIssueActions(issueId: string, key: string, team?: string) {
  const response = await linearGraphQL(key, issueActionsQuery, { id: issueId })
  const issue = decodeResult(issueActionsResponse, response).data?.data.issue
  if (!issue || issue.id !== issueId || (team && issue.team.key !== team))
    throw new HttpError(404, 'This issue is unavailable from the selected Linear source.', {
      mutationRejected: true,
    })
  return issue
}

async function postLinearComment(key: string, issueId: string, id: string, body: string) {
  const response = await linearGraphQL(key, createComment, { input: { id, issueId, body } }).catch(
    (cause: unknown) => cause,
  )
  if (decodeResult(mutationResponse, response).data?.data.commentCreate?.success) return
  const receipt = await linearGraphQL(key, latestComment, { id })
  const comment = decodeResult(commentResponse, receipt).data?.data.comment
  if (comment?.id === id && comment.issue?.id === issueId && comment.body === body) return
  if (response instanceof Error) throw response
  throw new HttpError(422, 'Linear could not post this comment.')
}

async function linearGraphQL(key: string, query: string, variables: object): Promise<unknown> {
  let response: Response
  try {
    response = await fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: { Authorization: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    throw new HttpError(502, 'Could not reach Linear. Try again.')
  }
  if (response.status === 401 || response.status === 403)
    throw new HttpError(403, 'Linear rejected this computer’s API key.')
  if (response.status === 429)
    throw new HttpError(429, 'Linear rate limit reached. Try again later.')
  if (!response.ok) throw new HttpError(502, 'Linear could not complete the request.')
  return response.json().catch(() => {
    throw new HttpError(502, 'Linear returned an invalid response.')
  })
}

export async function readLinearIssues(
  input: typeof linearIssueQuerySchema.Type,
  key = linearReadKey(),
  first = 25,
  team?: string,
) {
  if (!key) throw new HttpError(404, 'Linear is not configured on this computer.')
  const search = input.search?.trim()
  const identifier = search && /^([a-z][a-z0-9_]*)-([1-9][0-9]{0,8})$/i.exec(search)
  if (identifier && team && identifier[1].toUpperCase() !== team) return { items: [] }
  const filter = identifier
    ? { team: { key: { eq: identifier[1].toUpperCase() } }, number: { eq: Number(identifier[2]) } }
    : search
      ? { title: { containsIgnoreCase: search } }
      : {}
  const scoped = team ? { ...filter, team: { key: { eq: team } } } : filter
  const response = await linearGraphQL(key, query, {
    after: input.cursor ?? null,
    filter: scoped,
    first,
  })
  const result = decodeResult(responseSchema, response).data
  if (!result) throw new HttpError(502, 'Linear returned an invalid issue list.')
  if (result.errors?.length || !result.data)
    throw new HttpError(502, 'Linear could not read issues with this API key.')
  const { nodes, pageInfo } = result.data.issues
  return {
    items: nodes.flatMap(
      ({ state, description, assignee, priority, priorityLabel, labels, ...issue }) => {
        const url = URL.parse(issue.url)
        const labelNames = labels?.nodes.map((node) => node.name).filter(Boolean)
        return url?.origin === 'https://linear.app' &&
          !url.username &&
          !url.password &&
          (!team || issue.identifier.toUpperCase().startsWith(team + '-'))
          ? [
              {
                ...issue,
                status: state.name,
                description: description ?? '',
                ...(assignee?.name ? { assignee: assignee.name } : {}),
                ...(typeof priority === 'number' ? { priority } : {}),
                ...(priorityLabel ? { priorityLabel } : {}),
                ...(labelNames?.length ? { labels: labelNames } : {}),
              },
            ]
          : []
      },
    ),
    next: pageInfo.hasNextPage ? (pageInfo.endCursor ?? undefined) : undefined,
  }
}
