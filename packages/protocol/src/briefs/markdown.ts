import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { BriefDecision, BriefDiagnostic } from './briefs.js'

export interface ParsedDecisionMarkdown {
  id: string
  brief?: string
  title: string
  status: 'accepted' | 'superseded'
  owner?: string
  createdAt?: string
  updatedAt?: string
  supersedes: string[]
  supersededBy?: string
  contentHash?: string
  ruling: string
  body: string
}

export interface ParsedPageMarkdown {
  slug: string
  brief?: string
  title: string
  updatedAt?: string
  contentHash?: string
  body: string
}

export function slugifyBriefSegment(input: string, fallback = 'untitled'): string {
  const normalized = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return normalized || fallback
}

export function formatDecisionKey(numericIndex: number): string {
  const safe = Math.max(1, Math.floor(numericIndex))
  return String(safe).padStart(4, '0')
}

export function nextDecisionKey(existingKeys: readonly string[]): string {
  let max = 0
  for (const key of existingKeys) {
    const match = /^0*(\d+)$/.exec(key.trim())
    if (match) {
      const value = Number.parseInt(match[1] ?? '0', 10)
      if (Number.isFinite(value) && value > max) max = value
    }
  }
  return formatDecisionKey(max + 1)
}

export function computeBriefContentHash(content: string): string {
  const normalized = content.replace(/\r\n/g, '\n').trim()
  return `sha256:${bytesToHex(sha256(utf8ToBytes(normalized)))}`
}

function yamlQuote(value: string): string {
  return JSON.stringify(value)
}

function unquoteYamlScalar(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === 'null' || trimmed === '~') return null
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      return typeof parsed === 'string' ? parsed : String(parsed)
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }
  return trimmed
}

function parseYamlStringArray(raw: string): string[] | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null
  const inner = trimmed.slice(1, -1).trim()
  if (!inner) return []
  const items: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaped = false
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i] ?? ''
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (quote === '"' && ch === '\\') {
      current += ch
      escaped = true
      continue
    }
    if (quote) {
      current += ch
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === ',') {
      const parsed = unquoteYamlScalar(current)
      if (parsed) items.push(parsed)
      current = ''
      continue
    }
    current += ch
  }
  const trailing = unquoteYamlScalar(current)
  if (trailing) items.push(trailing)
  return items
}

function parseFrontmatterBlock(
  raw: string,
):
  | { ok: true; fields: Record<string, string | string[] | null>; body: string }
  | { ok: false; error: string } {
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    return { ok: false, error: 'Missing YAML frontmatter opening delimiter (---).' }
  }
  const endIndex = normalized.indexOf('\n---', 4)
  if (endIndex === -1) {
    return { ok: false, error: 'Missing YAML frontmatter closing delimiter (---).' }
  }
  const headerText = normalized.slice(4, endIndex)
  const afterClose = normalized.slice(endIndex + 4)
  const body = afterClose.startsWith('\n')
    ? afterClose.slice(1).trimStart()
    : afterClose.trimStart()

  const fields: Record<string, string | string[] | null> = {}
  const lines = headerText.split('\n')
  let activeArrayKey: string | null = null
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    if (activeArrayKey && /^\s+-\s+/.test(line)) {
      const item = unquoteYamlScalar(line.replace(/^\s+-\s+/, ''))
      const existing = fields[activeArrayKey]
      if (Array.isArray(existing) && item) existing.push(item)
      continue
    }
    activeArrayKey = null
    const colon = line.indexOf(':')
    if (colon === -1) {
      return { ok: false, error: `Invalid frontmatter line: ${line.slice(0, 80)}` }
    }
    const key = line.slice(0, colon).trim()
    const rawValue = line.slice(colon + 1).trim()
    if (!key) return { ok: false, error: 'Empty frontmatter key.' }
    if (rawValue === '') {
      fields[key] = []
      activeArrayKey = key
      continue
    }
    const arrayValue = parseYamlStringArray(rawValue)
    if (arrayValue !== null) {
      fields[key] = arrayValue
      continue
    }
    fields[key] = unquoteYamlScalar(rawValue)
  }
  return { ok: true, fields, body }
}

function extractRulingFromBody(body: string): { ruling: string; restBody: string } {
  const normalized = body.replace(/\r\n/g, '\n').trim()
  const rulingHeading = /^##\s+Ruling\s*\n([\s\S]*?)(?=\n##\s+|\s*$)/im.exec(normalized)
  if (rulingHeading) {
    const ruling = (rulingHeading[1] ?? '').trim()
    const before = normalized.slice(0, rulingHeading.index).trim()
    const after = normalized.slice(rulingHeading.index + rulingHeading[0].length).trim()
    const restBody = [before, after].filter(Boolean).join('\n\n').trim()
    return { ruling, restBody }
  }
  const firstParagraph = normalized.split(/\n\s*\n/)[0]?.trim() ?? ''
  return { ruling: firstParagraph, restBody: normalized }
}

