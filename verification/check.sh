#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

for model in *.lean; do
  printf 'Checking %s\n' "$model"
  lean -DwarningAsError=true "$model"
done

generated=$(mktemp)
trap 'rm -f "$generated"' EXIT
check_cases() {
  local model=$1 fixture=$2
  lean -DwarningAsError=true --run "$model" > "$generated"
  if ! diff -u "$fixture" "$generated"; then
    printf 'Regenerate %s with lean --run %s from verification/.\n' "$fixture" "$model" >&2
    exit 1
  fi
}

check_cases ProviderRecovery.lean provider-recovery-cases.jsonl
check_cases ThreadHandoff.lean thread-handoff-cases.jsonl
check_cases ChatThreads.lean chat-thread-queue-cases.jsonl
check_cases RuntimeRegistry.lean runtime-registry-cases.jsonl
check_cases SendReceipts.lean send-receipt-cases.jsonl
check_cases RemoteMcp.lean remote-mcp-cases.jsonl
check_cases BotInvocation.lean bot-invocation-cases.jsonl
check_cases BotWorkflows.lean bot-workflows-cases.jsonl
check_cases DraftModelSelection.lean draft-model-selection-cases.jsonl
check_cases Pairing.lean pairing-cases.jsonl
check_cases SecureInput.lean secure-input-cases.jsonl
check_cases SharedThreads.lean shared-threads-cases.jsonl
check_cases SourceReadings.lean source-readings-cases.jsonl
check_cases McpEvents.lean mcp-events-cases.jsonl
check_cases StudioUiSession.lean studio-ui-session-cases.jsonl
check_cases McpOAuthFlow.lean mcp-oauth-flow-cases.jsonl
check_cases SharedResourceOpen.lean shared-resource-open-cases.jsonl
check_cases ScheduledDelivery.lean scheduled-delivery-cases.jsonl
check_cases BotResources.lean bot-resources-cases.jsonl
check_cases BotWakeups.lean bot-wakeups-cases.jsonl
check_cases MoonshotInvariants.lean moonshot-invariants-cases.jsonl
check_cases AttentionInbox.lean attention-inbox-cases.jsonl
check_cases BotItems.lean bot-items-cases.jsonl
check_cases BotImport.lean bot-import-cases.jsonl
check_cases BotLookAround.lean bot-look-around-cases.jsonl
check_cases BotRooms.lean bot-rooms-cases.jsonl
check_cases ExternalTrustGate.lean external-trust-gate-cases.jsonl
check_cases RepoTrustAndWorkspaces.lean repo-trust-cases.jsonl
check_cases SessionHibernation.lean session-hibernation-cases.jsonl
check_cases ChatTerminalHandoff.lean chat-terminal-handoff-cases.jsonl
check_cases LiveSyncDecode.lean live-sync-decode-cases.jsonl
check_cases TaskLauncher.lean task-launcher-cases.jsonl
check_cases MobileThread.lean mobile-thread-cases.jsonl
check_cases ThreadStart.lean thread-start-cases.jsonl
check_cases BackgroundCompaction.lean background-compaction-cases.jsonl
check_cases McpOAuthRefresh.lean mcp-oauth-refresh-cases.jsonl
check_cases MobilePushFilter.lean mobile-push-filter-cases.jsonl
check_cases TerminalBrowserOpen.lean terminal-browser-open-cases.jsonl
check_cases AgentWidgetsAndStacks.lean agent-widgets-and-stacks-cases.jsonl
check_cases LongTurnAndGroups.lean long-turn-and-groups-cases.jsonl
check_cases SubthreadPromotion.lean subthread-promotion-cases.jsonl
check_cases SettingsWindowAndShortcuts.lean settings-window-and-shortcuts-cases.jsonl
check_cases LauncherSafetyAndNavigation.lean launcher-safety-and-navigation-cases.jsonl
check_cases ThreadActions.lean thread-action-cases.jsonl
check_cases BotDesktopTakeover.lean bot-desktop-takeover-cases.jsonl
check_cases BotOrchestrator.lean bot-orchestrator-cases.jsonl
check_cases ModelMentionReasoning.lean model-mention-reasoning-cases.jsonl
check_cases CapabilityLeases.lean capability-leases-cases.jsonl
check_cases EgressProxy.lean egress-proxy-cases.jsonl
check_cases ProofLedger.lean proof-ledger-cases.jsonl
check_cases SovereignAppRollback.lean sovereign-app-rollback-cases.jsonl
check_cases MissionProgramBudget.lean mission-program-budget-cases.jsonl
check_cases TacticCommons.lean tactic-commons-cases.jsonl
check_cases CounterfactualSovereignty.lean counterfactual-sovereignty-cases.jsonl
check_cases ConservedEscrow.lean conserved-escrow-cases.jsonl
check_cases MeshwareLenses.lean meshware-lenses-cases.jsonl
check_cases ProofCarryingProtocols.lean proof-carrying-protocols-cases.jsonl
