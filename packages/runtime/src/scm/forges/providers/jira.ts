import { jiraRead } from '../../../retrieval/request.js'
import { retrievalContext, type RetrievalHook } from '../../../retrieval/context.js'
import { createHash } from 'node:crypto'
import { captureJiraContext, type JiraCliContext } from './jira-context.js'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { markdownToAdf } from 'marklassian'
import { mutableStruct, mutableArray, CoercedNumber } from '@dovo/protocol'
import { urlSchema, decodeResult, decode, minValue, maxValue } from '@dovo/protocol'
import { Schema } from 'effect'
import { createRequire } from 'node:module'
import Ajv from 'ajv-draft-04'
import { fromADF } from 'mdast-util-from-adf'
import { toMarkdown } from 'mdast-util-to-markdown'
import { gfmToMarkdown } from 'mdast-util-gfm'
import type {
  JiraBinding,
  JiraIssueFilters,
  ForgeIssue,
  ForgeIssueSection,
  ForgeIssueDetail,
  ForgeIssueCreate,
  ForgeIssueAction,
  ForgeWorkOptions,
  ForgePipelineAction,
} from '@dovo/protocol'
import {
  jiraBindingSchema,
  jiraProjectsSchema,
  jiraIssueFiltersSchema,
  jiraBoardsSchema,
  jiraSprintsSchema,
  jiraNumericId,
} from '@dovo/protocol'
import type { ForgeWorkProvider } from '../../work/forge-work-types.js'
import { runForgeCli } from '../integration/forge-cli.js'
import { HttpError } from '../../../errors.js'
const require = createRequire(import.meta.url)
const adfRequire = createRequire(require.resolve('mdast-util-from-adf'))
const validateADF = new Ajv({
  strict: false,
}).compile<Parameters<typeof fromADF>[0]>(
  adfRequire('@atlaskit/adf-schema/json-schema/v1/full.json'),
)
export function jiraMarkdown(value: unknown) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (!validateADF(value))
    throw new HttpError(502, 'Jira returned an invalid rich-text document. Open this item in Jira.')
  try {
    return toMarkdown(fromADF(value), {
      extensions: [gfmToMarkdown()],
    })
  } catch {
    throw new HttpError(
      502,
      'This Jira document contains unsupported rich content. Open this item in Jira.',
    )
  }
}
const person = mutableStruct({
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
  accountId: Schema.optional(Schema.NullOr(Schema.String)),
})
const projectSchema = mutableStruct({
  key: Schema.String,
  self: urlSchema(),
  issueTypes: Schema.optional(
    Schema.NullOr(
      mutableArray(
        mutableStruct({
          name: Schema.String,
          subtask: Schema.optional(Schema.Boolean),
        }),
      ),
    ),
  ),
})
export type JiraVerifiedProject = Schema.Schema.Type<typeof projectSchema>
export type JiraProjectCache = Map<string, { project: JiraVerifiedProject; verifiedAt: number }>
const JIRA_PROJECT_VERIFY_TTL = 5 * 60_000

function parseCliJson(output: string): unknown {
  const trimmed = output.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    throw new HttpError(
      502,
      'Jira CLI returned an unreadable response. Refresh or open this item in Jira.',
    )
  }
}
function jiraAccountSite(status: string) {
  const site = /^\s*Site:\s*(\S+)\s*$/m.exec(status)?.[1]
  const parsed = decodeResult(
    jiraBindingSchema.fields.site,
    site?.startsWith('https://') ? site : site ? `https://${site}` : undefined,
  )
  if (!parsed.success)
    throw new HttpError(
      502,
      'Could not identify the signed-in Jira site. Run acli jira auth login on this runtime, then try again.',
    )
  return new URL(parsed.data).origin
}
export async function listJiraProjects(
  executable: string,
  cwd?: string,
  run: typeof runForgeCli = runForgeCli,
) {
  const context = await captureJiraContext(executable, run, cwd)
  try {
    const status = await run(executable, ['jira', 'auth', 'status'], undefined, cwd, context.env)
    const site = jiraAccountSite(status)
    const email = /^\s*Email:\s*(\S+)\s*$/m.exec(status)?.[1]
    if (!email)
      throw new HttpError(
        409,
        'Could not verify the signed-in Jira account. Refresh the runtime login before browsing projects.',
      )
    await context.accountId(site, email)
    const projects =
      decode(
        Schema.NullOr(
          mutableArray(
            mutableStruct({
              key: Schema.String,
              name: Schema.String,
            }),
          ),
        ),
        parseCliJson(
          await run(
            executable,
            ['jira', 'project', 'list', '--limit', '201', '--json'],
            undefined,
            cwd,
            context.env,
          ),
        ),
      ) ?? []
    return decode(jiraProjectsSchema, {
      site,
      projects: projects.slice(0, 200),
      truncated: projects.length > 200,
    })
  } finally {
    await context.close()
  }
}

