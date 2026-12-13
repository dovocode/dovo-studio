import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { decode, checkpointAppFrameSchema, type Task } from '@dovo/protocol'
import { it, expect, vi } from 'vite-plus/test'
import { fixture } from '../../testing/fixture.js'
import { setupBotRuntime, botTestToken } from '../../testing/bots.js'

const path = '/api/tasks/checkpoint-app'
const key = { taskId: 'one', turnId: 'turn', revision: 'a'.repeat(40) }

it('requires separate host opt-in and rejects agent requests and arbitrary commands', async () => {
  const f = await setupBotRuntime()
  try {
    vi.stubEnv('DOVO_CHECKPOINT_APPS', '0')
    const request = { ...key, action: 'start' }
    expect((await f.request(path, request)).status).toBe(403)
    vi.stubEnv('DOVO_CHECKPOINT_APPS', '1')
    expect((await f.request(path, { ...request, command: 'test' })).status).toBe(400)
    expect(
      (
        await fetch('http://127.0.0.1:' + f.runtime.port + path, {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + botTestToken,
            'x-dovo-agent-access': '1',
            'content-type': 'application/json',
          },
          body: JSON.stringify(request),
        })
      ).status,
    ).toBe(403)
  } finally {
    vi.unstubAllEnvs()
  }
})

