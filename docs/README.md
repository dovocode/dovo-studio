# Documentation

Start with the [product guide](product-guide.md) for the full desktop, web, and mobile walkthrough,
provider setup, and feature manual. The guides below focus on particular workflows and limits.

## Setup and operating guides

- [Agent plugins](agent-plugins.md) for Claude Code and Codex plugin marketplaces and turning
  plugins on for organizations and projects.
- [Sign in to MCP servers with OAuth](mcp-oauth.md) for outbound MCP servers that need OAuth.
- [Studio extensions](studio-extensions.md) for the extension marketplace, authoring SDK, tools,
  settings, and dashboard tiles.
- [Dashboards](dashboards.md) for configurable tiles, data sources, terminal sessions, and the
  dashboard API.

- [Terminals and unified workspace](unified-workspace.md): paired terminal sessions, mixed tabs and
  experimental AI input routing on desktop/web.

- [Remote desktop](remote-desktop.md): experimental paired screen viewing and human mouse/keyboard
  control.

- [Run a server and pair devices](server-setup.md): source or release setup, workspace migration,
  lifecycle, LAN/VPN access, pairing, updates, and recovery.
- [Custom Connect and artifact store](self-hosting.md): self-hosted Docker services, shared Auth,
  desktop/mobile service URL settings, storage and account migration.
- [Releases and updates](releases-and-updates.md): desktop releases, local iPhone installs, and Live
  Activities.
- [Security and pairing](security-and-pairing.md): runtime trust boundaries, device credentials, and
  pairing behavior.
- [Source control](source-control.md): provider connections, pull-request workflows, and supported
  actions.
- [GitHub integration](github-integration.md): GitHub CLI and API behavior.
- [Forgejo and Gitea](forgejo-gitea.md): setup and provider-specific behavior.
- [Bitbucket and Azure DevOps](bitbucket-azure.md): provider setup and capabilities.
- [Issues, pipelines, and Jira](issues-pipelines-jira.md): connected issue and pipeline sources.
- [Agent workflows](workflows.md): phased plans, mixed-agent work, and native Claude workflows.
- [Automations](automations.md): triggers, execution, reviews, and recovery.
- [Scoped settings](scoped-settings.md): global, environment, shared project and local project
  inheritance.
- [Container sandboxes](sandboxes.md): run a thread's harness, commands and terminals in a local
  Docker or Podman container with mise, per-harness logins and optional network isolation.
- [Harness instruction files](harness-instructions.md): edit native instructions on a selected
  computer from desktop or mobile.
- [Memory](memory.md): optional project, system-wide and projectless notes shared across threads.
- [Bots](bots.md): persistent assistant threads with responsibilities, private memory, pause and
  routines.
- [Upstream Tiers 1–3 features](upstream-tiers-features.md): remote preview port forwarding,
  credential-isolating MCP gateway, warm-cache compaction, Bot digest/feedback, reply citations,
  host telemetry, browser takeover, inline workflow builder, thread groups, and output secret
  scrubbing.
- [Studio editing and recovery](studio-editing-recovery.md): draft guards, preference retry,
  terminal clipboard, mobile code blocks, and replicated thread search.
- [General settings](general-settings.md): organized device preferences, task defaults and lifecycle
  policies.
- [Desktop dictation](desktop-dictation.md): offline Nemotron streaming speech-to-text, model
  download, microphone permissions, packaging and licences.
- [Chat interactions](chat-interactions.md): queues, steering, questions, and approvals.
- [Fork a thread from a message](thread-forks.md): start a new thread from earlier settled history.
- [Usage and limits](usage.md): account windows, CLI history, pricing, refresh, and caching.
- [Codex modes](codex-modes.md): supported Codex reasoning and speed choices.
- [Native agent providers](agent-providers.md): Hermes, Copilot, Grok Build, and Muse setup and
  integration boundaries.
- [Orchestration](orchestration.md): task turn ownership and recovery behavior.
- [Report a problem](report-a-problem.md): start a triage thread with redacted diagnostics and a
  draft GitHub issue for you to review.
- [Automatic memory protection](automatic-memory-protection.md): agent process ownership, memory
  stops, recovery and platform limits.
- [Browser and device previews](design/browser-and-devices.md): setup and current preview
  capabilities.

## Developer guides

- [Contributing](../CONTRIBUTING.md): setup, verification, and code conventions.
- [Architecture and ownership](architecture.md): package boundaries and where new code belongs.
- [Design kernel and skin engine](design-kernel.md): four-axis OKLCH themes, physical material
  skins, cascade layers, and authoring new themes or skins.
- [Effect patterns](effect-patterns.md): typed failures, cancellation, and owned resources.

## Design notes and project history

These documents record proposals, implementation notes, and architectural history. They may describe
past plans or intermediate designs; use the setup and operating guides above for current product
behavior.

- [Website plan](website-plan.md)
- [Effect migration](design/effect-migration.md)
- [Native mobile navigation](design/native-mobile-navigation.md)
- [Navigation follow-through](design/navigation-follow-through.md)
- [Redesign proposal](design/redesign-proposal.md)
- [Redesign implementation](design/redesign-implementation.md)
- [Source navigation](design/source-navigation.md)
- [Slop audit](slop-audit/README.md): code that can go and confirmed bugs, with exact locations.

## Reference material

- [Simulator protocols](licenses/simulator-protocols.md)
- [Third-party notices](licenses/)
