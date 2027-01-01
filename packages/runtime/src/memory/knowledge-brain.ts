import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { availableParallelism } from 'node:os'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import {
  decode,
  detectSecretLeak,
  episodicLessonSchema,
  federatedMemorySyncPolicySchema,
  knowledgeDocumentSchema,
  isEpisodicLessonStale,
  rankHybridKnowledgeScore,
  redactCredentialText,
  type KnowledgeDocument,
  type EpisodicLesson,
  type FederatedMemorySyncPolicy,
} from '@dovo/protocol'
import type { Memory } from '../memory/memory.js'
import { HttpError } from '../errors.js'
import { now, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'

export type MemoryScope = { repositoryId: string; vaultId?: string }
export interface KnowledgeEmbedder {
  readonly backend: 'onnx' | 'hash-ngram'
  readonly modelId?: string
  readonly modelPath?: string
  readonly dimension?: number
  embed(text: string): Promise<Int8Array>
  dispose?(): Promise<void>
}

export interface OnnxTokenizer {
  encode(
    text: string,
    maxLength?: number,
  ): { inputIds: BigInt64Array; attentionMask: BigInt64Array }
}

const EMBEDDING_DIM = 512
const HASH_MODEL_ID = `hash-ngram:${EMBEDDING_DIM}`
const HASH_PROJECTION_SEEDS = [2166136261, 3162277661, 1469598103, 2654435761] as const
const ONNX_MIN_VECTOR_SCORE = 0.12
const HASH_MIN_VECTOR_SCORE = 0.22

const namespace = (scope: MemoryScope) =>
  JSON.stringify([scope.repositoryId, scope.vaultId ?? null])
const tokens = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []

function fnv1a(value: string, seed = 2166136261): number {
  let hash = seed
  for (let i = 0; i < value.length; i += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619)
  }
  return hash
}

function mix32(hash: number): number {
  let h = hash
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  return h ^ (h >>> 16)
}

function projectFeature(accum: Float32Array, feature: string, weight: number): void {
  const step = weight / Math.sqrt(HASH_PROJECTION_SEEDS.length)
  for (const seed of HASH_PROJECTION_SEEDS) {
    const hash = mix32(fnv1a(feature, seed))
    accum[hash & 511] += hash < 0 ? -step : step
  }
}

function quantizeNormalized(raw: Float32Array): Int8Array {
  let normSq = 0
  for (let i = 0; i < raw.length; i += 1) normSq += raw[i] * raw[i]
  const scale = normSq > 0 ? 127 / Math.sqrt(normSq) : 0
  const out = new Int8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = Math.min(127, Math.max(-127, Math.round(raw[i] * scale)))
  }
  return out
}

function loadSiblingVocabTokenizer(modelPath: string): OnnxTokenizer | undefined {
  const dir = dirname(modelPath)
  const vocabPath = join(dir, 'vocab.txt')
  const tokenizerJsonPath = join(dir, 'tokenizer.json')
  let vocab: Map<string, number> | undefined
  if (existsSync(tokenizerJsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(tokenizerJsonPath, 'utf8')) as {
        model?: { vocab?: Record<string, number> }
      }
      if (parsed?.model?.vocab && typeof parsed.model.vocab === 'object') {
        vocab = new Map(Object.entries(parsed.model.vocab))
      }
    } catch {
      // Fall through to vocab.txt check.
    }
  }
  if (!vocab && existsSync(vocabPath)) {
    try {
      const lines = readFileSync(vocabPath, 'utf8').split(/\r?\n/)
      vocab = new Map<string, number>()
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]) vocab.set(lines[i], i)
      }
    } catch {
      // Ignore unreadable vocab file.
    }
  }
  if (!vocab || vocab.size === 0) return undefined
  const unkId = vocab.get('[UNK]') ?? vocab.get('<unk>') ?? 0
  const clsId = vocab.get('[CLS]') ?? vocab.get('<s>')
  const sepId = vocab.get('[SEP]') ?? vocab.get('</s>')
  return {
    encode(text: string, maxLength = 128) {
      const ids: number[] = []
      if (clsId !== undefined) ids.push(clsId)
      for (const word of tokens(text)) {
        if (ids.length >= maxLength - (sepId !== undefined ? 1 : 0)) break
        const direct = vocab!.get(word)
        if (direct !== undefined) {
          ids.push(direct)
          continue
        }
        // Greedy WordPiece decomposition using the real vocabulary.
        let start = 0
        let matched = false
        while (start < word.length && ids.length < maxLength - (sepId !== undefined ? 1 : 0)) {
          let end = word.length
          let found: number | undefined
          while (end > start) {
            const piece = start === 0 ? word.slice(start, end) : `##${word.slice(start, end)}`
            const pieceId = vocab!.get(piece)
            if (pieceId !== undefined) {
              found = pieceId
              break
            }
            end--
          }
          if (found === undefined) {
            matched = false
            break
          }
          ids.push(found)
          matched = true
          start = end
        }
        if (!matched) ids.push(unkId)
      }
      if (sepId !== undefined && ids.length < maxLength) ids.push(sepId)
      if (ids.length === 0) ids.push(unkId)
      const inputIds = new BigInt64Array(ids.length)
      const attentionMask = new BigInt64Array(ids.length)
      for (let i = 0; i < ids.length; i++) {
        inputIds[i] = BigInt(ids[i])
        attentionMask[i] = 1n
      }
      return { inputIds, attentionMask }
    },
  }
}

