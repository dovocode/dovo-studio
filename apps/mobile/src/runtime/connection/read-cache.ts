import { Directory, File, Paths } from 'expo-file-system'
import { writeAsStringAsync, deleteAsync, makeDirectoryAsync } from 'expo-file-system/legacy'
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto'
import {
  boundReadCacheIndex,
  createRuntimeReadCache,
  readCacheBytes,
  readCacheIndex,
  type CacheStorage,
  type RuntimeConnection,
} from '@dovo/protocol'
const digest = (value: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, value)
const root = () => new Directory(Paths.document, 'runtime-read-cache')
async function fileFor(key: string) {
  const match = /^dovo\.read-cache\.v1\.([a-f0-9]{64})\.([a-f0-9]{64})\.(.+)$/.exec(key)
  if (!match) throw new Error('Invalid offline cache key')
  const directory = new Directory(root(), match[1], match[2])
  const name = `${await digest(match[3])}.json`
  return {
    directory,
    name,
    file: new File(directory, name),
    backup: new File(directory, name + '.backup'),
  }
}
async function readIfPresent(file: File, backup?: File) {
  if (!file.exists) return null
  try {
    return await file.text()
  } catch (error) {
    if (file.exists && !backup?.exists) throw error
    return null
  }
}
function isCompleteJson(value: string | null) {
  if (value === null) return false
  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}

type PendingIndexPublication = {
  kept: Array<{ key: string; bytes: number }>
  evict: string[]
}

const reconciledPrefixes = new Set<string>()

async function reconcilePendingIndex(prefix: string): Promise<void> {
  if (reconciledPrefixes.has(prefix)) return
  reconciledPrefixes.add(prefix)
  const journalKey = `${prefix}_index.pending`
  const raw = await storage.getItem(journalKey)
  if (!raw) return
  try {
    const parsed = JSON.parse(raw) as Partial<PendingIndexPublication>
    if (Array.isArray(parsed.kept)) {
      await storage.setItem(`${prefix}_index`, JSON.stringify(parsed.kept))
    }
    if (Array.isArray(parsed.evict)) {
      for (const oldKey of parsed.evict) {
        if (typeof oldKey === 'string') await storage.removeItem(prefix + oldKey)
      }
    }
  } catch {
    // Discard corrupt recovery journal without harming valid entries.
  }
  await storage.removeItem(journalKey).catch(() => {})
}

// Large histories exceed AsyncStorage's Android SQLite limits. Use app-private files.
const storage: CacheStorage = {
  async getItem(key) {
    const { file, backup } = await fileFor(key)
    const published = await readIfPresent(file, backup)
    if (published !== null && (!backup.exists || isCompleteJson(published))) return published
    // Publication can overlap this read. Check the primary again if cleanup removed the backup.
    return (await readIfPresent(backup)) ?? (await readIfPresent(file))
  },
  async setItem(key, value) {
    const { directory, name, file, backup } = await fileFor(key)
    if (!directory.exists) await makeDirectoryAsync(directory.uri, { intermediates: true })
    const temporary = new File(directory, `${name}.tmp`)
    const temporaryUri = temporary.uri
    try {
      await writeAsStringAsync(temporaryUri, value)
      // Expo overwrite can remove the old file before the move succeeds.
      if (file.exists) {
        if (backup.exists && !isCompleteJson(await readIfPresent(file, backup))) {
          await deleteAsync(file.uri, { idempotent: true })
        } else {
          await deleteAsync(backup.uri, { idempotent: true })
          await file.move(backup)
        }
      }
      await temporary.move(new File(directory, name))
    } catch (error) {
      await deleteAsync(temporaryUri, { idempotent: true }).catch(() => {})
      throw error
    }
    await deleteAsync(backup.uri, { idempotent: true }).catch(() => {})
  },
  async removeItem(key) {
    const { file, backup } = await fileFor(key)
    await deleteAsync(backup.uri, { idempotent: true })
    await deleteAsync(file.uri, { idempotent: true })
  },
  async removePrefix(prefix) {
    const match = /^dovo\.read-cache\.v1\.([a-f0-9]{64})\.$/.exec(prefix)
    if (!match) throw new Error('Invalid offline cache namespace')
    for (const key of reconciledPrefixes) if (key.startsWith(prefix)) reconciledPrefixes.delete(key)
    const directory = new Directory(root(), match[1])
    await deleteAsync(directory.uri, { idempotent: true })
  },
  async writeIndexedItem(prefix, key, value, limit, maxBytes) {
    await reconcilePendingIndex(prefix)
    await storage.setItem(prefix + key, value)
    const rawIndex = await storage.getItem(`${prefix}_index`)
    const previous: Array<{ key: string; bytes: number }> = []
    for (const item of readCacheIndex(rawIndex)) {
      if (typeof item === 'string') {
        const existing = await storage.getItem(prefix + item)
        previous.push({ key: item, bytes: existing === null ? 0 : readCacheBytes(existing) })
      } else {
        previous.push(item)
      }
    }
    const entries = [
      ...previous.filter((item) => item.key !== key),
      { key, bytes: readCacheBytes(value) },
    ]
    const kept = boundReadCacheIndex(entries, limit, maxBytes)
    const evict = entries.slice(0, entries.length - kept.length).map((old) => old.key)
    const journalKey = `${prefix}_index.pending`
    const publication: PendingIndexPublication = { kept, evict }
    // Persist the publication plan first so an OS termination mid-eviction can finish cleanly on next startup.
    await storage.setItem(journalKey, JSON.stringify(publication))
    await storage.setItem(`${prefix}_index`, JSON.stringify(kept))
    for (const oldKey of evict) await storage.removeItem(prefix + oldKey)
    await storage.removeItem(journalKey).catch(() => {})
  },
}
export const mobileReadCache = (connection: RuntimeConnection) =>
  createRuntimeReadCache(connection, storage, digest)
