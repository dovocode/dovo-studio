import { Schema } from 'effect'
import {
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  refine,
  uuidSchema,
} from '../shared/schema.js'
import { artifactScopeSchema, type Artifact } from './artifacts.js'

export const ARTIFACT_COMMENT_QUOTE_MAX = 1000
export const ARTIFACT_COMMENT_CONTEXT_MAX = 64
export const ARTIFACT_COMMENT_SECTION_MAX = 128
export const ARTIFACT_COMMENT_BODY_MAX = 10_000
export const ARTIFACT_COMMENT_AUTHOR_MAX = 120

const revisionSchema = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThan(0)),
)

const nonNegativeIntSchema = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)

const quoteTextSchema = refine(
  maxValue(minValue(Schema.String, 1), ARTIFACT_COMMENT_QUOTE_MAX),
  (value) => value.trim().length > 0,
  'Quote must include visible text',
)

const contextTextSchema = maxValue(Schema.String, ARTIFACT_COMMENT_CONTEXT_MAX)

const sectionIdSchema = refine(
  maxValue(minValue(Schema.String, 1), ARTIFACT_COMMENT_SECTION_MAX),
  (value) => value.trim().length > 0,
  'Section identifier must be nonempty',
)

const commentBodySchema = refine(
  maxValue(minValue(Schema.String, 1), ARTIFACT_COMMENT_BODY_MAX),
  (value) => value.trim().length > 0,
  'Comment body cannot be empty',
)

const authorLabelSchema = refine(
  maxValue(minValue(Schema.String, 1), ARTIFACT_COMMENT_AUTHOR_MAX),
  (value) => value.trim().length > 0,
  'Author label cannot be empty',
)

export const artifactCommentAnchorSchema = mutableStruct({
  exact: quoteTextSchema,
  prefix: Schema.optional(contextTextSchema),
  suffix: Schema.optional(contextTextSchema),
  section: Schema.optional(sectionIdSchema),
})
export type ArtifactCommentAnchor = Schema.Schema.Type<typeof artifactCommentAnchorSchema>

export const artifactCommentAuthorSchema = mutableStruct({
  kind: Schema.Literals(['human', 'agent']),
  label: authorLabelSchema,
  agent: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
})
export type ArtifactCommentAuthor = Schema.Schema.Type<typeof artifactCommentAuthorSchema>

export const artifactCommentSchema = mutableStruct({
  id: uuidSchema,
  threadId: uuidSchema,
  body: commentBodySchema,
  author: artifactCommentAuthorSchema,
  createdAt: Schema.String,
})
export type ArtifactComment = Schema.Schema.Type<typeof artifactCommentSchema>

export const artifactCommentAnchorResolutionSchema = mutableStruct({
  status: Schema.Literals(['anchored', 'orphaned']),
  matchedText: Schema.optional(maxValue(Schema.String, ARTIFACT_COMMENT_QUOTE_MAX * 2)),
  start: Schema.optional(nonNegativeIntSchema),
  end: Schema.optional(nonNegativeIntSchema),
  section: Schema.optional(sectionIdSchema),
  rung: Schema.optional(Schema.Literals(['exact', 'whitespace'])),
})
export type ArtifactCommentAnchorResolution = Schema.Schema.Type<
  typeof artifactCommentAnchorResolutionSchema
>

export const artifactCommentThreadStatusSchema = Schema.Literals(['open', 'resolved'])
export type ArtifactCommentThreadStatus = Schema.Schema.Type<
  typeof artifactCommentThreadStatusSchema
>

export const artifactCommentThreadSchema = mutableStruct({
  id: uuidSchema,
  taskId: artifactScopeSchema.fields.taskId,
  artifactId: uuidSchema,
  createdRevision: revisionSchema,
  anchor: artifactCommentAnchorSchema,
  anchorState: artifactCommentAnchorResolutionSchema,
  status: artifactCommentThreadStatusSchema,
  resolvedAt: Schema.optional(Schema.String),
  resolvedBy: Schema.optional(artifactCommentAuthorSchema),
  resolvedInRevision: Schema.optional(revisionSchema),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  comments: mutableArray(artifactCommentSchema),
})
export type ArtifactCommentThread = Schema.Schema.Type<typeof artifactCommentThreadSchema>

export const artifactCommentsListRequestSchema = mutableStruct({
  ...artifactScopeSchema.fields,
  id: uuidSchema,
  revision: Schema.optional(revisionSchema),
  status: Schema.optional(Schema.Literals(['all', 'open', 'resolved'])),
})
export type ArtifactCommentsListRequest = Schema.Schema.Type<
  typeof artifactCommentsListRequestSchema