// ADF extensions are common (status pills, media, panels, checklists, smart links).
// Preserve full Markdown structure when the strict schema converter rejects a node;
// never flatten the whole ticket into backslash-escaped plain text.
type AdfNode = {
  type?: string
  text?: string
  marks?: Array<{ type?: string; attrs?: Record<string, unknown> }>
  attrs?: Record<string, unknown>
  content?: unknown[]
}

function asAdfNode(value: unknown): AdfNode | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as AdfNode
}

function applyAdfMarks(text: string, marks: AdfNode['marks']): string {
  if (!marks?.length || !text) return text
  let result = text
  for (const mark of marks) {
    switch (mark.type) {
      case 'code':
        result = '`' + result.replace(/`/g, '\\`') + '`'
        break
      case 'strong':
        result = `**${result}**`
        break
      case 'em':
        result = `*${result}*`
        break
      case 'strike':
        result = `~~${result}~~`
        break
      case 'link': {
        const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href : ''
        if (href && /^https?:\/\//i.test(href)) result = `[${result}](${href})`
        break
      }
      default:
        break
    }
  }
  return result
}

function renderAdfInline(nodes: unknown[] | undefined): string {
  if (!nodes?.length) return ''
  return nodes
    .map((entry) => {
      if (typeof entry === 'string') return entry
      const node = asAdfNode(entry)
      if (!node) return ''
      switch (node.type) {
        case 'text':
          return applyAdfMarks(node.text ?? '', node.marks)
        case 'hardBreak':
          return '\n'
        case 'mention': {
          const name = typeof node.attrs?.text === 'string' ? node.attrs.text : ''
          return name ? (name.startsWith('@') ? name : `@${name}`) : ''
        }
        case 'status':
          return typeof node.attrs?.text === 'string' ? node.attrs.text : ''
        case 'emoji':
          return (
            (typeof node.attrs?.text === 'string' && node.attrs.text) ||
            (typeof node.attrs?.shortName === 'string' ? node.attrs.shortName : '')
          )
        case 'date': {
          const ts = Number(node.attrs?.timestamp)
          if (Number.isFinite(ts) && ts > 0) return new Date(ts).toISOString().slice(0, 10)
          return typeof node.attrs?.timestamp === 'string' ? node.attrs.timestamp : ''
        }
        case 'inlineCard':
        case 'blockCard':
        case 'embedCard': {
          const url = typeof node.attrs?.url === 'string' ? node.attrs.url : ''
          return url && /^https?:\/\//i.test(url) ? `[${url}](${url})` : url
        }
        case 'mediaInline':
        case 'media': {
          const alt =
            (typeof node.attrs?.alt === 'string' && node.attrs.alt) ||
            (typeof node.attrs?.title === 'string' && node.attrs.title) ||
            ''
          return alt ? `_[Attachment: ${alt}]_` : '_[Attachment]_'
        }
        default: {
          const text =
            node.text ??
            (typeof node.attrs?.text === 'string' ? node.attrs.text : undefined) ??
            (typeof node.attrs?.title === 'string' ? node.attrs.title : undefined) ??
            (typeof node.attrs?.url === 'string' ? node.attrs.url : undefined)
          if (text) return text
          return renderAdfInline(node.content)
        }
      }
    })
    .join('')
}

function renderAdfTable(rows: unknown[] | undefined): string {
  if (!rows?.length) return ''
  const parsedRows: string[][] = []
  for (const rowEntry of rows) {
    const row = asAdfNode(rowEntry)
    if (!row?.content?.length) continue
    const cells = row.content.map((cellEntry) => {
      const cell = asAdfNode(cellEntry)
      return renderAdfBlocks(cell?.content, '').replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim()
    })
    if (cells.length) parsedRows.push(cells)
  }
  if (!parsedRows.length) return ''
  const width = Math.max(...parsedRows.map((row) => row.length))
  const pad = (row: string[]) => Array.from({ length: width }, (_, i) => row[i] ?? '')
  const header = pad(parsedRows[0]!)
  const divider = Array.from({ length: width }, () => '---')
  const body = parsedRows.slice(1).map(pad)
  return [
    `| ${header.join(' | ')} |`,
    `| ${divider.join(' | ')} |`,
    ...body.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n')
}

function renderAdfBlocks(nodes: unknown[] | undefined, indent = ''): string {
  if (!nodes?.length) return ''
  const blocks: string[] = []
  for (const entry of nodes) {
    if (typeof entry === 'string') {
      if (entry.trim()) blocks.push(`${indent}${entry}`)
      continue
    }
    const node = asAdfNode(entry)
    if (!node) continue
    switch (node.type) {
      case 'paragraph': {
        const line = renderAdfInline(node.content).trimEnd()
        if (line)
          blocks.push(
            line
              .split('\n')
              .map((part) => `${indent}${part}`)
              .join('\n'),
          )
        break
      }
      case 'heading': {
        const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 2))
        const text = renderAdfInline(node.content).trim()
        if (text) blocks.push(`${indent}${'#'.repeat(level)} ${text}`)
        break
      }
      case 'codeBlock': {
        const lang = typeof node.attrs?.language === 'string' ? node.attrs.language.trim() : ''
        const code = (node.content ?? []).map((child) => asAdfNode(child)?.text ?? '').join('')
        blocks.push(`${indent}\`\`\`${lang}\n${code}\n${indent}\`\`\``)
        break
      }
      case 'blockquote': {
        const inner = renderAdfBlocks(node.content, '')
        if (inner)
          blocks.push(
            inner
              .split('\n')
              .map((line) => `${indent}> ${line}`)
              .join('\n'),
          )
        break
      }
      case 'panel': {
        const panelType =
          typeof node.attrs?.panelType === 'string' ? node.attrs.panelType.toUpperCase() : 'NOTE'
        const inner = renderAdfBlocks(node.content, '')
        if (inner) {
          const lines = inner.split('\n')
          lines[0] = `**${panelType}:** ${lines[0]}`
          blocks.push(lines.map((line) => `${indent}> ${line}`).join('\n'))
        }
        break
      }
      case 'expand':
      case 'nestedExpand': {
        const title = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : ''
        const inner = renderAdfBlocks(node.content, indent)
        if (title && inner) blocks.push(`${indent}**${title}**\n\n${inner}`)
        else if (title) blocks.push(`${indent}**${title}**`)
        else if (inner) blocks.push(inner)
        break
      }
      case 'bulletList': {
        const items = (node.content ?? [])
          .map((item) => renderAdfBlocks(asAdfNode(item)?.content, ''))
          .filter(Boolean)
          .map((text) => {
            const [first, ...rest] = text.split('\n')
            return [`${indent}- ${first}`, ...rest.map((line) => `${indent}  ${line}`)].join('\n')
          })
        if (items.length) blocks.push(items.join('\n'))
        break
      }
      case 'orderedList': {
        const start = Number(node.attrs?.order) || 1
        const items = (node.content ?? [])
          .map((item) => renderAdfBlocks(asAdfNode(item)?.content, ''))
          .filter(Boolean)
          .map((text, index) => {
            const [first, ...rest] = text.split('\n')
            return [
              `${indent}${start + index}. ${first}`,
              ...rest.map((line) => `${indent}   ${line}`),
            ].join('\n')
          })
        if (items.length) blocks.push(items.join('\n'))
        break
      }
      case 'taskList':
      case 'decisionList': {
        const items = (node.content ?? [])
          .map((entry) => {
            const item = asAdfNode(entry)
            if (!item) return ''
            const checked = item.attrs?.state === 'DONE' || item.attrs?.state === 'DECIDED'
            const text = renderAdfInline(item.content).trim()
            return text ? `${indent}- [${checked ? 'x' : ' '}] ${text}` : ''
          })
          .filter(Boolean)
        if (items.length) blocks.push(items.join('\n'))
        break
      }
      case 'rule':
        blocks.push(`${indent}---`)
        break
      case 'table': {
        const table = renderAdfTable(node.content)
        if (table) blocks.push(table)
        break
      }
      case 'mediaSingle':
      case 'mediaGroup': {
        const label = renderAdfInline(node.content).trim() || '_[Attachment]_'
        blocks.push(`${indent}${label}`)
        break
      }
      case 'blockCard':
      case 'embedCard': {
        const card = renderAdfInline([node]).trim()
        if (card) blocks.push(`${indent}${card}`)
        break
      }
      default: {
        const nested = node.content?.length
          ? renderAdfBlocks(node.content, indent) || renderAdfInline(node.content)
          : renderAdfInline([node])
        if (nested.trim()) blocks.push(nested.trim())
        break
      }
    }
  }
  return blocks.join('\n\n')
}

