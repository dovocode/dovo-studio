import { ModelCatalogCache } from '@dovo/client-runtime'
import {
  decodeResult,
  modelCatalogPresentation,
  modelCatalogSchema,
  type ModelCatalog,
  type RuntimeReadCache,
} from '@dovo/protocol'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { Schema } from 'effect'
import { readWorkspaceDocument, writeWorkspaceDocument } from './read-cache'

const catalogs = new WeakMap<RuntimeReadCache, ModelCatalogCache<ModelCatalog>>()

/** The workspace cache fences late writes and clears this pairing's metadata on forget. */
export function browserModelCatalogCache(owner?: RuntimeReadCache | null) {
  const existing = owner && catalogs.get(owner)
  if (existing) return existing
  const cache = new ModelCatalogCache<ModelCatalog>({
    storage: owner
      ? {
          getItem: async (key) => (await owner.read(key, Schema.String))?.value ?? null,
          setItem: (key, value) => owner.write(key, value),
        }
      : { getItem: readWorkspaceDocument, setItem: writeWorkspaceDocument },
    hash: async (value) => bytesToHex(sha256(utf8ToBytes(value))),
    decode: (value) => {
      const result = decodeResult(modelCatalogSchema, value)
      return result.success ? result.data : null
    },
    presentation: modelCatalogPresentation,
  })
  if (owner) catalogs.set(owner, cache)
  return cache
}