>

export const artifactCommentsListResponseSchema = mutableStruct({
  artifactId: uuidSchema,
  revision: revisionSchema,
  threads: mutableArray(artifactCommentThreadSchema),
  openCount: nonNegativeIntSchema,
  resolvedCount: nonNegativeIntSchema,
  orphanedCount: nonNegativeIntSchema,
})
export type ArtifactCommentsListResponse = Schema.Schema.Type<
  typeof artifactCommentsListResponseSchema
>

export const artifactCommentCreateRequestSchema = mutableStruct({
  ...artifactScopeSchema.fields,
  id: uuidSchema,
  revision: Schema.optional(revisionSchema),
  anchor: artifactCommentAnchorSchema,
  body: commentBodySchema,
  author: Schema.optional(artifactCommentAuthorSchema),
})
export type ArtifactCommentCreateRequest = Schema.Schema.Type<
  typeof artifactCommentCreateRequestSchema
>

export const artifactCommentReplyRequestSchema = mutableStruct({
  ...artifactScopeSchema.fields,
  id: uuidSchema,
  threadId: uuidSchema,
  revision: Schema.optional(revisionSchema),
  body: commentBodySchema,
  author: Schema.optional(artifactCommentAuthorSchema),
})
export type ArtifactCommentReplyRequest = Schema.Schema.Type<
  typeof artifactCommentReplyRequestSchema
>

export const artifactCommentResolveRequestSchema = mutableStruct({
  ...artifactScopeSchema.fields,
  id: uuidSchema,
  threadId: uuidSchema,
  revision: Schema.optional(revisionSchema),
  resolvedInRevision: Schema.optional(revisionSchema),
  author: Schema.optional(artifactCommentAuthorSchema),
})
export type ArtifactCommentResolveRequest = Schema.Schema.Type<
  typeof artifactCommentResolveRequestSchema
>

export const artifactCommentReopenRequestSchema = mutableStruct({
  ...artifactScopeSchema.fields,
  id: uuidSchema,
  threadId: uuidSchema,
  revision: Schema.optional(revisionSchema),
})
export type ArtifactCommentReopenRequest = Schema.Schema.Type<
  typeof artifactCommentReopenRequestSchema
>

export const artifactCommentDeleteRequestSchema = mutableStruct({
  ...artifactScopeSchema.fields,
  id: uuidSchema,
  threadId: uuidSchema,
  commentId: uuidSchema,
  revision: Schema.optional(revisionSchema),
})
export type ArtifactCommentDeleteRequest = Schema.Schema.Type<
  typeof artifactCommentDeleteRequestSchema
>

export const artifactCommentThreadResponseSchema = mutableStruct({
  thread: artifactCommentThreadSchema,
})
export type ArtifactCommentThreadResponse = Schema.Schema.Type<
  typeof artifactCommentThreadResponseSchema
>

export const artifactCommentDeleteResponseSchema = mutableStruct({
  ok: Schema.Boolean,
  threadDeleted: Schema.Boolean,
  thread: Schema.optional(artifactCommentThreadSchema),
})
export type ArtifactCommentDeleteResponse = Schema.Schema.Type<
  typeof artifactCommentDeleteResponseSchema
>

export interface CanonicalTextSection {
  id: string
  start: number
  end: number
}

export interface ArtifactCanonicalText {
  text: string
  sections: CanonicalTextSection[]
}

export function normalizeCanonicalText(value: string): string {
  return value.replace(/\r\n?/g, '\n').normalize('NFC')
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ndash: String.fromCodePoint(0x2013),
  mdash: String.fromCodePoint(0x2014),
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
}

function decodeHtmlEntities(input: string): string {
  if (!input.includes('&')) return input
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match
    }
    return NAMED_HTML_ENTITIES[entity] ?? match
  })
}

const SKIPPED_HTML_TAGS = new Set(['head', 'script', 'style', 'template', 'noscript'])
const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

function extractTagId(attrs: string): string | undefined {
  const match = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i.exec(attrs)
  const raw = match?.[1] ?? match?.[2] ?? match?.[3]
  if (!raw) return undefined
  const decoded = decodeHtmlEntities(raw).trim()
  return decoded ? decoded.slice(0, ARTIFACT_COMMENT_SECTION_MAX) : undefined
}

