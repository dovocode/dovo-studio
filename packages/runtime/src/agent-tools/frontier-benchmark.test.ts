import { afterEach, expect, it, vi } from 'vite-plus/test'
import { runQuantumBenchmarks } from './frontier-engines'

const execute = vi.hoisted(() => vi.fn<() => Promise<void>>())
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: execute }),
}))

afterEach(() => {
  vi.restoreAllMocks()
  execute.mockReset()
})

const candidate = { id: 'repeat', label: 'Repeated', cwd: process.cwd(), benchmarkCommand: 'true' }

it('reports the 19th fastest of 20 completed samples as p95', async () => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  for (const duration of [200, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]) {
    execute.mockImplementationOnce(async () => {
      now += duration
    })
  }
  const [result] = await runQuantumBenchmarks([candidate], 1000, 20)
  expect(execute).toHaveBeenCalledTimes(20)
  expect(result).toMatchObject({ passed: true, samples: 20, elapsedMs: 390, p95Ms: 19 })
})

it('stops at the shared time limit without reporting a partial percentile', async () => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  execute.mockImplementation(async () => {
    now += 10
  })
  const [result] = await runQuantumBenchmarks([candidate], 30, 20)
  expect(execute).toHaveBeenCalledTimes(3)
  expect(result).toMatchObject({ passed: false, samples: 3, elapsedMs: 30 })
  expect(result?.p95Ms).toBeUndefined()
})
