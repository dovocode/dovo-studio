import { expect, it } from 'vite-plus/test'
import {
  draftAttachmentLifetimeMs,
  DraftAttachmentStore,
  type DraftAttachmentDisk,
} from './draft-attachment-store'

const documents = 'file:///documents/draft-attachments/'
/** Documents and the index survive a relaunch. The cache does not have to. */
function phone() {
  const files = new Map<string, string>()
  const cache = new Map<string, string>()
  let index: string | null = null
  let readable = true
  const disk: DraftAttachmentDisk = {
    files: () => [...files.keys()],
    uri: (file) => documents + file,
    copy: async (source, file) => {
      const data = cache.get(source)
      if (data === undefined) throw new Error('The source file is gone')
      files.set(file, data)
    },
    remove: (file) => void files.delete(file),
    readIndex: async () => {
      if (!readable) throw new Error('Storage is locked')
      return index
    },
    writeIndex: async (value) => {
      index = value
    },
  }
  return {
    files,
    cache,
    index: () => index,
    setReadable: (value: boolean) => (readable = value),
    launch: (now?: () => number) => new DraftAttachmentStore(disk, now),
  }
}
const photo = { id: 'photo', name: 'photo.jpg', mimeType: 'image/jpeg' }
const pdf = { id: 'pdf', name: 'plan.pdf', mimeType: 'application/pdf' }

it('keeps a photo and a PDF when the cache is emptied and the app starts again', async () => {
  const device = phone()
  device.cache.set('file:///cache/a.jpg', 'photo bytes')
  device.cache.set('file:///cache/b.pdf', 'pdf bytes')
  const before = device.launch()
  await before.save('draft', photo, 'file:///cache/a.jpg')
  await before.save('draft', pdf, 'file:///cache/b.pdf')
  device.cache.clear()

  const restored = await device.launch().restore('draft')
  expect(restored.map(({ name, mimeType }) => ({ name, mimeType }))).toEqual([
    { name: 'photo.jpg', mimeType: 'image/jpeg' },
    { name: 'plan.pdf', mimeType: 'application/pdf' },
  ])
  expect(restored.map(({ uri }) => device.files.get(uri.slice(documents.length)))).toEqual([
    'photo bytes',
    'pdf bytes',
  ])
  expect(await device.launch().restore('another draft')).toEqual([])
})

it('deletes a file when its last draft lets it go', async () => {
  const device = phone()
  device.cache.set('file:///cache/a.jpg', 'photo bytes')
  const store = device.launch()
  const uri = await store.save('first', photo, 'file:///cache/a.jpg')
  await store.save('second', photo, uri)
  await store.discard('first', 'photo')
  expect(device.files.size).toBe(1)
  await store.discard('second', 'photo')
  expect(device.files.size).toBe(0)
  expect(device.index()).toBe('[]')
})

it('does not delete a file under a running upload', async () => {
  const device = phone()
  device.cache.set('file:///cache/a.jpg', 'photo bytes')
  const store = device.launch()
  const release = store.hold(await store.save('draft', photo, 'file:///cache/a.jpg'))
  await store.discard('draft', 'photo')
  expect(device.files.size).toBe(1)
  release()
  release()
  expect(device.files.size).toBe(0)
})

it('saves a failed upload without a second copy, and removes a finished one', async () => {
  const device = phone()
  const store = device.launch()
  const pasted = store.open('clipboard-1.png')
  device.files.set('clipboard-1.png', 'png bytes')
  expect(await store.save('draft', photo, pasted.uri)).toBe(pasted.uri)
  pasted.release()
  expect([...device.files.keys()]).toEqual(['clipboard-1.png'])

  const finished = store.open('clipboard-2.png')
  device.files.set('clipboard-2.png', 'png bytes')
  finished.release()
  expect([...device.files.keys()]).toEqual(['clipboard-1.png'])
})

it('clears leftovers and expired drafts, but keeps everything while the index is unreadable', async () => {
  const device = phone()
  device.cache.set('file:///cache/a.jpg', 'photo bytes')
  await device.launch(() => 0).save('draft', photo, 'file:///cache/a.jpg')
  device.files.set('clipboard-crashed.png', 'half a file')

  device.setReadable(false)
  await expect(device.launch(() => 1).restore('draft')).rejects.toThrow('Storage is locked')
  expect(device.files.size).toBe(2)

  device.setReadable(true)
  expect(await device.launch(() => 1).restore('draft')).toHaveLength(1)
  expect([...device.files.keys()]).toEqual(['pending-attachment-photo'])
  expect(await device.launch(() => draftAttachmentLifetimeMs + 1).restore('draft')).toEqual([])
  expect(device.files.size).toBe(0)
})
