import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vite-plus/test'
import { runAutonomousBisect, runShadowReplay } from './shadow-replay'

const runExec = promisify(execFile)

describe('Shadow Replay (#14) & Autonomous Git Bisect (#16)', () => {
  it('replays requests against base and head servers and isolates divergences', async () => {
    const base = createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      if (req.url === '/health') res.end(JSON.stringify({ ok: true }))
      else res.end(JSON.stringify({ price: 100 }))
    })
    const head = createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      if (req.url === '/health') res.end(JSON.stringify({ ok: true }))
      else res.end(JSON.stringify({ price: 95 }))
    })
    await new Promise<void>((resolve) => base.listen(0, '127.0.0.1', resolve))
    await new Promise<void>((resolve) => head.listen(0, '127.0.0.1', resolve))
    try {
      const basePort = (base.address() as { port: number }).port
      const headPort = (head.address() as { port: number }).port
      const report = await runShadowReplay({
        baseUrl: `http://127.0.0.1:${basePort}`,
        headUrl: `http://127.0.0.1:${headPort}`,
        tape: [
          { id: 'r1', method: 'GET', path: '/health' },
          { id: 'r2', method: 'GET', path: '/quote' },
        ],
      })
      expect(report.total).toBe(2)
      expect(report.matched).toBe(1)
      expect(report.diverged).toBe(1)
      expect(report.divergences[0]?.requestId).toBe('r2')
      expect(report.divergences[0]?.reason).toBe('body_mismatch')
    } finally {
      base.close()
      head.close()
    }
  })

  it('bisects a 4-commit repo in a disposable worktree to pinpoint the exact breaking commit', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'dovo-bisect-test-'))
    try {
      await runExec('git', ['init'], { cwd: repo })
      await runExec('git', ['config', 'user.email', 'test@dovo.local'], { cwd: repo })
      await runExec('git', ['config', 'user.name', 'Dovo Test'], { cwd: repo })

      await writeFile(join(repo, 'val.txt'), 'ok\n', 'utf8')
      await runExec('git', ['add', 'val.txt'], { cwd: repo })
      await runExec('git', ['commit', '-m', 'c1 good'], { cwd: repo })
      const { stdout: goodSha } = await runExec('git', ['rev-parse', 'HEAD'], { cwd: repo })

      await writeFile(join(repo, 'other.txt'), '1\n', 'utf8')
      await runExec('git', ['add', 'other.txt'], { cwd: repo })
      await runExec('git', ['commit', '-m', 'c2 still good'], { cwd: repo })

      await writeFile(join(repo, 'val.txt'), 'broken\n', 'utf8')
      await runExec('git', ['add', 'val.txt'], { cwd: repo })
      await runExec('git', ['commit', '-m', 'c3 introduces regression'], { cwd: repo })
      const { stdout: culpritSha } = await runExec('git', ['rev-parse', 'HEAD'], { cwd: repo })

      await writeFile(join(repo, 'other.txt'), '2\n', 'utf8')
      await runExec('git', ['add', 'other.txt'], { cwd: repo })
      await runExec('git', ['commit', '-m', 'c4 after regression'], { cwd: repo })

      const result = await runAutonomousBisect({
        repoCwd: repo,
        goodRef: goodSha.trim(),
        badRef: 'HEAD',
        testCommand: 'grep -qx ok val.txt',
      })
      expect(result.culpritCommit).toBe(culpritSha.trim())
      expect(result.subject).toBe('c3 introduces regression')
      expect(result.capsule.culpritCommit).toBe(culpritSha.trim())
    } finally {
      await rm(repo, { recursive: true, force: true })
    }
  })
})
