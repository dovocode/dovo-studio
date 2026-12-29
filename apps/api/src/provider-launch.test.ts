import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decode, defaultTaskHarness, providerStatusSchema } from '@dovo/protocol'
import { startRuntime } from '@dovo/runtime'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { deferredLoginPath } from './login-path.js'

vi.setConfig({ testTimeout: 30_000 })
afterEach(() => vi.unstubAllEnvs())

const agentSource = `
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const input = JSON.parse(line)
  if (input.id === undefined || !input.method) return
  if (input.method === 'initialize') return send({ id: input.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  if (input.method === 'session/new') return send({ id: input.id, result: { sessionId: 'session', configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'chosen-model', options: [{ value: 'chosen-model', name: 'Chosen' }] }] } })
  if (input.method === 'session/prompt') return send({ id: input.id, result: { stopReason: 'end_turn' } })
  send({ id: input.id, result: {} })
})
`

it.skipIf(process.platform === 'win32')(
  'reports the executable that a real turn starts when the login PATH is unavailable',
  async () => {
    const home = await mkdtemp(join(tmpdir(), 'dovo-launch-'))
    const wrapper = join(home, '.local/bin/agy')
    const shim = join(home, '.local/share/mise/shims/agy')
    const started = join(home, 'started')
    const broken = join(home, 'broken')
    await writeFile(join(home, 'agent.cjs'), agentSource)
    const launcher = (version: string) => `#!/bin/sh
if [ -e "${broken}" ]; then exit 1; fi
if [ "$1" = "--version" ]; then echo "agy ${version}"; exit 0; fi
echo "$0" >> "${started}"
exec "${process.execPath}" "${join(home, 'agent.cjs')}"
`
    for (const [path, version] of [
      [wrapper, '1.2.3'],
      [shim, '9.9.9'],
    ] as const) {
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, launcher(version), { mode: 0o700 })
    }
    vi.stubEnv('HOME', home)
    vi.stubEnv('MISE_DATA_DIR', undefined)
    vi.stubEnv('SHELL', join(home, 'no-such-shell'))
    vi.stubEnv('PATH', process.env.PATH)
    const loginPath = deferredLoginPath()
    vi.stubEnv('DOVO_DATA_ROOT', join(home, 'data'))
    const token = 'provider-launch-test-token-of-32-characters'
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: token,
      port: 0,
      refreshProviderPath: loginPath.refresh,
      waitForProviderPath: loginPath.whenReady,
    })
    try {
      const s = runtime.services
      const profile = {
        ...defaultTaskHarness('acp'),
        id: 'agy',
        name: 'Agy',
        endpoint: 'agy',
        model: 'chosen-model',
        env: { AGY_TOKEN: 'private-credential' },
      }
      const project = join(home, 'project')
      await mkdir(project)
      s.store.update((workspace) => ({
        ...workspace,
        agents: [profile],
        repositories: [
          { id: 'repo', name: 'Launch test', kind: 'folder', path: project, branch: '' },
        ],
      }))
      const check = async () => {
        const response = await fetch(`http://127.0.0.1:${runtime.port}/api/agents/probe`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'agy' }),
        })
        const text = await response.text()
        expect(text).not.toContain('private-credential')
        expect(response.status).toBe(200)
        return decode(providerStatusSchema, JSON.parse(text))
      }

      const task = s.tasks.create({
        title: 'Launch',
        repositoryId: 'repo',
        agentId: 'agy',
        objective: 'Say hello',
      })
      await (
        await s.tasks.start(task.id)
      ).done
      expect((await readFile(started, 'utf8')).trim().split('\n').at(-1)).toBe(wrapper)

      await writeFile(broken, '')
      expect(await check()).toMatchObject({
        available: false,
        launch: {
          command: 'agy',
          executable: wrapper,
          source: 'user-bin',
          lastConnected: { by: 'turn', executable: wrapper },
        },
      })
      expect(s.store.get().agents[0]?.model).toBe('chosen-model')

      await rm(broken)
      expect(await check()).toMatchObject({
        available: true,
        launch: { executable: wrapper, version: '1.2.3', lastConnected: { by: 'check' } },
      })

      await rm(wrapper)
      await writeFile(broken, '')
      expect(await check()).toMatchObject({
        available: false,
        launch: { executable: shim, source: 'mise', lastConnected: { executable: wrapper } },
      })
    } finally {
      await runtime.close()
      await rm(home, { recursive: true, force: true })
    }
  },
)