function extractMarkupCanonicalText(markup: string): ArtifactCanonicalText {
  const hasBody = /<body\b/i.test(markup)
  let inBody = !hasBody
  let skipTag: string | undefined
  let skipDepth = 0
  const chunks: string[] = []
  let cursor = 0
  const openSections: Array<{ tag: string; id: string; start: number }> = []
  const sections: CanonicalTextSection[] = []

  const appendText = (raw: string) => {
    if (!inBody || skipTag || !raw) return
    const normalized = normalizeCanonicalText(decodeHtmlEntities(raw))
    if (!normalized) return
    chunks.push(normalized)
    cursor += normalized.length
  }

  let i = 0
  const len = markup.length
  while (i < len) {
    const lt = markup.indexOf('<', i)
    if (lt === -1) {
      appendText(markup.slice(i))
      break
    }
    if (lt > i) {
      appendText(markup.slice(i, lt))
    }

    if (markup.startsWith('<!--', lt)) {
      const endComment = markup.indexOf('-->', lt + 4)
      i = endComment === -1 ? len : endComment + 3
      continue
    }
    if (markup.startsWith('<![CDATA[', lt)) {
      const endCdata = markup.indexOf(']]>', lt + 9)
      const textEnd = endCdata === -1 ? len : endCdata
      appendText(markup.slice(lt + 9, textEnd))
      i = endCdata === -1 ? len : endCdata + 3
      continue
    }

    // Find end of tag, respecting quoted attribute values.
    let gt = lt + 1
    let quote: string | undefined
    while (gt < len) {
      const ch = markup[gt]!
      if (quote) {
        if (ch === quote) quote = undefined
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      gt++
    }
    if (gt >= len) {
      appendText(markup.slice(lt))
      break
    }

    const rawTag = markup.slice(lt + 1, gt).trim()
    i = gt + 1

    if (!rawTag || rawTag.startsWith('!') || rawTag.startsWith('?')) {
      continue
    }

    const isClosing = rawTag.startsWith('/')
    const isSelfClosing = !isClosing && rawTag.endsWith('/')
    const tagBody = (
      isClosing ? rawTag.slice(1) : isSelfClosing ? rawTag.slice(0, -1) : rawTag
    ).trim()
    const spaceIdx = tagBody.search(/\s/)
    const tagName = (spaceIdx === -1 ? tagBody : tagBody.slice(0, spaceIdx)).toLowerCase()
    const attrs = spaceIdx === -1 ? '' : tagBody.slice(spaceIdx)

    if (!tagName) continue

    if (skipTag) {
      if (isClosing && tagName === skipTag) {
        skipDepth--
        if (skipDepth <= 0) {
          skipTag = undefined
          skipDepth = 0
        }
      } else if (!isClosing && !isSelfClosing && tagName === skipTag) {
        skipDepth++
      }
      continue
    }

    if (tagName === 'body') {
      if (!isClosing) {
        inBody = true
      } else {
        inBody = false
      }
      continue
    }

    if (!isClosing && !isSelfClosing && SKIPPED_HTML_TAGS.has(tagName)) {
      skipTag = tagName
      skipDepth = 1
      continue
    }

    if (!inBody) continue

    if (!isClosing) {
      if (!isSelfClosing && !VOID_HTML_TAGS.has(tagName)) {
        const id = extractTagId(attrs)
        if (id) {
          openSections.push({ tag: tagName, id, start: cursor })
        }
      }
    } else {
      for (let idx = openSections.length - 1; idx >= 0; idx--) {
        if (openSections[idx]!.tag === tagName) {
          const popped = openSections.splice(idx, 1)[0]!
          sections.push({ id: popped.id, start: popped.start, end: cursor })
          break
        }
      }
    }
  }

  for (let idx = openSections.length - 1; idx >= 0; idx--) {
    const popped = openSections[idx]!
    sections.push({ id: popped.id, start: popped.start, end: cursor })
  }

  return { text: chunks.join(''), sections }
}

function slugifyHeading(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, ARTIFACT_COMMENT_SECTION_MAX)
}

function extractMarkdownCanonicalText(markdown: string): ArtifactCanonicalText {
  const text = normalizeCanonicalText(markdown)
  const sections: CanonicalTextSection[] = []
  const open: Array<{ level: number; id: string; start: number }> = []
  const seenSlugs = new Map<string, number>()

  let offset = 0
  let inFence = false
  for (const line of text.split('\n')) {
    const trimmed = line.trimStart()
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence
    } else if (!inFence) {
      const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
      if (heading) {
        const level = heading[1]!.length
        const base = slugifyHeading(heading[2]!)
        if (base) {
          const count = seenSlugs.get(base) ?? 0
          seenSlugs.set(base, count + 1)
          const id = count === 0 ? base : `${base}-${count}`.slice(0, ARTIFACT_COMMENT_SECTION_MAX)
          while (open.length > 0 && open[open.length - 1]!.level >= level) {
            const popped = open.pop()!
            sections.push({ id: popped.id, start: popped.start, end: offset })
          }
          open.push({ level, id, start: offset })
        }
      }
    }
    offset += line.length + 1
  }

  while (open.length > 0) {
    const popped = open.pop()!
    sections.push({ id: popped.id, start: popped.start, end: text.length })
  }

  return { text, sections }
}

