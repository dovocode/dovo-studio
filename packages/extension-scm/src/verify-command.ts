import { mutableStruct } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { Schema } from 'effect'

const WAIT_SECONDS = 60

const verifyRunSchema = mutableStruct({
  exitCode: Schema.optional(Schema.NullOr(Schema.Number)),
  running: Schema.optional(Schema.Boolean),
  outputTail: Schema.optional(Schema.String),
  output: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
})

export type VerificationResult =
  | { passed: true }
  | { passed: false; reason: string; exitCode: number | null; output: string }

/**
 * Run a verification command in its own terminal. Only exit code 0 passes: a command that is still
 * running, or that ended without an exit code, has not verified anything.
 */
export async function runVerificationCommand(
  request: WorkspaceContextValue['request'],
  { taskId, command, title }: { taskId: string; command: string; title: string },
): Promise<VerificationResult> {
  try {
    const run = await request(
      '/api/terminals/run',
      {
        taskId,
        command,
        newTerminal: true,
        check: true,
        waitMs: WAIT_SECONDS * 1000,
        title,
      },
      verifyRunSchema,
    )
    const output = (run.outputTail || run.output || run.summary || '').trim()
    if (run.running !== true && run.exitCode === 0) return { passed: true }
    if (run.running !== true && typeof run.exitCode === 'number')
      return {
        passed: false,
        reason: `Verification failed (exit ${run.exitCode}).`,
        exitCode: run.exitCode,
        output: output || `Command exited with status ${run.exitCode}.`,
      }
    const reason =
      run.running === false
        ? 'Verification ended without an exit code, so it did not pass.'
        : `Verification did not finish within ${WAIT_SECONDS} seconds, so it did not pass. It can still be running in the “${title}” terminal.`
    return { passed: false, reason, exitCode: null, output: output || reason }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    return {
      passed: false,
      reason: `Verification could not run: ${message}`,
      exitCode: null,
      output: message,
    }
  }
}
