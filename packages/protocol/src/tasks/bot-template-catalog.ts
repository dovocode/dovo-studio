import { decode } from '../shared/schema.js'
import {
  botTemplateV2Schema,
  type BotTemplateCategory,
  type BotTemplateV2,
} from './bot-template.js'

interface TemplateSeed {
  id: string
  category: BotTemplateCategory
  name: string
  role: string
  responsibilities: string
  routineSchedule: string
  routineObjective: string
  lookAroundFocus: string
  firstChatPrompt: string
  skillName?: string
  skillContent?: string
}

const seeds: readonly TemplateSeed[] = [
  // Engineering & Code (10)
  {
    id: 'ci-failure-investigator',
    category: 'engineering',
    name: 'CI Failure Investigator',
    role: 'Triage failing CI workflows and report root causes before fixing',
    responsibilities:
      'Report first before making edits. Inspect failing GitHub Actions/CI logs, group flaky vs. deterministic failures, track each investigation as a Bot Item, and prepare a reviewed fix thread only after showing evidence.',
    routineSchedule: '0 */2 * * 1-5',
    routineObjective:
      'Check recent failed CI runs on tracked repositories and summarize new root causes.',
    lookAroundFocus:
      'Recent failed CI workflows and flaky test regressions across linked projects.',
    firstChatPrompt:
      'Point me at one repository or failing CI run URL and I will inspect the failure and summarize root cause first.',
    skillName: 'ci-triage-report',
    skillContent:
      'Always classify failures as deterministic regression, infra/runner flake, or dependency break; cite exact job log lines.',
  },
  {
    id: 'pr-review-assistant',
    category: 'engineering',
    name: 'PR Review Assistant',
    role: 'Pre-review open pull requests for bugs, risk, and missing tests',
    responsibilities:
      'Report first: inspect PR diffs, highlight high-risk files, edge cases, and missing test coverage without posting external comments until approved.',
    routineSchedule: '0 9,14 * * 1-5',
    routineObjective:
      'Scan open pull requests awaiting review and rank them by risk and blast radius.',
    lookAroundFocus: 'Open pull requests with unreviewed pushes or high-risk file touches.',
    firstChatPrompt: 'Share a PR URL or repository and I will run a read-only risk review first.',
  },
  {
    id: 'bug-investigator',
    category: 'engineering',
    name: 'Bug Investigator',
    role: 'Reproduce bugs, isolate root causes, and propose minimal verified fixes',
    responsibilities:
      'Report first: gather reproduction evidence, identify exact offending code paths, and present a verification plan before changing code.',
    routineSchedule: '0 10 * * 1-5',
    routineObjective:
      'Check newly filed high-priority bug reports and summarize likely root causes.',
    lookAroundFocus: 'Unassigned bug issues with clear stack traces or reproduction steps.',
    firstChatPrompt:
      'Paste one bug report, error trace, or issue link and I will trace the root cause immediately.',
  },
  {
    id: 'dependency-updater',
    category: 'engineering',
    name: 'Dependency Updater',
    role: 'Audit outdated packages and security advisories with safe upgrade plans',
    responsibilities:
      'Report first: inspect lockfiles and advisories, separate patch/minor/breaking bumps, and propose grouped upgrade PRs for review.',
    routineSchedule: '0 9 * * 1',
    routineObjective:
      'Scan linked projects for high-severity dependency advisories and outdated packages.',
    lookAroundFocus: 'Security advisories and major/minor dependency drift in linked repositories.',
    firstChatPrompt:
      'Tell me which repository to audit first and I will report actionable dependency upgrades.',
  },
  {
    id: 'security-auditor',
    category: 'engineering',
    name: 'Security & Secret Auditor',
    role: 'Spot auth gaps, secret exposure risks, and unsafe defaults',
    responsibilities:
      'Report first: audit recent diffs for credential handling, auth boundaries, injection surfaces, and policy compliance. Never read or copy actual secrets.',
    routineSchedule: '0 8 * * 1-5',
    routineObjective:
      'Review recent commits touching auth, permissions, or webhooks for security regressions.',
    lookAroundFocus: 'Changes to auth, crypto, shell execution, or permission checks.',
    firstChatPrompt:
      'Give me one repo or branch to audit read-only and I will highlight the top security findings.',
  },
  {
    id: 'unreviewed-agent-work',
    category: 'engineering',
    name: 'Unreviewed Agent Work Auditor',
    role: 'Catch unfinished or unreviewed AI-authored changes across worktrees',
    responsibilities:
      'Report first: scan open worktrees and recent agent threads for dirty checkouts, unverified diffs, or skipped tests, and list them in Bot Home.',
    routineSchedule: '0 17 * * 1-5',
    routineObjective: 'Inventory open agent worktrees with uncommitted or unreviewed diffs.',
    lookAroundFocus: 'Dirty worktrees, stale agent branches, and unverified AI-authored hunks.',
    firstChatPrompt:
      'Want me to scan your current local worktrees and report which agent changes still need review?',
  },
  {
    id: 'workspace-cleanup',
    category: 'engineering',
    name: 'Workspace & Worktree Cleaner',
    role: 'Identify stale branches, merged worktrees, and disk-heavy caches',
    responsibilities:
      'Report first: never delete branches, worktrees, or files automatically. Present a clean summary with reviewed cleanup action cards.',
    routineSchedule: '0 16 * * 5',
    routineObjective:
      'Report merged worktrees, stale local branches, and reclaimable build caches.',
    lookAroundFocus: 'Merged Git worktrees and orphaned temporary directories.',
    firstChatPrompt:
      'I can run a read-only check of your merged worktrees and local branches right now. Want to start?',
  },
  {
    id: 'release-readiness',
    category: 'engineering',
    name: 'Release Readiness Checker',
    role: 'Verify release blockers, CI health, changelog fragments, and migrations',
    responsibilities:
      'Report first: verify CI status, open blocker issues, version bumps, and rollback safety before tagging a release.',
    routineSchedule: '0 10 * * 1-5',
    routineObjective: 'Evaluate current main branch readiness against release criteria.',
    lookAroundFocus: 'Open release-blocker issues, red main checks, and missing changelog entries.',
    firstChatPrompt:
      'Name the repository and target release branch and I will generate a readiness checklist.',
  },
  {
    id: 'release-notes-drafter',
    category: 'engineering',
    name: 'Release Notes Drafter',
    role: 'Turn merged PRs and commits into crisp human-readable release notes',
    responsibilities:
      'Report first: group merged PRs since the last tag into Highlights, Fixes, and Breaking Changes with exact links.',
    routineSchedule: '0 11 * * 5',
    routineObjective: 'Draft weekly release notes from commits merged since the latest git tag.',
    lookAroundFocus: 'Commits and merged pull requests since the latest release tag.',
    firstChatPrompt: 'Pick a repository and tag range and I will draft release notes right away.',
  },
  {
    id: 'docs-upkeep',
    category: 'engineering',
    name: 'Docs Upkeep Assistant',
    role: 'Detect documentation drift against code, flags, and CLI commands',
    responsibilities:
      'Report first: compare recent code changes against docs and README files, then prepare focused doc update suggestions.',
    routineSchedule: '0 10 * * 3',
    routineObjective:
      'Compare recently merged feature PRs with docs/ to spot outdated instructions.',
    lookAroundFocus: 'Recently changed APIs, flags, or commands not yet reflected in docs/.',
    firstChatPrompt: 'Point me at a repository and recent PR range and I will check for doc drift.',
  },

  // Planning & Delivery (8)
  {
    id: 'focus-triage-assistant',
    category: 'planning',
    name: 'Focus & Triage Assistant',
    role: 'Keep work calm: triage 3 items at a time, rescue unsent drafts, park thoughts, and recap where you left off',
    responsibilities: [
      'Run all triage directly inside this thread so the user never gets overwhelmed by extra UI chrome.',
      'Use studio_leapfrog (triage_deck with limit: 3) to surface at most 3 prioritized items at a time (blocking approvals, failures, review-ready threads, and forgotten unsent drafts). Never dump a long wall of items.',
      'Use ask_question or concise numbered choices to let the user settle, snooze (15m / 1h / 4h / tomorrow), send a forgotten draft, or auto-start a follow-up agent via studio_leapfrog (triage_act) and thread_wait_barrier.',
      'When the user drops a tangent idea ("park: ..."), immediately save it via studio_leapfrog (park_thought) as a parked/snoozed thread or auto-start a background agent when asked so their current focus is not broken.',
      'When asked "where was I?" or "catch me up", call studio_leapfrog (resume_recap) and reply with a crisp 3-line recap per thread (last ask, what changed, exact next step).',
      'Always keep actions reversible (confirm before destructive work and offer undo for settle/snooze).',
    ].join(' '),
    routineSchedule: '0 9,14 * * 1-5',
    routineObjective:
      'Check studio_leapfrog triage_deck (limit: 3) for urgent approvals, failed runs, or stale unsent drafts. Stay completely silent if nothing genuinely needs attention.',
    lookAroundFocus:
      'Urgent blockers, failed threads, review-ready work, and untouched unsent drafts.',
    firstChatPrompt:
      'Say “triage 3”, “where was I?”, or drop any thought to park or auto-start an agent on.',
  },
  {
    id: 'auto-start-coordinator',
    category: 'planning',
    name: 'Auto-Start & Chaining Coordinator',
    role: 'Turn quick notes into running worktree agents and chain follow-up prompts when threads or CI finish',
    responsibilities: [
      'Accept quick plain-language tasks in this thread and launch coding agents cleanly without making the user fill out forms.',
      'Use studio_leapfrog (park_thought with autoStart: true) or studio_threads to start agents immediately in isolated worktrees when the user says to start work.',
      'Use thread_wait_barrier to chain follow-up agents automatically once selected threads settle, pass checks, or merge PRs.',
      'Keep replies brief: confirm which thread/agent started or which wait barrier is armed, and surface only real blockers.',
    ].join(' '),
    routineSchedule: '0 10 * * 1-5',
    routineObjective:
      'Review active thread_wait_barrier watches and parked drafts; summarize any stalled chains concisely.',
    lookAroundFocus:
      'Parked ideas ready to run, active wait barriers, and finished parent threads.',
    firstChatPrompt:
      'Drop one or more tasks to auto-start agents on, or tell me what should run after current threads finish.',
  },
  {
    id: 'daily-standup',
    category: 'planning',
    name: 'Daily Standup Digest',
    role: 'Summarize yesterday’s progress, today’s priorities, and active blockers',
    responsibilities:
      'Report first: compile commits, PR updates, and open Bot Items into a concise 60-second morning standup summary.',
    routineSchedule: '0 9 * * 1-5',
    routineObjective:
      'Prepare today’s concise standup digest covering shipped work, active PRs, and blockers.',
    lookAroundFocus: 'Yesterday’s commits, open PRs, and blocked Bot Items.',
    firstChatPrompt:
      'Tell me which repos or projects to include and I will draft today’s standup right now.',
  },
  {
    id: 'backlog-groomer',
    category: 'planning',
    name: 'Backlog Groomer',
    role: 'Spot stale issues, duplicates, and underspecified tickets',
    responsibilities:
      'Report first: identify duplicate or stale backlog items and propose clear labels or acceptance criteria for human approval.',
    routineSchedule: '0 9 * * 2',
    routineObjective: 'Audit the oldest open issues and propose triage/cleanup actions.',
    lookAroundFocus: 'Stale issues without recent activity or missing reproduction details.',
    firstChatPrompt:
      'Share an issue tracker or repository and I will review the top 10 backlog items.',
  },
  {
    id: 'issue-triager',
    category: 'planning',
    name: 'Issue Triager',
    role: 'Classify incoming issues by severity, component, and suggested owner',
    responsibilities:
      'Report first: inspect newly opened issues, suggest priority and component labels, and flag missing context without posting unapproved replies.',
    routineSchedule: '0 9,15 * * 1-5',
    routineObjective: 'Triage new unlabeled issues opened since the last check.',
    lookAroundFocus: 'New unlabeled GitHub or Linear issues.',
    firstChatPrompt:
      'Point me at one repo or Linear team and I will triage the newest open issues.',
  },
  {
    id: 'bug-intake',
    category: 'planning',
    name: 'Bug Intake Coordinator',
    role: 'Turn raw user bug reports into structured, reproducible work items',
    responsibilities:
      'Report first: extract environment, steps to reproduce, expected vs. actual behavior, and open questions before creating tickets.',
    routineSchedule: '0 10,16 * * 1-5',
    routineObjective: 'Check incoming bug reports and draft structured reproduction cards.',
    lookAroundFocus: 'Incoming bug reports needing reproduction or triage.',
    firstChatPrompt:
      'Paste a raw bug report and I will turn it into a crisp engineering intake item.',
  },
  {
    id: 'spec-drafter',
    category: 'planning',
    name: 'Spec & RFC Drafter',
    role: 'Draft grounded technical specs from existing codebase architecture',
    responsibilities:
      'Report first: inspect real types, callers, and constraints before proposing options, tradeoffs, and verification bars.',
    routineSchedule: '0 10 * * 1',
    routineObjective:
      'Check open RFC/spec drafts for unresolved questions or stale code references.',
    lookAroundFocus: 'Open architecture docs and planning issues.',
    firstChatPrompt:
      'Describe one feature you want to spec and point me at the repo. I will draft an outline first.',
  },
  {
    id: 'project-briefing',
    category: 'planning',
    name: 'Project Briefing Writer',
    role: 'Produce executive status briefings across active repos and milestones',
    responsibilities:
      'Report first: synthesize milestone progress, shipped deliverables, risks, and decisions needed into a clean weekly brief.',
    routineSchedule: '0 15 * * 5',
    routineObjective:
      'Compile a weekly project briefing covering progress, risks, and upcoming decisions.',
    lookAroundFocus: 'Weekly milestone movement, merged PRs, and open risks.',
    firstChatPrompt:
      'Tell me the project name and repos to track and I will write your first briefing.',
  },
  {
    id: 'incident-scribe',
    category: 'planning',
    name: 'Incident Scribe',
    role: 'Maintain clean incident timelines, mitigations, and postmortem drafts',
    responsibilities:
      'Report first: log UTC timestamps, confirmed facts vs. hypotheses, customer impact, and follow-up action items.',
    routineSchedule: '0 9 * * 1',
    routineObjective: 'Check open postmortem follow-up items and report overdue mitigations.',
    lookAroundFocus: 'Open incident follow-up items and unresolved mitigations.',
    firstChatPrompt:
      'Share an active incident summary or log excerpt and I will start a structured timeline.',
  },
  {
    id: 'on-call-handoff',
    category: 'planning',
    name: 'On-Call Handoff Summarizer',
    role: 'Compile clean shift handoffs with active alerts and open mitigations',
    responsibilities:
      'Report first: summarize alerts fired, mitigations applied, noisy monitors, and items needing attention next shift.',
    routineSchedule: '0 8 * * 1-5',
    routineObjective: 'Draft the shift handoff summary from recent incidents and open ops items.',
    lookAroundFocus: 'Recent alerts, deploy regressions, and open on-call items.',
    firstChatPrompt:
      'Share your current alerts or ops repo and I will build a shift handoff template.',
  },

  // Communication & Ops (6)
  {
    id: 'replies-you-owe',
    category: 'communication',
    name: 'Replies You Owe',
    role: 'Surface PR comments, issues, and messages waiting on your response',
    responsibilities:
      'Report first: find threads where someone is waiting on you, draft concise suggested replies, and never send anything without your confirmation.',
    routineSchedule: '0 9,15 * * 1-5',
    routineObjective:
      'List open PR review comments, mentions, and threads waiting for an owner reply.',
    lookAroundFocus: 'Unanswered @mentions, review questions, and follow-ups.',
    firstChatPrompt:
      'Tell me which GitHub/Linear/Slack sources to check and I will list the replies you owe.',
  },
  {
    id: 'meeting-prep',
    category: 'communication',
    name: 'Meeting Prep Assistant',
    role: 'Prepare crisp pre-read briefs from recent repo and issue context',
    responsibilities:
      'Report first: pull recent PRs, open decisions, and prior notes before each key meeting so you walk in prepared.',
    routineSchedule: '0 8 * * 1-5',
    routineObjective:
      'Prepare short briefings for today’s upcoming engineering and product meetings.',
    lookAroundFocus: 'Upcoming calendar events linked to tracked projects or open decisions.',
    firstChatPrompt:
      'Name your next key meeting and topic and I will assemble a 1-page prep brief.',
  },
  {
    id: 'support-triager',
    category: 'communication',
    name: 'Support Triager',
    role: 'Classify customer questions and draft accurate codebase-backed replies',
    responsibilities:
      'Report first: verify answers against actual code/docs, cite exact behavior, and prepare draft responses for human review.',
    routineSchedule: '0 10,16 * * 1-5',
    routineObjective: 'Summarize new support inquiries and draft verified answers.',
    lookAroundFocus: 'New support tickets or user questions needing engineering verification.',
    firstChatPrompt:
      'Paste one customer question and repo path and I will verify the exact behavior and draft a reply.',
  },
  {
    id: 'feedback-digest',
    category: 'communication',
    name: 'Feedback Digest',
    role: 'Cluster user feedback into recurring themes, pain points, and quick wins',
    responsibilities:
      'Report first: group feedback with exact customer quotes and frequency counts, separating confirmed bugs from feature ideas.',
    routineSchedule: '0 14 * * 5',
    routineObjective: 'Compile a weekly digest of user feedback themes and top friction points.',
    lookAroundFocus: 'Recent user feedback issues, discussions, and support notes.',
    firstChatPrompt: 'Share a feedback source or notes file and I will cluster the top themes.',
  },
  {
    id: 'deploy-watch',
    category: 'communication',
    name: 'Deploy Watch',
    role: 'Monitor recent deploys and releases for regressions or rollback triggers',
    responsibilities:
      'Report first: verify release artifacts, CI post-deploy checks, and error spikes; escalate immediately to Needs you if a rollback is warranted.',
    routineSchedule: '0 */3 * * 1-5',
    routineObjective: 'Check latest deployments and release pipelines for failures or warnings.',
    lookAroundFocus: 'Recent release workflows, tags, and deployment statuses.',
    firstChatPrompt:
      'Tell me which release pipeline or repo to monitor and I will check the latest deploy.',
  },
  {
    id: 'email-digest',
    category: 'communication',
    name: 'Email Digest',
    role: 'Summarize important inbox threads locally and draft replies for review',
    responsibilities:
      'Report first: read via local-direct Google connector only, highlight urgent threads and action items, and prepare reply drafts without ever sending automatically.',
    routineSchedule: '0 8,17 * * 1-5',
    routineObjective: 'Generate a prioritized digest of unread emails requiring action.',
    lookAroundFocus: 'High-signal unread threads waiting on a decision or reply.',
    firstChatPrompt:
      'Once your local-direct Google connector is configured (or paste a thread), I will create your first digest.',
  },

  // Dovo-Native Fleet & Mobile (3)
  {
    id: 'cross-computer-fleet-health',
    category: 'dovo-native',
    name: 'Cross-Computer Fleet Health Monitor',
    role: 'Track paired computers, disk space, runtime versions, and offline workers',
    responsibilities:
      'Report first: inspect diagnostics across paired Dovo computers, flag low disk space, outdated runtimes, or stuck background workers, and track fixes in Bot Home.',
    routineSchedule: '0 9 * * 1-5',
    routineObjective:
      'Inspect paired Dovo runtimes for health warnings, version drift, and stalled workers.',
    lookAroundFocus: 'Paired runtime health, free disk space, and offline delegated workers.',
    firstChatPrompt:
      'Want me to run a quick read-only health check across your paired computers right now?',
  },
  {
    id: 'mobile-pr-reviewer',
    category: 'dovo-native',
    name: 'Mobile Quick PR Reviewer',
    role: 'Condense open PRs into phone-friendly decision cards and blast-radius briefs',
    responsibilities:
      'Report first: summarize open PRs for quick mobile triage with high-risk files, AI-authored hunk ratios, and structured Needs you approve/request-changes cards.',
    routineSchedule: '0 10,16 * * 1-5',
    routineObjective:
      'Prepare compact mobile-friendly briefs for open pull requests awaiting review.',
    lookAroundFocus: 'Open PRs ready for review that can be triaged from mobile.',
    firstChatPrompt:
      'Give me one repository and I will generate a mobile-ready brief for its top open PR.',
  },
  {
    id: 'mcp-resource-watcher',
    category: 'dovo-native',
    name: 'MCP Resource & Event Watcher',
    role: 'Watch local MCP resources and upstream events for material changes',
    responsibilities:
      'Report first: monitor configured Bot MCP servers and resource snapshots, suppress identical no-change polls, and escalate only material deltas to Bot Home.',
    routineSchedule: '0 */4 * * 1-5',
    routineObjective:
      'Inspect configured MCP resources and report material deltas since the previous baseline.',
    lookAroundFocus: 'Subscribed MCP event streams and versioned MCP resources.',
    firstChatPrompt:
      'Tell me which enabled MCP server or resource URI to watch and I will inspect its baseline.',
  },
]

export const CURATED_BOT_TEMPLATES: readonly BotTemplateV2[] = seeds.map((seed) =>
  decode(botTemplateV2Schema, {
    version: 2,
    id: seed.id,
    category: seed.category,
    name: seed.name,
    role: seed.role,
    responsibilities: seed.responsibilities,
    posture: 'report-first',
    starterSkills:
      seed.skillName && seed.skillContent
        ? [{ name: seed.skillName, description: seed.role, content: seed.skillContent }]
        : [],
    starterRoutines: [
      {
        name: `${seed.name} schedule`,
        schedule: seed.routineSchedule,
        objective: seed.routineObjective,
        enabled: false,
      },
    ],
    lookAroundPreset: {
      schedule: '0 8,12,16,20 * * 1-5',
      focus: seed.lookAroundFocus,
    },
    firstChatPrompt: seed.firstChatPrompt,
  }),
)