/** Deterministic canonical text extraction shared between runtime and viewers. */
export function extractArtifactCanonicalText(
  artifact: Pick<Artifact, 'format' | 'content' | 'source'>,
): ArtifactCanonicalText {
  if (artifact.format === 'html' || artifact.format === 'mdx') {
    return extractMarkupCanonicalText(artifact.content)
  }
  if (artifact.format === 'svg') {
    const extracted = extractMarkupCanonicalText(artifact.content)
    if (extracted.text.trim().length > 0) return extracted
    return { text: normalizeCanonicalText(artifact.content), sections: [] }
  }
  if (artifact.format === 'markdown') {
    return extractMarkdownCanonicalText(artifact.content)
  }
  return { text: normalizeCanonicalText(artifact.content), sections: [] }
}

export function sectionAtOffset(
  sections: readonly CanonicalTextSection[],
  offset: number,
): string | undefined {
  let best: CanonicalTextSection | undefined
  for (const section of sections) {
    if (offset >= section.start && offset <= section.end) {
      if (!best || section.end - section.start <= best.end - best.start) {
        best = section
      }
    }
  }
  return best?.id
}

function commonSuffixLength(a: string, b: string): number {
  let count = 0
  let i = a.length - 1
  let j = b.length - 1
  while (i >= 0 && j >= 0 && a[i] === b[j]) {
    count++
    i--
    j--
  }
  return count
}

function commonPrefixLength(a: string, b: string): number {
  let count = 0
  const max = Math.min(a.length, b.length)
  while (count < max && a[count] === b[count]) {
    count++
  }
  return count
}

interface CandidateSpan {
  start: number
  end: number
  scoreStart: number
  scoreEnd: number
}

function pickUniqueCandidate(
  candidates: readonly CandidateSpan[],
  scoreText: string,
  prefix: string,
  suffix: string,
  section: string | undefined,
  sections: readonly CanonicalTextSection[],
): CandidateSpan | 'ambiguous' | undefined {
  if (candidates.length === 0) return undefined
  if (candidates.length === 1) return candidates[0]

  let bestScore = -1
  let best: CandidateSpan[] = []
  for (const candidate of candidates) {
    const before = prefix
      ? scoreText.slice(Math.max(0, candidate.scoreStart - prefix.length), candidate.scoreStart)
      : ''
    const after = suffix
      ? scoreText.slice(candidate.scoreEnd, candidate.scoreEnd + suffix.length)
      : ''
    const score =
      (prefix ? commonSuffixLength(before, prefix) : 0) +
      (suffix ? commonPrefixLength(after, suffix) : 0)
    if (score > bestScore) {
      bestScore = score
      best = [candidate]
    } else if (score === bestScore) {
      best.push(candidate)
    }
  }

  if (best.length === 1) return best[0]
  if (section) {
    const bySection = best.filter(
      (candidate) => sectionAtOffset(sections, candidate.start) === section,
    )
    if (bySection.length === 1) return bySection[0]
  }
  return 'ambiguous'
}

interface CollapsedTextMap {
  text: string
  /** Original start index in the uncollapsed string for each index in `text`. */
  origStart: number[]
  /** Original exclusive end index in the uncollapsed string for each index in `text`. */
  origEnd: number[]
}

function collapseWhitespaceWithMap(input: string): CollapsedTextMap {
  const chars: string[] = []
  const origStart: number[] = []
  const origEnd: number[] = []
  let i = 0
  while (i < input.length) {
    if (/[\s\u00a0]/.test(input[i]!)) {
      const start = i
      while (i < input.length && /[\s\u00a0]/.test(input[i]!)) i++
      chars.push(' ')
      origStart.push(start)
      origEnd.push(i)
    } else {
      chars.push(input[i]!)
      origStart.push(i)
      origEnd.push(i + 1)
      i++
    }
  }
  return { text: chars.join(''), origStart, origEnd }
}

function collapseWhitespace(input: string): string {
  return input.replace(/[\s\u00a0]+/g, ' ')
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  if (!needle) return []
  const results: number[] = []
  let pos = 0
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos)
    if (idx === -1) break
    results.push(idx)
    pos = idx + 1
  }
  return results
}

