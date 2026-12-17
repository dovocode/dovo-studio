import { filePreviewSchema, type FilePreview } from '../../scm/repositories/file-previews.js'
import type { RuntimeReadCache } from './read-cache.js'

export function savedCheckpointPreviewKey(
  taskId: string,
  turnId: string,
  checkoutId: string | undefined,
  path: string,
  fingerprint: string,
) {
  return `checkpoint-preview:${JSON.stringify([taskId, turnId, checkoutId ?? '', path, fingerprint])}`
}

/** Saved checkpoint bytes are immutable for this key, even across a reconnect. */
export async function readSavedCheckpointPreview(
  cache: RuntimeReadCache | null | undefined,
  key: string,
  load: (() => Promise<FilePreview | null>) | undefined,
) {
  const cached =
    cache && !cache.closed ? await cache.read(key, filePreviewSchema).catch(() => null) : null
  if (cached) return cached.value
  if (!load) return null
  const preview = await load()
  if (preview && cache && !cache.closed) void cache.write(key, preview).catch(() => {})
  return preview
}
