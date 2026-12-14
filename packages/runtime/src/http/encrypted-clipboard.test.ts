import { expect, it } from 'vite-plus/test'
import { randomUUID, randomBytes } from 'node:crypto'
import { startRuntime } from '../index.js'
import { clipboardResultSchema, createRuntimeClient, deviceSyncKeySchema } from '@dovo/protocol'
import {
  clipboardVault,
  deriveClipboardKey,
} from '../../../../apps/desktop/electron/clipboard-vault.js'

it('exchanges authenticated ciphertext across paired desktops without leaking text or replaying duplicates', async () => {
  const server = await startRuntime({
    databasePath: ':memory:',
    port: 0,
    ownerToken: randomBytes(32).toString('hex'),
  })
  try {
    const address = 'http://127.0.0.1:' + server.port
    const client = (name: string) => {
      const token = randomBytes(32).toString('hex')
      server.services.devices.add(name, token)
      return createRuntimeClient({ address, token })
    }
    const first = client('Studio'),
      second = client('Laptop')
    expect((await fetch(address + '/api/device-sync-key')).ok).toBe(false)
    const firstKey = await first.request('/api/device-sync-key', undefined, deviceSyncKeySchema, {
      method: 'GET',
    })
    const secondKey = await second.request('/api/device-sync-key', undefined, deviceSyncKeySchema, {
      method: 'GET',
    })
    expect(firstKey.key).toMatch(/^[a-f0-9]{64}$/)
    expect(secondKey.key).toBe(firstKey.key)
    const route = '/api/desktop/clipboard'
    expect((await fetch(address + route, { method: 'POST' })).ok).toBe(false)
    const pass = randomUUID()
    const a = clipboardVault(await deriveClipboardKey(pass, server.services.runtimeId))
    const b = clipboardVault(await deriveClipboardKey(pass, server.services.runtimeId))
    const text = 'private fixture ' + randomUUID()
    const now = Date.now()
    const clip = { text, id: randomUUID(), created: now, source: 'TextEdit', expires: now + 60000 }
    const item = a.seal(clip)
    expect(JSON.stringify(item)).not.toContain(text)
    expect(() => b.open({ ...item, expires: item.expires + 1 })).toThrow(/authenticate/i)
    expect(() => clipboardVault(randomBytes(32)).open(item)).toThrow(/authenticate/i)
    const read = { vault: a.vault, add: [], remove: [] }
    for (let i = 0; i < 2; i++)
      await first.request(route, { ...read, add: [item] }, clipboardResultSchema)
    const result = await second.request(route, read, clipboardResultSchema)
    expect(result.entries?.map(b.open)).toEqual([clip])
    expect(
      JSON.stringify(server.services.db.prepare('select * from encrypted_clipboard').all()),
    ).not.toContain(text)
    expect(
      (await second.request(route, { ...read, cursor: result.cursor }, clipboardResultSchema))
        .entries,
    ).toBeUndefined()
    await expect(
      first.request(route, { ...read, add: [clip] }, clipboardResultSchema),
    ).rejects.toThrow(/ciphertext|unexpected|expected|invalid/i)
    await first.request(route, { ...read, remove: [clip.id] }, clipboardResultSchema)
    expect((await second.request(route, read, clipboardResultSchema)).entries).toEqual([])
    // A reply lost before deletion can cause a late re-delivery from the original client.
    await first.request(route, { ...read, add: [item] }, clipboardResultSchema)
    expect((await second.request(route, read, clipboardResultSchema)).entries).toEqual([])
    await first.request(
      route,
      { ...read, add: [a.seal({ ...clip, id: randomUUID() })] },
      clipboardResultSchema,
    )
    server.services.encryptedClipboard.expire(clip.expires)
    expect((await second.request(route, read, clipboardResultSchema)).entries).toEqual([])
  } finally {
    await server.close()
  }
})
