import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import { BrowserCookieImportStore, toPlaywrightCookies } from './browser-cookie-import.js'
import { RemoteBrowsers } from './browser.js'

describe('BrowserCookieImportStore', () => {
  it('filters by domain, rejects private profiles, lists cookies, and supports batch rollback', () => {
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
            expiresAt: '2099-01-01T00:00:00.000Z',
          },
          {
            name: 'expired_session',
            value: 'old',
            domain: '.github.com',
            path: '/',
            secure: true,
            httpOnly: true,
            expiresAt: '2020-01-01T00:00:00.000Z',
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
      expect(res.importedCount).toBe(2)
      expect(res.skippedCount).toBe(1)
      expect(store.listBatches('work-profile')).toHaveLength(1)
      expect(store.listCookies('work-profile')).toHaveLength(2)
      expect(store.listCookies('private-default')).toEqual([])

      const pwCookies = toPlaywrightCookies(
        store.listCookies('work-profile'),
        Date.parse('2026-01-01T00:00:00.000Z'),
      )
      expect(pwCookies).toHaveLength(1)
      expect(pwCookies[0]).toMatchObject({
        name: 'user_session',
        value: 'x',
        domain: '.github.com',
        path: '/',
        secure: true,
        httpOnly: true,
      })

      const cleared = store.clearBatch('work-profile', res.batchId)
      expect(cleared.removedCount).toBe(2)
      expect(cleared.removedCookies).toHaveLength(2)
      expect(store.listBatches('work-profile')).toHaveLength(0)
      expect(store.listCookies('work-profile')).toHaveLength(0)
    } finally {
      db.close()
    }
  })

  it('applies and removes imported cookies on live non-isolated browser contexts', async () => {
    const browsers = new RemoteBrowsers()
    const added: unknown[] = []
    const cleared: unknown[] = []
    const fakeContext = {
      isClosed: () => false,
      addCookies: async (cookies: unknown[]) => {
        added.push(...cookies)
      },
      clearCookies: async (filter: unknown) => {
        cleared.push(filter)
      },
    }
    const profiles = (
      browsers as unknown as {
        profiles: Map<string, { context: Promise<unknown>; users: number; profileId: string }>
      }
    ).profiles
    profiles.set('default', {
      context: Promise.resolve(fakeContext),
      users: 1,
      profileId: 'default',
    })
    profiles.set('isolated:default', {
      context: Promise.resolve({
        isClosed: () => false,
        addCookies: async () => {
          throw new Error('isolated context must not receive imported cookies')
        },
        clearCookies: async () => {
          throw new Error('isolated context must not be cleared')
        },
      }),
      users: 1,
      profileId: 'default',
    })

    const applied = await browsers.applyImportedCookies('default', [
      {
        name: 'sid',
        value: 'token123',
        domain: '.example.com',
        path: '/',
        secure: true,
        httpOnly: true,
      },
    ])
    expect(applied).toBe(1)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ name: 'sid', value: 'token123', domain: '.example.com' })

    const updated = await browsers.removeImportedCookies('default', [
      {
        name: 'sid',
        value: 'token123',
        domain: '.example.com',
        path: '/',
        secure: true,
        httpOnly: true,
      },
    ])
    expect(updated).toBe(1)
    expect(cleared).toEqual([{ name: 'sid', domain: '.example.com', path: '/' }])
  })
})
