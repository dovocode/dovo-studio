import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { fixtures } from './fixtures.mjs'

export function loadEvaluators() {
  const runtime = createRequire(new URL('../packages/runtime/package.json', import.meta.url))
  const { require: load } = runtime('tsx/cjs/api')
  const protocol = (path) => load('../packages/protocol/src/' + path + '.ts', import.meta.url)
  const { rankPaths } = protocol('conversation/presentation/file-mentions')
  const { parseModelMention, matchingModelMentions, matchedModelMentionReasoningLevels } = protocol(
    'conversation/presentation/model-mentions',
  )
  const { changeTypeDistribution } = protocol('scm/pulls/file-breakdown')
  const { generatedTitleSchema } = protocol('tasks/title-generation')
  const { codeIntelToolInputSchema, verifyRunToolInputSchema } = protocol(
    'tasks/mcp-efficiency-tools-schema',
  )
  const { decodeResult } = protocol('shared/schema')
  const { evaluateCapabilityLeases } = protocol('tasks/capability-leases')
  const { evaluateEgressRequest } = protocol('runtime/egress-proxy')
  const { planSovereignAppRollback } = protocol('tasks/sovereign-app')
  const { detectSecretLeak } = protocol('tasks/proof-receipt')
  const { evaluateMissionProgramGate } = protocol('tasks/mission-program')
  const { evaluateClientVaultBoundary } = protocol('tasks/client-vaults')
  const { validateTacticCapsule, evaluateTacticImportPolicy } = protocol('tasks/tactic-commons')
  const { evaluateCompiledBeliefs, summarizeDarkCode } = protocol(
    'tasks/counterfactual-sovereignty',
  )
  const {
    evaluateSafeProbeLease,
    evaluateEscrowAllocation,
    computeCappedEqualShares,
    evaluateSettlementReleaseGate,
    normalizeBrowserNetworkToWireTraces,
  } = protocol('tasks/protocol-compiler')
  const { applySchemaLensBackward, evaluateFieldCapability, evaluateMeshwarePeerGrant } =
    protocol('tasks/meshware')
  const { normalizeGeneratedTitle } = load(
    '../packages/runtime/src/agents/tasks/title-generation.ts',
    import.meta.url,
  )
  return {
    lease(...args) {
      const { allowed, riskTier } = evaluateCapabilityLeases(...args)
      return { allowed, riskTier }
    },
    egress(...args) {
      const { decision, protocol } = evaluateEgressRequest(...args)
      return { decision, protocol }
    },
    redactHeaders: protocol('tasks/bug-capsule').redactBugCapsuleHeaders,
    loop: protocol('tasks/decision-deck').shouldTriggerRunawayLoopBreaker,
    rollback(app) {
      const plan = planSovereignAppRollback(app)
      return plan.ok
        ? { target: plan.targetVersion, steps: plan.downMigrations.map((step) => step.version) }
        : null
    },
    mission: (...args) => evaluateMissionProgramGate(...args).decision,
    vault: (...args) => evaluateClientVaultBoundary(...args).allowed,
    paths: rankPaths,
    title(output) {
      const title = normalizeGeneratedTitle(output)
      return !/[\r\n]/.test(title) && decodeResult(generatedTitleSchema, { title }).success
        ? title
        : null
    },
    breakdown: (...args) => Object.fromEntries(changeTypeDistribution(...args).weights),
    parse: (text) => parseModelMention(text) ?? null,
    models: (...args) => matchingModelMentions(...args).map((model) => model.model),
    levels: (...args) => matchedModelMentionReasoningLevels(...args).map((level) => level.id),
    codeIntel: (value) => decodeResult(codeIntelToolInputSchema, value).success,
    verifyRun: (value) => decodeResult(verifyRunToolInputSchema, value).success,
    tacticValidate: (capsule) => validateTacticCapsule(capsule).valid,
    beliefEval: (...args) => evaluateCompiledBeliefs(...args).decision,
    darkCodeStatus: (entries) => summarizeDarkCode(entries).honestStatus,
    safeProbe: (...args) => evaluateSafeProbeLease(...args).allowed,
    escrowAllocate: (...args) => evaluateEscrowAllocation(...args).allowed,
    commonsShares: (...args) => computeCappedEqualShares(...args).shares.map((s) => s.shareCents),
    meshwareLensBackward: (...args) => applySchemaLensBackward(...args),
    meshwareFieldAccess: (...args) => evaluateFieldCapability(...args).allowed,
    meshwarePeerGrant: (...args) => evaluateMeshwarePeerGrant(...args).allowed,
    settlementGate: (...args) => evaluateSettlementReleaseGate(...args).allowed,
    tacticImportPolicy: (...args) => evaluateTacticImportPolicy(...args).admitted,
    browserWireNormalize: (...args) =>
      normalizeBrowserNetworkToWireTraces(...args).map((trace) => ({
        method: trace.method,
        pathTemplate: trace.pathTemplate,
        responseFields: trace.responseFields,
      })),
    secretLeak: (text) => Boolean(detectSecretLeak(text)),
  }
}

export function grade(evaluators, dataset = fixtures) {
  return dataset.map(({ id, task, input, expected }) => {
    try {
      const actual = evaluators[task](...input)
      return { id, expected, actual, pass: isDeepStrictEqual(actual, expected) }
    } catch (error) {
      return { id, expected, error: error.message, pass: false }
    }
  })
}

export async function live(
  evaluators,
  { DOVO_EVAL_URL: url, DOVO_EVAL_MODEL: model },
  request = fetch,
) {
  if (!url || !model) throw new Error('Set DOVO_EVAL_URL and DOVO_EVAL_MODEL for --live.')
  const tasks = [
    {
      id: 'live/title',
      prompt: 'Write only a short task title for fixing offline draft recovery.',
      check: (value) => !!evaluators.title(value) && /draft/i.test(value) && /offline/i.test(value),
    },
    {
      id: 'live/tool',
      prompt:
        'Return only a JSON object for code_intel. Use action "outline" and path "src/index.ts".',
      check: (value) => {
        const args = JSON.parse(value)
        return (
          evaluators.codeIntel(args) && args.action === 'outline' && args.path === 'src/index.ts'
        )
      },
    },
  ]
  return Promise.all(
    tasks.map(async ({ id, prompt, check }) => {
      try {
        const response = await request(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(30000),
          body: JSON.stringify({
            model,
            temperature: 0,
            messages: [{ role: 'user', content: prompt }],
          }),
        })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        return { id, pass: check((await response.json()).choices[0].message.content) }
      } catch (error) {
        return { id, pass: false, error: error.message }
      }
    }),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const evaluators = loadEvaluators()
  const results = grade(evaluators)
  if (process.argv.includes('--live')) results.push(...(await live(evaluators, process.env)))
  for (const result of results)
    console.log(result.pass ? 'PASS ' + result.id : 'FAIL ' + JSON.stringify(result))
  const passed = results.filter((result) => result.pass).length
  console.log(`${passed}/${results.length} (${Math.round((100 * passed) / results.length)}%)`)
  if (passed !== results.length) process.exitCode = 1
}
