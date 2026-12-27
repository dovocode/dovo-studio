import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createBrowserPasswordStore, type SafeStorageLike } from './browser-passwords.js'

const temps: string[] = []
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

const mockSafeStorage = (available = true): SafeStorageLike => ({
  isEncryptionAvailable: () => available,
  encryptString: (plain) =>
    Buffer.from(`enc:${Buffer.from(plain, 'utf8').toString('hex')}`, 'utf8'),
  decryptString: (buf) => {
    const str = buf.toString('utf8')
    if (!str.startsWith('enc:')) throw new Error('bad cipher')
    return Buffer.from(str.slice(4), 'hex').toString('utf8')
  },
})

describe('browser-passwords', () => {
  it('stores encrypted passwords only, never writes plaintext, and supports prompt save/never/delete', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-pass-'))
    temps.push(dir)
    const store = createBrowserPasswordStore(dir, mockSafeStorage(true))

    const prompt = store.queueSavePrompt({
      windowId: 1,
      key: 'tab-1',
      profileId: 'default',
      pageUrl: 'https://app.example.com/login',
      username: 'dominic@example.com',
      password: 'super-secret-password',
    })
    expect(prompt).toBeTruthy()
    expect(prompt?.isUpdate).toBe(false)
    expect(store.listPrompts(1)).toHaveLength(1)

    const saved = store.respondSavePrompt(prompt!.id, 'save')
    expect(saved?.username).toBe('dominic@example.com')

    // Plaintext password must never appear on disk.
    const onDisk = readFileSync(join(dir, 'default.json'), 'utf8')
    expect(onDisk).not.toContain('super-secret-password')

    const decrypted = store.decryptCredential('default', saved!.id)
    expect(decrypted).toEqual({
      origin: 'https://app.example.com',
      username: 'dominic@example.com',
      password: 'super-secret-password',
    })

    // Same credential does not re-prompt.
    expect(
      store.queueSavePrompt({
        windowId: 1,
        key: 'tab-1',
        profileId: 'default',
        pageUrl: 'https://app.example.com/login',
        username: 'dominic@example.com',
        password: 'super-secret-password',
      }),
    ).toBeUndefined()

    // Deleting removes it cleanly.
    expect(store.deleteCredential('default', saved!.id)).toHaveLength(0)

    // Never decision suppresses future prompts for that origin.
    const p2 = store.queueSavePrompt({
      windowId: 1,
      key: 'tab-1',
      profileId: 'default',
      pageUrl: 'https://never.example.com/login',
      username: 'bob',
      password: 'pw',
    })
    store.respondSavePrompt(p2!.id, 'never')
    expect(
      store.queueSavePrompt({
        windowId: 1,
        key: 'tab-1',
        profileId: 'default',
        pageUrl: 'https://never.example.com/login',
        username: 'bob',
        password: 'pw2',
      }),
    ).toBeUndefined()
  })

  it('refuses saving when OS encryption is unavailable and rejects non-localhost plain HTTP', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-pass-unavail-'))
    temps.push(dir)
    const unavailable = createBrowserPasswordStore(dir, mockSafeStorage(false))
    expect(() =>
      unavailable.saveCredential('default', 'https://app.example.com', 'u', 'p'),
    ).toThrow(/encryption is unavailable/i)

    const available = createBrowserPasswordStore(dir, mockSafeStorage(true))
    expect(() =>
      available.saveCredential('default', 'http://insecure.example.com', 'u', 'p'),
    ).toThrow(/HTTPS or localhost/i)
    expect(
      available.saveCredential('default', 'http://localhost:3000/login', 'dev', 'devpass').origin,
    ).toBe('http://localhost:3000')
    expect(
      available.saveCredential('default', 'http://[::1]:3000/login', 'dev', 'devpass').origin,
    ).toBe('http://[::1]:3000')
  })
})