/**
 * Resolve a quote anchor against a revision's canonical text using a deterministic 2-rung ladder:
 * 1. Exact substring match, disambiguated by prefix/suffix context and enclosing section id.
 * 2. Whitespace-collapsed match (only when rung 1 finds 0 occurrences), preserving original bounds.
 * Ambiguous ties never guess and resolve as `orphaned`.
 */
export function resolveQuoteAnchor(
  canonical: ArtifactCanonicalText,
  anchor: ArtifactCommentAnchor,
): ArtifactCommentAnchorResolution {
  const exact = normalizeCanonicalText(anchor.exact)
  if (!exact.trim()) return { status: 'orphaned' }

  const prefix = anchor.prefix ? normalizeCanonicalText(anchor.prefix) : ''
  const suffix = anchor.suffix ? normalizeCanonicalText(anchor.suffix) : ''
  const section = anchor.section?.trim() || undefined

  // Rung 1: Exact substring match.
  const exactStarts = findAllOccurrences(canonical.text, exact)
  if (exactStarts.length > 0) {
    const candidates: CandidateSpan[] = exactStarts.map((start) => ({
      start,
      end: start + exact.length,
      scoreStart: start,
      scoreEnd: start + exact.length,
    }))
    const winner = pickUniqueCandidate(
      candidates,
      canonical.text,
      prefix,
      suffix,
      section,
      canonical.sections,
    )
    if (!winner || winner === 'ambiguous') return { status: 'orphaned' }
    const matchedSection = sectionAtOffset(canonical.sections, winner.start)
    return {
      status: 'anchored',
      rung: 'exact',
      matchedText: canonical.text.slice(winner.start, winner.end),
      start: winner.start,
      end: winner.end,
      ...(matchedSection ? { section: matchedSection } : {}),
    }
  }

  // Rung 2: Whitespace-collapsed match (only when rung 1 found zero matches).
  const collapsedExact = collapseWhitespace(exact).trim()
  if (!collapsedExact) return { status: 'orphaned' }
  const collapsedDoc = collapseWhitespaceWithMap(canonical.text)
  const collapsedStarts = findAllOccurrences(collapsedDoc.text, collapsedExact)
  if (collapsedStarts.length === 0) return { status: 'orphaned' }

  const candidates: CandidateSpan[] = collapsedStarts.map((collapsedStart) => {
    const collapsedLast = collapsedStart + collapsedExact.length - 1
    return {
      start: collapsedDoc.origStart[collapsedStart]!,
      end: collapsedDoc.origEnd[collapsedLast]!,
      scoreStart: collapsedStart,
      scoreEnd: collapsedStart + collapsedExact.length,
    }
  })

  const collapsedPrefix = prefix ? collapseWhitespace(prefix) : ''
  const collapsedSuffix = suffix ? collapseWhitespace(suffix) : ''
  const winner = pickUniqueCandidate(
    candidates,
    collapsedDoc.text,
    collapsedPrefix,
    collapsedSuffix,
    section,
    canonical.sections,
  )
  if (!winner || winner === 'ambiguous') return { status: 'orphaned' }
  const matchedSection = sectionAtOffset(canonical.sections, winner.start)
  return {
    status: 'anchored',
    rung: 'whitespace',
    matchedText: canonical.text.slice(winner.start, winner.end),
    start: winner.start,
    end: winner.end,
    ...(matchedSection ? { section: matchedSection } : {}),
  }
}

/** Build a W3C TextQuoteSelector-style anchor from a range in canonical text. */
export function buildQuoteAnchorFromRange(
  canonical: ArtifactCanonicalText,
  start: number,
  end: number,
): ArtifactCommentAnchor | undefined {
  const clampedStart = Math.max(0, Math.min(start, canonical.text.length))
  const clampedEnd = Math.max(clampedStart, Math.min(end, canonical.text.length))
  const rawExact = canonical.text.slice(clampedStart, clampedEnd)
  if (!rawExact.trim()) return undefined
  const exact = rawExact.slice(0, ARTIFACT_COMMENT_QUOTE_MAX)
  const exactEnd = clampedStart + exact.length
  const prefix = canonical.text.slice(
    Math.max(0, clampedStart - ARTIFACT_COMMENT_CONTEXT_MAX),
    clampedStart,
  )
  const suffix = canonical.text.slice(exactEnd, exactEnd + ARTIFACT_COMMENT_CONTEXT_MAX)
  const section = sectionAtOffset(canonical.sections, clampedStart)
  return {
    exact,
    ...(prefix ? { prefix } : {}),
    ...(suffix ? { suffix } : {}),
    ...(section ? { section } : {}),
  }
}
