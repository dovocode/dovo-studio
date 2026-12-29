import { expect, it } from 'vite-plus/test'
import { randomBytes } from 'node:crypto'
import { decode, terminalBufferExportSchema } from '@dovo/protocol'
import { startRuntime } from '../../index.js'

it('reports when the terminal still has the first error and when it fell out of the replay buffer', async () => {
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  try {
    const read = async (maxLines?: number) => {
      const response = await fetch(`http://127.0.0.1:${runtime.port}/api/terminals/export-buffer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ terminalId: 'shell', maxLines }),
      })
      expect(response.status).toBe(200)
      return decode(terminalBufferExportSchema, (await response.json()).export)
    }
    const store = runtime.services.round34.ptyReplay
    store.append(
      'shell',
      Array.from({ length: 2500 }, (_, i) => (i === 9 ? 'first error' : 'line ' + (i + 1))).join(
        '\r\n',
      ),
    )
    const tail = await read(2000)
    expect(tail).toMatchObject({ lines: 2000, truncated: true })
    expect(tail.text).toMatch(/^line 501\n/)
    const all = await read()
    expect(all).toMatchObject({ lines: 2500, truncated: false })
    expect(all.text.split('\r\n')[9]).toBe('first error')
    store.append('shell', 'x'.repeat(530000))
    const clipped = await read()
    expect(clipped.truncated).toBe(true)
    expect(clipped.text).not.toContain('first error')
  } finally {
    await runtime.close()
  }
})
