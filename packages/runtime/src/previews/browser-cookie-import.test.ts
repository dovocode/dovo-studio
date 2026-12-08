import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import { BrowserCookieImportStore } from './browser-cookie-import.js'

describe('BrowserCookieImportStore', () => {
  it('filters by domain, rejects private profiles, and supports batch rollback', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new BrowserCookieImportStore(db)
      expect(() =>
        store.importCookies({
          dovoProfileId: 'private-default',
          sourceBrowser: 'chrome',
          cookies: [
            {
              name: 'sid',
              value: 'v',
              domain: 'github.com',
              path: '/',
              secure: true,
              httpOnly: true,
            },
          ],
        }),
      ).toThrow(/Private browser tabs/i)

      const res = store.importCookies({
        dovoProfileId: 'work-profile',
        sourceBrowser: 'chrome',
        domains: ['github.com'],
        cookies: [
          {
            name: 'user_session',
            value: 'x',
            domain: '.github.com',
            path: '/',
            secure: true,
            httpOnly: true,
          },
          {
            name: 'tracker',
            value: 'y',
            domain: 'ads.example.com',
            path: '/',
            secure: false,
            httpOnly: false,
          },
        ],
      })
      expect(res.importedCount).toBe(1)
      expect(res.skippedCount).toBe(1)
      expect(store.listBatches('work-profile')).toHaveLength(1)

      const cleared = store.clearBatch('work-profile', res.batchId)
      expect(cleared.removedCount).toBe(1)
      expect(store.listBatches('work-profile')).toHaveLength(0)
    } finally {
      db.close()
    }
  })
})
