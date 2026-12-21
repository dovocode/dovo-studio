/**
 * Paired interleaved performance regression gate using 2,000x bootstrap resampling (95% CI).
 *
 * Verdicts:
 * - INVALID: too few paired samples (< 6), mismatched lengths, or non-finite values.
 * - FAIL: statistically significant regression (95% CI lower bound > maxRegressionDelta) OR
 *         candidate median/p95 exceeds an absolute ceiling in `perf-ratchet.json`.
 * - NOISE: 95% CI straddles the regression threshold with excessive spread (ciWidth > noiseLimit).
 * - PASS: candidate stays within both relative regression tolerance and absolute ceiling.
 */

export const DEFAULT_BOOTSTRAP_ITERATIONS = 2000

/** Deterministic xorshift32 PRNG so bootstrap CIs are reproducible across runs. */
function makePrng(seed = 0x51f15e) {
  let state = seed >>> 0 || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 0x100000000
  }
}

export function percentile(values, p) {
  if (!values.length) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)))
  return sorted[index]
}

export function mean(values) {
  return values.reduce((sum, x) => sum + x, 0) / values.length
}

/**
 * Run paired interleaved trials (`A_0, B_0, B_1, A_1, ...` alternating order to cancel thermal drift).
 */
export async function runPairedInterleaved(runBaseline, runCandidate, pairs = 12) {
  const baseline = []
  const candidate = []
  for (let i = 0; i < pairs; i++) {
    if (i % 2 === 0) {
      baseline.push(await runBaseline(i))
      candidate.push(await runCandidate(i))
    } else {
      candidate.push(await runCandidate(i))
      baseline.push(await runBaseline(i))
    }
  }
  return { baseline, candidate }
}

/**
 * Evaluate paired baseline vs candidate measurements via 2,000x bootstrap 95% CI of paired deltas.
 */
export function evaluatePairedPerfGate({
  baseline,
  candidate,
  maxRegressionPct = 10,
  absoluteCeilingMs,
  noiseBudgetPct = 15,
  iterations = DEFAULT_BOOTSTRAP_ITERATIONS,
  seed = 0x51f15e,
}) {
  if (
    !Array.isArray(baseline) ||
    !Array.isArray(candidate) ||
    baseline.length !== candidate.length ||
    baseline.length < 6
  ) {
    return {
      verdict: 'INVALID',
      reason: 'Need at least 6 matched baseline/candidate pairs',
    }
  }
  for (let i = 0; i < baseline.length; i++) {
    if (
      !Number.isFinite(baseline[i]) ||
      !Number.isFinite(candidate[i]) ||
      baseline[i] < 0 ||
      candidate[i] < 0
    ) {
      return {
        verdict: 'INVALID',
        reason: `Non-finite or negative sample at pair ${i}`,
      }
    }
  }

  const deltas = baseline.map((b, i) => candidate[i] - b)
  const baseMean = mean(baseline)
  const candMean = mean(candidate)
  const candP95 = percentile(candidate, 95)
  const deltaMean = mean(deltas)
  const rand = makePrng(seed)

  const bootMeans = new Array(iterations)
  const n = deltas.length
  for (let iter = 0; iter < iterations; iter++) {
    let sum = 0
    for (let j = 0; j < n; j++) {
      sum += deltas[Math.floor(rand() * n)]
    }
    bootMeans[iter] = sum / n
  }
  bootMeans.sort((a, b) => a - b)
  const ciLow = bootMeans[Math.floor(iterations * 0.025)]
  const ciHigh = bootMeans[Math.floor(iterations * 0.975)]
  const ciWidth = ciHigh - ciLow

  const regressionAllowance = Math.max(0.01, baseMean * (maxRegressionPct / 100))
  const noiseLimit = Math.max(0.05, baseMean * (noiseBudgetPct / 100))

  const stats = {
    pairs: n,
    baselineMeanMs: Number(baseMean.toFixed(4)),
    candidateMeanMs: Number(candMean.toFixed(4)),
    candidateP95Ms: Number(candP95.toFixed(4)),
    deltaMeanMs: Number(deltaMean.toFixed(4)),
    ci95LowMs: Number(ciLow.toFixed(4)),
    ci95HighMs: Number(ciHigh.toFixed(4)),
    regressionAllowanceMs: Number(regressionAllowance.toFixed(4)),
  }

  if (absoluteCeilingMs !== undefined && candP95 > absoluteCeilingMs) {
    return {
      verdict: 'FAIL',
      reason: `Candidate p95 (${candP95.toFixed(2)}ms) exceeded ratchet ceiling (${absoluteCeilingMs}ms)`,
      stats,
    }
  }
  if (ciLow > regressionAllowance) {
    return {
      verdict: 'FAIL',
      reason: `Statistically significant regression: 95% CI [${ciLow.toFixed(2)}, ${ciHigh.toFixed(2)}]ms exceeds +${regressionAllowance.toFixed(2)}ms`,
      stats,
    }
  }
  if (ciHigh > regressionAllowance && ciWidth > noiseLimit) {
    return {
      verdict: 'NOISE',
      reason: `Measurement too noisy (95% CI width ${ciWidth.toFixed(2)}ms > ${noiseLimit.toFixed(2)}ms) and upper bound exceeds allowance`,
      stats,
    }
  }
  return {
    verdict: 'PASS',
    reason: 'Candidate within regression tolerance and ratchet ceiling',
    stats,
  }
}

