import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { foldEuropeanText } from './text-normalize.js'

export interface TextEmbedder {
  readonly dim: number
  embed(text: string): Float32Array
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length)
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < len; i++) {
    const x = a[i]!
    const y = b[i]!
    dot += x * y
    normA += x * x
    normB += y * y
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom > 0 ? dot / denom : 0
}

const potionManifestSchema = z.object({
  dim: z.number().int().positive(),
  vocabSize: z.number().int().positive(),
  quantization: z.literal('int8'),
})

/**
 * Pure TypeScript static word-piece / subword INT8 embedder compatible with exported
 * Model2Vec (`minishlab/potion-multilingual-128M` INT8) tables.
 *
 * Zero neural network runtime: performs O(tokens) table lookup, dequantizes via per-row
 * float32 scale, mean-pools, and L2-normalizes in ~0.01–0.1 ms.
 */
export class PotionInt8Embedder implements TextEmbedder {
  readonly dim: number
  private readonly vocab: ReadonlyMap<string, number>
  private readonly weights: Int8Array
  private readonly scales: Float32Array

  constructor(
    dim: number,
    vocab: ReadonlyMap<string, number>,
    weights: Int8Array,
    scales: Float32Array,
  ) {
    if (weights.length < scales.length * dim) {
      throw new Error('Potion INT8 embedding weights are truncated')
    }
    this.dim = dim
    this.vocab = vocab
    this.weights = weights
    this.scales = scales
  }

  static async loadFromDirectory(directory: string): Promise<PotionInt8Embedder> {
    const manifest = potionManifestSchema.parse(
      JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')),
    )
    const rawVocab = z
      .record(z.string(), z.number().int().nonnegative())
      .parse(JSON.parse(await readFile(join(directory, 'vocab.json'), 'utf8')))
    const vocab = new Map<string, number>(Object.entries(rawVocab))
    const weightBuf = await readFile(join(directory, 'embeddings.int8.bin'))
    const scaleBuf = await readFile(join(directory, 'scales.f32.bin'))

    const weights = new Int8Array(weightBuf.buffer, weightBuf.byteOffset, weightBuf.byteLength)
    const scales = new Float32Array(
      scaleBuf.buffer,
      scaleBuf.byteOffset,
      Math.floor(scaleBuf.byteLength / 4),
    )
    if (scales.length !== manifest.vocabSize) {
      throw new Error(
        `Potion scale length mismatch: expected ${manifest.vocabSize}, got ${scales.length}`,
      )
    }
    return new PotionInt8Embedder(manifest.dim, vocab, weights, scales)
  }

  private lookupTokenIds(text: string): number[] {
    const ids: number[] = []
    const tokens = text
      .toLowerCase()
      .split(/[\s\p{P}]+/u)
      .filter(Boolean)

    for (const rawToken of tokens) {
      const exact = this.vocab.get(rawToken) ?? this.vocab.get(foldEuropeanText(rawToken))
      if (exact !== undefined) {
        ids.push(exact)
        continue
      }
      // Greedy longest-prefix WordPiece fallback for unseen inflections across EU languages.
      let start = 0
      while (start < rawToken.length) {
        let matched: number | undefined
        let end = rawToken.length
        while (end > start) {
          const piece = start === 0 ? rawToken.slice(start, end) : `##${rawToken.slice(start, end)}`
          const found = this.vocab.get(piece)
          if (found !== undefined) {
            matched = found
            break
          }
          end--
        }
        if (matched === undefined) break
        ids.push(matched)
        start = end
      }
    }
    return ids
  }

  embed(text: string): Float32Array {
    const out = new Float32Array(this.dim)
    const ids = this.lookupTokenIds(text)
    if (ids.length === 0) return out

    for (const id of ids) {
      if (id >= this.scales.length) continue
      const scale = this.scales[id]!
      const offset = id * this.dim
      for (let d = 0; d < this.dim; d++) {
        out[d] = out[d]! + this.weights[offset + d]! * scale
      }
    }

    let normSq = 0
    for (let d = 0; d < this.dim; d++) {
      const v = out[d]! / ids.length
      out[d] = v
      normSq += v * v
    }
    const norm = Math.sqrt(normSq)
    if (norm > 0) {
      for (let d = 0; d < this.dim; d++) out[d] = out[d]! / norm
    }
    return out
  }
}
