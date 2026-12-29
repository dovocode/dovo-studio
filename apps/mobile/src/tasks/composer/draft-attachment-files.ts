import { File, Paths } from 'expo-file-system'
import { DraftAttachmentStore } from './draft-attachment-store'

let index: string | null = null

/** Browser builds have no documents folder. Files live as long as the page does. */
export const draftAttachments = new DraftAttachmentStore({
  files: () => [],
  uri: (file) => new File(Paths.cache, file).uri,
  copy: async (sourceUri, file) => {
    await new File(sourceUri).copy(new File(Paths.cache, file))
  },
  remove: (file) => {
    const target = new File(Paths.cache, file)
    if (target.exists) target.delete()
  },
  readIndex: async () => index,
  writeIndex: async (value) => {
    index = value
  },
})
