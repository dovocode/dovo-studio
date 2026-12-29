import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  decode,
  episodicLessonSchema,
  federatedMemorySyncPolicySchema,
  knowledgeDocumentSchema,
  isEpisodicLessonStale,
  rankHybridKnowledgeScore,
  type KnowledgeDocument,
  type EpisodicLesson,
  type FederatedMemorySyncPolicy,
} from '@dovo/protocol'
import type { Memory } from '../memory/memory.js'
import { HttpError } from '../errors.js'
import { now, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'

export type MemoryScope = { repositoryId: string; vaultId?: string }
const namespace = (scope: MemoryScope) =>
  JSON.stringify([scope.repositoryId, scope.vaultId ?? null])
const tokens = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []

function embed(text: string) {
  const vector = new Int8Array(512)
  for (const word of tokens(text)) {
    let hash = 2166136261
    for (const c of word) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619)
    const index = hash & 511
    vector[index] = Math.min(127, Math.max(-127, vector[index] + (hash < 0 ? -1 : 1)))
  }
  return vector
}
function cosine(a: Int8Array, b: Buffer) {
  const v = new Int8Array(b.buffer, b.byteOffset, b.byteLength)
  let dot = 0,
    left = 0,
    right = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * v[i]
    left += a[i] ** 2
    right += v[i] ** 2
  }
  return dot / (Math.sqrt(left * right) || 1)
}
export function canonicalRemote(url: string) {
  const remote = url.replace(/^([^/@:]+@)?([^/:]+):(?=[^/])/, 'ssh://$2/')
  try {
    const parsed = new URL(remote)
    if (!['ssh:', 'http:', 'https:', 'git:'].includes(parsed.protocol) || !parsed.host) return
    const path = parsed.pathname.replace(/\/+$/, '').replace(/\.git$/, '')
    return path ? parsed.host.toLowerCase() + path : undefined
  } catch {
    return
  }
}
function fileHashes(root: string, paths: string[], missingAllowed = false) {
  return Object.fromEntries(
    paths.map((path) => {
      try {
        const base = realpathSync(root)
        const file = realpathSync(resolve(base, path))
        const rel = relative(base, file)
        const info = statSync(file)
        if (
          isAbsolute(path) ||
          isAbsolute(rel) ||
          rel.startsWith('..' + sep) ||
          rel === '..' ||
          !info.isFile() ||
          info.size > 8 * 1024 * 1024
        )
          throw new Error()
        return [path, sha256(readFileSync(file))]
      } catch {
        if (!missingAllowed)
          throw new HttpError(400, 'Cited file must be a readable file inside this checkout')
        return [path, 'missing']
      }
    }),
  )
}
export class KnowledgeBrain {
  readonly lessons
  private policies
  constructor(private store: RuntimeRecordStore) {
    this.lessons = store.collection('lesson', episodicLessonSchema)
    this.policies = store.collection('sync_policy', federatedMemorySyncPolicySchema)
    store.db.exec(`CREATE TABLE IF NOT EXISTS knowledge_documents(
      namespace TEXT NOT NULL,id TEXT NOT NULL,document TEXT NOT NULL,vector BLOB NOT NULL,
      PRIMARY KEY(namespace,id));
      CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(title,content,tags)`)
  }
  index(
    scope: MemoryScope,
    doc: Pick<KnowledgeDocument, 'kind' | 'title' | 'content'> & Partial<KnowledgeDocument>,
  ) {
    const document = decode(knowledgeDocumentSchema, {
      tags: [],
      updatedAt: now(),
      id: randomUUID(),
      ...doc,
      ...scope,
      contentHash: sha256(doc.content),
    })
    const db = this.store.db
    return db.transaction(() => {
      const { rowid } = db
        .prepare<
          [string, string, string, Buffer],
          { rowid: number }
        >(`INSERT INTO knowledge_documents VALUES(?,?,?,?)
        ON CONFLICT(namespace,id) DO UPDATE SET document=excluded.document,vector=excluded.vector RETURNING rowid`)
        .get(
          namespace(scope),
          document.id,
          JSON.stringify(document),
          Buffer.from(embed([doc.title, doc.content, ...document.tags].join(' '))),
        )!
      db.prepare('DELETE FROM knowledge_fts WHERE rowid=?').run(rowid)
      db.prepare('INSERT INTO knowledge_fts(rowid,title,content,tags) VALUES (?,?,?,?)').run(
        rowid,
        document.title,
        doc.content,
        document.tags.join(' '),
      )
      return document
    })()
  }
  indexMemories(scope: MemoryScope, memory: Memory) {
    const { repositoryId } = scope
    return this.store.db.transaction(() => {
      let offset = 0
      const revisions = new Set<string>()
      for (;;) {
        const { entries, total } = memory.list({ scope: 'project', repositoryId, offset }, true)
        for (const note of entries) {
          revisions.add(note.revision)
          this.index(scope, {
            id: 'memory:' + sha256(note.key),
            kind: 'memory',
            title: note.key,
            content: note.content,
            updatedAt: note.updatedAt,
            sourceRef: note.revision,
          })
        }
        offset += entries.length
        if (!entries.length || offset >= total) break
      }
      const invalid = this.store.db
        .prepare<
          [string],
          { rowid: number; revision: string }
        >(`SELECT rowid, json_extract(document,'$.sourceRef') revision FROM knowledge_documents
        WHERE namespace=? AND json_extract(document,'$.kind')='memory'`)
        .all(namespace(scope))
        .filter((row) => !revisions.has(row.revision))
      for (const row of invalid) {
        this.store.db.prepare('DELETE FROM knowledge_fts WHERE rowid=?').run(row.rowid)
        this.store.db.prepare('DELETE FROM knowledge_documents WHERE rowid=?').run(row.rowid)
      }
      return offset
    })()
  }
  private currentMemory(scope: MemoryScope, doc: KnowledgeDocument) {
    if (!doc.sourceRef) return false
    return !!this.store.db
      .prepare(`SELECT 1 FROM memories m LEFT JOIN memory_retention r
    ON m.scope=r.scope AND m.repository_id=r.repository_id AND m.key=r.key
    WHERE m.scope='project' AND m.repository_id=? AND m.key=? AND revision=?
    AND (expires_at IS NULL OR expires_at>?)`)
      .get(scope.repositoryId, doc.title, doc.sourceRef, now())
  }
  search(
    scope: MemoryScope,
    query: string,
    root: string,
    limit = 10,
    fixesOnly = false,
    includeMemory = true,
  ) {
    const terms = [...new Set(tokens(query))].slice(0, 32)
    if (!terms.length) return []
    const key = namespace(scope)
    const rows = this.store.db
      .prepare<
        [string, string],
        { rowid: number; rank: number }
      >(`SELECT f.rowid,f.rank FROM knowledge_fts f JOIN knowledge_documents d ON f.rowid=d.rowid
      WHERE knowledge_fts MATCH ? AND d.namespace=? ORDER BY f.rank LIMIT 200`)
      .all(terms.map((t) => '"' + t + '"').join(' OR '), key)
    const ranks = new Map(rows.map(({ rowid }, i) => [rowid, 1 / (1 + i / 10)]))
    const vector = embed(query)
    const hits = []
    for (const row of this.store.db
      .prepare<[string], { rowid: number; document: string; vector: Buffer }>(
        'SELECT rowid,document,vector FROM knowledge_documents WHERE namespace=?',
      )
      .all(key)) {
      const ftsScore = ranks.get(row.rowid) ?? 0
      const vectorScore = cosine(vector, row.vector)
      if (!ftsScore && vectorScore < 0.12) continue
      const doc = decode(knowledgeDocumentSchema, JSON.parse(row.document))
      if (doc.kind === 'memory' && (!includeMemory || !this.currentMemory(scope, doc))) continue
      if (fixesOnly && doc.kind !== 'episodic_lesson' && doc.kind !== 'terminal_fix') continue
      if (doc.kind === 'episodic_lesson' && this.refresh(scope, doc.id, root).status !== 'accepted')
        continue
      const age = Math.max(0, Date.now() - Date.parse(doc.updatedAt))
      hits.push({
        documentId: doc.id,
        kind: doc.kind,
        title: doc.title,
        snippet: doc.content.slice(0, 2000),
        sourcePath: doc.sourcePath,
        sourceRef: doc.sourceRef,
        ftsScore,
        vectorScore,
        score: rankHybridKnowledgeScore(ftsScore, vectorScore, 0.1 / (1 + age / 86400000)),
      })
    }
    const ranked = hits
      .sort((a, b) => b.score - a.score || a.documentId.localeCompare(b.documentId))
      .slice(0, limit)
    if (fixesOnly)
      for (const hit of ranked) {
        if (hit.kind !== 'episodic_lesson') continue
        const lesson = this.lessons.require(hit.documentId)
        this.lessons.put(lesson.id, { ...lesson, hitCount: lesson.hitCount + 1 })
      }
    return ranked
  }
  propose(
    scope: MemoryScope,
    root: string,
    input: Pick<EpisodicLesson, 'title' | 'errorSignature' | 'resolution' | 'sourceTaskId'>,
    paths: string[],
  ) {
    if (!paths.length) throw new HttpError(400, 'Cite at least one changed file')
    const createdAt = now(),
      id = randomUUID()
    return this.lessons.put(id, {
      ...input,
      ...scope,
      id,
      citedFileHashes: fileHashes(root, paths),
      createdAt,
      updatedAt: createdAt,
      hitCount: 0,
      status: 'proposed',
    })
  }
  refresh(scope: MemoryScope, id: string, root: string, status?: EpisodicLesson['status']) {
    const lesson = this.lessons.require(id)
    if (lesson.vaultId !== scope.vaultId || lesson.repositoryId !== scope.repositoryId)
      throw new HttpError(403, 'Lesson outside this project')
    const stale = isEpisodicLessonStale(
      lesson,
      fileHashes(root, Object.keys(lesson.citedFileHashes), true),
    )
    const next =
      stale && (status ?? lesson.status) !== 'dismissed' ? 'stale' : (status ?? lesson.status)
    if (lesson.status === next) return lesson
    return this.store.db.transaction(() => {
      const updated = this.lessons.put(id, { ...lesson, status: next, updatedAt: now() })
      if (next === 'accepted')
        this.index(scope, {
          id,
          kind: 'episodic_lesson',
          title: lesson.title,
          content: lesson.errorSignature + '\n' + lesson.resolution,
          sourcePath: Object.keys(lesson.citedFileHashes)[0],
        })
      return updated
    })()
  }
  sync(scope: MemoryScope, remote: string, policy?: FederatedMemorySyncPolicy) {
    const canonicalRemoteUrl = canonicalRemote(remote)
    const key = namespace(scope)
    if (policy) {
      if (
        policy.enabled &&
        (!canonicalRemoteUrl ||
          (policy.canonicalRemoteUrl && policy.canonicalRemoteUrl !== canonicalRemoteUrl))
      )
        throw new HttpError(409, 'Sync requires a matching canonical Git remote')
      this.policies.put(key, { ...policy, canonicalRemoteUrl })
    }
    const saved = this.policies.get(key)
    return saved && saved.canonicalRemoteUrl === canonicalRemoteUrl
      ? saved
      : {
          enabled: false,
          canonicalRemoteUrl,
          includeProjectMemories: false,
          includeEpisodicLessons: false,
          includeBotPlaybooks: false,
        }
  }
}