function adfToMarkdownFallback(value: unknown): string {
  if (typeof value === 'string') return value
  const root = asAdfNode(value)
  if (!root) return ''
  if (root.type === 'doc') return renderAdfBlocks(root.content).trim()
  return renderAdfBlocks([root]).trim()
}

function renderJiraBody(value: unknown) {
  try {
    return {
      body: jiraMarkdown(value),
    }
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return {
      body: adfToMarkdownFallback(value),
      bodyNotice:
        'Some rich content is shown in simplified form. Open in Jira to see attachments and app content. Editing the description replaces that rich content.',
    }
  }
}
const rawComment = mutableStruct({
  id: Schema.String,
  body: Schema.Unknown,
  author: Schema.optional(Schema.NullOr(person)),
  created: Schema.String,
})
function normalizeComment(c: typeof rawComment.Type) {
  const rendered = renderJiraBody(c.body)
  return {
    id: c.id,
    body:
      rendered.body +
      (rendered.bodyNotice
        ? '\n\n_Some rich content is shown as text. Open in Jira for the original comment._'
        : ''),
    author: c.author?.displayName ?? 'Deleted user',
    createdAt: c.created,
    bodyFormat: 'markdown' as const,
  }
}
const rawIssue = mutableStruct({
  id: Schema.String,
  key: Schema.String,
  self: urlSchema(),
  fields: mutableStruct({
    summary: Schema.String,
    description: Schema.optional(Schema.Unknown),
    status: mutableStruct({
      name: Schema.String,
      statusCategory: Schema.optional(Schema.NullOr(mutableStruct({ key: Schema.String }))),
    }),
    issuetype: Schema.optional(
      Schema.NullOr(
        mutableStruct({
          name: Schema.String,
        }),
      ),
    ),
    priority: Schema.optional(Schema.NullOr(mutableStruct({ name: Schema.String }))),
    creator: Schema.optional(Schema.NullOr(person)),
    assignee: Schema.optional(Schema.NullOr(person)),
    labels: Schema.optional(Schema.NullOr(mutableArray(Schema.String))),
    updated: Schema.optional(Schema.NullOr(Schema.String)),
    comment: Schema.optional(
      Schema.NullOr(
        mutableStruct({
          comments: Schema.optional(Schema.NullOr(mutableArray(rawComment))),
          total: Schema.Number.pipe(Schema.check(Schema.isFinite())),
        }),
      ),
    ),
  }),
})

