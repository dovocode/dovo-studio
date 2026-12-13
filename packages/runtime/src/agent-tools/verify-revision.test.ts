import { expect, it } from 'vite-plus/test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fixture } from '../testing/fixture.js'
import { startRuntime } from '../index.js'
import { runVerifyRunTool } from './code-intel-tools.js'
it('binds only unfiltered project verification to a stable Git tree', async () => {
  const f = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'fixture-verify-run-owner-token-32-characters',
    port: 0,
  })
  try {
    const s = runtime.services
    s.store.update(() => ({
      ...f.workspace,
      tasks: [
        {
          id: 'check',
          title: 'Review',
          status: 'review',
          repositoryId: 'repo',
          agentId: 'agent',
          execution: 'main',
          createdAt: '',
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))
    const script = async (test: string) =>
      writeFile(join(f.directory, 'package.json'), JSON.stringify({ scripts: { test } }))
    await script('node --test check.test.js')
    await writeFile(join(f.directory, 'check.test.js'), "require('node:test')('works',()=>{})")
    const refs = () => s.git.command(f.directory, ['for-each-ref'])
    const originalRefs = await refs()
    const checked = await runVerifyRunTool(s, 'check', { kind: 'test' })
    expect(checked.ok).toBe(true)
    expect(checked.revision).toMatch(/^[a-f0-9]{40,64}$/)
    expect(s.store.taskSummary('check').proofSummary).toMatchObject({
      revision: checked.revision,
      status: 'passed',
    })
    const finish = (after: string) =>
      s.store.updateTaskHistory('check', (t) => ({
        ...t,
        turns: [
          {
            id: 'one',
            agentId: 'agent',
            assistantId: 'msg',
            model: 'test',
            provider: 'codex',
            status: 'completed',
            startedAt: '',
            checkpoint: { before: 'base', after, files: [], omitted: [] },
          },
        ],
      }))
    finish(checked.revision!)
    expect(s.store.taskSummary('check').proofSummary?.status).toBe('passed')
    finish('edited')
    expect(s.store.taskSummary('check').proofSummary?.status).toBe('stale')
    await script('echo changed >> hello.txt')
    expect(await runVerifyRunTool(s, 'check', { kind: 'test' })).not.toHaveProperty('revision')
    expect(
      await runVerifyRunTool(s, 'check', { kind: 'test', command: 'echo tests passed' }),
    ).not.toHaveProperty('revision')
    expect(s.revisionChecks.listForTask('check')).toHaveLength(1)
    await script('echo "src/cart.ts(3,4): error TS2345: bad input" && exit 1')
    expect((await runVerifyRunTool(s, 'check', { kind: 'test' })).ok).toBe(false)
    expect(s.store.taskSummary('check').proofSummary?.status).toBe('failed')
    expect(s.revisionChecks.priorFailures('repo', ['src/cart.ts'])).toMatchObject([
      { path: 'src/cart.ts', count: 1 },
    ])
    expect(s.revisionChecks.priorFailures('different', ['src/cart.ts'])).toEqual([])
    expect(await refs()).toBe(originalRefs)
    expect(await s.git.command(f.directory, ['diff', '--cached', '--name-only'])).toBe('')
  } finally {
    await runtime.close()
    await f.cleanup()
  }
})
