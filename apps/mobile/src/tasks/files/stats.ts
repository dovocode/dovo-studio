import { countLineChanges, type ChangedFile } from '@dovo/protocol'
const statsCache = new WeakMap<
  ChangedFile,
  { before: string; after: string; stats: { additions: number; deletions: number } }
>()
export function fileStats(file: ChangedFile) {
  const cached = statsCache.get(file)
  if (!file.preview && cached?.before === file.before && cached.after === file.after)
    return cached.stats
  if (file.preview) {
    const { additions = 0, deletions = 0 } = file.preview.savedCheckpoint ?? {}
    return { additions, deletions }
  }
  const stats = countLineChanges(file.before, file.after)
  statsCache.set(file, { before: file.before, after: file.after, stats })
  return stats
}
