import type { BookmarkKeyStore } from '@dovo/studio-core/browser-bookmarks'

// The non-exportable wrapping key stays in the Studio origin's browser storage.
type Wrapped = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer }
async function transaction(id: string, write?: Wrapped | null) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('dovo.browser.keys', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('bookmarks')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    return await new Promise<Wrapped | undefined>((resolve, reject) => {
      const tx = db.transaction('bookmarks', write === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('bookmarks')
      const req =
        write === undefined
          ? store.get(id)
          : write === null
            ? store.delete(id)
            : store.put(write, id)
      tx.oncomplete = () => resolve(write === undefined ? req.result : undefined)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
export const browserBookmarkStorage: BookmarkKeyStore | undefined =
  typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle
    ? undefined
    : {
        async read(id) {
          const row = await transaction(id)
          if (!row) return null
          const bytes = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: row.iv, additionalData: new TextEncoder().encode(id) },
            row.key,
            row.ciphertext,
          )
          return new TextDecoder().decode(bytes)
        },
        async write(id, value) {
          if (value === null) {
            await transaction(id, null)
            return
          }
          const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
            'encrypt',
            'decrypt',
          ])
          const iv = crypto.getRandomValues(new Uint8Array(12))
          const ciphertext = await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(id) },
            key,
            new TextEncoder().encode(value),
          )
          await transaction(id, { key, iv, ciphertext })
        },
      }
