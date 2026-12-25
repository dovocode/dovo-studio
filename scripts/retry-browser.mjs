import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

function runAttempt(command, args, { buffered }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: buffered ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      shell: process.platform === 'win32',
    })
    const output = []
    child.stdout?.on('data', (chunk) => output.push(chunk))
    child.stderr?.on('data', (chunk) => output.push(chunk))
    const finish = (result) => resolve({ ...result, output: Buffer.concat(output) })
    child.once('error', (error) => finish({ status: null, signal: null, error }))
    child.once('close', (status, signal) => finish({ status, signal }))
  })
}

/** Buffered checks print their whole output at once, so concurrent checks never interleave. */
export async function runBrowserCheck(command, args, { attempts, buffered = false }) {
  const results = []
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const started = performance.now()
    const result = await runAttempt(command, args, { buffered })
    const exitCode = result.status ?? 1
    if (buffered) process.stdout.write(`> ${args.at(-1)}\n${result.output}`)
    results.push({
      attempt,
      seconds: (performance.now() - started) / 1000,
      exitCode,
      ...(result.error ? { error: result.error.message } : {}),
      ...(result.signal ? { signal: result.signal } : {}),
    })
    if (exitCode === 0) break
    console.error(`Browser check failed on attempt ${attempt}: ${args.at(-1)} (exit ${exitCode})`)
  }
  return results
}

export function browserAttemptLimit(value = '2') {
  const attempts = Number(value)
  if (!Number.isSafeInteger(attempts) || attempts < 1)
    throw new Error('DOVO_BROWSER_ATTEMPTS must be a positive integer')
  return attempts
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (!command) throw new Error('Usage: node scripts/retry-browser.mjs <command> [args...]')
  const results = await runBrowserCheck(command, args, {
    attempts: browserAttemptLimit(process.env.DOVO_BROWSER_ATTEMPTS),
  })
  process.exitCode = results.at(-1).exitCode
}
