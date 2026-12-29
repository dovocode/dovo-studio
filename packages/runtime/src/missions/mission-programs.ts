import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import {
  decode,
  detectSecretLeak,
  evaluateMissionProgramGate,
  missionProgramSchema,
  missionCharterSchema,
  type MissionProgram,
  type MissionProgramToolInput,
  type MissionCharter,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { now, required, type RuntimeRecordStore } from '../storage/runtime-records.js'
import type { RuntimeSigner } from '../scm/proof-ledger.js'
import { workStats } from '../vaults/client-vaults.js'

const charterText = (charter: MissionCharter) =>
  JSON.stringify({ ...decode(missionCharterSchema, charter), paused: false })
const signatureSchema = Schema.Struct({
  publicKeyBase64: Schema.String,
  signatureBase64: Schema.String,
  algorithm: Schema.Literal('ed25519'),
})

export class Missions {
  private programs
  private signatures
  constructor(
    private store: RuntimeRecordStore,
    private signer: RuntimeSigner,
  ) {
    this.programs = store.collection('mission', missionProgramSchema)
    this.signatures = store.collection('charter_signature', signatureSchema)
  }
  create(
    cmd: MissionProgramToolInput,
    deviceId: string,
    options: Partial<Pick<MissionCharter, 'domainInvariants' | 'allowedEgressDomains'>> = {},
  ) {
    const id = randomUUID(),
      createdAt = now()
    const repositoryIds = required(cmd.repositoryIds, 'repositoryIds')
    if (!repositoryIds.length) throw new HttpError(400, 'Choose at least one repository')
    const charterTexts = [
      cmd.name ?? '',
      ...(options.domainInvariants ?? []),
      ...(options.allowedEgressDomains ?? []),
    ]
    for (const candidate of charterTexts) {
      const leak = detectSecretLeak(candidate)
      if (leak) {
        throw new HttpError(400, `Mission charter contains sensitive material (${leak}).`)
      }
    }
    const charter = decode(missionCharterSchema, {
      id,
      name: cmd.name,
      repositoryIds,
      domainInvariants: [],
      allowedEgressDomains: [],
      ...options,
      dailySpendCapUsd: cmd.dailySpendCapUsd,
      dailyRetryCap: cmd.dailyRetryCap ?? 3,
      humanGates: ['merge', 'deploy', 'billing', 'secret_change', 'external_send'],
      signedByDeviceId: deviceId,
      signedAt: createdAt,
      paused: false,
    })
    return this.store.db.transaction(() => {
      const signature = this.signatures.put(id, this.signer.sign(charterText(charter)))
      const program = this.programs.put(id, {
        id,
        charter,
        kpis: [],
        squadBotIds: [],
        spendTodayUsd: 0,
        retriesToday: 0,
        status: 'active',
        createdAt,
        updatedAt: createdAt,
      })
      return { program, signature }
    })()
  }
  list(repository?: string) {
    return this.programs
      .list()
      .filter((p) => repository === undefined || p.charter.repositoryIds.includes(repository))
      .map((p) => this.read(p.id, repository).program)
  }
  read(id: string, repository?: string) {
    const program = this.programs.require(id)
    if (repository !== undefined && !program.charter.repositoryIds.includes(repository))
      throw new HttpError(403, 'Mission outside this repository')
    const signature = this.signatures.require(id)
    if (!this.signer.verify(charterText(program.charter), signature.signatureBase64))
      throw new HttpError(409, 'Charter signature mismatch')
    return { program, signature }
  }
  run(
    s: Services,
    cmd: MissionProgramToolInput,
    repository?: string,
    options: { kill?: boolean; reserve?: boolean; isRetry?: boolean } = {},
  ) {
    if (cmd.action === 'list') return { programs: this.list(repository) }
    const id = required(cmd.programId, 'programId')
    const { program: stored, signature } = this.read(id, repository)
    const updatedAt = now()
    const program: MissionProgram =
      stored.updatedAt.slice(0, 10) === updatedAt.slice(0, 10)
        ? stored
        : {
            ...stored,
            spendTodayUsd: 0,
            retriesToday: 0,
            status: stored.status === 'budget_halted' ? 'active' : stored.status,
          }
    const save = (patch: Partial<MissionProgram>) =>
      this.programs.put(id, { ...program, ...patch, updatedAt })
    switch (cmd.action) {
      case 'read':
        return { program, signature }
      case 'pause':
      case 'resume': {
        const paused = cmd.action === 'pause'
        return {
          program: save({
            charter: { ...program.charter, paused },
            status: paused ? (options.kill ? 'killed' : 'paused') : 'active',
          }),
        }
      }
      case 'update_kpi': {
        const kpiId = required(cmd.kpiId, 'kpiId')
        const kpi = {
          id: kpiId,
          label: kpiId,
          metricKind: 'custom' as const,
          direction: 'higher_is_better' as const,
          unit: '',
          targetValue: 100,
          ...program.kpis.find((k) => k.id === kpiId),
          currentValue: required(cmd.kpiValue, 'kpiValue'),
          updatedAt,
        }
        return { program: save({ kpis: [...program.kpis.filter((k) => k.id !== kpiId), kpi] }) }
      }
      case 'check_gate': {
        const estimatedSpendUsd = cmd.estimatedSpendUsd ?? 0
        if (estimatedSpendUsd < 0) throw new HttpError(400, 'Negative spend')
        const decision = evaluateMissionProgramGate(program, {
          actionKind: required(cmd.gateAction, 'gateAction'),
          estimatedSpendUsd,
          isRetry: options.isRetry,
        })
        if (program.status === 'budget_halted' && decision.decision === 'allow')
          return {
            decision: 'halt_budget',
            reason: 'Resume after reviewing the budget or wait for the next UTC day.',
          }
        if (options.reserve) {
          if (decision.decision === 'allow')
            save({
              spendTodayUsd: program.spendTodayUsd + estimatedSpendUsd,
              retriesToday: program.retriesToday + Number(!!options.isRetry),
            })
          if (decision.decision === 'halt_budget') save({ status: 'budget_halted' })
        }
        return decision
      }
      case 'brief': {
        const periodStart = new Date(Date.now() - 7 * 86400000).toISOString()
        const brief = {
          programId: id,
          name: program.charter.name,
          status: program.status,
          periodStart,
          generatedAt: updatedAt,
          kpis: program.kpis,
          ...workStats(s, periodStart, program.charter.repositoryIds),
        }
        return { brief, signature: this.signer.sign(JSON.stringify(brief)) }
      }
      default:
        throw new HttpError(400, 'Create a signed program first')
    }
  }
}
