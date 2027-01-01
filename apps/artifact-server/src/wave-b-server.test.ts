import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createArtifactServer } from './server.js'
import { ArtifactStore } from './store.js'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
})

describe('artifact server viewer caching and health detail', () => {
  it('serves /viewer.js with ETag, Cache-Control, and 304 Not Modified and exposes /health?detail=1 on loopback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-artifact-wave-b-'))
    const store = new ArtifactStore(join(dir, 'artifacts.sqlite'))
    const { server } = createArtifactServer({
      store,
      origin: 'http://127.0.0.1:4199',
      connectOrigin: 'http://127.0.0.1:4198',
      serviceKey: 'a'.repeat(43),
      viewerScript: 'console.log("viewer-v1");',
      sharingScript: 'console.log("sharing-v1");',
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      store.db.close()
      rmSync(dir, { recursive: true, force: true })
    })
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP address')
    const base = `http://127.0.0.1:${addr.port}`

    const first = await fetch(base + '/viewer.js')
    expect(first.status).toBe(200)
    const etag = first.headers.get('etag')
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/)
    expect(first.headers.get('cache-control')).toContain('max-age=300')
    expect(await first.text()).toContain('viewer-v1')

    const second = await fetch(base + '/viewer.js', {
      headers: { 'If-None-Match': etag! },
    })
    expect(second.status).toBe(304)

    const plainHealth = await (await fetch(base + '/health')).json()
    expect(plainHealth).toEqual({ ok: true, service: 'dovo-artifacts' })

    const detailHealth = (await (await fetch(base + '/health?detail=1')).json()) as {
      ok: boolean
      detail?: { ready: boolean; maxRequests: number }
    }
    expect(detailHealth.ok).toBe(true)
    expect(detailHealth.detail?.ready).toBe(true)
    expect(detailHealth.detail?.maxRequests).toBe(8)
  })
})
