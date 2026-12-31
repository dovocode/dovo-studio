import { randomUUID } from 'node:crypto'
import { hostname, totalmem } from 'node:os'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import { Schema } from 'effect'
import {
  compiledBotSkillSchema,
  privateEvalBenchmarkSchema,
  type FrontierOpsToolInput,
  type ComputeMeshCapabilityTag,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { decompressText } from '../storage/compression.js'
import { HttpError } from '../errors.js'
import { agentPrimitiveStore } from '../agent-tools/operation-store.js'
import { resolveToolCheckoutDir } from '../agent-tools/code-intel-tools.js'
import { resolveTrustedDovoSetup } from '../scm/repositories/repo-config-store.js'
import { attachmentOcr } from '../vision/attachment-ocr.js'
import { studioPeers } from '../studio/peers.js'
import { BotRecorder } from '../computer-use/bot-recorder.js'
import { ReviewRooms } from '../scm/reviews/review-rooms.js'
import { localGit } from '../scm/proof-ledger.js'
import { runLocalDefenseAudit } from './local-defense-audit.js'
import { functionalChallenge, incidentTemplate, p95Winner, runTwin } from './verification-arena.js'
import {
  architecture,
  complexity,
  handoff,
  lockstep,
  migrationWaves,
  ownership,
  planDiff,
  reviewFindings,
  stateModel,
} from './engineering-planning.js'
import { now, required, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'

type Context = { taskId?: string; repositoryId?: string; deviceId?: string; owner?: boolean }
const metadata = z.strictObject({
  enabled: z.boolean().optional(),
  paused: z.boolean().optional(),
  seek: z.int().positive().optional(),
  after: z.int().nonnegative().optional(),
  peers: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        capabilities: z.array(z.string()),
        deltaBytes: z.int().nonnegative(),
      }),
    )
    .max(32)
    .optional(),
  samples: z
    .array(
      z.object({
        id: z.string(),
        passed: z.boolean(),
        values: z.array(z.number().positive()).max(1000),
      }),
    )
    .max(100)
    .optional(),
  base: z.string().optional(),
  builder: z.string().optional(),
  tests: z.string().optional(),
  image: z.string().optional(),
  incidentBody: z.string().optional(),
  signature: z.string().optional(),
  attachmentId: z.string().optional(),
  expected: z.array(z.string()).optional(),
  contract: z.string().optional(),
  members: z.array(z.string()).min(1).max(16).optional(),
  approveHash: z.string().optional(),
  steps: z
    .array(
      z.discriminatedUnion('action', [
        z.strictObject({ action: z.literal('click'), selector: z.string().max(200) }),
        z.strictObject({ action: z.literal('waitFor'), selector: z.string().max(200) }),
      ]),
    )
    .max(100)
    .optional(),
})
const contractSchema = Schema.Struct({
  digest: Schema.String,
  members: Schema.Array(Schema.String),
  accepted: Schema.Array(Schema.String),
})
const localCapabilities = (): ComputeMeshCapabilityTag[] => {
  const tags: ComputeMeshCapabilityTag[] = []
  if (process.platform === 'darwin' && existsSync('/Applications/Xcode.app'))
    tags.push('macos-xcode')
  if (process.platform === 'linux' && existsSync('/var/run/docker.sock')) tags.push('linux-docker')
  if (totalmem() >= 32 * 1024 ** 3) tags.push('high-ram')
  if (existsSync('/dev/nvidia0')) tags.push('gpu-local')
  return tags
}
type Julia = Awaited<
  ReturnType<typeof import('../agents/tasks/julia-router-inference.js').loadJuliaRouter>
