import { expect, it } from 'vite-plus/test'
import { randomUUID, randomBytes } from 'node:crypto'
import { startRuntime } from '../index.js'
import {
  browserBookmarkVault,
  browserPinVault,
  browserTransferInfo,
  browserTransferVault,
  browserTransferResult,
  createRuntimeClient,
} from '@dovo/protocol'

it('exchanges one encrypted snapshot across paired clients and rejects stale replacement or deletion', async () => {
  const server = await startRuntime({
    databasePath: ':memory:',
    port: 0,
    ownerToken: randomBytes(32).toString('hex'),
  })
  try {
    const address = 'http://127.0.0.1:' + server.port
    const route = '/api/browser/transfer'
    const client = (name: string) => {
      const token = randomBytes(32).toString('hex')
      server.services.devices.add(name, token)
      const client = createRuntimeClient({ address, token })
      return (body: unknown) => client.request(route, body, browserTransferResult)
    }
    const a = client('Studio'),
      b = client('Laptop')
    expect((await fetch(address + route, { method: 'POST' })).ok).toBe(false)
    const pass = randomUUID()
    const checkToken = randomBytes(32).toString('hex')
    server.services.devices.add('Second tab', checkToken)
    const checker = createRuntimeClient({ address, token: checkToken })
    const meta = (vault: string) =>
      checker.request(route + '/check', { vault }, browserTransferInfo)
    const first = await browserTransferVault(pass, server.services.runtimeId)
    const second = await browserTransferVault(pass, server.services.runtimeId)
    const vault = first.vault
    const data = {
      kind: 'bookmarks' as const,
      links: [{ title: 'Project', url: 'http://private-project.test/', folder: 'Dovo' }],
    }
    const save = { action: 'save', vault, previous: null, box: first.seal(data) }
    const read = { action: 'read', vault }
    expect(await b(read)).toBeNull()
    const sync = await browserBookmarkVault(pass, server.services.runtimeId)
    expect(sync.vault).not.toEqual(vault)
    const desktop = await browserPinVault(pass, server.services.runtimeId)
    const phone = await browserPinVault(pass, server.services.runtimeId)
    expect([vault, sync.vault]).not.toContain(desktop.vault)
    const pins = { urls: [data.links[0].url], removed: [] }
    const writePins = {
      action: 'save',
      vault: desktop.vault,
      previous: null,
      box: desktop.seal(pins),
    }
    const pinned = await a(writePins)
    const fromPhone = await b({ action: 'read', vault: phone.vault })
    expect(phone.open(fromPhone!)).toEqual(pins)
    const replacement = { urls: ['https://second.test/'], removed: [] }
    const updated = await b({
      ...writePins,
      previous: fromPhone!.version,
      box: phone.seal(replacement),
    })
    await expect(a({ ...writePins, previous: pinned!.version })).rejects.toThrow(/changed/i)
    expect((await meta(desktop.vault))?.version).toBe(updated!.version)
    expect(desktop.open((await a({ action: 'read', vault: desktop.vault }))!)).toEqual(replacement)
    const record = { links: data.links, removed: [] }
    const encrypted = await a({
      action: 'save',
      vault: sync.vault,
      previous: null,
      box: sync.seal(record),
    })
    expect(sync.open(encrypted!)).toEqual(record)
    expect(await meta(sync.vault)).toEqual({
      version: encrypted!.version,
      expires: encrypted!.expires,
    })
    expect(await meta(vault)).toBeNull()
    expect((await fetch(address + route + '/check', { method: 'POST' })).ok).toBe(false)
    const current = await a(save)
    expect(current).toBeTruthy()
    expect(await a(save)).toEqual(current)
    const received = await b(read)
    expect(second.open(received!)).toEqual(data)
    expect(() => second.open({ ...received!, version: '0'.repeat(64) })).toThrow(/changed/)
    expect(
      JSON.stringify(server.services.db.prepare('select * from browser_transfers').all()),
    ).not.toContain('private-project')
    await expect(a({ ...save, box: undefined, links: data.links })).rejects.toThrow(
      /invalid|unexpected|expected|missing|box/i,
    )
    const next = await b({
      ...save,
      previous: current!.version,
      box: second.seal({ kind: 'tabs', links: [] }),
    })
    await expect(a(save)).rejects.toThrow(/changed/i)
    const remove = { action: 'remove', vault, previous: current!.version }
    await expect(a(remove)).rejects.toThrow(/changed/i)
    expect(await a(read)).toEqual(next)
    expect(await b({ ...remove, previous: next!.version })).toBeNull()
    expect(await a(read)).toBeNull()
    const last = await a(save)
    server.services.encryptedBrowserLinks.expire(last!.expires)
    expect(await a(read)).toBeNull()
    expect(await meta(sync.vault)).toBeNull()
  } finally {
    await server.close()
  }
}, 20000)
