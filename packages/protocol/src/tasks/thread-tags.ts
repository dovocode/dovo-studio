import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const threadTagSchema = maxValue(minValue(Schema.String, 1), 40)
export type ThreadTag = Schema.Schema.Type<typeof threadTagSchema>

export const recordingPrivacyConfigSchema = mutableStruct({
  recordingMode: Schema.Boolean,
  hiddenTags: maxValue(mutableArray(threadTagSchema), 32),
  redactProjectPaths: Schema.optional(Schema.Boolean),
})
export type RecordingPrivacyConfig = Schema.Schema.Type<typeof recordingPrivacyConfigSchema>

export const defaultRecordingPrivacyConfig = (): RecordingPrivacyConfig => ({
  recordingMode: false,
  hiddenTags: ['private', 'confidential', 'client'],
  redactProjectPaths: false,
})

export function normalizeThreadTag(tag: string): string {
  return tag
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

/** Determine whether a thread should be concealed in the sidebar / switcher while Recording Mode is active. */
export function isThreadHiddenByRecordingMode(
  threadTags: readonly string[] | undefined,
  config: RecordingPrivacyConfig | undefined,
): boolean {
  if (!config?.recordingMode) return false
  if (!threadTags?.length || !config.hiddenTags.length) return false
  const hiddenSet = new Set(config.hiddenTags.map(normalizeThreadTag).filter(Boolean))
  return threadTags.some((tag) => hiddenSet.has(normalizeThreadTag(tag)))
}