export function jiraOffset(cursor?: string) {
  return decode(
    maxValue(
      minValue(
        CoercedNumber.pipe(
          Schema.check(Schema.isInt()),
          Schema.check(
            Schema.isBetween({
              minimum: Number.MIN_SAFE_INTEGER,
              maximum: Number.MAX_SAFE_INTEGER,
            }),
          ),
        ),
        0,
      ),
      9990,
    ),
    cursor ?? '0',
  )
}
export function jiraIssuePage<T>(rows: readonly T[], offset: number) {
  return {
    items: rows.slice(offset, offset + 30),
    next: rows.length > offset + 30 && offset + 30 <= 9990 ? String(offset + 30) : undefined,
  }
}
export class JiraWork implements ForgeWorkProvider {
  retrieval?: RetrievalHook
  async retrievalReader() {
    return createHash('sha256')
      .update(JSON.stringify(['jira', new URL(this.binding.site).origin, await this.identity()]))
      .digest('hex')
  }
  async sharedRead(args: string[]) {
    if (!jiraRead(args)) throw new HttpError(400, 'Only Jira reads may be shared')
    return this.execute(args)
  }
  private context?: Promise<JiraCliContext>
  private closeRequested = false
  private leases = 1
  private account?: Promise<string>
  private verified?: Promise<JiraVerifiedProject>
  private accountFresh = false
  private forceProjectVerify = false
  constructor(
    private executable: string,
    readonly binding: JiraBinding,
    private run: typeof runForgeCli = runForgeCli,
    private cwd?: string,
    private validateSource?: () => void,
    private projectCache?: JiraProjectCache,
  ) {
    this.binding = decode(jiraBindingSchema, binding)
  }
  private async execute(args: string[]) {
    if (this.leases === 0)
      throw new HttpError(409, 'The Jira operation ended. Refresh before continuing.')
    this.validateSource?.()
    const context = await (this.context ??= captureJiraContext(this.executable, this.run, this.cwd))
    this.validateSource?.()
    const dataCommand =
      args[0] === 'jira' && ['workitem', 'board', 'sprint'].includes(args[1] ?? '')
    if (dataCommand) {
      await this.verify()
      if (!this.accountFresh) await this.assertAccount(true)
    }
    const load = () => this.run(this.executable, args, undefined, this.cwd, context.env)
    let result: string
    if (dataCommand) this.accountFresh = false
    if (this.retrieval?.active() && dataCommand && !retrievalContext()?.local) {
      const reader = await this.retrievalReader()
      const instance = new URL(this.binding.site).origin
      if (jiraRead(args))
        result = await this.retrieval.read(
          { provider: 'jira', instance, project: this.binding.project, reader, args },
          load,
        )
      else {
        await this.retrieval.invalidate('jira', instance, reader)
        try {
          result = await load()
        } finally {
          await this.retrieval.invalidate('jira', instance, reader)
        }
      }
    } else result = await load()
    if (dataCommand) await this.assertAccount(true)
    this.validateSource?.()
    return result
  }
  /** Background cache refreshes retain their captured configuration until the load settles. */
  retain() {
    if (this.leases === 0)
      throw new HttpError(409, 'The Jira operation ended. Refresh before continuing.')
    this.leases++
    let released = false
    return async () => {
      if (released) return
      released = true
      await this.release()
    }
  }
  private async release() {
    this.leases--
    if (this.leases === 0 && this.context) {
      // A failed capture cleans itself up. Do not mask the original verification error.
      const context = await this.context.catch(() => undefined)
      await context?.close()
    }
  }
  async close() {
    if (this.closeRequested) return
    this.closeRequested = true
    await this.release()
  }
  private async json(args: string[]) {
    return parseCliJson(await this.execute(['jira', ...args, '--json']))
  }
  async verify() {
    return (this.verified ??= this.verifyProject())
  }
  private async verifyProject() {
    this.account ??= this.execute(['jira', 'auth', 'status'])
    const status = await this.account
    const origin = new URL(this.binding.site).origin
    if (jiraAccountSite(status) !== origin)
      throw new HttpError(
        409,
        'The active acli account points to another Jira site. Switch the CLI account on the runtime, then refresh.',
      )
    // The context already loaded renewal state before this first authenticated status.
    // Verify the returned site/email against the exact captured account before API reads.
    const identity = await this.accountIdentity(status)
    this.accountFresh = true
    const context = await this.context
    const cacheKey =
      this.projectCache && !this.forceProjectVerify
        ? JSON.stringify([
            this.executable,
            origin,
            identity,
            this.binding.project,
            context?.revision?.() ?? '',
          ])
        : undefined
    if (cacheKey) {
      const cached = this.projectCache?.get(cacheKey)
      if (cached && Date.now() - cached.verifiedAt < JIRA_PROJECT_VERIFY_TTL) return cached.project
    }
    const project = decode(
      projectSchema,
      await this.json(['project', 'view', '--key', this.binding.project]),
    )
    if (project.key !== this.binding.project)
      throw new HttpError(409, 'Jira returned a different project. Refresh before continuing.')
    if (cacheKey && this.projectCache) {
      this.projectCache.delete(cacheKey)
      this.projectCache.set(cacheKey, { project, verifiedAt: Date.now() })
      while (this.projectCache.size > 64) {
        const oldest = this.projectCache.keys().next().value
        if (oldest === undefined) break
        this.projectCache.delete(oldest)
      }
    }
    // OAuth responses use Atlassian's gateway in `self`, not the customer's site.
    // The authenticated account above is the authority; `self` is never requested.
    return project
  }
  async identity() {
    await this.verify()
    return this.accountIdentity(await this.account!)
  }
  private async accountIdentity(status: string) {
    const email = /^\s*Email:\s*(\S+)\s*$/m.exec(status)?.[1]?.toLowerCase()
    if (!email)
      throw new HttpError(
        409,
        'Could not verify the signed-in Jira account. Check acli jira auth status on the runtime and refresh.',
      )
    const context = await this.context
    if (!context)
      throw new HttpError(
        409,
        'The Jira account configuration is unavailable. Refresh before continuing.',
      )
    return JSON.stringify([
      jiraAccountSite(status),
      await context.accountId(jiraAccountSite(status), email),
    ])
  }
  async assertAccount(force = false) {
    await this.verify()
    if (!force && this.accountFresh) return
    const current = await this.execute(['jira', 'auth', 'status'])
    if (
      (await this.accountIdentity(current)) !== (await this.accountIdentity(await this.account!))
    ) {
      this.account = undefined
      this.verified = undefined
      this.accountFresh = false
      throw new HttpError(
        409,
        'The active Jira site or account changed. Refresh before continuing.',
      )
    }
    this.accountFresh = true
  }
  private async requirePinnedWrite() {
    // A previous detail verification never authorizes a write. Recheck the same captured
    // context freshly, then leave all mutation commands pinned to it.
    this.account = undefined
    this.verified = undefined
    this.accountFresh = false
    this.forceProjectVerify = true
    await this.verify()
    await this.identity()
  }
  async revision() {
    await this.identity()
    const context = await this.context
    return context?.revision?.() ?? ''
  }
  async options(): Promise<ForgeWorkOptions> {
    const project = await this.verify()
    return {
      provider: 'jira',
      issues: true,
      issueNotice:
        'Jira Cloud · ' +
        this.binding.project +
        '. Uses the configured Jira account on this runtime. Rich text is preserved unless you edit the description.',
      issueTypes: (project.issueTypes ?? []).filter((v) => !v.subtask).map((v) => v.name),
      issueStates: [],
      issueSearch: true,
      assignees: true,
      labels: true,
      pipelines: false,
      pipelineActions: [],
    }
  }
  private check(raw: Pick<typeof rawIssue.Type, 'key'>) {
    if (!raw.key.startsWith(this.binding.project + '-'))
      throw new HttpError(409, 'Jira returned an item outside the selected project')
  }
  private key(value: string) {
    const key = decode(
      Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z][A-Z0-9_]*-\d+$/))),
      value,
    )
    if (!key.startsWith(this.binding.project + '-'))
      throw new HttpError(400, 'The Jira issue belongs to another project')
    return key
  }
  private normalize(raw: Pick<typeof rawIssue.Type, 'key' | 'fields'>): ForgeIssue {
    this.check(raw)
    return {
      id: raw.key,
      title: raw.fields.summary,
      ...renderJiraBody(raw.fields.description),
      state: raw.fields.status.name,
      statusCategory:
        raw.fields.status.statusCategory?.key === 'new'
          ? 'todo'
          : raw.fields.status.statusCategory?.key === 'indeterminate'
            ? 'in-progress'
            : raw.fields.status.statusCategory?.key === 'done'
              ? 'done'
              : undefined,
      type: raw.fields.issuetype?.name ?? 'Task',
      ...(raw.fields.priority ? { priority: raw.fields.priority.name } : {}),
      url: new URL('/browse/' + raw.key, this.binding.site).href,
      author: raw.fields.creator?.displayName ?? '',
      assignees: raw.fields.assignee
        ? [raw.fields.assignee.accountId ?? raw.fields.assignee.displayName ?? ''].filter(Boolean)
        : [],
      assigneeNames: raw.fields.assignee?.displayName ? [raw.fields.assignee.displayName] : [],
      labels: raw.fields.labels ?? [],
      // ACLI search cannot request `updated`; detail reads provide the real revision.
      updatedAt: raw.fields.updated ?? '',
      revision: raw.fields.updated ?? '',
      bodyFormat: 'markdown',
    }
  }
  async issues(state: string, cursor?: string, query?: string, jiraFilters?: JiraIssueFilters) {
    const offset = jiraOffset(cursor)
    const rows = await this.issueRows(state, query, offset + 31, jiraFilters)
    return jiraIssuePage(rows, offset)
  }
  async boards() {
    await this.verify()
    const page = decode(
      mutableStruct({
        values: Schema.optional(
          Schema.NullOr(
            mutableArray(
              mutableStruct({
                id: Schema.Number,
                name: Schema.String,
                type: Schema.String,
              }),
            ),
          ),
        ),
        isLast: Schema.optional(Schema.Boolean),
      }),
      await this.json([
        'board',
        'search',
        '--project',
        this.binding.project,
        '--limit',
        '201',
        '--order-by',
        'name',
      ]),
    )
    const values = page.values ?? []
    const normalizeBoardType = (value: string): 'scrum' | 'kanban' | 'simple' =>
      value === 'scrum' || value === 'kanban' || value === 'simple' ? value : 'simple'
    return decode(jiraBoardsSchema, {
      boards: values
        .slice(0, 200)
        .map((board) => ({ ...board, id: String(board.id), type: normalizeBoardType(board.type) })),
      truncated: page.isLast === false || values.length > 200,
    })
  }
  async sprints(boardId: string, closed = false) {
    const board = decode(jiraNumericId, boardId)
    const boards = await this.boards()
    const selected = boards.boards.find((value) => value.id === board)
    if (!selected) throw new HttpError(400, 'Choose a board from this Jira project.')
    if (selected.type === 'kanban')
      return decode(jiraSprintsSchema, { board, sprints: [], truncated: false })
    const page = decode(
      mutableStruct({
        sprints: Schema.optional(
          Schema.NullOr(
            mutableArray(
              mutableStruct({
                id: Schema.Number,
                name: Schema.String,
                state: Schema.Literals(['active', 'future', 'closed']),
                startDate: Schema.optional(Schema.NullOr(Schema.String)),
                endDate: Schema.optional(Schema.NullOr(Schema.String)),
                goal: Schema.optional(Schema.NullOr(Schema.String)),
              }),
            ),
          ),
        ),
        isLast: Schema.optional(Schema.Boolean),
      }),
      await this.json([
        'board',
        'list-sprints',
        '--id',
        board,
        '--state',
        closed ? 'closed' : 'active,future',
        '--limit',
        '101',
      ]),
    )
    const sprints = page.sprints ?? []
    return decode(jiraSprintsSchema, {
      board,
      sprints: sprints.slice(0, 100).map((sprint) => ({
        id: String(sprint.id),
        name: sprint.name,
        state: sprint.state,
        ...(sprint.startDate ? { startDate: sprint.startDate } : {}),
        ...(sprint.endDate ? { endDate: sprint.endDate } : {}),
        ...(sprint.goal ? { goal: sprint.goal } : {}),
      })),
      truncated: page.isLast === false || sprints.length > 100,
    })
  }
  /** The newest `limit` matching issues in the server's order. ACLI exposes a result limit but
   * no page token, so pages are slices of one prefix read. */
  async issueRows(state: string, query?: string, limit = 31, jiraFilters?: JiraIssueFilters) {
    const filters = decode(jiraIssueFiltersSchema, jiraFilters ?? {})
    await this.verify()
    const status =
      state === 'all'
        ? ''
        : state === 'open'
          ? ' AND statusCategory != Done'
          : state === 'closed'
            ? ' AND statusCategory = Done'
            : ` AND status = ${JSON.stringify(state)}`
    const text = query?.trim()
    const clauses: string[] = []
    if (filters.assignee === 'mine') clauses.push('assignee = currentUser()')
    if (filters.assignee === 'unassigned') clauses.push('assignee IS EMPTY')
    for (const [field, value] of [
      ['priority', filters.priority],
      ['issuetype', filters.type],
      ['labels', filters.label],
      ['"Team"', filters.team],
      ['component', filters.component],
      ['fixVersion', filters.release],
    ]) {
      if (value !== undefined) clauses.push(`${field} = ${JSON.stringify(value)}`)
    }
    if (filters.sprint === 'active') clauses.push('sprint IN openSprints()')
    else if (filters.sprint === 'future') clauses.push('sprint IN futureSprints()')
    else if (filters.sprint === 'none') clauses.push('sprint IS EMPTY')
    else if (filters.sprint) clauses.push(`sprint = ${filters.sprint}`)
    if (filters.statusCategory) {
      const category = { todo: 'To Do', 'in-progress': 'In Progress', done: 'Done' }[
        filters.statusCategory
      ]
      clauses.push(`statusCategory = ${JSON.stringify(category)}`)
    }
    const structured = clauses.map((clause) => ` AND ${clause}`).join('')
    const search = !text
      ? ''
      : /^[A-Z][A-Z0-9_]*-\d+$/i.test(text)
        ? ` AND key = ${JSON.stringify(text.toUpperCase())}`
        : ` AND text ~ ${JSON.stringify('"' + text.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, '\\$&') + '"')}`
    const order =
      filters.orderBy === 'rank'
        ? 'Rank ASC, key ASC'
        : filters.orderBy === 'title'
          ? 'summary ASC, key ASC'
          : 'updated DESC, key DESC'
    const jql = `project = ${this.binding.project}${status}${search}${structured} ORDER BY ${order}`
    const fields = 'key,summary,description,status,issuetype,priority,creator,assignee,labels'
    // The CLI has no board issue endpoint or saved-filter/configuration read. Only its
    // sprint endpoint can enforce a saved board's filter; never invent `board = id` JQL.
    if (filters.board && filters.sprint && /^\d+$/.test(filters.sprint)) {
      const page = decode(
        mutableStruct({
          // ACLI's sprint projection omits the REST issue id/self envelope.
          issues: Schema.optional(
            Schema.NullOr(
              mutableArray(
                mutableStruct({ key: rawIssue.fields.key, fields: rawIssue.fields.fields }),
              ),
            ),
          ),
          startAt: Schema.optional(Schema.Number),
        }),
        await this.json([
          'sprint',
          'list-workitems',
          '--paginate',
          '--board',
          filters.board,
          '--sprint',
          filters.sprint,
          '--jql',
          jql,
          '--limit',
          String(Math.min(limit, 10021)),
          '--fields',
          fields,
        ]),
      )
      if ((page.startAt ?? 0) !== 0)
        throw new HttpError(502, 'Jira returned an unexpected sprint page')
      return (page.issues ?? []).map((value) => this.normalize(value))
    }
    const result = await this.json([
      'workitem',
      'search',
      '--jql',
      jql,
      '--limit',
      String(Math.min(limit, 10021)),
      '--fields',
      fields,
    ])
    return (decode(Schema.NullOr(mutableArray(rawIssue)), result) ?? []).map((v) =>
      this.normalize(v),
    )
  }
  private async raw(id: string, comments = true) {
    await this.verify()
    const value = decode(
      rawIssue,
      await this.json([
        'workitem',
        'view',
        this.key(id),
        '--fields',
        'key,summary,description,status,issuetype,priority,creator,assignee,labels,updated' +
          (comments ? ',comment' : ''),
      ]),
    )
    this.check(value)
    if (!value.fields.updated)
      throw new HttpError(
        502,
        'Jira did not return the issue revision. Refresh before making changes.',
      )
    return value
  }
  private async rawUpdated(id: string) {
    await this.verify()
    const value = decode(
      mutableStruct({
        key: Schema.String,
        fields: mutableStruct({
          updated: Schema.optional(Schema.NullOr(Schema.String)),
        }),
      }),
      await this.json(['workitem', 'view', this.key(id), '--fields', 'key,updated']),
    )
    this.check(value)
    return value.fields.updated ?? ''
  }
  async issue(id: string, cursor?: string, section?: ForgeIssueSection): Promise<ForgeIssueDetail> {
    const raw = await this.raw(id, section === undefined)
    const issue = this.normalize(raw)
    if (section === 'overview') return { issue, comments: [] }
    if (section === 'discussion') {
      const offset = jiraOffset(cursor)
      // ACLI has no offset flag. Read a bounded prefix and slice it; never fetch all comments.
      const page = decode(
        mutableStruct({
          comments: Schema.optional(Schema.NullOr(mutableArray(rawComment))),
          total: Schema.Number.pipe(
            Schema.check(Schema.isInt()),
            Schema.check(Schema.isGreaterThanOrEqualTo(0)),
          ),
          startAt: Schema.optional(Schema.Number),
        }),
        await this.json([
          'workitem',
          'comment',
          'list',
          '--key',
          this.key(id),
          '--limit',
          String(offset + 31),
          '--order',
          '+created',
        ]),
      )
      if ((page.startAt ?? 0) !== 0)
        throw new HttpError(502, 'Jira returned an unexpected discussion page')
      const latestUpdated = await this.rawUpdated(id)
      if (latestUpdated !== raw.fields.updated)
        throw new HttpError(
          409,
          'This issue changed while discussion was loading. Refresh the issue.',
        )
      const comments = page.comments ?? []
      const end = offset + 30
      const hasMore = page.total > end && comments.length > end
      return {
        issue,
        comments: comments.slice(offset, end).map(normalizeComment),
        next: hasMore && end <= 9990 ? String(end) : undefined,
        ...(page.total > Math.min(end, comments.length) && (!hasMore || end > 9990)
          ? {
              discussionNotice:
                'More comments are available in Jira. Open on server to view the full discussion.',
            }
          : {}),
      }
    }
    // Preserve the response contract for older clients and mutation callers.
    const embeddedComments = raw.fields.comment?.comments ?? []
    return {
      issue,
      comments: embeddedComments.map(normalizeComment),
      ...(raw.fields.comment && raw.fields.comment.total > embeddedComments.length
        ? {
            discussionNotice:
              'More comments are available in Jira. Open on server to view the full discussion.',
          }
        : {}),
    }
  }
  private async withText(value: string, run: (file: string) => Promise<void>) {
    const directory = await mkdtemp(path.join(tmpdir(), 'dovo-jira-'))
    try {
      const file = path.join(directory, 'content.json')
      await writeFile(file, JSON.stringify(markdownToAdf(value)), {
        mode: 0o600,
      })
      await run(file)
    } finally {
      await rm(directory, {
        recursive: true,
        force: true,
      })
    }
  }
  async createIssue(input: ForgeIssueCreate) {
    await this.requirePinnedWrite()
    const project = await this.verify()
    if (input.assignees.length > 1) throw new HttpError(400, 'Jira supports one assignee')
    if (
      project.issueTypes?.length &&
      !project.issueTypes.some((t) => t.name === input.type && !t.subtask)
    )
      throw new HttpError(
        400,
        'Select a standard issue type available in Jira; subtasks need a parent',
      )
    let result: unknown
    await this.withText(input.body, async (file) => {
      result = await this.json([
        'workitem',
        'create',
        '--project',
        this.binding.project,
        '--type',
        input.type,
        '--summary',
        input.title,
        '--description-file',
        file,
        ...(input.assignees[0] ? ['--assignee', input.assignees[0]] : []),
        ...(input.labels.length ? ['--label', input.labels.join(',')] : []),
      ])
    })
    const created = decode(
      mutableStruct({
        key: Schema.String,
      }),
      result,
    )
    const key = this.key(created.key)
    return {
      id: key,
      url: new URL('/browse/' + key, this.binding.site).href,
      message: 'Jira issue created',
    }
  }
  async actOnIssue(input: ForgeIssueAction) {
    await this.requirePinnedWrite()
    const raw = await this.raw(input.id),
      current = this.normalize(raw)
    if (current.revision !== input.revision)
      throw new HttpError(409, 'This Jira issue changed. Refresh before submitting.')
    if (input.action === 'comment')
      await this.withText(input.body, async (file) => {
        await this.execute([
          'jira',
          'workitem',
          'comment',
          'create',
          '--key',
          current.id,
          '--body-file',
          file,
          '--json',
        ])
      })
    else {
      if (
        input.title === undefined &&
        input.body === undefined &&
        input.state === undefined &&
        input.assignees === undefined &&
        input.labels === undefined
      )
        return {
          id: current.id,
          url: current.url,
          message: 'No changes to save',
        }
      if (input.state !== undefined) {
        if (
          input.title !== undefined ||
          input.body !== undefined ||
          input.assignees !== undefined ||
          input.labels !== undefined
        )
          throw new HttpError(400, 'Change Jira status separately from editing fields')
        await this.execute([
          'jira',
          'workitem',
          'transition',
          '--key',
          current.id,
          '--status',
          input.state,
          '--yes',
          '--json',
        ])
        return {
          id: current.id,
          url: current.url,
          message: 'Jira status updated',
        }
      }
      if ((input.assignees?.length ?? 0) > 1) throw new HttpError(400, 'Jira supports one assignee')
      const args = [
        'jira',
        'workitem',
        'edit',
        '--key',
        current.id,
        '--yes',
        '--json',
        ...(input.title !== undefined ? ['--summary', input.title] : []),
      ]
      if (input.assignees !== undefined)
        args.push(
          ...(input.assignees[0] ? ['--assignee', input.assignees[0]] : ['--remove-assignee']),
        )
      if (input.labels !== undefined) {
        const removed = current.labels.filter((v) => !input.labels!.includes(v))
        if (removed.length) args.push('--remove-labels', removed.join(','))
        if (input.labels.length) args.push('--labels', input.labels.join(','))
      }
      // Do not round-trip untouched ADF through Markdown: mentions, media and extensions survive.
      if (input.body !== undefined && input.body !== current.body)
        await this.withText(input.body, async (file) => {
          await this.execute([...args, '--description-file', file])
        })
      else await this.execute(args)
    }
    return {
      id: current.id,
      url: current.url,
      message: input.action === 'comment' ? 'Jira comment posted' : 'Jira issue updated',
    }
  }
  async definitions(): Promise<never> {
    throw new HttpError(400, 'Pipelines belong to the repository provider')
  }
  async pipelines(): Promise<never> {
    throw new HttpError(400, 'Pipelines belong to the repository provider')
  }
  async pipeline(_id: string): Promise<never> {
    throw new HttpError(400, 'Pipelines belong to the repository provider')
  }
  async actOnPipeline(_input: ForgePipelineAction): Promise<never> {
    throw new HttpError(400, 'Pipelines belong to the repository provider')
  }
}