/**
 * Require an explicit `Perf-Ceiling-Justification: <reason>` line in PR descriptions whenever
 * any ceiling in `perf-ratchet.json` is raised.
 */
export function checkPerfRatchetChange(previousRatchet, nextRatchet, prBody = '') {
  const raised = []
  for (const [journey, nextLimits] of Object.entries(nextRatchet.journeys ?? {})) {
    const prevLimits = previousRatchet.journeys?.[journey]
    if (!prevLimits) continue
    for (const metric of ['maxRenderCount', 'maxIpcCalls', 'maxP95Ms', 'maxRegressionPct']) {
      if (
        typeof nextLimits[metric] === 'number' &&
        typeof prevLimits[metric] === 'number' &&
        nextLimits[metric] > prevLimits[metric]
      ) {
        raised.push({ journey, metric, before: prevLimits[metric], after: nextLimits[metric] })
      }
    }
  }
  if (raised.length === 0) return { ok: true, raised: [] }
  const hasJustification = /^Perf-Ceiling-Justification:\s*\S.{9,}/im.test(prBody)
  return {
    ok: hasJustification,
    raised,
    reason: hasJustification
      ? undefined
      : 'Raising a ceiling in perf-ratchet.json requires a `Perf-Ceiling-Justification: <reason>` line (at least 10 chars) in the PR body.',
  }
}

/**
 * Check a single measured journey (`renderCount`, `ipcCalls`, `p95Ms`) against `perf-ratchet.json`.
 */
export function evaluateJourneyAgainstRatchet(journeyName, measurement, ratchet) {
  const limits = ratchet?.journeys?.[journeyName]
  if (!limits) {
    return { ok: false, failures: [`Unknown journey: ${journeyName}`] }
  }
  const failures = []
  if (
    typeof limits.maxRenderCount === 'number' &&
    measurement.renderCount > limits.maxRenderCount
  ) {
    failures.push(`renderCount ${measurement.renderCount} > ceiling ${limits.maxRenderCount}`)
  }
  if (typeof limits.maxIpcCalls === 'number' && measurement.ipcCalls > limits.maxIpcCalls) {
    failures.push(`ipcCalls ${measurement.ipcCalls} > ceiling ${limits.maxIpcCalls}`)
  }
  if (typeof limits.maxP95Ms === 'number' && measurement.p95Ms > limits.maxP95Ms) {
    failures.push(`p95Ms ${measurement.p95Ms}ms > ceiling ${limits.maxP95Ms}ms`)
  }
  return { ok: failures.length === 0, failures, limits }
}
