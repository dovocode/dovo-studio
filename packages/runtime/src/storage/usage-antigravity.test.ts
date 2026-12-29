import Database from 'better-sqlite3'
import protobuf from 'protobufjs'
import { mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { AntigravityUsageCache, readAntigravityUsage } from './usage-antigravity.js'

function write(path: string, input: number) {
  const db = new Database(path)
  try {
    db.exec('CREATE TABLE steps (idx INTEGER, metadata BLOB)')
    const tally = protobuf.Writer.create().uint32(16).uint32(input).finish()
    const step = protobuf.Writer.create().uint32(74).bytes(tally).finish()
    db.prepare('INSERT INTO steps VALUES (?, ?)').run(1, Buffer.from(step))
  } finally {
    db.close()
  }
}

it('reuses unchanged summaries and matches a full scan after replacing one database', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dovo-usage-agy-')))
  const cache = new AntigravityUsageCache()
  const a = join(root, 'a.db'),
    b = join(root, 'b.db')
  try {
    write(a, 7)
    write(b, 11)
    const read = async () => readAntigravityUsage(root, 0, new Set(), cache)
    const first = await read()
    expect(first.records.map((r) => r.turn.tokens).sort((a, b) => a! - b!)).toEqual([7, 11])
    const prior = await cache.scan(a, 'a')
    expect(await read()).toEqual(first)
    expect((await cache.scan(a, 'a')).rows).toBe(prior.rows)
    const other = join(root, 'replacement')
    write(other, 13)
    await rename(other, b)
    const changed = await read()
    expect(changed).toEqual(await readAntigravityUsage(root, 0, new Set()))
    expect(changed.records.find((r) => r.sessionId === 'b')?.turn.tokens).toBe(13)
    expect((await cache.scan(a, 'a')).rows).toBe(prior.rows)
    expect(
      (await readAntigravityUsage(root, Date.now() + 10000, new Set(), cache)).records,
    ).toHaveLength(0)
    const seen = new Set<string>()
    expect(
      (await readAntigravityUsage(root, 0, new Set(['acp:a']), cache, seen)).records,
    ).toHaveLength(1)
    cache.prune(seen)
    expect(cache.size).toBe(1)
    const tiny = new AntigravityUsageCache(1)
    expect(await readAntigravityUsage(root, 0, new Set(), tiny)).toEqual(changed)
    expect(tiny.size).toBe(0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('invalidates cached usage when a WAL changes before checkpointing', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dovo-usage-wal-')))
  const path = join(root, 'a.db')
  write(path, 12)
  const db = new Database(path)
  try {
    db.pragma('journal_mode=WAL')
    db.pragma('wal_autocheckpoint=0')
    const cache = new AntigravityUsageCache()
    const read = async () => readAntigravityUsage(root, 0, new Set(), cache)
    expect((await read()).records).toHaveLength(1)
    await read()
    db.exec('INSERT INTO steps SELECT 2,metadata FROM steps WHERE idx=1')
    expect((await read()).records).toHaveLength(2)
  } finally {
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})
