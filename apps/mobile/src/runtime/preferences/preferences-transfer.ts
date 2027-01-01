import { decodeResult } from '@dovo/protocol'
import * as DocumentPicker from 'expo-document-picker'
import { Directory, File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import {
  defaultMobilePreferences,
  mobilePreferencesSchema,
  readMobilePreferences,
  updateMobilePreferences,
  type MobilePreferences,
} from './app-preferences'

export const MAX_MOBILE_PREFERENCES_IMPORT_BYTES = 1024 * 1024

export type MobilePreferencesImportResult = {
  readonly appliedKeys: readonly (keyof MobilePreferences)[]
  readonly skippedKeys: readonly string[]
  readonly patch: Partial<MobilePreferences>
}

/**
 * Serialize mobile local preferences into the shared Dovo Studio backup envelope.
 * Never contains device tokens, pairing secrets, or server credentials.
 */
export function exportMobilePreferencesJson(
  prefs: MobilePreferences = readMobilePreferences(),
  exportedAt = new Date().toISOString(),
): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt,
      preferences: prefs,
    },
    null,
    2,
  )
}

/**
 * Parse and validate a Dovo Studio preferences backup JSON string field by field.
 * Unknown keys (for example desktop-only settings) or invalid values are skipped safely.
 */
export function parseMobilePreferencesImport(raw: string): MobilePreferencesImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('Could not parse JSON settings file.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid settings file: expected a JSON object.')
  }
  const envelope = parsed as Record<string, unknown>
  const candidate =
    'preferences' in envelope &&
    envelope.preferences &&
    typeof envelope.preferences === 'object' &&
    !Array.isArray(envelope.preferences)
      ? (envelope.preferences as Record<string, unknown>)
      : envelope

  const appliedKeys: (keyof MobilePreferences)[] = []
  const skippedKeys: string[] = []
  const patch: Record<string, unknown> = {}

  for (const [field, value] of Object.entries(candidate)) {
    if (!Object.hasOwn(defaultMobilePreferences, field)) {
      skippedKeys.push(field)
      continue
    }
    const check = decodeResult(mobilePreferencesSchema, {
      ...defaultMobilePreferences,
      [field]: value,
    })
    if (check.success) {
      patch[field] = (check.data as Record<string, unknown>)[field]
      appliedKeys.push(field as keyof MobilePreferences)
    } else {
      skippedKeys.push(field)
    }
  }

  if (appliedKeys.length === 0) {
    throw new Error('No recognized mobile settings were found in that file.')
  }

  return {
    appliedKeys,
    skippedKeys,
    patch: patch as Partial<MobilePreferences>,
  }
}

/** Write a mobile settings JSON backup to app cache and present the Share Sheet. */
export async function shareMobilePreferencesExport(nowIso?: string): Promise<string> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('File sharing is unavailable on this device.')
  }
  const dir = new Directory(Paths.cache, 'settings-exports')
  dir.create({ intermediates: true })
  const stamp = (nowIso ?? new Date().toISOString()).slice(0, 19).replace(/[:T]/g, '-')
  const file = new File(dir, `dovo-mobile-settings-${stamp}.json`)
  file.write(exportMobilePreferencesJson(readMobilePreferences(), nowIso))
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    UTI: 'public.json',
  })
  return file.uri
}

/** Pick a JSON backup via the OS document picker, validate fields, and apply them locally. */
export async function pickAndImportMobilePreferences(): Promise<
  (MobilePreferencesImportResult & { canceled: false }) | { canceled: true }
> {
  const picked = await DocumentPicker.getDocumentAsync({
    copyToCacheDirectory: true,
    type: ['application/json', 'text/plain', '*/*'],
  })
  if (picked.canceled || !picked.assets[0]) {
    return { canceled: true }
  }
  const file = new File(picked.assets[0].uri)
  if (file.size > MAX_MOBILE_PREFERENCES_IMPORT_BYTES) {
    throw new Error('Choose a settings file smaller than 1 MB.')
  }
  const content = await file.text()
  const result = parseMobilePreferencesImport(content)
  updateMobilePreferences(result.patch)
  return { ...result, canceled: false }
}
