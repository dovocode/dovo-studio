import {
  knowledgeBrainToolInputSchema,
  capabilityLeaseToolInputSchema,
  egressProxyToolInputSchema,
  decisionDeckToolInputSchema,
  bugCapsuleToolInputSchema,
  proofLedgerToolInputSchema,
  sovereignAppToolInputSchema,
  missionProgramToolInputSchema,
  clientVaultToolInputSchema,
  frontierOpsToolInputSchema,
} from '@dovo/protocol/agent-tools'

export const domainTools = [
  {
    tool: 'knowledge_brain',
    schema: knowledgeBrainToolInputSchema,
    description:
      'Search local hybrid memory, index notes, distill a cited lesson, recall a stack trace fix or inspect sync policy.',
    endpoint: '/api/agent/knowledge-brain',
    devicePath: '/api/knowledge-brain',
    readOnlyActions: ['search', 'recall_fix', 'list_lessons', 'sync_status'],
    capabilityFlag: 'knowledgeBrainSupported',
  },
  {
    tool: 'capability_lease',
    schema: capabilityLeaseToolInputSchema,
    description:
      'Propose scoped temporary permissions, check risk, list or revoke leases. High risk always needs human approval.',
    endpoint: '/api/agent/capability-lease',
    devicePath: '/api/capability-lease',
    readOnlyActions: ['list', 'evaluate'],
    capabilityFlag: 'capabilityLeasesSupported',
  },
  {
    tool: 'egress_proxy',
    schema: egressProxyToolInputSchema,
    description:
      'Inspect outbound HTTP policy, evaluate a host or review the audit log. A paired human controls network rules.',
    endpoint: '/api/agent/egress-proxy',
    devicePath: '/api/egress-proxy',
    readOnlyActions: ['get_policy', 'evaluate', 'audit_log'],
    capabilityFlag: 'egressProxySupported',
  },
  {
    tool: 'decision_deck',
    schema: decisionDeckToolInputSchema,
    description:
      'List pending decisions, inspect loop breaker budgets and read the morning brief. A paired human resolves approvals.',
    endpoint: '/api/agent/decision-deck',
    devicePath: '/api/decision-deck',
    readOnlyActions: ['list', 'morning_brief', 'budget_status'],
    capabilityFlag: 'decisionDeckSupported',
  },
  {
    tool: 'bug_capsule',
    schema: bugCapsuleToolInputSchema,
    description:
      'Capture redacted browser diagnostics, audit viewport layout or package a sanitized Studio report.',
    endpoint: '/api/agent/bug-capsule',
    devicePath: '/api/bug-capsule',
    readOnlyActions: ['list', 'read', 'meta_studio_report'],
    capabilityFlag: 'bugCapsuleSupported',
  },
  {
    tool: 'proof_ledger',
    schema: proofLedgerToolInputSchema,
    description:
      'Inspect and verify signed Git notes offline or sign recorded revision checks for a commit.',
    endpoint: '/api/agent/proof-ledger',
    devicePath: '/api/proof-ledger',
    readOnlyActions: ['list', 'verify', 'inspect'],
    capabilityFlag: 'signedProofLedgerSupported',
  },
  {
    tool: 'sovereign_app',
    schema: sovereignAppToolInputSchema,
    description:
      'Manage local versioned SQLite apps, upgrade bundles, roll back and pin to Desktop or Mobile.',
    endpoint: '/api/agent/sovereign-app',
    devicePath: '/api/sovereign-app',
    readOnlyActions: ['list', 'read'],
    capabilityFlag: 'sovereignAppsSupported',
  },
  {
    tool: 'mission_program',
    schema: missionProgramToolInputSchema,
    description:
      'Track charter KPIs, check spending and human approval gates, pause work or read an executive brief.',
    endpoint: '/api/agent/mission-program',
    devicePath: '/api/mission-program',
    readOnlyActions: ['list', 'read', 'check_gate', 'brief'],
    capabilityFlag: 'missionProgramsSupported',
  },
  {
    tool: 'client_vault',
    schema: clientVaultToolInputSchema,
    description:
      'Check client isolation, inspect repository membership and generate a weekly billing report.',
    endpoint: '/api/agent/client-vault',
    devicePath: '/api/client-vault',
    readOnlyActions: ['list', 'read', 'check_boundary', 'billing_report'],
    capabilityFlag: 'clientVaultsSupported',
  },
  {
    tool: 'frontier_ops',
    schema: frontierOpsToolInputSchema,
    description:
      'Plan intent diffs, PR stacks, file locks, compute routing, architecture, migration waves, evals, bot replay and pair review.',
    endpoint: '/api/agent/frontier-ops',
    devicePath: '/api/frontier-ops',
    readOnlyActions: [
      'intent_diff',
      'stack_plan',
      'red_team_review',
      'file_locks',
      'mesh_route',
      'spec_proof',
      'fork_timeline',
      'arch_twin',
      'lockstep_drift',
      'migration_plan',
      'warm_pool',
    ],
    capabilityFlag: 'frontierWorkflowsSupported',
  },
] as const

export type DomainTool = (typeof domainTools)[number]
