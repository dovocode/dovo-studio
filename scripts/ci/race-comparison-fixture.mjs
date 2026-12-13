import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function raceComparisonFixture(s, directory, repositoryId, agentId) {
  const file = join(directory, 'sum.js')
  await writeFile(file, 'module.exports=1')
  await writeFile(
    join(directory, 'dovo-preview.mjs'),
    `import {createServer} from 'node:http'
    import value from './sum.js'
    let count=0
    createServer((req,res)=>{
      if(req.url==='/count'){
        if(req.method==='POST') count++
        return res.end(String(count))
      }
      res.setHeader('content-type','text/html; charset=utf-8')
      res.end(\`<title>Counter \${value} · \${count}</title>
      <style>body{display:grid;place-items:center;height:100vh;margin:0;font:20px system-ui}button{padding:40px;font:inherit}</style>
      <button onclick="fetch('/count',{method:'POST'}).then(r=>r.text()).then(n=>this.textContent=document.title='Counter \${value} · '+n)">Counter \${value} · \${count}</button>\`)
    }).listen(3000,'127.0.0.1')`,
  )
  await writeFile(
    join(directory, 'sum.test.js'),
    "require('node:test')('sum',()=>require('node:assert').equal(require('./sum'),42))",
  )
  await writeFile(
    join(directory, 'index.html'),
    `<button onclick="this.textContent='Clicked'">Try it</button>`,
  )
  const before = await s.git.workingTreeId(directory)
  await writeFile(file, 'module.exports=42')
  const after = await s.git.workingTreeId(directory)
  const tasks = ['Alpha', 'Beta'].map((raceLabel, index) => ({
    id: randomUUID(),
    raceId: 'race',
    raceLabel,
    repositoryId,
    title: raceLabel,
    agentId,
    execution: 'worktree',
    status: 'review',
    createdAt: new Date().toISOString(),
    messages: [{ id: 'message', role: 'assistant', text: 'Compare these saved checkpoints.' }],
    files: [{ path: 'sum.js', before: '', after: '', viewed: false }],
    draft: '',
    example: false,
    turns: [
      {
        id: randomUUID(),
        assistantId: 'message',
        agentId,
        provider: 'codex',
        model: 'test',
        status: 'completed',
        startedAt: new Date().toISOString(),
        checkpoint: { before, after: index ? before : after, files: [], omitted: [] },
      },
    ],
  }))
  return { tasks, before }
}

export function scriptedTeam(s) {
  s.agents.get = async () => ({
    run: async (run) => {
      const text = s.store
        .task(run.taskId)
        .messages.filter((m) => m.role === 'user')
        .at(-1).text
      if (text.startsWith('Challenger')) {
        await writeFile(
          join(run.cwd, 'dovo-challenge.test.cjs'),
          "require('node:test')('independent answer',()=>require('node:assert').equal(require('node:fs').existsSync('answer.js')?require('./answer'):0,42))",
        )
        run.onText('Specialist: Verify the answer.')
      } else {
        await writeFile(join(run.cwd, 'sum.js'), 'module.exports=42')
        await writeFile(
          join(run.cwd, 'answer.js'),
          text.startsWith('Repair') ? 'module.exports=42' : 'module.exports=2',
        )
        run.onText('Done')
      }
    },
  })
}
