import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vite-plus/test'
import { runEmpiricalExperimentInRepo } from './empirical-oracle'

const runExec = promisify(execFile)

describe('Empirical Codebase Oracle (#13)', () => {
  it('tests a what-if mutation in a disposable worktree and leaves the primary checkout untouched', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'dovo-oracle-test-'))
    try {
      await runExec('git', ['init'], { cwd: repo })
      await runExec('git', ['config', 'user.email', 'test@dovo.local'], { cwd: repo })
      await runExec('git', ['config', 'user.name', 'Dovo Test'], { cwd: repo })
      await writeFile(join(repo, 'config.txt'), 'TIMEOUT=5000\n', 'utf8')
      await runExec('git', ['add', 'config.txt'], { cwd: repo })
      await runExec('git', ['commit', '-m', 'init'], { cwd: repo })

      const passed = await runEmpiricalExperimentInRepo({
        repoCwd: repo,
        hypothesis: 'Changing TIMEOUT to 2500 passes threshold >= 2000',
        edits: [
          { relativePath: 'config.txt', target: 'TIMEOUT=5000', replacement: 'TIMEOUT=2500' },
        ],
        command: 'test "$(cut -d= -f2 config.txt)" -ge 2000',
      })
      expect(passed.passed).toBe(true)
      expect(passed.exitCode).toBe(0)

      const failed = await runEmpiricalExperimentInRepo({
        repoCwd: repo,
        hypothesis: 'Changing TIMEOUT to 500 breaks threshold >= 2000',
        edits: [{ relativePath: 'config.txt', target: 'TIMEOUT=5000', replacement: 'TIMEOUT=500' }],
        command: 'test "$(cut -d= -f2 config.txt)" -ge 2000',
      })
      expect(failed.passed).toBe(false)
      expect(failed.exitCode).toBe(1)

      // Primary checkout MUST remain completely untouched!
      expect(await readFile(join(repo, 'config.txt'), 'utf8')).toBe('TIMEOUT=5000\n')
    } finally {
      await rm(repo, { recursive: true, force: true })
    }
  })
})