>
export class Frontier {
  readonly recorder
  private rooms = new ReviewRooms()
  private models?: Promise<Julia>
  private skills
  private benchmarks
  private contracts
  constructor(store: RuntimeRecordStore) {
    this.recorder = new BotRecorder(store)
    this.skills = store.collection('compiled_skill', compiledBotSkillSchema)
    this.benchmarks = store.collection('private_eval', privateEvalBenchmarkSchema)
    this.contracts = store.collection('contract_lock', contractSchema)
  }
  async unload() {
    const current = this.models
    this.models = undefined
    if (current) await (await current).dispose()
  }
  async run(s: Services, cmd: FrontierOpsToolInput, ctx: Context, raw: unknown) {
    const { deviceId, repositoryId, taskId } = ctx
    const owner = () => {
      if (!ctx.owner) throw new HttpError(403, 'Host approval required')
    }
    const task = () => s.store.task(required(taskId, 'taskId'))
    const root = () => resolveToolCheckoutDir(s, required(taskId, 'taskId'))
    if (cmd.action === 'red_team_daemon') {
      owner()
      return runLocalDefenseAudit(await root())
    }
    if (
      (cmd.action === 'pair_room' && cmd.target !== 'contract_lock') ||
      (cmd.action === 'bot_dvr' && cmd.target === 'signal')
    ) {
      if (!deviceId) return { requiresPairedDevice: true, ownerOnlyExecution: true }
      return this.rooms.exchange(
        required(taskId, 'taskId'),
        deviceId,
        raw ?? { operation: 'create' },
      )
    }
    const data = metadata.safeParse(raw ?? {})
    if (!data.success) throw new HttpError(400, 'Invalid operation details')
    const details = data.data
    const botId = cmd.botId ?? taskId
    if (!deviceId && botId !== taskId) throw new HttpError(403, 'Bot outside this task')
    if (cmd.action === 'fork_timeline' && cmd.target === 'handoff')
      return handoff(s, required(taskId, 'taskId'))
    if (cmd.action === 'mesh_route' && cmd.target === 'complexity')
      return complexity(s, required(taskId, 'taskId'))
    if (cmd.action === 'builder_breaker' && cmd.target === 'device_qa') {
      const { text } = await attachmentOcr(
        s,
        { taskId: required(taskId, 'taskId'), id: required(details.attachmentId, 'attachmentId') },
        s.acpController.signal,
      )
      const missing = required(details.expected, 'expected').filter((t) => !text.includes(t))
      return { passed: missing.length === 0, missing }
    }
    if (cmd.action === 'pair_room' && cmd.target === 'contract_lock') {
      const id = required(taskId, 'taskId')
      const previous = this.contracts.get(id)
      if (details.contract) {
        owner()
        return this.contracts.put(id, {
          digest: sha256(details.contract),
          members: required(details.members, 'members'),
          accepted: [],
        })
      }
      if (!previous) throw new HttpError(404, 'No contract')
      if (details.approveHash) {
        if (
          !deviceId ||
          !previous.members.includes(deviceId) ||
          details.approveHash !== previous.digest
        )
          throw new HttpError(403, 'Review the current contract first')
        this.contracts.put(id, {
          ...previous,
          accepted: [...new Set([...previous.accepted, deviceId])],
        })
      }
      const lock = this.contracts.require(id)
      return { ...lock, locked: lock.members.every((id) => lock.accepted.includes(id)) }
    }
    if (cmd.action === 'builder_breaker' && cmd.target === 'incident') {
      owner()
      const key = process.env.DOVO_INCIDENT_SIGNING_KEY
      if (!key) throw new HttpError(409, 'Configure incident verification first')
      return incidentTemplate(
        required(details.incidentBody, 'incidentBody'),
        required(details.signature, 'signature'),
        Buffer.from(key),
        required(details.base, 'base'),
        required(cmd.command, 'command'),
      )
    }
    switch (cmd.action) {
      case 'file_locks':
        return ownership(s, required(repositoryId, 'repositoryId'))
      case 'intent_diff':
      case 'stack_plan':
      case 'red_team_review': {
        const t = task(),
          paths = t.files.map((file) => file.path)
        const plans = planDiff(
          paths,
          t.proofSummary?.status === 'passed'
            ? 'verified'
            : t.proofSummary?.status === 'failed'
              ? 'failed'
              : 'unverified',
        )
        if (cmd.action === 'intent_diff') return { groups: plans.groups }
        if (cmd.action === 'stack_plan') return { slices: plans.slices }
        return { findings: reviewFindings(paths, agentPrimitiveStore(s).latestExperiment(t.id)) }
      }
      case 'mesh_route': {
        const capability = required(cmd.capability, 'capability')
        const online = new Set(
          studioPeers(s)
            .list()
            .map((p) => p.connection.runtimeId ?? p.id),
        )
        const candidates = [
          { id: s.runtimeId, name: hostname(), capabilities: localCapabilities(), deltaBytes: 0 },
          ...(details.peers?.filter((p) => online.has(p.id)) ?? []),
        ]
        const selected = candidates
          .filter((p) => p.capabilities.some((c) => c === capability))
          .sort((a, b) => a.deltaBytes - b.deltaBytes)[0]
        if (!selected) return { available: false, requiredCapability: capability }
        return {
          stepId: taskId ?? randomUUID(),
          requiredCapability: capability,
          selectedRuntimeId: selected.id,
          selectedRuntimeName: selected.name,
          estimatedDeltaBytes: selected.deltaBytes,
          reason: 'Lowest transfer size among available matching runtimes',
        }
      }
      case 'spec_proof':
        return stateModel(required(cmd.target, 'target'))
      case 'fork_timeline': {
        const t = task()
        const tools = s.telemetryDb
          .prepare<
            [string],
            {
              id: string
              time: string
              summary: string
              turnId: string | null
              payload: string | Buffer
            }
          >(
            `SELECT a.id, a.time, a.summary, idx.turn_id AS turnId, a.payload
             FROM activity AS a
             LEFT JOIN activity_tool_index AS idx ON idx.id = a.id
             WHERE a.kind = 'tool' AND a.scope = ?
             ORDER BY a.time DESC LIMIT 200`,
          )
          .all(t.id)
          .map((row) => {
            let turnId = row.turnId
            if (turnId === null) {
              try {
                const parsed = JSON.parse(decompressText(row.payload)) as { turnId?: unknown }
                if (typeof parsed.turnId === 'string') turnId = parsed.turnId
              } catch {
                // Ignore malformed payload JSON.
              }
            }
            return { id: row.id, time: row.time, summary: row.summary, turnId: turnId ?? '' }
          })
        return {
          nodes:
            t.turns?.map((turn) => ({
              turnId: turn.id,
              status: turn.status,
              treeOid: turn.checkpoint?.after,
              tools: tools.filter((tool) => tool.turnId === turn.id),
            })) ?? [],
        }
      }
      case 'arch_twin':
      case 'migration_plan':
      case 'lockstep_drift': {
        const nodes = await architecture(await root())
        if (cmd.action === 'arch_twin') return { nodes }
        if (cmd.action === 'migration_plan') return migrationWaves(nodes)
        return lockstep(
          nodes,
          task().files.map((file) => file.path),
        )
      }
      case 'warm_pool': {
        const dir = await root()
        const common = await localGit(
          dir,
          'rev-parse',
          '--path-format=absolute',
          '--git-common-dir',
        )
        return s.checkouts.standby.status(common, required(repositoryId, 'repositoryId'))
      }
      case 'bot_dvr': {
        const id = required(botId, 'botId')
        if (details.seek !== undefined) return { keyframe: this.recorder.seek(id, details.seek) }
        const desktops = s.computerUseBroker.botDesktops
        const bot = { runtimeId: s.runtimeId, botId: id }
        if (details.paused !== undefined) await desktops.standby(bot, details.paused)
        const status = desktops.status(bot)
        if (details.enabled !== undefined) this.recorder.enable(id, details.enabled)
        if (cmd.target === 'request_takeover')
          return {
            item: s.decisionDeck.enqueue(
              'bot_takeover',
              required(taskId, 'taskId'),
              'Bot needs human control',
              undefined,
              id,
            ),
          }
        const record = this.recorder.read(id)
        return {
          enabled: record.enabled,
          frames: record.frames.filter((f) => f.seq > (details.after ?? 0)),
          signal: {
            sessionId: id,
            botId: id,
            transport: 'http-fallback',
            codec: 'jpeg-fallback',
            targetFps: 10,
            cdpFastPathEnabled: false,
            takeoverLocked: record.paused || status.controller === 'Human control',
            warmStandbyState: status.warmPaused
              ? 'warm-paused'
              : status.unavailable && status.controller === 'Idle'
                ? 'stopped'
                : 'running',
          },
        }
      }
      case 'compile_skill': {
        const id = required(botId, 'botId')
        if (!details.steps)
          return { skills: this.skills.list().filter((skill) => skill.botId === id) }
        const compiledCode =
          'export async function replay(page) {\n' +
          details.steps
            .map(
              (step) =>
                '  await page.locator(' + JSON.stringify(step.selector) + ').' + step.action + '()',
            )
            .join('\n') +
          '\n}'
        const key = sha256(id + compiledCode)
        return {
          skill: this.skills.put(key, {
            id: key,
            botId: id,
            name: cmd.target ?? 'Recorded actions',
            triggerPattern: cmd.target ?? 'manual',
            compiledCode,
            runCount: 0,
            selfHealCount: 0,
            estimatedUsdSaved: 0,
            updatedAt: now(),
          }),
        }
      }
      case 'eval_arena': {
        const repository = required(repositoryId, 'repositoryId')
        if (!cmd.command)
          return { benchmarks: this.benchmarks.list().filter((b) => b.repositoryId === repository) }
        const t = task(),
          baseCommit = await localGit(await root(), 'rev-parse', 'HEAD')
        const id = sha256(JSON.stringify([t.id, baseCommit, cmd.command]))
        return {
          benchmark: this.benchmarks.put(id, {
            id,
            name: cmd.target ?? t.title,
            repositoryId: repository,
            baseCommit,
            prompt: (t.messages.find((m) => m.role === 'user')?.text ?? t.title).slice(0, 4000),
            verifyCommand: cmd.command,
            createdAt: now(),
          }),
        }
      }
      case 'local_models': {
        const folder = process.env.DOVO_JULIA_MODEL_DIR
        if (cmd.target === 'load') {
          owner()
          if (!folder) throw new HttpError(409, 'Install the local Julia model first')
          this.models ??= import('../agents/tasks/julia-router-inference.js')
            .then((m) => m.loadJuliaRouter(folder))
            .catch((error) => {
              this.models = undefined
              throw error
            })
          await this.models
        } else if (cmd.target === 'unload') {
          owner()
          await this.unload()
        }
        return {
          models: folder
            ? [
                {
                  id: 'julia',
                  name: 'Julia',
                  runtimeId: s.runtimeId,
                  backend: 'onnx',
                  roles: ['routing'],
                  loaded: !!this.models,
                  vramMb: 0,
                },
              ]
            : [],
        }
      }
      case 'evolutionary_opt': {
        if (details.samples) return p95Winner(details.samples)
        const experiments = [...agentPrimitiveStore(s).experiments.values()].filter(
          (e) => e.taskId === taskId,
        )
        const revisions = [...new Set(experiments.flatMap((e) => (e.revision ? [e.revision] : [])))]
        return p95Winner(
          revisions.map((id) => {
            const runs = experiments.filter((e) => e.revision === id && e.command === cmd.command)
            return {
              id,
              passed: runs.every((r) => r.passed),
              values: runs.map((r) => r.durationMs),
            }
          }),
        )
      }
      case 'builder_breaker':
      case 'digital_twin': {
        const dir = await root()
        const { config, requiresTrustReview } = resolveTrustedDovoSetup(
          s.repoConfigs,
          required(repositoryId, 'repositoryId'),
          dir,
        )
        if (config?.version !== 2) throw new HttpError(409, 'Choose a v2 repo configuration')
        if (cmd.dryRun !== false)
          return {
            requiresTrustReview,
            profile: config.digitalTwinProfile,
            verificationMatrix: config.verificationMatrix,
          }
        owner()
        if (requiresTrustReview) throw new HttpError(403, 'Approve the repository checks first')
        if (cmd.action === 'digital_twin')
          return runTwin(
            dir,
            required(config.digitalTwinProfile, 'digitalTwinProfile'),
            s.acpController.signal,
          )
        const rule = config.verificationMatrix?.find((rule) => rule.id === cmd.target)
        return functionalChallenge(
          dir,
          required(details.base, 'base'),
          required(details.builder, 'builder'),
          required(details.tests, 'tests'),
          required(rule, 'rule').command,
          required(details.image, 'image'),
          s.acpController.signal,
        )
      }
    }
  }
}
