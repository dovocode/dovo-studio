import { describe, expect, it, vi } from 'vite-plus/test'
import { runVerificationCommand } from './verify-command'

const verify = (response: unknown) => {
  const request = vi.fn(async () => {
    if (response instanceof Error) throw response
    return response
  })
  return runVerificationCommand(request as never, {
    taskId: 'task',
    command: 'pnpm test',
    title: 'Pre-push verify',
  })
}

describe('verification command', () => {
  it('passes only when the command exits with code 0', async () => {
    expect(await verify({ running: false, exitCode: 0, outputTail: 'ok' })).toEqual({
      passed: true,
    })
  })

  it('fails with the end of the terminal output', async () => {
    expect(
      await verify({ running: false, exitCode: 2, outputTail: '  FAIL src/login.test.ts\n' }),
    ).toEqual({
      passed: false,
      reason: 'Verification failed (exit 2).',
      exitCode: 2,
      output: 'FAIL src/login.test.ts',
    })
  })

  it.each([
    ['still running after the wait', { running: true, outputTail: 'RUN 12 of 90' }],
    ['running with a stale exit code', { running: true, exitCode: 0, outputTail: 'RUN 12 of 90' }],
    ['no result at all', { outputTail: 'RUN 12 of 90' }],
    ['ended without an exit code', { running: false, exitCode: null, outputTail: 'RUN 12 of 90' }],
  ])('does not pass when the command is %s', async (_case, response) => {
    const result = await verify(response)
    expect(result).toMatchObject({ passed: false, exitCode: null, output: 'RUN 12 of 90' })
  })

  it('does not pass when the computer rejects the command', async () => {
    expect(await verify(new Error('Terminal limit reached'))).toMatchObject({
      passed: false,
      output: 'Terminal limit reached',
    })
  })
})
