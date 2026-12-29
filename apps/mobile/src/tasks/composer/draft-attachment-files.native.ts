import AsyncStorage from '@react-native-async-storage/async-storage'
import { Directory, File, Paths } from 'expo-file-system'
import { DraftAttachmentStore } from './draft-attachment-store'

const indexKey = 'dovo.draft-attachments.v1'
/** The system may empty the cache folder at any time. It never removes documents. */
const folder = () => new Directory(Paths.document, 'draft-attachments')
const create = () => {
  const directory = folder()
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true })
  return directory
}

export const draftAttachments = new DraftAttachmentStore({
  files: () => {
    const directory = folder()
    return directory.exists ? directory.list().map((entry) => entry.name) : []
  },
  uri: (file) => new File(create(), file).uri,
  copy: async (sourceUri, file) => {
    const target = new File(create(), file)
    if (target.exists) target.delete()
    await new File(sourceUri).copy(target)
  },
  remove: (file) => {
    const target = new File(folder(), file)
    if (target.exists) target.delete()
  },
  readIndex: () => AsyncStorage.getItem(indexKey),
  writeIndex: (value) => AsyncStorage.setItem(indexKey, value),
})