export function formatDecisionMarkdown(input: {
  id: string
  brief?: string
  title: string
  status: 'accepted' | 'superseded'
  owner?: string
  createdAt: string
  updatedAt?: string
  supersedes?: readonly string[]
  supersededBy?: string
  ruling: string
  body?: string
}): string {
  const ruling = input.ruling.replace(/\r\n/g, '\n').trim()
  const extraBody = (input.body ?? '').replace(/\r\n/g, '\n').trim()
  const renderedBody = ['## Ruling', ruling, ...(extraBody ? ['', extraBody] : [])].join('\n')
  const contentHash = computeBriefContentHash(`${input.title}\n${renderedBody}`)
  const supersedesList = [...(input.supersedes ?? [])]
  const lines = [
    '---',
    `id: ${yamlQuote(input.id)}`,
    ...(input.brief ? [`brief: ${yamlQuote(input.brief)}`] : []),
    `title: ${yamlQuote(input.title)}`,
    `status: ${yamlQuote(input.status)}`,
    ...(input.owner ? [`owner: ${yamlQuote(input.owner)}`] : []),
    `createdAt: ${yamlQuote(input.createdAt)}`,
    ...(input.updatedAt ? [`updatedAt: ${yamlQuote(input.updatedAt)}`] : []),
    `supersedes: [${supersedesList.map(yamlQuote).join(', ')}]`,
    `supersededBy: ${input.supersededBy ? yamlQuote(input.supersededBy) : 'null'}`,
    `contentHash: ${yamlQuote(contentHash)}`,
    '---',
    '',
    renderedBody,
    '',
  ]
  return lines.join('\n')
}

export function parseDecisionMarkdown(
  raw: string,
  filePath?: string,
): { ok: true; decision: ParsedDecisionMarkdown } | { ok: false; diagnostic: BriefDiagnostic } {
  const parsed = parseFrontmatterBlock(raw)
  if (!parsed.ok) {
    return {
      ok: false,
      diagnostic: { code: 'invalid-frontmatter', message: parsed.error, filePath },
    }
  }
  const { fields, body } = parsed
  const id = typeof fields.id === 'string' ? fields.id.trim() : ''
  const title = typeof fields.title === 'string' ? fields.title.trim() : ''
  const statusRaw = typeof fields.status === 'string' ? fields.status.trim() : ''
  if (!id || !title) {
    return {
      ok: false,
      diagnostic: {
        code: 'invalid-frontmatter',
        message: 'Decision frontmatter requires non-empty `id` and `title`.',
        filePath,
        decisionKey: id || undefined,
      },
    }
  }
  if (statusRaw !== 'accepted' && statusRaw !== 'superseded') {
    return {
      ok: false,
      diagnostic: {
        code: 'invalid-frontmatter',
        message: `Decision status must be "accepted" or "superseded", got "${statusRaw}".`,
        filePath,
        decisionKey: id,
      },
    }
  }
  const supersedes = Array.isArray(fields.supersedes)
    ? fields.supersedes.filter(
        (entry): entry is string => typeof entry === 'string' && !!entry.trim(),
      )
    : typeof fields.supersedes === 'string' && fields.supersedes.trim()
      ? [fields.supersedes.trim()]
      : []
  const { ruling, restBody } = extractRulingFromBody(body)
  return {
    ok: true,
    decision: {
      id,
      brief: typeof fields.brief === 'string' && fields.brief ? fields.brief : undefined,
      title,
      status: statusRaw,
      owner: typeof fields.owner === 'string' && fields.owner ? fields.owner : undefined,
      createdAt:
        typeof fields.createdAt === 'string' && fields.createdAt ? fields.createdAt : undefined,
      updatedAt:
        typeof fields.updatedAt === 'string' && fields.updatedAt ? fields.updatedAt : undefined,
      supersedes,
      supersededBy:
        typeof fields.supersededBy === 'string' && fields.supersededBy
          ? fields.supersededBy
          : undefined,
      contentHash:
        typeof fields.contentHash === 'string' && fields.contentHash
          ? fields.contentHash
          : computeBriefContentHash(`${title}\n${body}`),
      ruling: ruling || title,
      body: restBody,
    },
  }
}

