import { z } from 'zod'
import type {
  ForgeCapabilities,
  ForgeRepository,
  PullAction,
  PullActionResult,
  PullComment,
  PullCreate,
  PullDetail,
  PullSummary,
  pullLineCommentSchema,
} from '@dovo/protocol'
import type { ForgeHttp } from '../integration/forge-http.js'
import type { ForgeAdapter } from '../integration/forge-types.js'
import { HttpError } from '../../../errors.js'

const name = z
  .string()
  .regex(/^[\w~.-]+$/)
  .refine((v) => v !== '.' && v !== '..')
const person = z.object({ name: z.string(), displayName: z.string().optional() })
const repo = z.object({
  id: z.number(),
  slug: name,
  name: z.string(),
  project: z.object({ key: name }),
})
const ref = z.object({
  id: z.string(),
  displayId: z.string(),
  latestCommit: z.string().regex(/^[a-f0-9]{40,64}$/),
  repository: repo,
})
const pull = z.object({
  id: z.number(),
  title: z.string(),
  description: z.string().optional(),
  state: z.string(),
  updatedDate: z.number(),
  author: z.object({ user: person }),
  fromRef: ref,
  toRef: ref,
  reviewers: z.array(z.object({ user: person })).default([]),
})
const pageSchema = z.object({
  values: z.array(z.unknown()),
  isLastPage: z.boolean().default(true),
  nextPageStart: z.int().optional(),
})
const activity = z.object({
  comment: z.unknown().optional(),
  commentAnchor: z.object({ path: z.string(), line: z.number().optional() }).nullish(),
})
const comment = z.object({
  id: z.number(),
  author: person,
  text: z.string(),
  createdDate: z.number(),
  comments: z.array(z.unknown()).default([]),
})
const capabilities: ForgeCapabilities = {
  actions: ['comment', 'inline-comment', 'reply'],
  reviewDecisions: [],
  mergeMethods: [],
}
const author = (user: z.infer<typeof person>) => user.displayName ?? user.name

