import { afterEach, describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import { RuntimeRecordStore } from '../storage/runtime-records.js'
import { KnowledgeBrain, type KnowledgeEmbedder } from './knowledge-brain.js'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function createBrain(embedder?: KnowledgeEmbedder) {
  const db = openDatabase(':memory:')
  const store = new RuntimeRecordStore(db)
  cleanups.push(() => {
    store.close()
    db.close()
  })
  return new KnowledgeBrain(store, embedder ? { embedder } : undefined)
}

describe('KnowledgeBrain hash-ngram fallback and semantic threshold', () => {
  it('avoids false-positive hash collisions for unrelated queries across many notes', async () => {
    const brain = createBrain()
    const scope = { repositoryId: 'repo-1' }
    for (let i = 0; i < 150; i += 1) {
      brain.index(scope, {
        id: `doc-${i}`,
        kind: 'document',
        title: `note${i}`,
        content: 'first page',
      })
    }

    for (const query of ['blueberry', 'plum', 'watermelon', 'orchestrator', 'dockerfile']) {
      expect(brain.search(scope, query, '/tmp')).toEqual([])
      expect(await brain.searchAsync(scope, query, '/tmp')).toEqual([])
    }
  })

  it('recalls morphological variants via char-trigram similarity without FTS matches', async () => {
    const brain = createBrain()
    const scope = { repositoryId: 'repo-1' }
    brain.index(scope, {
      id: 'doc-reconnect',
      kind: 'document',
      title: 'Recovery',
      content: 'reconnecting preserves draft state',
    })
    brain.index(scope, {
      id: 'doc-migration',
      kind: 'document',
      title: 'Database',
      content: 'migrations rollback sqlite cleanly',
    })

    const reconnectHits = await brain.searchAsync(scope, 'reconnect', '/tmp')
    expect(reconnectHits[0]).toMatchObject({ documentId: 'doc-reconnect', ftsScore: 0 })
    expect(reconnectHits[0]!.vectorScore).toBeGreaterThanOrEqual(0.22)

    const migrationHits = await brain.searchAsync(scope, 'migration', '/tmp')
    expect(migrationHits[0]).toMatchObject({ documentId: 'doc-migration', ftsScore: 0 })
    expect(migrationHits[0]!.vectorScore).toBeGreaterThanOrEqual(0.22)
  })

  it('preserves the lower semantic threshold for ONNX embedders', async () => {
    const onnxEmbedder: KnowledgeEmbedder = {
      backend: 'onnx',
      dimension: 512,
      async embed(text: string) {
        const out = new Int8Array(512)
        if (text.includes('outage')) {
          out[0] = 120
        } else {
          out[0] = 20
          out[1] = 125
        }
        return out
      },
    }
    const brain = createBrain(onnxEmbedder)
    const scope = { repositoryId: 'repo-1' }
    await brain.indexAsync(scope, {
      id: 'doc-semantic',
      kind: 'document',
      title: 'Incident',
      content: 'service degradation playbook',
    })

    const hits = await brain.searchAsync(scope, 'outage', '/tmp')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ documentId: 'doc-semantic', ftsScore: 0 })
    expect(hits[0]!.vectorScore).toBeGreaterThanOrEqual(0.12)
    expect(hits[0]!.vectorScore).toBeLessThan(0.22)
  })
})
