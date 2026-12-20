import AsyncStorage from '@react-native-async-storage/async-storage'
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { deleteAsync, makeDirectoryAsync, writeAsStringAsync } from 'expo-file-system/legacy'
import { Platform } from 'react-native'
import type { DetailDraftOverflowStorage, DetailDraftStorage } from './detail-drafts'

const overflowRoot = () => new Directory(Paths.document, 'detail-draft-overflow')

async function overflowLocation(key: string) {
  const name = `${await digestStringAsync(CryptoDigestAlgorithm.SHA256, key)}.json`
  const directory = overflowRoot()
  return {
    directory,
    name,
    file: new File(directory, name),
    backup: new File(directory, `${name}.backup`),
  }
}

async function readIfPresent(file: File, backup?: File): Promise<string | null> {
  if (!file.exists) return null
  try {
    return await file.text()
  } catch (error) {
    if (file.exists && !backup?.exists) throw error
    return null
  }
}

function isCompleteJson(value: string | null): boolean {
  if (value === null) return false
  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}

const nativeOverflowStorage: DetailDraftOverflowStorage = {
  async read(key) {
    const { file, backup } = await overflowLocation(key)
    const published = await readIfPresent(file, backup)
    if (published !== null && (!backup.exists || isCompleteJson(published))) return published
    return (await readIfPresent(backup)) ?? (await readIfPresent(file))
  },
  async write(key, value) {
    const { directory, name, file, backup } = await overflowLocation(key)
    if (!directory.exists) await makeDirectoryAsync(directory.uri, { intermediates: true })
    const temporary = new File(directory, `${name}.tmp`)
    const temporaryUri = temporary.uri
    try {
      await writeAsStringAsync(temporaryUri, value)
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
  async remove(key) {
    const { file, backup } = await overflowLocation(key)
    await deleteAsync(backup.uri, { idempotent: true })
    await deleteAsync(file.uri, { idempotent: true })
  },
}

/** Shared durable storage for mobile detail drafts, spilling >512 KB credential-free drafts to app-private files. */
export const detailDraftStorage: DetailDraftStorage = {
  getAllKeys: () => AsyncStorage.getAllKeys(),
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
  ...(Platform.OS !== 'web' ? { overflow: nativeOverflowStorage } : {}),
}