export class BitbucketDataCenter implements ForgeAdapter {
  private readonly path: string
  constructor(
    private http: ForgeHttp,
    repository: string,
  ) {
    const [project, slug] = repository.split('/')
    this.path = repository
      ? 'rest/api/1.0/projects/' + name.parse(project) + '/repos/' + name.parse(slug)
      : 'rest/api/1.0/repos'
  }
  private repositoryInfo(r: z.infer<typeof repo>): ForgeRepository {
    const base = this.http.connection.baseUrl
    const fullName = r.project.key + '/' + r.slug
    return {
      id: String(r.id),
      name: r.name,
      fullName,
      url: base + '/projects/' + r.project.key + '/repos/' + r.slug,
      cloneUrl: base + '/scm/' + fullName + '.git',
    }
  }
  private summary(p: z.infer<typeof pull>): PullSummary {
    return {
      provider: 'bitbucket',
      number: p.id,
      title: p.title,
      url: this.repositoryInfo(p.toRef.repository).url + '/pull-requests/' + p.id,
      state: p.state === 'OPEN' ? 'open' : p.state === 'MERGED' ? 'merged' : 'closed',
      draft: false,
      author: author(p.author.user),
      updatedAt: new Date(p.updatedDate).toISOString(),
      head: p.fromRef.displayId,
      base: p.toRef.displayId,
      labels: [],
    }
  }
  async repository() {
    return this.repositoryInfo(repo.parse(await this.http.json(this.path)))
  }
  async repositories(page: number) {
    const result = pageSchema.parse(
      await this.http.json('rest/api/1.0/repos?limit=50&start=' + (page - 1) * 50),
    )
    return {
      repositories: result.values.map((v) => this.repositoryInfo(repo.parse(v))),
      page,
      hasMore: !result.isLastPage,
    }
  }
  async list(state: 'open' | 'closed' | 'all', page: number) {
    const result = pageSchema.parse(
      await this.http.json(
        this.path +
          '/pull-requests?state=' +
          (state === 'open' ? 'OPEN' : 'ALL') +
          '&limit=50&start=' +
          (page - 1) * 50,
      ),
    )
    return {
      pulls: result.values
        .map((v) => this.summary(pull.parse(v)))
        .filter((p) => state !== 'closed' || p.state !== 'open'),
      page,
      hasMore: !result.isLastPage,
    }
  }
  private async current(number: number, head?: string, base?: string) {
    const p = pull.parse(await this.http.json(this.path + '/pull-requests/' + number))
    if (
      p.id !== number ||
      (head && p.fromRef.latestCommit !== head) ||
      (base && p.toRef.latestCommit !== base)
    )
      throw new HttpError(409, 'The pull request changed. Refresh first.')
    return p
  }
  async detail(number: number): Promise<PullDetail> {
    const p = await this.current(number)
    const summary = this.summary(p)
    const comments: PullComment[] = []
    const path = this.path + '/pull-requests/' + number
    const warnings: string[] = []
    try {
      let start = 0
      for (let page = 0; page < 50; page++) {
        const batch = pageSchema.parse(
          await this.http.json(path + '/activities?limit=100&start=' + start),
        )
        for (const raw of batch.values) {
          const { comment: root, commentAnchor: anchor } = activity.parse(raw)
          if (!root) continue
          const add = (value: unknown, parent?: string, threadId?: string) => {
            const entry = comment.parse(value)
            const id = String(entry.id)
            comments.push({
              id,
              threadId: threadId ?? id,
              kind: anchor ? 'inline' : 'comment',
              author: author(entry.author),
              body: entry.text,
              date: new Date(entry.createdDate).toISOString(),
              url: summary.url + '/overview?commentId=' + id,
              path: anchor?.path,
              line: anchor?.line,
              replyTo: parent,
            })
            for (const reply of entry.comments) add(reply, id, threadId ?? id)
          }
          add(root)
        }
        if (batch.isLastPage) break
        if (!batch.nextPageStart || batch.nextPageStart <= start)
          throw new Error('Invalid activity page')
        start = batch.nextPageStart
      }
    } catch {
      warnings.push(
        'Conversation: Could not read pull request activities.',
        'Inline comments: Could not read review threads.',
      )
    }
    const head = this.repositoryInfo(p.fromRef.repository)
    return {
      capabilities,
      pull: {
        ...summary,
        provider: 'bitbucket',
        connectionId: this.http.connection.id,
        headSha: p.fromRef.latestCommit,
        baseSha: p.toRef.latestCommit,
        repositoryUrl: this.repositoryInfo(p.toRef.repository).url,
        cloneUrl: head.cloneUrl,
        headCloneUrl: head.cloneUrl,
        headRef: p.fromRef.id,
        body: p.description ?? '',
        additions: null,
        deletions: null,
        changedFiles: 0,
        mergeable: null,
        reviewers: p.reviewers.map((r) => author(r.user)),
        assignees: [],
      },
      files: [],
      comments,
      checks: [],
      warnings,
    }
  }
  async comment(input: typeof pullLineCommentSchema.Type) {
    if (input.start !== input.end) throw new HttpError(400, 'Select a single line.')
    const p = await this.current(input.number, input.headSha, input.baseSha)
    const added = input.side === 'additions'
    const result = z.object({ id: z.number() }).parse(
      await this.http.json(this.path + '/pull-requests/' + input.number + '/comments', {
        method: 'POST',
        body: {
          text: input.body,
          anchor: {
            path: input.path,
            line: input.end,
            lineType: added ? 'ADDED' : 'REMOVED',
            fileType: added ? 'TO' : 'FROM',
            diffType: 'EFFECTIVE',
          },
        },
      }),
    )
    return { url: this.summary(p).url + '/overview?commentId=' + result.id }
  }
  async act(input: PullAction): Promise<PullActionResult> {
    if (input.action !== 'comment' && input.action !== 'reply')
      throw new HttpError(400, 'This Bitbucket Data Center operation is unavailable.')
    const p = await this.current(input.number, input.headSha)
    await this.http.json(this.path + '/pull-requests/' + input.number + '/comments', {
      method: 'POST',
      body: {
        text: input.body,
        ...(input.action === 'reply'
          ? { parent: { id: z.coerce.number().int().positive().parse(input.commentId) } }
          : {}),
      },
    })
    return { status: 'updated', number: p.id, url: this.summary(p).url }
  }
  async create(_input: PullCreate): Promise<PullActionResult> {
    throw new HttpError(400, 'Create the pull request in Bitbucket Data Center.')
  }
}
