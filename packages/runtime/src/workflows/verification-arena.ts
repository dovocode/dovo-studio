import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type DovoDigitalTwinProfile } from '@dovo/protocol'
import { runAutomationPrecheck } from '../jobs/precheck-runner.js'
import { runChecked, runCli } from '../sandbox/container-cli.js'
import { HttpError } from '../errors.js'

export function incidentTemplate(
  body: string,
  signature: string,
  key: Uint8Array,
  goodRef: string,
  command: string,
) {
  const digest = createHmac('sha256', key).update(body).digest()
  const supplied = Buffer.from(signature, 'hex')
  if (supplied.length !== digest.length || !timingSafeEqual(supplied, digest))
    throw new HttpError(403, 'Invalid incident signature')
  if (!/^[a-f0-9]{7,64}$/i.test(goodRef)) throw new HttpError(400, 'Expected a known good commit')
  return {
    id: digest.toString('hex'),
    verify: { kind: 'bisect', goodRef, badRef: 'HEAD', command },
    requiresHumanApproval: ['push', 'merge'],
  }
}

export function p95Winner(samples: { id: string; passed: boolean; values: number[] }[]) {
  const measured = samples.map((item) => {
    const values = [...item.values].sort((a, b) => a - b)
    const valid =
      item.passed && values.length >= 20 && values.every((n) => Number.isFinite(n) && n > 0)
    return {
      id: item.id,
      samples: values.length,
      passed: valid,
      p95: valid ? values[Math.ceil(0.95 * values.length) - 1] : undefined,
    }
  })
  const baseline = measured[0]?.p95
  const winner = baseline
    ? measured.filter((m) => m.p95 && m.p95 < baseline * 0.95).sort((a, b) => a.p95! - b.p95!)[0]
    : undefined
  return { measured, winner: winner?.id }
}

export async function runTwin(cwd: string, profile: DovoDigitalTwinProfile, signal: AbortSignal) {
  const started: string[] = [],
    steps: { stage: string; exitCode: number }[] = []
  const run = async (stage: string, command: string) => {
    const result = await runAutomationPrecheck({ cwd, command, timeoutSeconds: 60 })
    steps.push({ stage, exitCode: result.exitCode })
    return result.exitCode === 0 && !result.broken
  }
  const docker = (args: string[]) => runChecked(runCli, 'docker', args, { timeout: 30000, signal })
  if (!profile.migrateForwardCmd || !profile.migrateRollbackCmd || !profile.mixedVersionSmokeCmd)
    throw new HttpError(400, 'Twin requires forward, rollback and mixed version checks')
  try {
    for (const service of profile.services ?? []) {
      if (!/^[\w][\w./:@-]*$/.test(service.image))
        throw new HttpError(400, 'Invalid container image')
      const name = 'dovo-twin-' + randomUUID()
      const port = service.port ? ['-p', '127.0.0.1:' + service.port + ':' + service.port] : []
      await docker([
        'run',
        '--rm',
        '--detach',
        '--pull=never',
        '--name',
        name,
        ...port,
        service.image,
      ])
      started.push(name)
      if (service.readinessCmd) await docker(['exec', name, 'sh', '-c', service.readinessCmd])
    }
    try {
      if (await run('forward', profile.migrateForwardCmd))
        await run('mixed', profile.mixedVersionSmokeCmd)
    } finally {
      await run('rollback', profile.migrateRollbackCmd)
    }
    return { steps, passed: steps.length === 3 && steps.every((step) => step.exitCode === 0) }
  } finally {
    if (started.length)
      await runChecked(runCli, 'docker', ['rm', '--force', ...started], { timeout: 30000 })
  }
}

const gitExec = promisify(execFile)
export async function functionalChallenge(
  cwd: string,
  base: string,
  builder: string,
  tests: string,
  command: string,
  image: string,
  signal: AbortSignal,
) {
  if (
    ![base, builder, tests].every((id) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)) ||
    !/^\w[\w./:@-]*$/.test(image)
  )
    throw new HttpError(400, 'Expected Git object IDs and local image name')
  const temp = await mkdtemp(join(tmpdir(), 'dovo-check-'))
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(temp, 'index') }
    const check = async (tree: string) => {
      await gitExec('git', ['read-tree', '-i', '-m', base, tree, tests], { cwd, env, signal })
      const { stdout } = await gitExec('git', ['write-tree'], { cwd, env, signal })
      const revision = stdout.trim()
      const target = join(temp, randomUUID())
      await gitExec('git', ['checkout-index', '--all', '--prefix=' + target + '/'], {
        cwd,
        env,
        signal,
      })
      const name = 'dovo-check-' + randomUUID()
      try {
        const result = await runCli(
          'docker',
          [
            'run',
            '--name',
            name,
            '--network',
            'none',
            '--pull=never',
            '--cap-drop=ALL',
            '--security-opt=no-new-privileges',
            '--pids-limit=256',
            '--memory=2g',
            '--mount',
            'type=bind,src=' + target + ',dst=/workspace',
            '-w',
            '/workspace',
            image,
            'sh',
            '-c',
            command,
          ],
          { timeout: 120000, signal },
        )
        return { revision, exitCode: result.code }
      } finally {
        await runCli('docker', ['rm', '--force', name], { timeout: 10000 })
      }
    }
    const before = await check(base),
      after = await check(builder)
    return { before, after, passed: before.exitCode === 1 && after.exitCode === 0 }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
