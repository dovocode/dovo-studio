import { Schema } from 'effect'
import { z } from 'zod'
import {
  browserObservedRequestSchema,
  bugCapsuleSchema,
  decode,
  egressPolicySchema,
  federatedMemorySyncPolicySchema,
  missionCharterSchema,
  sovereignAppSchema,
  visualLayoutAuditReportSchema,
  type FieldCapabilityLattice,
  type SchemaLens,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { HttpError } from '../../errors.js'
import { resolveToolCheckoutDir } from '../../agent-tools/code-intel-tools.js'
import { type DomainTool } from '../../agent-tools/domain-tools.js'
import { inspectPreview, auditLayout } from '../../previews/bug-capsules.js'
import {
  commitIdentity,
  listProofs,
  localGit,
  readProof,
  verifyProof,
  writeProof,
} from '../../scm/proof-ledger.js'
import { now, required } from '../../storage/runtime-records.js'

type Caller =
  | {
      run: { taskId: string; memoryScopes?: readonly string[]; readOnly?: boolean }
      deviceId?: never
      owner?: never
    }
  | { deviceId: string; owner: boolean; run?: never }
const wrapper = Schema.Struct({
  taskId: Schema.optional(Schema.String),
  repositoryId: Schema.optional(Schema.String),
  command: Schema.Unknown,
  details: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})
const extras = z.strictObject({
  fleet: z.boolean().optional(),
  runtimeId: z.string().optional(),
  terminalId: z.string().min(1).optional(),
  citedPaths: z.array(z.string().min(1).max(500)).max(32).optional(),
  toolNames: z.array(z.string().min(1)).max(32).optional(),
  active: z.boolean().optional(),
  listen: z.boolean().optional(),
  kill: z.boolean().optional(),
  reserve: z.boolean().optional(),
  isRetry: z.boolean().optional(),
  credentialInjections: z.array(z.unknown()).optional(),
  migrations: z.array(z.unknown()).optional(),
  permissions: z.array(z.unknown()).optional(),
  syncPolicy: z.object({}).passthrough().optional(),
  capsule: z.object({}).passthrough().optional(),
  viewports: z.array(z.object({}).passthrough()).optional(),
  domainInvariants: z.array(z.string()).optional(),
  allowedEgressDomains: z.array(z.string()).optional(),
})
export async function dispatchDomainTool(
  s: Services,
  toolDef: DomainTool,
  raw: unknown,
  caller: Caller,
) {
  const { run, deviceId } = caller
  const wrapperInput = decode(wrapper, raw)
  if (run && wrapperInput.details)
    throw new HttpError(403, 'Only paired clients can submit supplemental data')
  const human = () => {
    if (!deviceId) throw new HttpError(403, 'Paired human approval required')
    return deviceId
  }
  const passThroughDetailsTools = new Set<DomainTool['tool']>([
    'frontier_ops',
    'tactic_commons',
    'counterfactual_sovereignty',
    'protocol_compiler',
    'meshware',
  ])
  const parsed = extras.safeParse(
    passThroughDetailsTools.has(toolDef.tool) ? {} : (wrapperInput.details ?? {}),
  )
  if (!parsed.success) throw new HttpError(400, 'Invalid device details')
  const details = parsed.data
  const input = wrapperInput.command
  const command = decode(toolDef.schema, input)
  const taskId =
    run?.taskId ?? wrapperInput.taskId ?? ('taskId' in command ? command.taskId : undefined)
  const task = taskId ? s.store.taskSummary(taskId) : undefined
  const repositoryId =
    task?.repositoryId ??
    wrapperInput.repositoryId ??
    ('repositoryId' in command ? command.repositoryId : undefined)
  if (
    ('taskId' in command && command.taskId && command.taskId !== taskId) ||
    ('repositoryId' in command && command.repositoryId && command.repositoryId !== repositoryId)
  )
    throw new HttpError(403, 'Outside the current task or repository')
  const checkout = () => resolveToolCheckoutDir(s, required(taskId, 'taskId'))
  switch (toolDef.tool) {
    case 'knowledge_brain': {
      const cmd = decode(toolDef.schema, input)
      const repoId = required(repositoryId, 'repositoryId')
      const scope = s.clientVaults.scope(repoId, cmd.vaultId)
      const brain = s.knowledgeBrain
      const repoRecord = s.store.get().repositories.find((r) => r.id === repoId)
      const root = taskId ? await checkout() : (repoRecord?.path ?? process.cwd())
      const memoryEnabled =
        !run ||
        (!!run.memoryScopes?.includes('project') &&
          s.memory.availableScopes(run.taskId).includes('project') &&
          s.memory.agentScope(run.taskId, 'project').repositoryId === repoId)
      switch (cmd.action) {
        case 'index': {
          const docs = []
          if (cmd.resolution)
            docs.push(
              await brain.indexAsync(scope, {
                kind: 'document',
                title: required(cmd.title, 'title'),
                content: cmd.resolution,
              }),
            )
          const indexedNotes =
            memoryEnabled &&
            s.store.get().repositories.some((r) => r.id === repoId && r.kind !== 'scratch')
              ? brain.indexMemories(scope, s.memory)
              : 0
          for (const t of s.store.get().tasks) {
            if (
              t.repositoryId !== repoId ||
              !t.statusCheckpoint?.summary ||
              t.status === 'running' ||
              t.replica ||
              t.example
            )
              continue
            docs.push(
              await brain.indexAsync(scope, {
                id: 'task:' + t.id,
                kind: 'thread_summary',
                title: t.title.slice(0, 400) || t.id,
                content: t.statusCheckpoint.summary.slice(0, 32000),
                sourceRef: t.id,
              }),
            )
          }
          return {
            indexed: docs.length + indexedNotes,
            embedding: brain.embeddingStatus(),
          }
        }
        case 'search':
        case 'recall_fix':
          return {
            hits: await brain.searchAsync(
              scope,
              required(cmd.query ?? cmd.errorSignature, 'query'),
              root,
              cmd.limit,
              cmd.action === 'recall_fix',
              memoryEnabled,
            ),
            embedding: brain.embeddingStatus(),
          }
        case 'distill_lesson': {
          const paths =
            details.citedPaths ??
            s.store
              .task(required(taskId, 'taskId'))
              .files.map((f) => f.path)
              .slice(0, 16)
          return {
            lesson: brain.propose(
              scope,
              root,
              {
                title: required(cmd.title ?? cmd.errorSignature, 'title'),
                errorSignature: required(cmd.errorSignature, 'errorSignature'),
                resolution: required(cmd.resolution, 'resolution'),
                sourceTaskId: taskId,
              },
              paths,
            ),
          }
        }
        case 'list_lessons':
          return {
            lessons: brain.lessons
              .list()
              .filter((l) => l.repositoryId === repositoryId && l.vaultId === scope.vaultId)
              .slice(0, cmd.limit ?? 50)
              .map((l) => brain.refresh(scope, l.id, root)),
          }
        case 'set_lesson_status':
          human()
          return {
            lesson: brain.refresh(
              scope,
              required(cmd.lessonId, 'lessonId'),
              root,
              required(cmd.status, 'status'),
            ),
          }
        case 'sync_status': {
          const remote = await localGit(root, 'remote', 'get-url', 'origin').catch(() => '')
          return {
            policy: brain.sync(
              scope,
              remote,
              details.syncPolicy
                ? decode(federatedMemorySyncPolicySchema, details.syncPolicy)
                : undefined,
            ),
          }
        }
      }
      break
    }
    case 'capability_lease': {
      const cmd = decode(toolDef.schema, input),
        leases = s.capabilityLeases
      if (cmd.action === 'list') return { leases: leases.list(taskId, repositoryId) }
      if (cmd.action === 'revoke') {
        human()
        return { lease: leases.revoke(required(cmd.leaseId, 'leaseId')) }
      }
      if (cmd.action === 'propose') {
        const proposal = { ...cmd, taskId, repositoryId }
        return run
          ? { requiresHumanApproval: true, proposal }
          : { lease: leases.grant(proposal, human(), details.toolNames) }
      }
      const target = cmd.checkTarget
      return leases.evaluate({
        kind: required(cmd.checkKind, 'checkKind'),
        taskId,
        repositoryId,
        path: target,
        command: target,
        domain: target,
        toolName: target,
      })
    }
    case 'egress_proxy': {
      const cmd = decode(toolDef.schema, input),
        proxy = s.egressProxy
      const scope = {
        scopeKind: cmd.scopeKind ?? ('repository' as const),
        scopeId: required(cmd.scopeId ?? repositoryId, 'scopeId'),
      }
      if (run && (scope.scopeId !== repositoryId || scope.scopeKind !== 'repository'))
        throw new HttpError(403, 'Policy outside this repository')
      if (cmd.action === 'set_policy') {
        human()
        if ((details.credentialInjections || details.listen) && !caller.owner)
          throw new HttpError(403, 'Host approval required for a socket or credential')
        const policy = proxy.set(
          scope,
          cmd,
          details.credentialInjections
            ? decode(egressPolicySchema.fields.credentialInjections, details.credentialInjections)
            : undefined,
        )
        return { policy, socketPath: details.listen ? await proxy.listen(scope) : undefined }
      }
      if (cmd.action === 'audit_log') return { entries: proxy.audit(scope, cmd.limit) }
      if (cmd.action === 'get_policy') {
        const policy = proxy.get(scope)
        return { policy: run ? { ...policy, credentialInjections: [] } : policy }
      }
      const { injectedCredential, ...result } = proxy.evaluate(
        scope,
        required(cmd.host, 'host'),
        cmd.protocol ?? 'http',
      )
      return { ...result, injectedCredentialId: injectedCredential?.id }
    }
    case 'decision_deck': {
      const cmd = decode(toolDef.schema, input),
        deck = s.decisionDeck
      if (
        (cmd.action === 'list' && details.fleet) ||
        (cmd.action === 'resolve' && details.runtimeId && details.runtimeId !== s.runtimeId)
      ) {
        human()
        return deck.fleet(s, cmd, details.runtimeId)
      }
      if (cmd.action === 'list') return { items: deck.list(s, run?.taskId) }
      if (cmd.action === 'morning_brief')
        return { brief: deck.brief(s, cmd.periodHours, run?.taskId) }
      if (cmd.action === 'budget_status')
        return { budget: deck.budget(), paused: taskId ? deck.paused(taskId) : undefined }
      if (cmd.action === 'resolve') return { resolution: await deck.resolve(s, cmd, human()) }
      human()
      return { budget: deck.setBudget(cmd, details.active) }
    }
    case 'bug_capsule': {
      const cmd = decode(toolDef.schema, input),
        capsules = s.bugCapsules
      if (cmd.action === 'list') return { capsules: capsules.list(taskId) }
      if (cmd.action === 'read')
        return { capsule: capsules.read(required(cmd.capsuleId, 'capsuleId'), taskId) }
      if (cmd.action === 'meta_studio_report')
        return { report: capsules.report(required(cmd.capsuleId, 'capsuleId'), taskId) }
      if (cmd.action === 'capture' && details.capsule) {
        const capture = decode(bugCapsuleSchema, {
          ...details.capsule,
          url: cmd.url ?? details.capsule.url,
          taskId,
          createdAt: now(),
          id: 'capture',
          redactedFieldCount: 0,
        })
        return { capsule: capsules.capture(capture) }
      }
      if (cmd.action === 'layout_audit' && details.viewports) {
        const viewports = decode(
          visualLayoutAuditReportSchema.fields.viewports,
          details.viewports.map((v) => ({ ...v, passed: false, findings: [] })),
        )
        return { report: auditLayout(required(cmd.url, 'url'), viewports) }
      }
      return inspectPreview(
        s,
        required(taskId, 'taskId'),
        required(cmd.url, 'url'),
        cmd.action === 'layout_audit',
        cmd.includeDevServerLogs ? details.terminalId : undefined,
      )
    }
    case 'proof_ledger': {
      const cmd = decode(toolDef.schema, input),
        cwd = await checkout()
      if (cmd.action === 'list') return { commits: await listProofs(cwd) }
      const sha = required(cmd.commitSha, 'commitSha')
      if (cmd.action === 'verify') return verifyProof(cwd, sha)
      if (cmd.action === 'inspect') return readProof(cwd, sha)
      if (cmd.includeDeviceSignature)
        throw new HttpError(409, 'A separate device signature is unavailable')
      const identity = await commitIdentity(cwd, sha)
      const checks = s.revisionChecks.proofDigests(required(taskId, 'taskId'), identity.treeOid)
      if (!checks.length) throw new HttpError(409, 'Run verify_run on this tree before signing')
      return {
        entry: await writeProof(
          cwd,
          {
            ...identity,
            version: 1,
            runtimeId: s.runtimeId,
            checks,
            sandboxMode: 'host',
            formalModelsPassed: 0,
            redTeamFindingsCount: 0,
            visualCaptureDigests: [],
            issuedAt: now(),
          },
          s.proofSigner,
        ),
      }
    }
    case 'sovereign_app': {
      const cmd = decode(toolDef.schema, input)
      if (cmd.action === 'delete' || cmd.action === 'rollback' || cmd.action === 'upgrade') human()
      if (!run && cmd.action === 'list' && !repositoryId) {
        return { apps: s.sovereignApps.list() }
      }
      const resolvedRepo =
        repositoryId ?? (!run && cmd.appId ? s.sovereignApps.repositoryFor(cmd.appId) : undefined)
      return s.sovereignApps.run(
        required(resolvedRepo, 'repositoryId'),
        cmd,
        decode(sovereignAppSchema.fields.migrations, details.migrations ?? []),
        details.permissions
          ? decode(sovereignAppSchema.fields.permissions, details.permissions)
          : undefined,
      )
    }
    case 'mission_program': {
      const cmd = decode(toolDef.schema, input)
      if (cmd.action === 'create') {
        const signer = human()
        const overrides = decode(
          Schema.Struct({
            domainInvariants: missionCharterSchema.fields.domainInvariants,
            allowedEgressDomains: missionCharterSchema.fields.allowedEgressDomains,
          }),
          {
            domainInvariants: details.domainInvariants ?? [],
            allowedEgressDomains: details.allowedEgressDomains ?? [],
          },
        )
        return s.missions.create(cmd, signer, overrides)
      }
      if (cmd.action === 'resume' || cmd.action === 'pause') human()
      return s.missions.run(
        s,
        cmd,
        run ? required(repositoryId, 'repositoryId') : undefined,
        details,
      )
    }
    case 'client_vault': {
      const cmd = decode(toolDef.schema, input)
      if (cmd.action === 'create') human()
      return s.clientVaults.run(s, cmd, run ? required(repositoryId, 'repositoryId') : undefined)
    }
    case 'frontier_ops':
      return s.frontierWorkflows.run(
        s,
        decode(toolDef.schema, input),
        { taskId, repositoryId, deviceId, owner: caller.owner },
        wrapperInput.details,
      )
    case 'tactic_commons':
      return s.tacticCommons.run(decode(toolDef.schema, input), wrapperInput.details, human)
    case 'counterfactual_sovereignty': {
      const state = s.store.get()
      return s.counterfactualSovereignty.run(
        decode(toolDef.schema, input),
        {
          taskId,
          repositoryId,
          workspace: {
            agents: state.agents,
            repositories: state.repositories,
            tasks: state.tasks.map((t) => s.store.taskSummary(t.id)),
          },
          flows: state.automations,
        },
        wrapperInput.details,
        human,
      )
    }
    case 'protocol_compiler': {
      const cmd = decode(toolDef.schema, input)
      const rawDetails = wrapperInput.details
      switch (cmd.action) {
        case 'list_servers':
          return {
            servers: s.protocolCompiler.listServers(),
            leases: s.protocolCompiler.listLeases(cmd.host),
            traces: s.protocolCompiler.listTraces(cmd.host).slice(0, 100),
          }
        case 'issue_probe_lease': {
          const signerId = human()
          const methods = Array.isArray(rawDetails?.allowedMethods)
            ? (rawDetails.allowedMethods as Array<'GET' | 'HEAD' | 'OPTIONS'>)
            : undefined
          return {
            lease: s.protocolCompiler.issueProbeLease({
              host: required(cmd.host, 'host'),
              allowedMethods: methods,
              maxRequests: cmd.maxRequests,
              durationMinutes: cmd.durationMinutes,
              deviceId: signerId,
            }),
          }
        }
        case 'revoke_probe_lease':
          human()
          return { lease: s.protocolCompiler.revokeProbeLease(required(cmd.leaseId, 'leaseId')) }
        case 'capture_trace':
          return {
            trace: s.protocolCompiler.captureTrace(
              {
                host: required(cmd.host, 'host'),
                method: required(cmd.method, 'method'),
                pathTemplate: required(cmd.pathTemplate, 'pathTemplate'),
                fromState: required(cmd.fromState, 'fromState'),
                toState: required(cmd.toState, 'toState'),
                statusCode: cmd.statusCode ?? 200,
                requestFields: Array.isArray(rawDetails?.requestFields)
                  ? (rawDetails.requestFields as string[])
                  : [],
                responseFields: Array.isArray(rawDetails?.responseFields)
                  ? (rawDetails.responseFields as string[])
                  : [],
              },
              { leaseId: cmd.leaseId },
            ),
          }
        case 'capture_from_browser': {
          const host = required(cmd.host, 'host')
          const rawEntries = Array.isArray(rawDetails?.entries)
            ? rawDetails.entries.map((entry) => decode(browserObservedRequestSchema, entry))
            : (await s.browsers.recordedNetworkForHost(host, taskId)).map((entry) => ({
                url: entry.url,
                method: entry.method,
                ...(entry.status !== undefined ? { status: entry.status } : {}),
                ...(entry.responseKeys?.length ? { responseKeys: [...entry.responseKeys] } : {}),
              }))
          const traces = s.protocolCompiler.captureFromBrowserObservations({
            host,
            entries: rawEntries,
            leaseId: cmd.leaseId,
          })
          const server =
            rawDetails?.autoCompile === true && traces.length > 0
              ? s.protocolCompiler.compileServer({ host, name: cmd.name })
              : undefined
          return {
            host: host.trim().toLowerCase(),
            capturedCount: traces.length,
            traces,
            ...(server ? { server } : {}),
          }
        }
        case 'active_probe': {
          human()
          const seedPaths = Array.isArray(rawDetails?.seedPaths)
            ? (rawDetails.seedPaths as string[])
            : undefined
          const maxDepth =
            typeof rawDetails?.maxDepth === 'number' ? rawDetails.maxDepth : undefined
          return s.protocolCompiler.runActiveProbe({
            leaseId: required(cmd.leaseId, 'leaseId'),
            baseUrl: required(cmd.baseUrl, 'baseUrl'),
            seedPaths,
            maxDepth,
            autoCompile: rawDetails?.autoCompile === true,
            name: cmd.name,
          })
        }
        case 'compile_server':
          return {
            server: s.protocolCompiler.compileServer({
              host: required(cmd.host, 'host'),
              name: cmd.name,
            }),
          }
        case 'lift_to_meshware': {
          human()
          const invariants = Array.isArray(rawDetails?.invariants)
            ? (rawDetails.invariants as Array<{ id: string; label: string; checkCode: string }>)
            : undefined
          const requireOracleGateFor = Array.isArray(rawDetails?.requireOracleGateFor)
            ? (rawDetails.requireOracleGateFor as string[])
            : undefined
          const lifted = s.protocolCompiler.compileToMeshwareKernelSource(
            required(cmd.serverId, 'serverId'),
            { invariants, requireOracleGateFor },
          )
          const kernel = s.meshwareFabric.registerKernel({
            name: cmd.name ?? lifted.name,
            sourceCode: lifted.sourceCode,
            allowedTransitions: lifted.allowedTransitions,
          })
          const actorIds =
            Array.isArray(rawDetails?.actorIds) && rawDetails.actorIds.length > 0
              ? (rawDetails.actorIds as string[])
              : ['owner', 'counterparty']
          const observedFields = [
            ...new Set([
              'state',
              'oraclePassed',
              ...lifted.server.transitions.flatMap((tr) => tr.outputFields),
            ]),
          ].slice(0, 60)
          const lattice: FieldCapabilityLattice = (rawDetails?.lattice as
            | FieldCapabilityLattice
            | undefined) ?? {
            channelId: 'pending',
            defaultDeny: true,
            rules: observedFields.map((fieldPath) => ({
              fieldPath,
              scopeKeyId: 'protocol-shared',
              readerActorIds: actorIds,
              writerActorIds: actorIds,
            })),
          }
          const lenses: SchemaLens[] = Array.isArray(rawDetails?.lenses)
            ? (rawDetails.lenses as SchemaLens[])
            : [
                {
                  id: 'protocol-lens',
                  appName: `${lifted.server.host} Lens`,
                  version: 1,
                  mappings: observedFields.map((field) => ({
                    externalField: field,
                    canonicalField: field,
                  })),
                },
              ]
          const channel = s.meshwareFabric.createChannel({
            name: cmd.name ?? `${lifted.server.name} Channel`,
            kernelId: kernel.id,
            actorIds,
            lattice,
            lenses,
          })
          const escrowAccount =
            typeof cmd.totalQuota === 'number' && cmd.totalQuota > 0
              ? s.conservedEscrow.initAccount({
                  id: cmd.accountId ?? `escrow-${channel.id}`,
                  resourceName: `${lifted.server.name} Escrow`,
                  totalQuota: cmd.totalQuota,
                  localQuota: cmd.localQuota ?? cmd.totalQuota,
                })
              : undefined
          return {
            server: lifted.server,
            kernel,
            channel,
            ...(escrowAccount ? { escrowAccount } : {}),
          }
        }
        case 'export_sqlite_schema':
          return s.protocolCompiler.exportSqliteSchema(required(cmd.serverId, 'serverId'))
        case 'escrow_status':
          return {
            accounts: s.conservedEscrow.listAccounts(),
            allocations: s.conservedEscrow.listAllocations(cmd.accountId),
            pools: s.conservedEscrow.listPools(),
            settlements: s.conservedEscrow.listSettlements(cmd.channelId),
          }
        case 'escrow_init':
          human()
          return {
            account: s.conservedEscrow.initAccount({
              id: cmd.accountId,
              resourceName: required(cmd.name, 'name'),
              totalQuota: required(cmd.totalQuota, 'totalQuota'),
              localQuota: cmd.localQuota ?? required(cmd.totalQuota, 'totalQuota'),
            }),
          }
        case 'escrow_allocate':
          return s.conservedEscrow.allocate({
            accountId: required(cmd.accountId, 'accountId'),
            amount: required(cmd.amount, 'amount'),
            purpose: required(cmd.purpose, 'purpose'),
            offlinePartition: rawDetails?.offlinePartition === true,
          })
        case 'escrow_reconcile':
          human()
          return s.conservedEscrow.reconcile(
            required(cmd.accountId, 'accountId'),
            typeof rawDetails?.peerAllocated === 'number' ? rawDetails.peerAllocated : 0,
          )
        case 'prepare_settlement': {
          human()
          const channelId = required(cmd.channelId, 'channelId')
          const channel = s.meshwareFabric.listChannels().find((c) => c.id === channelId)
          if (!channel) throw new HttpError(404, `Unknown Meshware channel ${channelId}.`)
          const milestoneKey =
            typeof rawDetails?.milestoneKey === 'string' && rawDetails.milestoneKey.trim()
              ? rawDetails.milestoneKey.trim()
              : 'milestone-1'
          const actorId =
            typeof rawDetails?.actorId === 'string' && rawDetails.actorId.trim()
              ? rawDetails.actorId.trim()
              : (channel.actorIds[0] ?? 'contractor')
          const record = await s.meshwareFabric.readCanonicalForActor(
            channelId,
            actorId,
            milestoneKey,
          )
          const milestoneApproved =
            typeof record.status === 'string'
              ? record.status === 'approved' || record.status === 'released'
              : rawDetails?.milestoneApproved === true
          const channelGates = s.meshwareFabric
            .listOracleGates()
            .filter((gate) => gate.channelId === channelId)
          const matchedGate = cmd.oracleGateId
            ? channelGates.find((gate) => gate.id === cmd.oracleGateId)
            : channelGates.find((gate) => gate.passed)
          const oraclePassed = Boolean(matchedGate?.passed || record.oraclePassed === true)
          return s.conservedEscrow.prepareSettlement({
            requestId: cmd.requestId,
            accountId: cmd.accountId ?? `escrow-${channelId}`,
            channelId,
            milestoneKey,
            amountCents: required(cmd.amount, 'amount'),
            currency: cmd.currency,
            rail: cmd.rail,
            invoiceRef: cmd.invoiceRef ?? `INV-${milestoneKey}`,
            milestoneApproved,
            oraclePassed,
            oracleGateId: matchedGate?.id ?? cmd.oracleGateId,
            witnessId: cmd.witnessId,
          })
        }
        case 'execute_settlement':
          human()
          return s.conservedEscrow.executeSettlement(required(cmd.receiptId, 'receiptId'), {
            stripeApiBaseUrl:
              typeof rawDetails?.stripeApiBaseUrl === 'string'
                ? rawDetails.stripeApiBaseUrl
                : undefined,
            lndRestUrl:
              typeof rawDetails?.lndRestUrl === 'string' ? rawDetails.lndRestUrl : undefined,
            paymentRequest:
              typeof rawDetails?.paymentRequest === 'string'
                ? rawDetails.paymentRequest
                : undefined,
            debtorName:
              typeof rawDetails?.debtorName === 'string' ? rawDetails.debtorName : undefined,
            debtorIban:
              typeof rawDetails?.debtorIban === 'string' ? rawDetails.debtorIban : undefined,
            creditorName:
              typeof rawDetails?.creditorName === 'string' ? rawDetails.creditorName : undefined,
            creditorIban:
              typeof rawDetails?.creditorIban === 'string' ? rawDetails.creditorIban : undefined,
          })
        case 'confirm_settlement':
          human()
          return {
            receipt: s.conservedEscrow.confirmSettlement(
              required(cmd.receiptId, 'receiptId'),
              typeof rawDetails?.externalReference === 'string'
                ? rawDetails.externalReference
                : undefined,
            ),
          }
        case 'refund_settlement':
          human()
          return s.conservedEscrow.refundSettlement(
            required(cmd.receiptId, 'receiptId'),
            cmd.purpose,
          )
        case 'list_settlements':
          return { settlements: s.conservedEscrow.listSettlements(cmd.channelId) }
        case 'commons_pledge':
          human()
          return {
            pool: s.conservedEscrow.pledgeCommons({
              poolId: cmd.poolId,
              title: cmd.name,
              upstreamTarget: cmd.purpose,
              targetCents: cmd.targetCents,
              sponsorId: required(cmd.sponsorId, 'sponsorId'),
              sponsorName: required(cmd.sponsorName, 'sponsorName'),
              maxCapCents: required(cmd.maxCapCents, 'maxCapCents'),
            }),
          }
        case 'commons_settle':
          human()
          return s.conservedEscrow.settleCommons(required(cmd.poolId, 'poolId'))
      }
      break
    }
    case 'meshware':
      return s.meshwareFabric.run(
        decode(toolDef.schema, input),
        wrapperInput.details,
        human,
        s.conservedEscrow,
      )
  }
  throw new HttpError(400, 'Unknown operation')
}
