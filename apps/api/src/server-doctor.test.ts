import { expect, it, vi } from 'vite-plus/test'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { setupServer } from './server-config'
import { doctorText, serverDoctor } from './server-doctor'

it('reports occupied ports, missing providers and offline Docker with no secrets or writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'doctor-'))
  const server = createServer((socket) => socket.end())
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Test listener missing')
    setupServer(dir, { port: String(address.port) })
    const secret = 'never-echo-private-fixture'
    await writeFile(
      join(dir, 'runtime-connection.json'),
      JSON.stringify({ token: secret, address: 'invalid-' + secret }),
    )
    const before = await readdir(dir)
    vi.stubEnv('PATH', dir)
    const report = await serverDoctor(dir)
    expect(report.runtime).toMatchObject({ running: false, portStatus: 'occupied' })
    expect(report.docker.running).toBe(false)
    expect(report.adapters.some((a) => a.kind === 'executable' && !a.available)).toBe(true)
    expect(doctorText(report)).toContain('--port')
    for (const text of [JSON.stringify(report), doctorText(report)])
      expect(text).not.toContain(secret)
    expect(await readdir(dir)).toEqual(before)
  } finally {
    server.close()
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
})