export function formatPageMarkdown(input: {
  slug: string
  brief?: string
  title: string
  updatedAt: string
  body: string
}): string {
  const body = input.body.replace(/\r\n/g, '\n').trim()
  const contentHash = computeBriefContentHash(`${input.title}\n${body}`)
  return [
    '---',
    `slug: ${yamlQuote(input.slug)}`,
    ...(input.brief ? [`brief: ${yamlQuote(input.brief)}`] : []),
    `title: ${yamlQuote(input.title)}`,
    `updatedAt: ${yamlQuote(input.updatedAt)}`,
    `contentHash: ${yamlQuote(contentHash)}`,
    '---',
    '',
    body,
    '',
  ].join('\n')
}

export function parsePageMarkdown(
  raw: string,
  filePath?: string,
): { ok: true; page: ParsedPageMarkdown } | { ok: false; diagnostic: BriefDiagnostic } {
  const parsed = parseFrontmatterBlock(raw)
  if (!parsed.ok) {
    return {
      ok: false,
      diagnostic: { code: 'invalid-frontmatter', message: parsed.error, filePath },
    }
  }
  const { fields, body } = parsed
  const title = typeof fields.title === 'string' ? fields.title.trim() : ''
  const slug =
    typeof fields.slug === 'string' && fields.slug.trim()
      ? fields.slug.trim()
      : slugifyBriefSegment(title)
  if (!title) {
    return {
      ok: false,
      diagnostic: {
        code: 'invalid-frontmatter',
        message: 'Brief page frontmatter requires a non-empty `title`.',
        filePath,
      },
    }
  }
  return {
    ok: true,
    page: {
      slug,
      brief: typeof fields.brief === 'string' && fields.brief ? fields.brief : undefined,
      title,
      updatedAt:
        typeof fields.updatedAt === 'string' && fields.updatedAt ? fields.updatedAt : undefined,
      contentHash:
        typeof fields.contentHash === 'string' && fields.contentHash
          ? fields.contentHash
          : computeBriefContentHash(`${title}\n${body}`),
      body: body.trim(),
    },
  }
}

export function validateDecisionGraph(
  decisions: readonly Pick<
    BriefDecision,
    'decisionKey' | 'supersedes' | 'supersededBy' | 'promotedPath'
  >[],
): BriefDiagnostic[] {
  const diagnostics: BriefDiagnostic[] = []
  const byKey = new Map<
    string,
    Pick<BriefDecision, 'decisionKey' | 'supersedes' | 'supersededBy' | 'promotedPath'>
  >()
  for (const decision of decisions) {
    if (byKey.has(decision.decisionKey)) {
      diagnostics.push({
        code: 'duplicate-id',
        decisionKey: decision.decisionKey,
        filePath: decision.promotedPath,
        message: `Duplicate decision ID "${decision.decisionKey}".`,
      })
    } else {
      byKey.set(decision.decisionKey, decision)
    }
  }

  for (const decision of decisions) {
    for (const target of decision.supersedes) {
      if (!byKey.has(target)) {
        diagnostics.push({
          code: 'missing-supersedes',
          decisionKey: decision.decisionKey,
          filePath: decision.promotedPath,
          message: `Decision "${decision.decisionKey}" supersedes unknown decision "${target}".`,
        })
      }
    }
    if (decision.supersededBy && !byKey.has(decision.supersededBy)) {
      diagnostics.push({
        code: 'missing-supersedes',
        decisionKey: decision.decisionKey,
        filePath: decision.promotedPath,
        message: `Decision "${decision.decisionKey}" references unknown supersededBy "${decision.supersededBy}".`,
      })
    }
  }

  // Cycle detection on supersedes edges.
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const reportedCycles = new Set<string>()
  const visit = (key: string) => {
    if (visited.has(key)) return
    visiting.add(key)
    const node = byKey.get(key)
    for (const next of node?.supersedes ?? []) {
      if (!byKey.has(next)) continue
      if (visiting.has(next)) {
        const cycleId = [key, next].sort().join('->')
        if (!reportedCycles.has(cycleId)) {
          reportedCycles.add(cycleId)
          diagnostics.push({
            code: 'supersedes-cycle',
            decisionKey: key,
            filePath: node?.promotedPath,
            message: `Supersedes cycle detected involving "${key}" and "${next}".`,
          })
        }
      } else if (!visited.has(next)) {
        visit(next)
      }
    }
    visiting.delete(key)
    visited.add(key)
  }
  for (const key of byKey.keys()) visit(key)

  return diagnostics
}
