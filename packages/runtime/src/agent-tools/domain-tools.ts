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
  tacticCommonsToolInputSchema,
  counterfactualSovereigntyToolInputSchema,
  protocolCompilerToolInputSchema,
  meshwareToolInputSchema,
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
      'Manage local versioned SQLite apps, upgrade bundles, roll back, launch live views, query read-only and pin to Desktop or Mobile.',
    endpoint: '/api/agent/sovereign-app',
    devicePath: '/api/sovereign-app',
    readOnlyActions: ['list', 'read', 'launch', 'query'],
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
      'Check client isolation, inspect repository membership, isolation roots and generate a weekly billing report.',
    endpoint: '/api/agent/client-vault',
    devicePath: '/api/client-vault',
    readOnlyActions: ['list', 'read', 'check_boundary', 'billing_report', 'isolation_status'],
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
  {
    tool: 'tactic_commons',
    schema: tacticCommonsToolInputSchema,
    description:
      'Distill and verify zero-IP structural tactic capsules locally, manage behavioral forks and record blind prover verdicts.',
    endpoint: '/api/agent/tactic-commons',
    devicePath: '/api/tactic-commons',
    readOnlyActions: [
      'list',
      'verify',
      'export_capsule',
      'export_bundle',
      'list_trusted_peers',
      'list_forks',
      'check_fork',
    ],
    capabilityFlag: 'tacticCommonsSupported',
  },
  {
    tool: 'counterfactual_sovereignty',
    schema: counterfactualSovereigntyToolInputSchema,
    description:
      'Run variational automation dry runs, find distinguishing race witnesses, evaluate deny/ask beliefs and inspect dark code.',
    endpoint: '/api/agent/counterfactual-sovereignty',
    devicePath: '/api/counterfactual-sovereignty',
    readOnlyActions: [
      'variational_dry_run',
      'distinguish_race',
      'list_beliefs',
      'evaluate_beliefs',
      'dark_code_report',
    ],
    capabilityFlag: 'counterfactualSovereigntySupported',
  },
  {
    tool: 'protocol_compiler',
    schema: protocolCompilerToolInputSchema,
    description:
      'Compile closed-box wire traces into local MCP tools and SQLite DDL, check probe leases, escrow quotas and commons pools.',
    endpoint: '/api/agent/protocol-compiler',
    devicePath: '/api/protocol-compiler',
    readOnlyActions: ['list_servers', 'export_sqlite_schema', 'escrow_status', 'list_settlements'],
    capabilityFlag: 'protocolCompilerSupported',
  },
  {
    tool: 'meshware',
    schema: meshwareToolInputSchema,
    description:
      'Manage signed QuickJS protocol kernels, per-field encrypted channels, bidirectional schema lenses and blinded oracle gates.',
    endpoint: '/api/agent/meshware',
    devicePath: '/api/meshware',
    readOnlyActions: [
      'list_channels',
      'list_peer_grants',
      'check_field_access',
      'apply_lens',
      'verify_oracle_gate',
    ],
    capabilityFlag: 'meshwareProtocolSupported',
  },
] as const

export type DomainTool = (typeof domainTools)[number]
