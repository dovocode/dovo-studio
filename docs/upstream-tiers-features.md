# Upstream Tiers 1–3 Features

These features adapt high-value capabilities reviewed across T3 Code (`pingdotgg/t3code`), Orca
(`stablyai/orca`), OpenBot (`nightly-labs/openbot`), and OpenBot by CopilotKit
(`CopilotKit/OpenBot`). Every runtime feature is gated behind a snapshot capability flag in
`packages/protocol/src/runtime/connection/runtime.ts`, preserves HTTP LAN/VPN connections and
pairing tokens without mandatory accounts, and keeps toggles reversible.

## Tier 1

### Remote loopback preview tunnels & localhost port forwarding (`previewTunnelSupported`)

- Runtime exposes `POST /api/preview-tunnel/ticket` (paired human devices only) and
  `GET /ws/preview-tunnel?ticket=...`, bridging raw TCP bytes to `127.0.0.1:<port>` or
  `[::1]:<port>`. With `previewTunnelLocalhostSupported`, `localhost` uses only those two addresses.
  See
  [Forward a remote port to your desktop](browser-workspace.md#forward-a-remote-port-to-your-desktop).
- Desktop Electron main process (`apps/desktop/electron/port-forwards.ts`) runs
  `LoopbackPortForwarder` on `127.0.0.1` so remote dev servers can be accessed from local browsers,
  `curl`, or database tools without rebinding `0.0.0.0` or requiring HTTPS.

### Credential-isolating MCP gateway & agent MCP importer (`mcpGatewaySupported`)

- Opt-in via `enableMcpGateway` in runtime preferences.
- `POST /api/mcp-gateway/{list,upsert,remove,import/discover,import/apply}` manages upstream HTTP
  MCP servers without storing literal secrets in snapshots or agent configs.
- Harnesses connect to `http://127.0.0.1:<port>/api/mcp/up/<serverId>` with a scoped session bearer
  token; the runtime injects OAuth, env, or vault credentials outbound.
- `discoverExternalMcpConfigs` scans Claude (`~/.claude.json`, `.mcp.json`) and Codex
  (`~/.codex/config.toml`) configs and returns env var key names only.

### Warm-cache compaction for continuing scheduled threads (`warmCacheCompactionSupported`)

- Controlled by `enableWarmCacheCompaction` (default `true`, reversible).
- `shouldCompactWhileCacheWarm` identifies continuing Claude scheduled threads whose next run
  exceeds Anthropic's prompt cache TTL so a quiet `/compact` runs immediately while the cache is
  still warm.

### Proactive Bot digest, suggestion feedback & condition dry-runs (`botDigestSupported`)

- `POST /api/bots/suggestions/feedback` records `useful` or `not_useful` feedback, appends learned
  plain-language rules to `proactiveRules` (injected into Look Around prompts), and auto-pauses Look
  Around after five consecutive `not_useful` ratings (reversible).
- `POST /api/bots/proactive-rules/set` lets owners edit or remove learned rules directly.
- `POST /api/bots/digest/preview` aggregates open suggestions and waiting Bot work items into a
  Chief-of-Staff briefing.
- `POST /api/jobs/test-condition` evaluates natural-language trigger conditions read-only against
  real sample items at zero token cost.

### Integration-aware Bot auto-wake & Look Around (`botIntegrationWakeupsSupported`)

- Both Bot Look Around passes and scheduled/manual Bot wake-ups now inspect all connected
  integrations rather than defaulting only to pull requests:
  - Connected MCP servers (inherited, Bot-owned, and enabled MCP gateway servers) — e.g.,
    Gmail/mail, Calendar, Slack/messaging, Linear/Jira, SSH/server/Docker, and any custom MCP
    server.
  - Enabled local connectors (`google-direct`, `slack-socket`, `github-poll`, `linear-poll`,
    `whatsapp-local`, `signal-local`, webhooks).
  - Enabled Bot skills, role, responsibilities, harness instructions, and live host resource
    pressure.
- `evaluateLookAroundCommand` adds strictly read-only server update and health checks
  (`apt list --upgradable`, `apt-get -s upgrade`, `brew outdated`, `dnf check-update`, `pacman -Qu`,
  `apk list -u`, `zypper list-updates`, `npm`/`pnpm outdated`,
  `systemctl status/is-active/is-failed/list-units`, `docker ps/images/info/stats`,
  `kubectl get/describe/top`, `uptime`, `df`, `free`, `journalctl`) while continuing to block all
  mutating commands and shell metacharacters.
- `POST /api/bots/wakeup/suggestions` exposes derived integration checks; Desktop/Web and Mobile
  Wake-ups offer one-click quick-check chips tailored to each Bot.

### Reply-to & inline citations (`messageCitationsSupported`)

- `taskMessageSchema` and `messageSchema` support structured `citations` (from assistant replies or
  proposed plans) and `replyTo` references, formatted deterministically for all providers and older
  runtimes via `formatCitedMessagePrompt`.

## Tier 2

- **Interactive PTY terminal account failover (`terminalAccountFailoverSupported`):**
  `TerminalAccountFailoverCoordinator` detects Claude/Codex/Antigravity usage-limit banners, defers
  switches while a turn is busy, and rotates accounts once idle.
- **Host resource pressure telemetry (`hostResourcesSupported`):** `HostResourceMonitor` samples
  CPU, RAM, and disk every 5 seconds, classifies `normal | elevated | critical`, and serves
  `POST /api/diagnostics/host-resources` + snapshot telemetry (`HostResourcesBadge`).
- **Inline workflow builder chat (`automationBuilderChatSupported`):**
  `POST /api/jobs/draft-from-prompt` + `AutomationBuilderChat` turns natural-language prompts into
  previewable trigger → task → optional review graphs.
- **Mid-chat provider/model switching on regular threads (`threadPendingHarnessSupported`):**
  `savePendingHarness` now works for both Bots and regular coding threads.
- **Cross-platform Keep Awake & wedged-stream detection:** `preventSleepWhileRunning` now supports
  macOS (`caffeinate`), Linux (`systemd-inhibit`), and Windows (`SetThreadExecutionState`);
  `startWedgedStreamProbe` in `@dovo/client-runtime` detects silent stuck run streams within seconds
  while leaving slow healthy runs untouched.
- **Browser takeover & history import (`browserTakeoverSupported`,
  `browserHistoryImportSupported`):** `POST /api/previews/browser/takeover/set` lets humans pause
  agent browser mutations while handling logins/2FA and hand control back;
  `POST /api/previews/browser/history-import` imports HTTP/HTTPS bookmarks and history into isolated
  profiles.

## Tier 3

- **Cross-project / cross-computer thread groups (`threadGroupsSupported`):**
  `POST /api/thread-groups/{list,create,update,remove}` with sibling-difference calculation
  (`computeThreadGroupDifferences`).
- **Read-aloud TTS & push-to-talk:** `ReadAloudController`, `markdownToSpeechText`, and
  `nextDictationState` in `@dovo/client-runtime`.
- **Output secret scrubbing (`secretScrubbingSupported`):** `OutputSecretScrubber` +
  `scrubSecretsFromText` scrubs raw, URL-encoded, and base64 secrets before persisting or displaying
  agent outputs.
- **Image editor Text (`T`) tool:** Added text label annotations to the offline sandboxed image
  editor (`image-editor.ts` / `image-editor-runtime.ts`).
- **Bot last-chat memory & side-chat folding:** `BotLastChatMemory` and `partitionBotSideChats` in
  `@dovo/client-runtime`.
- **Mobile bulk thread triage:** Multi-select state reducer
  (`apps/mobile/src/tasks/list/bulk-triage.ts`) for bulk settle, snooze, and archive.
- **Local WhatsApp / Signal connector trust gates (`localMessagingConnectorsSupported`):**
  `whatsapp-local` and `signal-local` connectors routed through Dovo's fail-closed
  `ExternalTrustAndConnectorStore` ("Who can ask") via
  `POST /api/connectors/messaging/local-ingest`.

## Round 2 (S / A / B / C Tiers)

### S-Tier

- **Semantic approval guardrails & session grants (`actionApprovalsSupported`):** Classifies
  tool/browser/HTTP actions (`payment`, `credentials`, `delete`, `external-send`, `ordinary`) from
  structured metadata only, prevents `ordinary` grants from covering high-risk actions, renders
  human-readable key/value rows (`ApprovalActionCard`), and supports reversible per-thread session
  grant banners (`POST /api/approvals/session-grants/{list,grant,revoke}`,
  `/api/approvals/describe`).
- **In-place `/clear` fresh session (`inPlaceSessionClearSupported`):**
  `POST /api/tasks/clear-session` and `parseClearSessionCommand` reset the provider session ID
  without leaving the thread, branch, or worktree, keeping full history. Scheduled tasks also
  support `freshSessionEachRun`.
- **MCP schema-loop sanitizer & WAF detection (`mcpSchemaGuardSupported`):** `sanitizeMcpToolSchema`
  breaks circular JSON Schema `$ref` loops before provider registration; `detectMcpBotProtection`
  detects Cloudflare, AWS WAF, and Akamai challenges
  (`POST /api/mcp/schema-guard/{sanitize,check-waf}`).
- **Long-paste auto-attachment:** `shouldConvertPasteToAttachment` converts pastes ≥ 4,000 chars or
  ≥ 90 lines into removable text attachment metadata.
- **Linux runtime OOM protection (`oomProtectSupported`):** Lowers `/proc/self/oom_score_adj` when
  permitted (`oomProtectRuntime`) and exposes a systemd `OOMScoreAdjust` snippet via
  `POST /api/runtime/oom-protect`.
- **Auto-stop dev servers on thread settle (`autoStopServersOnSettleSupported`):** Stops
  thread-owned servers and terminals when settling a thread (`autoStopServersOnSettle`,
  `POST /api/tasks/stop-servers`).

### A-Tier

- **Per-category context breakdown, model-fit pre-check & overflow recovery
  (`contextCategoriesSupported`):**
  `POST /api/tasks/{context-breakdown,check-model-fit,recover-overflow}` and `ContextBreakdownBar`.
- **Visual Git Graph, inline `git blame` & PR stack auto-merge (`gitGraphSupported`,
  `prStackAutoMergeSupported`):** `POST /api/scm/{git-graph,git-blame,pulls/auto-merge-stack}` and
  `GitGraphView` / `GitBlameView`.
- **Dictation vocabulary, filler cleanup & hold-vs-tap Auto mode (`dictationVocabularySupported`):**
  `applyDictationVocabularyAndCleanup` and `resolveAutoDictationRelease`.
- **Workflow question polish (`workflowQuestionPolishSupported`):** Question kinds (`approval`,
  `choice`, `review`), run tags, described choices, required reasons, `answeredBy`, and
  `POST /api/jobs/question/withdraw` without cancelling the run.
- **Scratch-to-project promotion (`scratchToProjectPromotionSupported`):**
  `POST /api/tasks/promote-project` promotes a scratch thread into a registered repository while
  keeping history and drafts.
- **Released-schema upgrade migration matrix:**
  `packages/runtime/src/storage/released-schema-migrations.test.ts` snapshots legacy SQLite schemas
  and verifies zero-loss forward migration.

### B-Tier

- **Telegram local long-polling connector (`telegramConnectorSupported`):** `telegram-local` via
  `getUpdates?offset=...` (zero public webhook) routed through the fail-closed External Trust Gate.
- **Direct API-key provider accounts (`apiKeyAccountsSupported`):**
  `POST /api/provider-accounts/{api-key/add,models}` referencing host secrets only (never storing
  raw keys in snapshots) with live `/v1/models` discovery.
- **Thread tags, Recording Mode & Clean chat (`threadTagsSupported`):**
  `POST /api/thread-tags/{set,list,recording-mode}` and `ThreadPrivacyBar`.
- **Move conversation to another Bot (`botMoveConversationSupported`):**
  `POST /api/bots/move-conversation`.
- **Live guest thread sharing (`guestShareSupported`):**
  `POST /api/guest-share/{create,list,revoke,propose,decide}` (24h TTL, max 3 pending guest
  proposals, owner approval required) and `GuestSharePanel`.
- **Shared local speech models & opt-in cloud dictation:** `POST /api/speech/models/discover`
  scanning `speechModelFolders`.
- **Wire ID-table compression (`wireIdTableSupported`):** `encodeWithIdTable` / `decodeWithIdTable`
  interning repeated IDs and paths.
- **Client & mobile UX polish:** Live retry countdowns (`RetryCountdownBanner`), distinct subtask
  end states, `aria-live` turn announcements, mobile scroll-freeze list ordering
  (`apps/mobile/src/tasks/list/scroll-freeze.ts`), and cross-client read notification auto-clear.

### C-Tier

- **Move routine target thread (`routineMoveTargetSupported`):** `POST /api/jobs/move-target`.
- **`ghq`-style clone layout (`ghqCloneLayoutSupported`):** `resolveGhqClonePath` and
  `POST /api/scm/ghq-clone-path`.
- **New device sign-in activity alert & user-hosted HTTP quota sources
  (`customHttpQuotaSupported`):** `POST /api/usage/custom-http-quota` (preserving HTTP LAN/VPN
  support).
- **Agent-initiated scrubbed feedback cards (`agentFeedbackSupported`):**
  `POST /api/agent-feedback/{preview,decide}` and `AgentFeedbackApprovalCard`.
- **PR references, `/side`, GitLab MR actions, JSM internal/public comment visibility
  (`prReferencesSupported`):** `matchComposerReferenceAtCursor`, `parsePrDeepLink`,
  `parseSideCommand`, `POST /api/scm/gitlab/mr-action`, `POST /api/issues/jira/comment-visibility`.
- **Inline `.diff`/`.patch` viewer, table text/image export, custom frontend override loader,
  Welcome CLI checklist & PDF password unlock:** `InlineDiffCard`, `TableExportButtons`,
  `CustomFrontendOverrideState`, `WelcomeCliSetupChecklist`, `PdfPasswordPrompt`.

## Verification

```sh
pnpm exec vp test packages/protocol/src/runtime/tier-features.test.ts packages/protocol/src/runtime/round2-tiers.test.ts packages/runtime/src/http/preview-tunnel.test.ts packages/runtime/src/http/tier-features.test.ts packages/runtime/src/http/round2-tiers.test.ts packages/runtime/src/storage/released-schema-migrations.test.ts packages/runtime/src/agents/tasks/pending-harness.test.ts apps/desktop/electron/port-forwards.test.ts packages/client-runtime/src/effects/tier-client.test.ts packages/client-runtime/src/effects/round2-client.test.ts apps/mobile/src/tasks/list/bulk-triage.test.ts apps/mobile/src/tasks/list/scroll-freeze.test.ts
pnpm changelog:check
```