it.runIf(process.env.DOVO_CHECKPOINT_APPS === '1' && process.platform === 'linux')(
  'keeps two real servers independent, fences stale input and closes them on restart',
  async () => {
    const repo = await fixture()
    const f = await setupBotRuntime()
    try {
      const s = f.runtime.services
      s.preferences.save({ enableArtifacts: true })
      const before = await s.git.workingTreeId(repo.directory)
      await writeFile(
        join(repo.directory, 'index.html'),
        '<title>Static site</title><style>body{width:600px;margin:0}</style><button></button><button>OK</button>',
      )
      const site = await s.git.workingTreeId(repo.directory)
      const file = join(repo.directory, 'dovo-preview.mjs')
      await writeFile(
        join(repo.directory, 'client.js'),
        `
        document.querySelector('button').onclick=async () => {
          const response=await fetch('/count',{method:'POST'})
          document.title=document.title.split(' ')[0]+' '+await response.text()
        }
      `,
      )
      const tasks: Task[] = []
      for (const id of ['one', 'two']) {
        await writeFile(
          file,
          `
      import {createServer} from 'node:http'
      import {DatabaseSync} from 'node:sqlite'
      import {readFileSync} from 'node:fs'
      const db=new DatabaseSync('clicks.sqlite')
      db.exec('CREATE TABLE clicks (id INTEGER PRIMARY KEY)')
      const count=()=>db.prepare('SELECT COUNT(*) AS n FROM clicks').get().n
      createServer((req,res)=>{
        if(req.url==='/client.js'){
          res.setHeader('content-type','text/javascript')
          return res.end(readFileSync('client.js'))
        }
        if(req.url==='/count'){
          if(req.method==='POST') db.exec('INSERT INTO clicks DEFAULT VALUES')
          res.end(String(count()))
          return
        }
        res.setHeader('content-type','text/html')
        res.end(\`<title>${id} \${count()}</title><button style="width:100%;height:220px">Add</button>
        <input oninput="document.title=this.value"><script src="/client.js"></script>\`)
      }).listen(3000,'127.0.0.1')`,
        )
        const after = await s.git.workingTreeId(repo.directory)
        tasks.push({
          ...f.draft(),
          repositoryId: 'repo',
          id,
          turns: [
            {
              id: 'turn',
              assistantId: 'm',
              agentId: 'agent',
              provider: 'codex' as const,
              model: 'fixture',
              status: 'completed' as const,
              startedAt: new Date().toISOString(),
              checkpoint: { before, after, files: [], omitted: [] },
            },
          ],
        })
      }
      await writeFile(file, 'local changes')
      const missing = { taskId: 'missing', turnId: 'turn', revision: before }
      const empty = {
        ...tasks[0]!,
        id: 'missing',
        turns: [
          {
            ...tasks[0]!.turns![0]!,
            checkpoint: { before, after: before, files: [], omitted: [] },
          },
        ],
      }
      const staticTask = {
        ...empty,
        id: 'static',
        turns: [
          { ...empty.turns[0]!, checkpoint: { before, after: site, files: [], omitted: [] } },
        ],
      }
      s.store.update(() => ({ ...repo.workspace, tasks: [...tasks, empty, staticTask] }))
      const [one, two] = tasks.map((t) => ({
        taskId: t.id,
        turnId: 'turn',
        revision: t.turns![0]!.checkpoint!.after,
      }))
      async function frame(request: object) {
        const res = await f.request(path, request)
        const value = await res.json()
        expect(res.status).toBe(200)
        return decode(checkpointAppFrameSchema, value)
      }
      expect((await f.request(path, { ...missing, action: 'start' })).status).toBe(422)
      expect(s.checkpointApps.session(missing)).toBeUndefined()
      s.preferences.save({ enableArtifacts: false })
      expect((await f.request(path, { ...one, action: 'start' })).status).toBe(403)
      s.preferences.save({ enableArtifacts: true })
      const selection = { ...missing, taskId: 'static', revision: site }
      const { sessionId, sequence, title } = await frame({ ...selection, action: 'start' })
      expect(title).toBe('Static site')
      const scan = await frame({
        ...selection,
        action: 'interact',
        sessionId,
        sequence,
        input: { kind: 'audit' },
      })
      expect(scan.audit).toEqual([
        { width: 390, overflow: 210, controls: 2, unnamedButtons: 1 },
        { width: 1280, overflow: 0, controls: 2, unnamedButtons: 1 },
      ])
      expect(scan.width).toBe(390)
      expect((await f.request(path, { ...selection, action: 'stop', sessionId })).status).toBe(200)
      const a = await frame({ ...one, action: 'start' })
      const b = await frame({ ...two, action: 'start' })
      expect((await f.request(path, { ...missing, action: 'start' })).status).toBe(409)
      const containers = () =>
        execFileSync(
          'docker',
          ['--host=unix:///var/run/docker.sock', 'ps', '-a', '--format', '{{.Names}}'],
          { encoding: 'utf8' },
        )
      expect(containers()).toContain('dovo-preview-' + a.sessionId)
      expect(a.title).toBe('one 0')
      expect(b.title).toBe('two 0')
      expect(a.sessionId).not.toEqual(b.sessionId)
      expect((await frame({ ...one, action: 'start' })).sessionId).toBe(a.sessionId)
      const tap = {
        ...one,
        sessionId: a.sessionId,
        action: 'interact',
        sequence: a.sequence,
        input: { kind: 'click', x: 0.5, y: 0.1 },
      }
      expect((await frame(tap)).title).toBe('one 1')
      expect((await f.request(path, tap)).status).toBe(409)
      expect((await frame({ ...two, sessionId: b.sessionId, action: 'read' })).title).toBe('two 0')
      expect((await frame({ ...one, sessionId: a.sessionId, action: 'read' })).title).toBe('one 1')
      const tab = await frame({ ...tap, sequence: 1, input: { kind: 'key', key: 'Tab' } })
      const typed = await frame({
        ...tap,
        sequence: tab.sequence,
        input: { kind: 'text', text: 'My test' },
      })
      expect(typed.title).toBe('My test')
      const stop = { ...one, sessionId: a.sessionId, action: 'stop' }
      expect(await (await f.request(path, stop)).json()).toEqual({ stopped: true })
      expect(containers()).not.toContain('dovo-preview-' + a.sessionId)
      expect(
        (await f.request('/api/runtime/preferences/save', { enableArtifacts: false })).status,
      ).toBe(200)
      expect(containers()).not.toContain('dovo-preview-' + b.sessionId)
      expect(
        (await f.request('/api/runtime/preferences/save', { enableArtifacts: true })).status,
      ).toBe(200)
      expect(
        (await f.request(path, { ...two, sessionId: b.sessionId, action: 'read' })).status,
      ).toBe(409)
      const next = await frame({ ...one, action: 'start' })
      expect(next.title).toBe('one 0')
      expect((await f.request(path, stop)).status).toBe(200)
      expect((await frame({ ...one, action: 'read', sessionId: next.sessionId })).title).toBe(
        'one 0',
      )
      expect(await readFile(file, 'utf8')).toBe('local changes')
      await expect(readFile(join(repo.directory, 'clicks.sqlite'))).rejects.toMatchObject({
        code: 'ENOENT',
      })
      expect(f.inputs).toEqual([])
      await f.restart()
      expect(containers()).not.toContain('dovo-preview-' + next.sessionId)
      expect(
        (await f.request(path, { ...one, sessionId: next.sessionId, action: 'read' })).status,
      ).toBe(409)
    } finally {
      await f.runtime.close()
      await repo.cleanup()
    }
  },
  90000,
)
