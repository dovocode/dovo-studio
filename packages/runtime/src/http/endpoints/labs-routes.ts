import type { IncomingMessage } from 'node:http'
import { Effect, Schema } from 'effect'
import {
  buildBotStandup,
  decode,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  verifyClaimsAgainstChecks,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { engineeringTeam } from './engineering-team.js'
import { reviewCheckpoint, checkpointApp } from './checkpoint-review.js'
import { compareModelRace, runPairedCheckpointCheck } from './race-comparison.js'
import { pickModelRaceWinner, startModelRace } from './model-race.js'
import {
  buildModelScorecard,
  evaluateShadowCiEligibility,
  runEmpiricalExperimentEndpoint,
} from '../../agent-tools/empirical-oracle.js'
import { runAutonomousBisect, runShadowReplay } from '../../agent-tools/shadow-replay.js'
import {
  evaluateFormalGuardrails,
  prepareShadowCiFix,
  prepareThreadTeleport,
  runQuantumBenchmarks,
} from '../../agent-tools/frontier-engines.js'
import {
  buildAdversarialReviewPlan,
  buildOvernightChaosSuite,
  compileTactileRemote,
  createRunnableReviewSlice,
  evaluateDeviceReleaseGate,
  inferThresholdStateMachine,
  locateComponentsFromVisionOcr,
} from '../../agent-tools/moonshot-labs.js'

const LABS_GET_PATHS = new Set([
  '/api/fleet/delta',
  '/api/tasks/mcp-receipts',
  '/api/tasks/evidence',
  '/api/tasks/revision-checks',
  '/api/trust-ledger/precedents',
  '/api/tasks/treaties',
  '/api/standup',
  '/api/analytics/model-scorecard',
  '/api/devices/reservations',
  '/api/labs/chaos-suite',
  '/api/previews/browser/region-bindings',
])

const LABS_POST_PATHS = new Set([
  '/api/tasks/receipt-review',
  '/api/tasks/revision-checks',
  '/api/tasks/claims-verify',
  '/api/trust-ledger/precedents',
  '/api/trust-ledger/precedents/revoke',
  '/api/tasks/treaties',
  '/api/tasks/treaties/decide',
  '/api/dev/race-gate',
  '/api/tasks/empirical-experiment',
  '/api/tasks/shadow-ci-fix',
  '/api/tasks/shadow-ci-stage',
  '/api/devices/reserve',
  '/api/devices/release',
  '/api/devices/release-gate',
  '/api/tasks/shadow-replay',
  '/api/tasks/bisect',
  '/api/tasks/formal-guardrails',
  '/api/tasks/quantum-benchmark',
  '/api/tasks/teleport-plan',
  '/api/tasks/adversarial-review',
  '/api/vision/locate-components',
  '/api/labs/infer-state-machine',
  '/api/labs/review-slice',
  '/api/labs/tactile-remote',
  '/api/previews/browser/rewind',
  '/api/previews/browser/handoff',
  '/api/previews/browser/response-fork',
  '/api/previews/browser/region-bindings',
  '/api/previews/browser/locate-edit',
  '/api/tasks/engineering-team',
  '/api/tasks/checkpoint-test',
  '/api/tasks/checkpoint-app',
  '/api/tasks/checkpoint-review',
  '/api/tasks/race',
  '/api/tasks/race/compare',
  '/api/tasks/race/pick',
])

export function isLabsRoute(method: string | undefined, path: string): boolean {
  return (
    (method === 'GET' && LABS_GET_PATHS.has(path)) ||
    (method === 'POST' && LABS_POST_PATHS.has(path))
  )
}

export function labsRoute(
  request: IncomingMessage,
  url: URL,
  method: string | undefined,
  path: string,
  agentDeviceAccess: boolean,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (method === 'GET' && path === '/api/fleet/delta') {
        const afterParam = Number(url.searchParams.get('after') ?? '0')
        const after = Number.isFinite(afterParam) && afterParam >= 0 ? Math.floor(afterParam) : 0
        return s.fleetDelta.since(after, s.runtimeId)
      }
      if (method === 'GET' && path === '/api/tasks/evidence') {
        if (agentDeviceAccess) throw new HttpError(403, 'Review evidence from a paired client.')
        const taskId = url.searchParams.get('taskId') ?? ''
        const task = s.store.taskSummary(taskId)
        const revision = url.searchParams.get('revision')
        if (revision)
          return {
            taskId,
            checks: s.revisionChecks.listForRevision(taskId, revision, { resolveReruns: true }),
            receipts: [],
            reviewed: [],
            priorFailures: [],
            events: [],
            connectors: [],
          }
        const limit = url.searchParams.has('limit')
          ? Number(url.searchParams.get('limit'))
          : undefined
        if (
          limit !== undefined &&
          (!Number.isSafeInteger(limit) || limit < 1 || limit >= Number.MAX_SAFE_INTEGER)
        )
          throw new HttpError(400, 'Expected a positive history limit.')
        const projectFailures = (id: string, files: readonly { path: string }[]) => {
          const project = s.store.get().repositories.find((repo) => repo.id === id)
          if (!project) return []
          return s.revisionChecks
            .priorFailures(
              id,
              files.map((file) => file.path),
            )
            .map((row) => ({ ...row, project: project.name }))
        }
        const linked = task.linkedCheckouts?.length
          ? s.store.task(taskId).turns?.at(-1)?.checkpoint?.linked
          : undefined
        const priorFailures = [
          ...projectFailures(task.repositoryId, task.files),
          ...(linked ?? []).flatMap((link) => projectFailures(link.repositoryId, link.files)),
        ]
        const connectors = task.bot
          ? s.localConnectors.list(taskId).map((config) => ({
              label: config.label,
              status: config.enabled ? config.lastStatus : 'disabled',
              consecutiveErrors: s.localConnectors.getCheckpoint(config.id)?.consecutiveErrors ?? 0,
            }))
          : []
        const events = s.localConnectors.recentDecisions(taskId, s.externalTrust)
        const checks = s.revisionChecks.listForTask(taskId, limit ? limit + 1 : null)
        const receipts = s.mcpActionReceipts.listForTask(taskId, limit ? limit + 1 : -1)
        const hasMore = !!limit && (checks.length > limit || receipts.length > limit)
        const visibleReceipts = receipts.slice(0, limit)
        const proofRevision = url.searchParams.get('proofRevision')
        return {
          taskId,
          connectors,
          priorFailures,
          events,
          hasMore,
          checks: checks.slice(0, limit),
          // A display window must never decide whether a check passed.
          proofChecks: hasMore
            ? proofRevision
              ? s.revisionChecks.listForRevision(taskId, proofRevision, { resolveReruns: true })
              : []
            : undefined,
          receipts: visibleReceipts,
          unresolved: s.mcpActionReceipts.unresolvedCount(taskId),
          reviewed: s.mcpActionReceipts.reviewed(taskId, visibleReceipts),
        }
      }
      if (method === 'POST' && path === '/api/tasks/receipt-review') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Review external actions from a paired client.')
        const { taskId, actionId, reviewed } = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            actionId: minValue(Schema.String, 1),
            reviewed: Schema.Boolean,
          }),
          yield* serviceResult(body(request, 4096)),
        )
        s.store.taskSummary(taskId)
        if (!s.mcpActionReceipts.setReviewed(taskId, actionId, reviewed))
          throw new HttpError(409, 'This action is not awaiting review.')
        return { ok: true }
      }
      if (method === 'GET' && path === '/api/tasks/mcp-receipts') {
        const taskId = url.searchParams.get('taskId') ?? ''
        if (!taskId) throw new HttpError(400, 'taskId is required')
        return { taskId, receipts: s.mcpActionReceipts.listForTask(taskId) }
      }
      if (method === 'GET' && path === '/api/tasks/revision-checks') {
        const taskId = url.searchParams.get('taskId') ?? ''
        if (!taskId) throw new HttpError(400, 'taskId is required')
        return { taskId, checks: s.revisionChecks.listForTask(taskId) }
      }
      if (method === 'POST' && path === '/api/tasks/revision-checks') {
        if (agentDeviceAccess) throw new HttpError(403, 'Use verify_run to record a project check.')
        const input = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            revision: minValue(Schema.String, 1),
            command: minValue(Schema.String, 1),
            status: Schema.Literals(['passed', 'failed']),
            exitCode: Schema.optional(Schema.Number),
            logRef: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        if (input.status === 'passed' && input.exitCode)
          throw new HttpError(400, 'A passing check requires a successful exit.')
        if (!input.command.trim() || !input.revision.trim())
          throw new HttpError(400, 'A check needs a command and revision.')
        const turn = s.store.task(input.taskId).turns?.at(-1)
        const checkpoint = turn?.checkpoint
        const current =
          turn?.status !== 'running' && !checkpoint?.undone && !checkpoint?.restorePending
            ? checkpoint?.after
            : undefined
        const recorded = s.revisionChecks.record(input.taskId, {
          revision: input.revision,
          command: input.command,
          status: input.status,
          exitCode: input.exitCode,
          logRef: input.logRef,
          verifiedAt: new Date().toISOString(),
        })
        const summary = current
          ? s.revisionChecks.proofSummaryFor(input.taskId, current)
          : undefined
        if (summary) {
          s.store.update((workspace) => ({
            ...workspace,
            tasks: workspace.tasks.map((task) =>
              task.id === input.taskId ? { ...task, proofSummary: summary } : task,
            ),
          }))
          s.fleetDelta.record({
            kind: 'task_updated',
            entityId: input.taskId,
            taskId: input.taskId,
            status: summary.status,
            summary: summary.label,
          })
        }
        return { check: recorded, proofSummary: summary }
      }
      if (method === 'POST' && path === '/api/tasks/claims-verify') {
        const input = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            text: Schema.String,
            revision: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request, 65536)),
        )
        const checks = s.revisionChecks.listForTask(input.taskId, null)
        return verifyClaimsAgainstChecks(input.text, input.revision, checks)
      }
      if (method === 'GET' && path === '/api/trust-ledger/precedents') {
        return { precedents: s.moonshots.listPrecedents(false) }
      }
      if (method === 'POST' && path === '/api/trust-ledger/precedents') {
        if (agentDeviceAccess) throw new HttpError(403, 'Save precedents from a paired client.')
        const input = decode(
          mutableStruct({
            category: Schema.Literals([
              'auth',
              'migration',
              'ci_cd',
              'infra',
              'lockfile',
              'security',
              'any',
            ]),
            weekday: Schema.optional(
              Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
            ),
            rationale: maxValue(minValue(Schema.String, 1), 300),
            source: Schema.Literals(['voice', 'desktop', 'mobile']),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        return { precedent: s.moonshots.addPrecedent(input) }
      }
      if (method === 'POST' && path === '/api/trust-ledger/precedents/revoke') {
        if (agentDeviceAccess) throw new HttpError(403, 'Revoke precedents from a paired client.')
        const input = decode(
          mutableStruct({ id: minValue(Schema.String, 1) }),
          yield* serviceResult(body(request, 4096)),
        )
        return { ok: s.moonshots.revokePrecedent(input.id) }
      }
      if (method === 'GET' && path === '/api/tasks/treaties') {
        return { treaties: s.moonshots.listTreaties() }
      }
      if (method === 'POST' && path === '/api/tasks/treaties') {
        const input = decode(
          mutableStruct({
            threadAId: minValue(Schema.String, 1),
            threadBId: minValue(Schema.String, 1),
            filePath: minValue(Schema.String, 1),
            threadAOwnedPaths: mutableArray(Schema.String),
            threadBOwnedPaths: mutableArray(Schema.String),
            summary: minValue(Schema.String, 1),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return { treaty: s.moonshots.proposeTreaty(input) }
      }
      if (method === 'POST' && path === '/api/tasks/treaties/decide') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Sign or decline treaties from a paired client.')
        const input = decode(
          mutableStruct({
            id: minValue(Schema.String, 1),
            status: Schema.Literals(['signed', 'declined', 'held', 'violated']),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        const treaty = s.moonshots.updateTreatyStatus(input.id, input.status)
        if (!treaty) throw new HttpError(404, 'Treaty not found')
        return { treaty }
      }
      if (method === 'POST' && path === '/api/dev/race-gate') {
        if (agentDeviceAccess) throw new HttpError(403, 'Control race gates from a paired client.')
        const input = decode(
          mutableStruct({
            action: Schema.Literals(['create', 'hold', 'release', 'reset']),
            gateId: minValue(Schema.String, 1),
            resource: Schema.optional(Schema.String),
            requestId: Schema.optional(Schema.String),
            deviceId: Schema.optional(Schema.String),
            label: Schema.optional(Schema.String),
            releaseId: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        if (input.action === 'create')
          return { gate: s.moonshots.createGate(input.gateId, input.resource ?? 'resource') }
        if (input.action === 'hold') {
          if (!input.requestId || !input.deviceId)
            throw new HttpError(400, 'requestId and deviceId are required')
          const gate = s.moonshots.holdOnGate(input.gateId, {
            requestId: input.requestId,
            deviceId: input.deviceId,
            label: input.label ?? 'Request',
          })
          if (!gate) throw new HttpError(404, 'Race gate not found')
          return { gate }
        }
        if (input.action === 'release') {
          if (!input.requestId || !input.releaseId)
            throw new HttpError(400, 'requestId and releaseId are required')
          const gate = s.moonshots.releaseOnGate(input.gateId, input.requestId, input.releaseId)
          if (!gate) throw new HttpError(404, 'Race gate not found')
          return { gate }
        }
        const gate = s.moonshots.resetGate(input.gateId)
        if (!gate) throw new HttpError(404, 'Race gate not found')
        return { gate }
      }
      if (method === 'GET' && path === '/api/standup') {
        const workspace = s.store.publicWorkspace()
        const entries = buildBotStandup([
          {
            profile: {
              id: s.runtimeId,
              name: s.runtimeId,
              connection: { address: 'http://127.0.0.1:0', token: '00000000000000000000' },
            },
            connected: true,
            lastSeen: new Date().toISOString(),
            error: null,
            pulls: null,
            pullError: null,
            snapshot: {
              workspace,
              runs: s.jobs.list(),
            } as unknown as RuntimeSnapshot,
          },
        ])
        return { entries }
      }
      if (method === 'GET' && path === '/api/analytics/model-scorecard') {
        const repositoryId = url.searchParams.get('repositoryId') || undefined
        return { scorecard: buildModelScorecard(s, repositoryId) }
      }
      if (method === 'POST' && path === '/api/tasks/empirical-experiment') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Run empirical experiments from a paired client.')
        return yield* serviceResult(
          runEmpiricalExperimentEndpoint(s, yield* serviceResult(body(request, 65536))),
        )
      }
      if (method === 'POST' && path === '/api/tasks/shadow-ci-fix') {
        const input = decode(
          mutableStruct({ taskId: minValue(Schema.String, 1) }),
          yield* serviceResult(body(request, 4096)),
        )
        return evaluateShadowCiEligibility(s, input.taskId)
      }
      if (method === 'GET' && path === '/api/devices/reservations') {
        return { reservations: s.deviceReservations.list() }
      }
      if (method === 'POST' && path === '/api/devices/reserve') {
        const input = decode(
          mutableStruct({
            deviceId: minValue(Schema.String, 1),
            taskId: minValue(Schema.String, 1),
            ttlMs: Schema.optional(
              Schema.Int.check(Schema.isBetween({ minimum: 5000, maximum: 3600000 })),
            ),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return {
          reservation: s.deviceReservations.reserve(input.deviceId, input.taskId, input.ttlMs),
        }
      }
      if (method === 'POST' && path === '/api/devices/release') {
        const input = decode(
          mutableStruct({
            deviceId: minValue(Schema.String, 1),
            taskId: minValue(Schema.String, 1),
            generation: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return {
          released: s.deviceReservations.release(input.deviceId, input.taskId, input.generation),
        }
      }
      if (method === 'POST' && path === '/api/tasks/shadow-replay') {
        if (agentDeviceAccess) throw new HttpError(403, 'Run shadow replays from a paired client.')
        const input = decode(
          mutableStruct({
            baseUrl: minValue(Schema.String, 1),
            headUrl: minValue(Schema.String, 1),
            tape: mutableArray(
              mutableStruct({
                id: minValue(Schema.String, 1),
                method: Schema.Literals(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
                path: minValue(Schema.String, 1),
                body: Schema.optional(Schema.String),
              }),
            ),
          }),
          yield* serviceResult(body(request, 65536)),
        )
        return yield* serviceResult(runShadowReplay(input))
      }
      if (method === 'POST' && path === '/api/tasks/bisect') {
        if (agentDeviceAccess) throw new HttpError(403, 'Run git bisect from a paired client.')
        const input = decode(
          mutableStruct({
            cwd: Schema.optional(minValue(Schema.String, 1)),
            goodRef: minValue(Schema.String, 1),
            badRef: minValue(Schema.String, 1),
            testCommand: minValue(Schema.String, 1),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        const repoCwd = input.cwd ?? s.store.get().repositories.find((r) => !r.kind && r.path)?.path
        if (!repoCwd) throw new HttpError(400, 'No local git repository available for bisect')
        return yield* serviceResult(
          runAutonomousBisect({
            repoCwd,
            goodRef: input.goodRef,
            badRef: input.badRef,
            testCommand: input.testCommand,
          }),
        )
      }
      if (method === 'POST' && path === '/api/tasks/formal-guardrails') {
        const input = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            revision: minValue(Schema.String, 1),
            editedPaths: mutableArray(Schema.String),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return evaluateFormalGuardrails(
          input.editedPaths,
          input.revision,
          s.revisionChecks.listForRevision(input.taskId, input.revision, { resolveReruns: true }),
        )
      }
      if (method === 'POST' && path === '/api/tasks/quantum-benchmark') {
        if (agentDeviceAccess) throw new HttpError(403, 'Run benchmarks from a paired client.')
        const input = decode(
          mutableStruct({
            repetitions: Schema.optional(Schema.Literals([1, 20])),
            candidates: mutableArray(
              mutableStruct({
                id: minValue(Schema.String, 1),
                label: minValue(Schema.String, 1),
                cwd: minValue(Schema.String, 1),
                benchmarkCommand: minValue(Schema.String, 1),
              }),
            ),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return {
          ranked: yield* serviceResult(
            runQuantumBenchmarks(input.candidates, 30000, input.repetitions),
          ),
        }
      }
      if (method === 'POST' && path === '/api/tasks/teleport-plan') {
        const input = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            targetRuntimeId: minValue(Schema.String, 1),
            missingBlockCount: Schema.optional(Schema.Number),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return prepareThreadTeleport({
          taskId: input.taskId,
          sourceRuntimeId: s.runtimeId,
          targetRuntimeId: input.targetRuntimeId,
          missingBlockCount: input.missingBlockCount ?? 0,
        })
      }
      if (method === 'POST' && path === '/api/tasks/adversarial-review') {
        const input = decode(
          mutableStruct({
            branch: minValue(Schema.String, 1),
            changedFiles: mutableArray(Schema.String),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return { personas: buildAdversarialReviewPlan(input) }
      }
      if (method === 'POST' && path === '/api/devices/release-gate') {
        const input = decode(
          mutableStruct({
            targetRevision: minValue(Schema.String, 1),
            linuxTestRevision: Schema.optional(Schema.String),
            linuxPassed: Schema.Boolean,
            macSignedRevision: Schema.optional(Schema.String),
            macSigned: Schema.Boolean,
            deviceVerifiedRevision: Schema.optional(Schema.String),
            deviceVerified: Schema.Boolean,
            deviceLocked: Schema.Boolean,
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return evaluateDeviceReleaseGate(input)
      }
      if (method === 'POST' && path === '/api/vision/locate-components') {
        const input = decode(
          mutableStruct({
            cwd: Schema.optional(minValue(Schema.String, 1)),
            ocrLines: mutableArray(Schema.String),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        const repoCwd = input.cwd ?? s.store.get().repositories.find((r) => !r.kind && r.path)?.path
        if (!repoCwd) throw new HttpError(400, 'No local repository available')
        return {
          hits: yield* serviceResult(locateComponentsFromVisionOcr(repoCwd, input.ocrLines)),
        }
      }
      if (method === 'POST' && path === '/api/labs/infer-state-machine') {
        const input = decode(
          mutableStruct({
            samples: mutableArray(
              mutableStruct({ input: Schema.Number, output: Schema.Number, valid: Schema.Boolean }),
            ),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return inferThresholdStateMachine(input.samples)
      }
      if (method === 'GET' && path === '/api/labs/chaos-suite') {
        return { scenarios: buildOvernightChaosSuite() }
      }
      if (method === 'POST' && path === '/api/labs/review-slice') {
        const input = decode(
          mutableStruct({
            imageDigest: minValue(Schema.String, 1),
            sqliteSnapshotSha256: minValue(Schema.String, 1),
            allowedMcpActions: mutableArray(Schema.String),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        return { slice: createRunnableReviewSlice(input) }
      }
      if (method === 'POST' && path === '/api/labs/tactile-remote') {
        const input = decode(
          mutableStruct({
            revision: minValue(Schema.String, 1),
            proofState: Schema.Literals(['passed', 'failed', 'missing', 'stale']),
            exactRevisionMatch: Schema.Boolean,
            canRollback: Schema.Boolean,
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return { controls: compileTactileRemote(input) }
      }
      if (method === 'POST' && path === '/api/tasks/shadow-ci-stage') {
        const input = decode(
          mutableStruct({ taskId: minValue(Schema.String, 1) }),
          yield* serviceResult(body(request, 4096)),
        )
        return prepareShadowCiFix(s, input.taskId)
      }
      if (method === 'POST' && path === '/api/previews/browser/rewind') {
        const input = decode(
          mutableStruct({
            action: Schema.Literals(['enable', 'inspect', 'clear']),
            tabId: minValue(Schema.String, 1),
            isPrivate: Schema.optional(Schema.Boolean),
            seq: Schema.optional(Schema.Number),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        if (input.action === 'enable') {
          const result = s.browserLiveTools.enableRewind(input.tabId, input.isPrivate ?? false)
          if (result.enabled) {
            void s.browsers.captureRewindNow(input.tabId).catch(() => {})
            void s.desktopBrowsers.captureRewindNow(input.tabId).catch(() => {})
          }
          return result
        }
        if (input.action === 'clear') {
          s.browserLiveTools.clearRewind(input.tabId)
          return { ok: true }
        }
        return s.browserLiveTools.inspectRewind(input.tabId, input.seq)
      }
      if (method === 'POST' && path === '/api/previews/browser/handoff') {
        const input = decode(
          mutableStruct({
            sessionId: minValue(Schema.String, 1),
            targetDeviceId: minValue(Schema.String, 1),
            isPrivate: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return {
          lease: s.browserLiveTools.handoffSession(
            input.sessionId,
            input.targetDeviceId,
            input.isPrivate ?? false,
          ),
        }
      }
      if (method === 'POST' && path === '/api/previews/browser/response-fork') {
        const input = decode(
          mutableStruct({
            action: Schema.Literals(['create', 'hold', 'release']),
            scenarioId: minValue(Schema.String, 1),
            routePattern: Schema.optional(Schema.String),
            tabId: Schema.optional(Schema.String),
            rules: Schema.optional(
              mutableArray(
                mutableStruct({
                  tabId: minValue(Schema.String, 1),
                  routePattern: minValue(Schema.String, 1),
                  status: Schema.Number,
                  bodyJson: Schema.String,
                }),
              ),
            ),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        if (input.action === 'create') {
          return {
            scenario: s.browserLiveTools.createForkScenario(
              input.scenarioId,
              input.routePattern ?? '/api/*',
              input.rules ?? [],
            ),
          }
        }
        if (!input.tabId) throw new HttpError(400, 'tabId is required')
        if (input.action === 'hold') {
          return { scenario: s.browserLiveTools.holdForkTab(input.scenarioId, input.tabId) }
        }
        return s.browserLiveTools.releaseForkTab(input.scenarioId, input.tabId)
      }
      if (method === 'GET' && path === '/api/previews/browser/region-bindings') {
        yield* serviceResult(
          Promise.allSettled([
            s.browsers.sampleRegionBindings(),
            s.desktopBrowsers.sampleRegionBindings(),
          ]),
        )
        return { bindings: s.browserLiveTools.listRegionBindings() }
      }
      if (method === 'POST' && path === '/api/previews/browser/region-bindings') {
        const input = decode(
          mutableStruct({
            id: minValue(Schema.String, 1),
            url: minValue(Schema.String, 1),
            profileId: minValue(Schema.String, 1),
            isPrivate: Schema.Boolean,
            selector: minValue(Schema.String, 1),
            anchorText: minValue(Schema.String, 1),
            triggerContains: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        const binding = s.browserLiveTools.upsertRegionBinding({ ...input, status: 'active' })
        yield* serviceResult(
          Promise.allSettled([
            s.browsers.sampleRegionBindings(),
            s.desktopBrowsers.sampleRegionBindings(),
          ]),
        )
        return {
          binding:
            s.browserLiveTools.listRegionBindings().find((b) => b.id === binding.id) ?? binding,
        }
      }
      if (method === 'POST' && path === '/api/previews/browser/locate-edit') {
        const input = decode(
          mutableStruct({
            cwd: Schema.optional(minValue(Schema.String, 1)),
            url: minValue(Schema.String, 1),
            selector: minValue(Schema.String, 1),
            beforeText: minValue(Schema.String, 1),
            afterText: minValue(Schema.String, 1),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        const repoCwd = input.cwd ?? s.store.get().repositories.find((r) => !r.kind && r.path)?.path
        if (!repoCwd) throw new HttpError(400, 'No local repository available')
        return yield* serviceResult(
          s.browserLiveTools.locateLiveEditSource({
            repoCwd,
            url: input.url,
            selector: input.selector,
            beforeText: input.beforeText,
            afterText: input.afterText,
          }),
        )
      }
      if (method === 'POST' && path === '/api/tasks/engineering-team') {
        if (agentDeviceAccess) throw new HttpError(403, 'Run a team from a paired client.')
        return yield* serviceResult(engineeringTeam(s, yield* serviceResult(body(request, 32768))))
      }
      if (method === 'POST' && path === '/api/tasks/checkpoint-test') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Run checkpoint tests from a paired client.')
        return yield* serviceResult(
          runPairedCheckpointCheck(s, yield* serviceResult(body(request, 4096))),
        )
      }
      if (method === 'POST' && path === '/api/tasks/checkpoint-app') {
        if (agentDeviceAccess) throw new HttpError(403, 'Use app previews from a paired client.')
        return yield* serviceResult(checkpointApp(s, yield* serviceResult(body(request, 8192))))
      }
      if (method === 'POST' && path === '/api/tasks/checkpoint-review') {
        if (agentDeviceAccess) throw new HttpError(403, 'Review checkpoints from a paired client.')
        return yield* serviceResult(reviewCheckpoint(s, yield* serviceResult(body(request, 32768))))
      }
      if (method === 'POST' && path === '/api/tasks/race') {
        if (agentDeviceAccess) throw new HttpError(403, 'Start model races from a paired client.')
        return yield* serviceResult(startModelRace(s, yield* serviceResult(body(request))))
      }
      if (method === 'POST' && path === '/api/tasks/race/compare') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Compare race checkpoints from a paired client.')
        return yield* serviceResult(compareModelRace(s, yield* serviceResult(body(request, 4096))))
      }
      if (method === 'POST' && path === '/api/tasks/race/pick') {
        if (agentDeviceAccess) throw new HttpError(403, 'Pick race winners from a paired client.')
        return yield* serviceResult(pickModelRaceWinner(s, yield* serviceResult(body(request))))
      }
      throw new HttpError(404, 'Not found')
    }),
  )
}
