import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  checkPerfRatchetChange,
  evaluatePairedPerfGate,
  runPairedInterleaved,
} from './perf-gate.mjs'
import { startCpuPressure } from './cpu-pressure.mjs'

test('perf-gate returns PASS, FAIL, NOISE, and INVALID verdicts accurately with 2000x bootstrap', () => {
  // PASS: equivalent paired distributions within ceiling
  const pass = evaluatePairedPerfGate({
    baseline: [10.0, 10.2, 9.9, 10.1, 10.0, 10.3, 9.8, 10.1],
    candidate: [10.1, 10.2, 9.95, 10.15, 10.05, 10.25, 9.9, 10.1],
    maxRegressionPct: 10,
    absoluteCeilingMs: 16,
  })
  assert.equal(pass.verdict, 'PASS')

  // FAIL: clear 30% regression
  const fail = evaluatePairedPerfGate({
    baseline: [10.0, 10.1, 9.9, 10.2, 10.0, 9.8, 10.1, 10.0],
    candidate: [13.2, 13.4, 13.0, 13.3, 13.1, 12.9, 13.5, 13.2],
    maxRegressionPct: 10,
    absoluteCeilingMs: 20,
  })
  assert.equal(fail.verdict, 'FAIL')

  // FAIL: absolute ceiling exceeded even if baseline was also slow
  const ceilingFail = evaluatePairedPerfGate({
    baseline: [20, 20, 20, 20, 20, 20],
    candidate: [20, 20, 20, 20, 20, 20],
    maxRegressionPct: 10,
    absoluteCeilingMs: 16,
  })
  assert.equal(ceilingFail.verdict, 'FAIL')

  // NOISE: huge variance straddling 0 and exceeding allowance
  const noise = evaluatePairedPerfGate({
    baseline: [10, 10, 10, 10, 10, 10, 10, 10],
    candidate: [5, 16, 4, 17, 6, 15, 5, 18],
    maxRegressionPct: 10,
    noiseBudgetPct: 15,
  })
  assert.equal(noise.verdict, 'NOISE')

  // INVALID: too few samples or NaN
  assert.equal(
    evaluatePairedPerfGate({ baseline: [1, 2, 3], candidate: [1, 2, 3] }).verdict,
    'INVALID',
  )
  assert.equal(
    evaluatePairedPerfGate({ baseline: [1, 2, 3, 4, 5, Number.NaN], candidate: [1, 2, 3, 4, 5, 6] })
      .verdict,
    'INVALID',
  )
})

test('runPairedInterleaved alternates A/B order to cancel thermal drift', async () => {
  const order = []
  const result = await runPairedInterleaved(
    async (i) => {
      order.push(`A${i}`)
      return 10
    },
    async (i) => {
      order.push(`B${i}`)
      return 10.1
    },
    4,
  )
  assert.deepEqual(order, ['A0', 'B0', 'B1', 'A1', 'A2', 'B2', 'B3', 'A3'])
  assert.equal(result.baseline.length, 4)
  assert.equal(result.candidate.length, 4)
})

test('checkPerfRatchetChange blocks un-justified ceiling increases and allows justified ones', () => {
  const base = JSON.parse(
    readFileSync(join(process.cwd(), 'scripts/benchmarks/perf-ratchet.json'), 'utf8'),
  )
  const raised = structuredClone(base)
  raised.journeys['tab-switch'].maxIpcCalls += 1

  assert.equal(checkPerfRatchetChange(base, base, '').ok, true)
  assert.equal(checkPerfRatchetChange(base, raised, 'Refactored tab switch').ok, false)
  assert.equal(
    checkPerfRatchetChange(
      base,
      raised,
      'Perf-Ceiling-Justification: added synchronous beforeunload confirmation IPC on preview close',
    ).ok,
    true,
  )
})

test('cpu-pressure controller starts and stops cleanly', async () => {
  const pressure = startCpuPressure({ workers: 1, dutyCycle: 0.25 })
  await new Promise((r) => setTimeout(r, 40))
  await pressure.stop()
})
