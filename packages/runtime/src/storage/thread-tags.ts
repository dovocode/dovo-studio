import {
  isThreadHiddenByRecordingMode,
  normalizeThreadTag,
  type RecordingPrivacyConfig,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import type { Services } from '../services.js'

export function setTaskTags(s: Services, taskId: string, rawTags: readonly string[]): string[] {
  const task = s.store.get().tasks.find((t) => t.id === taskId)
  if (!task) throw new HttpError(404, 'Thread not found.')
  const tags = [...new Set(rawTags.map(normalizeThreadTag).filter(Boolean))].slice(0, 24)
  s.store.updateTask(taskId, (current) => ({
    ...current,
    tags: tags.length > 0 ? tags : undefined,
  }))
  return tags
}

export function listAllThreadTags(s: Services): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>()
  for (const task of s.store.get().tasks) {
    if (task.archivedAt) continue
    for (const tag of task.tags ?? []) {
      const normalized = normalizeThreadTag(tag)
      if (!normalized) continue
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export function updateRecordingPrivacy(
  s: Services,
  patch: Partial<RecordingPrivacyConfig>,
): RecordingPrivacyConfig {
  const current = s.preferences.get()
  const next: RecordingPrivacyConfig = {
    recordingMode: patch.recordingMode ?? current.recordingPrivacy.recordingMode,
    hiddenTags: patch.hiddenTags
      ? [...new Set(patch.hiddenTags.map(normalizeThreadTag).filter(Boolean))].slice(0, 32)
      : current.recordingPrivacy.hiddenTags,
    redactProjectPaths: patch.redactProjectPaths ?? current.recordingPrivacy.redactProjectPaths,
  }
  s.preferences.save({ ...current, recordingPrivacy: next })
  return next
}

export function countHiddenThreadsInRecordingMode(s: Services): number {
  const config = s.preferences.get().recordingPrivacy
  if (!config.recordingMode) return 0
  return s.store
    .get()
    .tasks.filter((task) => !task.archivedAt && isThreadHiddenByRecordingMode(task.tags, config))
    .length
}