function embed(text: string): Int8Array {
  const accum = new Float32Array(512)
  for (const word of tokens(text)) {
    projectFeature(accum, 'w:' + word, 1)
    if (word.length >= 4) {
      for (let i = 0; i <= word.length - 3; i += 1) {
        projectFeature(accum, 't:' + word.slice(i, i + 3), 0.5)
      }
    }
  }
  return quantizeNormalized(accum)
}

/** Load a local ONNX semantic embedding model using bundled onnxruntime-node (zero network calls).
 * Transformer graphs expecting `input_ids` require a real tokenizer (`options.tokenizer` or a
 * sibling `tokenizer.json` / `vocab.txt`) rather than feeding arbitrary hash IDs into model weights. */
export async function createOnnxKnowledgeEmbedder(
  modelPath: string,
  options?: { tokenizer?: OnnxTokenizer },
): Promise<KnowledgeEmbedder> {
  const session = await InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    intraOpNumThreads: Math.min(4, availableParallelism()),
    interOpNumThreads: 1,
    graphOptimizationLevel: 'all',
    logSeverityLevel: 3,
  })
  const needsTokenIds = session.inputNames.some((name) => name === 'input_ids' || name === 'tokens')
  const tokenizer =
    options?.tokenizer ?? (needsTokenIds ? loadSiblingVocabTokenizer(modelPath) : undefined)
  if (needsTokenIds && !tokenizer) {
    await session.release()
    throw new Error(
      `ONNX model "${modelPath}" requires a tokenizer (tokenizer.json or vocab.txt); falling back to hash-ngram embeddings.`,
    )
  }
  const modelId = `onnx:${sha256(modelPath).slice(0, 16)}`
  return {
    backend: 'onnx',
    modelId,
    modelPath,
    async embed(text: string): Promise<Int8Array> {
      const feeds: Record<string, Tensor> = {}
      const encoded = tokenizer ? tokenizer.encode(text, 128) : undefined
      const seqLen = encoded ? encoded.inputIds.length : 1
      const tokenTypeIds = new BigInt64Array(seqLen)
      for (const name of session.inputNames) {
        if (name === 'attention_mask' && encoded) {
          feeds[name] = new Tensor('int64', encoded.attentionMask, [1, seqLen])
        } else if (name === 'token_type_ids') {
          feeds[name] = new Tensor('int64', tokenTypeIds, [1, seqLen])
        } else if ((name === 'input_ids' || name === 'tokens') && encoded) {
          feeds[name] = new Tensor('int64', encoded.inputIds, [1, seqLen])
        } else {
          // Support simple float vector ONNX graphs as well.
          const dense = Float32Array.from(embed(text), (v) => v / 127)
          feeds[name] = new Tensor('float32', dense, [1, dense.length])
        }
      }
      const outputs = await session.run(feeds)
      const firstOutput = outputs[session.outputNames[0]]
      if (!firstOutput) return embed(text)
      const data = Array.from(firstOutput.data as ArrayLike<number>, Number)
      const dims = firstOutput.dims
      // Mean-pool [1, seqLen, hidden] or use [1, hidden] directly.
      let pooled: Float32Array
      if (dims.length === 3 && dims[1] > 0 && dims[2] > 0) {
        const hidden = dims[2]
        pooled = new Float32Array(hidden)
        for (let t = 0; t < dims[1]; t += 1) {
          for (let h = 0; h < hidden; h += 1) {
            pooled[h] += data[t * hidden + h] / dims[1]
          }
        }
      } else {
        pooled = Float32Array.from(data)
      }
      return quantizeNormalized(pooled)
    },
    async dispose() {
      await session.release()
    },
  }
}
function cosine(a: Int8Array, b: Buffer) {
  const v = new Int8Array(b.buffer, b.byteOffset, b.byteLength)
  if (a.length === 0 || a.length !== v.length) return 0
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
  private embedder?: KnowledgeEmbedder
  private embedderPromise?: Promise<KnowledgeEmbedder | undefined>
  private readonly onnxModelPath?: string
  private readonly onLessonsChanged?: () => void
  constructor(
    private store: RuntimeRecordStore,
    options?: {
      embedder?: KnowledgeEmbedder
      onnxModelPath?: string
      onLessonsChanged?: () => void
    },
  ) {
    this.onLessonsChanged = options?.onLessonsChanged
    this.embedder = options?.embedder
    this.onnxModelPath = options?.onnxModelPath ?? process.env.DOVO_KNOWLEDGE_ONNX_MODEL
    this.lessons = store.collection('lesson', episodicLessonSchema)
    this.policies = store.collection('sync_policy', federatedMemorySyncPolicySchema)
    store.db.exec(`CREATE TABLE IF NOT EXISTS knowledge_documents(
      namespace TEXT NOT NULL,id TEXT NOT NULL,document TEXT NOT NULL,vector BLOB NOT NULL,
      embedding_model_id TEXT NOT NULL DEFAULT '${HASH_MODEL_ID}',
      PRIMARY KEY(namespace,id));
      CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(title,content,tags)`)
    const columns = store.db.prepare('PRAGMA table_info(knowledge_documents)').all() as Array<{
      name: string
    }>
    if (!columns.some((col) => col.name === 'embedding_model_id')) {
      store.db.exec(
        `ALTER TABLE knowledge_documents ADD COLUMN embedding_model_id TEXT NOT NULL DEFAULT '${HASH_MODEL_ID}'`,
      )
    }
  }
  private embedderModelId(embedder?: KnowledgeEmbedder): string {
    if (!embedder || embedder.backend === 'hash-ngram') return HASH_MODEL_ID
    return (
      embedder.modelId ??
      `onnx:${embedder.modelPath ? sha256(embedder.modelPath).slice(0, 16) : 'custom'}:${embedder.dimension ?? EMBEDDING_DIM}`
    )
  }
  private async resolveEmbedder(): Promise<KnowledgeEmbedder | undefined> {
    if (this.embedder) return this.embedder
    const modelPath = this.onnxModelPath?.trim()
    if (!modelPath || !existsSync(modelPath)) return undefined
    this.embedderPromise ??= createOnnxKnowledgeEmbedder(modelPath)
      .then((loaded) => {
        this.embedder = loaded
        return loaded
      })
      .catch(() => undefined)
    return this.embedderPromise
  }
  embeddingStatus(): {
    backend: 'onnx' | 'hash-ngram'
    modelPath?: string
    dimension: number
    onnxAvailable: boolean
  } {
    if (this.embedder) {
      return {
        backend: this.embedder.backend,
        dimension: this.embedder.dimension ?? EMBEDDING_DIM,
        onnxAvailable: this.embedder.backend === 'onnx',
        ...(this.embedder.modelPath ? { modelPath: this.embedder.modelPath } : {}),
      }
    }
    const modelPath = this.onnxModelPath?.trim()
    if (modelPath && existsSync(modelPath)) {
      return { backend: 'onnx', modelPath, dimension: EMBEDDING_DIM, onnxAvailable: true }
    }
    return { backend: 'hash-ngram', dimension: EMBEDDING_DIM, onnxAvailable: false }
  }
  async dispose() {
    const active = this.embedder
    this.embedder = undefined
    this.embedderPromise = undefined
    await active?.dispose?.()
  }
  private storeIndexedDocument(
    scope: MemoryScope,
    doc: Pick<KnowledgeDocument, 'kind' | 'title' | 'content'> & Partial<KnowledgeDocument>,
    vector: Int8Array,
    embeddingModelId = HASH_MODEL_ID,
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
          [string, string, string, Buffer, string],
          { rowid: number }
        >(`INSERT INTO knowledge_documents (namespace,id,document,vector,embedding_model_id) VALUES(?,?,?,?,?)
        ON CONFLICT(namespace,id) DO UPDATE SET document=excluded.document,vector=excluded.vector,embedding_model_id=excluded.embedding_model_id RETURNING rowid`)
        .get(
          namespace(scope),
          document.id,
          JSON.stringify(document),
          Buffer.from(vector),
          embeddingModelId,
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
  index(
    scope: MemoryScope,
    doc: Pick<KnowledgeDocument, 'kind' | 'title' | 'content'> & Partial<KnowledgeDocument>,
  ) {
    const text = [doc.title, doc.content, ...(doc.tags ?? [])].join(' ')
    return this.storeIndexedDocument(scope, doc, embed(text), HASH_MODEL_ID)
  }
  async indexAsync(
    scope: MemoryScope,
    doc: Pick<KnowledgeDocument, 'kind' | 'title' | 'content'> & Partial<KnowledgeDocument>,
  ) {
    const text = [doc.title, doc.content, ...(doc.tags ?? [])].join(' ')
    const activeEmbedder = await this.resolveEmbedder()
    const vector = activeEmbedder ? await activeEmbedder.embed(text) : embed(text)
    return this.storeIndexedDocument(scope, doc, vector, this.embedderModelId(activeEmbedder))
  }
  async indexTurn(
    scope: MemoryScope,
    turn: { taskId: string; turnId: string; title: string; text: string; paths: string[] },
    scrub: (text: string) => string,
  ) {
    const text = turn.text.trim()
    if (!turn.paths.length && (!/[\p{L}\p{N}]/u.test(text) || /^(ok|done)[.!]?$/i.test(text)))
      return
    const files = turn.paths.length ? 'Changed files: ' + turn.paths.join(', ') : ''
    if (detectSecretLeak([turn.title, text, files].join('\n'))) return
    const clean = (value: string) => redactCredentialText(scrub(value))
    const content = [clean(text).slice(0, 1400), clean(files).slice(0, 500)]
      .filter(Boolean)
      .join('\n')
    await this.indexAsync(scope, {
      id: `turn:${turn.taskId}:${turn.turnId}`,
      kind: 'thread_summary',
      title: clean(turn.title).trim().slice(0, 400) || 'Completed turn',
      sourceRef: turn.taskId,
      content,
    })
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
    return this.searchWithVector(
      scope,
      query,
      embed(query),
      root,
      limit,
      fixesOnly,
      includeMemory,
      HASH_MIN_VECTOR_SCORE,
      HASH_MODEL_ID,
    )
  }
  async searchAsync(
    scope: MemoryScope,
    query: string,
    root: string,
    limit = 10,
    fixesOnly = false,
    includeMemory = true,
  ) {
    return this.searchProjects([{ scope, root }], query, limit, fixesOnly, includeMemory)
  }
  async searchProjects(
    projects: readonly { scope: MemoryScope; root: string }[],
    query: string,
    limit: number,
    fixesOnly = false,
    includeMemory = true,
  ) {
    if (!projects.length) return []
    const activeEmbedder = await this.resolveEmbedder()
    const vector = activeEmbedder ? await activeEmbedder.embed(query) : embed(query)
    const modelId = this.embedderModelId(activeEmbedder)
    const minVectorScore =
      activeEmbedder?.backend === 'onnx' ? ONNX_MIN_VECTOR_SCORE : HASH_MIN_VECTOR_SCORE
    const hits = projects.flatMap(({ scope, root }) =>
      this.searchWithVector(
        scope,
        query,
        vector,
        root,
        limit,
        fixesOnly,
        includeMemory,
        minVectorScore,
        modelId,
      ),
    )
    return hits.sort((a, b) => b.score - a.score).slice(0, limit)
  }
  private searchWithVector(
    scope: MemoryScope,
    query: string,
    vector: Int8Array,
    root: string,
    limit = 10,
    fixesOnly = false,
    includeMemory = true,
    minVectorScore = HASH_MIN_VECTOR_SCORE,
    embeddingModelId = HASH_MODEL_ID,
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
    const hits = []
    for (const row of this.store.db
      .prepare<
        [string],
        { rowid: number; document: string; vector: Buffer; embedding_model_id: string }
      >(
        'SELECT rowid,document,vector,embedding_model_id FROM knowledge_documents WHERE namespace=?',
      )
      .all(key)) {
      const ftsScore = ranks.get(row.rowid) ?? 0
      const vectorScore =
        row.embedding_model_id === embeddingModelId ? cosine(vector, row.vector) : 0
      if (!ftsScore && vectorScore < minVectorScore) continue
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
    const lesson = this.lessons.put(id, {
      ...input,
      ...scope,
      id,
      citedFileHashes: fileHashes(root, paths),
      createdAt,
      updatedAt: createdAt,
      hitCount: 0,
      status: 'proposed',
    })
    this.onLessonsChanged?.()
    return lesson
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
    const result = this.store.db.transaction(() => {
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
    if (!this.store.db.inTransaction && (lesson.status === 'proposed' || next === 'proposed'))
      this.onLessonsChanged?.()
    return result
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
