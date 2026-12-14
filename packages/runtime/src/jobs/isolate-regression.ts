import { Schema } from 'effect'
import { decode } from '@dovo/protocol'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'

const exec = promisify(execFile)
const docker = ['--host=unix:///var/run/docker.sock']
const SOURCE_FILE = /\.[cm]?[jt]s$/
const DECLARATION_FILE = /\.d\.[cm]?ts$/i
const TEST_FILE =
  /(^|\/)(__tests__|tests?|specs?)\/|\.(test|spec)\.|(^|\/)test(-[^/]+)?\.[cm]?[jt]s$|[._-]test\.[cm]?[jt]s$/i

export function isEligibleSourceFile(path: string) {
  return SOURCE_FILE.test(path) && !DECLARATION_FILE.test(path) && !TEST_FILE.test(path)
}

export function regressionIsolationEnabled() {
  return process.platform === 'linux' && process.env.DOVO_OFFLINE_NODE_TRIAGE === '1'
}

// No host mounts, credentials, installation, or access to a remote Docker context.
export const challengeFile = 'dovo-challenge.test.cjs'
export function pythonChecksEnabled() {
  return process.platform === 'linux' && process.env.DOVO_OFFLINE_PYTHON_CHECKS === '1'
}

const pythonRunner = `
import contextlib, json, os, sys, unittest
class Result(unittest.TestResult):
    def __init__(self):
        super().__init__()
        self.names = []
    def startTest(self, test):
        super().startTest(test)
        self.names.append(test.id())
result = Result()
with open(os.devnull, 'w') as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
    unittest.defaultTestLoader.discover('.').run(result)
failed = len(result.failures) + len(result.errors) + len(result.unexpectedSuccesses)
skipped = len(result.skipped) + len(result.expectedFailures)
print(json.dumps(dict(names=sorted(result.names),failed=failed,skipped=skipped)))
sys.exit(0 if result.wasSuccessful() else 1)
`
async function testArchive(
  archive: Buffer,
  signal: AbortSignal,
  selection: 'all' | 'challenge' | 'python',
) {
  const python = selection === 'python'
  const name = 'dovo-check-' + randomUUID()
  const args = [
    ...docker,
    'run',
    '--name',
    name,
    '--pull=never',
    '--rm',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    python ? '--user=65534:65534' : '--user=node',
    '--memory=512m',
    '--cpus=1',
    '--pids-limit=64',
    '--tmpfs',
    '/work:rw,mode=1777,size=64m',
    '--workdir=/work',
    '-i',
    python ? 'python:3.15-alpine3.24' : 'node:26.13.1-trixie-slim',
    'timeout',
    '-k',
    '1',
    '15',
    'sh',
    '-c',
    ...(python
      ? ['tar -xf - && exec python -I -B -c "$1"', 'test', pythonRunner]
      : [
          'tar --no-same-owner -xf - && node --test --test-reporter=tap' +
            (selection === 'challenge' ? ' ' + challengeFile : ''),
        ]),
  ]
  const run = exec('docker', args, { signal, timeout: 22000, maxBuffer: 512 * 1024 })
  run.child.stdin?.on('error', () => {}).end(archive)
  let output: string
  let code = 0
  try {
    output = (await run).stdout
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 1 &&
      'stdout' in error &&
      typeof error.stdout === 'string'
    ))
      throw error
    output = error.stdout
    code = 1
  } finally {
    if (run.child.killed)
      await exec('docker', [...docker, 'rm', '-f', name], { timeout: 5000 }).catch(() => {})
  }
  if (python) {
    const { names, failed, skipped } = decode(
      Schema.Struct({
        names: Schema.Array(Schema.String),
        failed: Schema.Int,
        skipped: Schema.Int,
      }),
      JSON.parse(output),
    )
    const passed = names.length - failed - skipped
    if (!names.length || passed < 0 || failed < 0 || skipped < 0 || failed > 0 !== (code !== 0))
      throw new Error('No comparable Python test result.')
    return { names: [...names], passed, failed, incomplete: skipped > 0 }
  }
  const failed = Number(/^# fail (\d+)$/m.exec(output)?.[1])
  const passed = Number(/^# pass (\d+)$/m.exec(output)?.[1])
  if (
    !Number.isInteger(failed) ||
    !Number.isInteger(passed) ||
    !Number.isFinite(passed + failed) ||
    passed + failed < 1 ||
    failed > 0 !== (code !== 0)
  )
    throw new Error('No comparable Node test result.')
  const names = Array.from(output.matchAll(/^\s*# Subtest: (.+)$/gm), (match) => match[1]).sort()
  if (!names.length) throw new Error('Node reported no test names.')
  const incomplete = /^# (?:skipped|todo|cancelled) [1-9]/m.test(output)
  return { passed, failed, names, incomplete }
}

export function isGitTreeId(tree: string) {
  return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree)
}

export function sameNodeTests(
  first: Awaited<ReturnType<typeof testGitTree>>,
  second: Awaited<ReturnType<typeof testGitTree>>,
) {
  return (
    first.passed + first.failed === second.passed + second.failed &&
    first.names.length === second.names.length &&
    first.names.every((name, i) => name === second.names[i])
  )
}

export async function archiveGitTree(cwd: string, tree: string, signal: AbortSignal) {
  if (!isGitTreeId(tree)) throw new Error('Missing Git tree.')
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' }
  const { stdout } = await exec('git', ['archive', '--format=tar', tree], {
    cwd,
    env,
    signal,
    timeout: 10000,
    maxBuffer: 16 * 1024 * 1024,
    encoding: 'buffer',
  })
  return stdout
}
export async function testGitTree(
  cwd: string,
  tree: string,
  signal: AbortSignal,
  selection: 'all' | 'challenge' | 'python' = 'all',
) {
  return testArchive(await archiveGitTree(cwd, tree, signal), signal, selection)
}
/** Compare archived Git trees only. Never check out a candidate into a live workspace. */
export async function isolateRegression(
  cwd: string,
  before: string,
  after: string,
  signal: AbortSignal,
) {
  if (![before, after].every(isGitTreeId)) throw new Error('Missing Git tree.')
  const dir = await mkdtemp(join(tmpdir(), 'dovo-offline-check-'))
  const env = {
    ...process.env,
    GIT_INDEX_FILE: join(dir, 'index'),
    GIT_NO_LAZY_FETCH: '1',
    GIT_LITERAL_PATHSPECS: '1',
  }
  const git = async (...args: string[]) =>
    (await exec('git', args, { cwd, signal, timeout: 10000, env, maxBuffer: 1024 * 1024 })).stdout
  const test = (tree: string) => testGitTree(cwd, tree, signal)
  try {
    const paths = (
      await git(
        'diff',
        '--no-ext-diff',
        '--no-renames',
        '--diff-filter=M',
        '--name-only',
        '-z',
        before,
        after,
      )
    )
      .split('\0')
      .filter(isEligibleSourceFile)
      .slice(0, 3)
    if (!paths.length)
      return 'No changed JavaScript or TypeScript source files eligible for isolation.'
    const baseline = await test(after)
    if (!baseline.failed) return 'The offline Node tests did not reproduce a failure.'
    const matches = async (tree: string) => {
      const check = await test(tree)
      return (
        !baseline.incomplete &&
        !check.incomplete &&
        check.failed === 0 &&
        sameNodeTests(check, baseline)
      )
    }
    for (const path of paths) {
      await git('read-tree', after)
      await git('restore', '--staged', '--source=' + before, '--', path)
      const candidate = (await git('write-tree')).trim()
      if (candidate !== after && (await matches(candidate)) && (await matches(candidate))) {
        return (
          'Offline Node tests failed on ' +
          after +
          ' (' +
          baseline.failed +
          ' failures). Restoring ' +
          JSON.stringify(path) +
          ' from ' +
          before +
          ' passed all ' +
          (baseline.failed + baseline.passed) +
          ' tests twice on ' +
          candidate +
          '. Review this possible revert. No files were applied.'
        )
      }
    }
    return (
      'Offline Node tests reproduced ' +
      baseline.failed +
      ' failures. No tested single-file revert passed twice.'
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
